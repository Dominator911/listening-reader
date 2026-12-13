/// <reference lib="webworker" />
// Generates speech off the main thread. One request at a time, in order; queued requests can
// be dropped when the listener jumps elsewhere.

import { floatToWav, phonemeIds, splitClauses } from './piper';
import { KOKORO_MODEL, PIPER_BASE, VOICE_CACHE, voiceById, type NeuralVoice } from './voices';

export type ToWorker = { type: 'load'; voice: string } | { type: 'speak'; id: number; text: string; voice: string } | { type: 'clear' };

export type FromWorker =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; voice: string }
  | { type: 'audio'; id: number; wav: ArrayBuffer; seconds: number; genSeconds: number }
  | { type: 'error'; id?: number; message: string };

declare const self: DedicatedWorkerGlobalScope;
const post = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, transfer);

interface Synth {
  voice: string;
  speak(text: string): Promise<{ samples: Float32Array; rate: number }>;
}

let synth: Promise<Synth> | undefined;
let queue: Extract<ToWorker, { type: 'speak' }>[] = [];
let busy = false;

async function configureOrt() {
  const ort = await import('onnxruntime-web');
  ort.env.wasm.numThreads = 1; // GitHub Pages can't enable cross-origin isolation, so no threads.
  return ort;
}

/** Download with progress, keeping the file in Cache Storage for next time. */
async function cachedFetch(url: string, onProgress?: (loaded: number, total: number) => void): Promise<ArrayBuffer> {
  const cache = await caches.open(VOICE_CACHE).catch(() => undefined);
  const hit = await cache?.match(url);
  if (hit) return hit.arrayBuffer();
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`download failed (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    onProgress?.(loaded, total);
  }
  const buf = new Uint8Array(loaded);
  let o = 0;
  for (const c of chunks) {
    buf.set(c, o);
    o += c.length;
  }
  await cache?.put(url, new Response(buf.slice(), { headers: { 'content-type': 'application/octet-stream' } })).catch(() => undefined);
  return buf.buffer;
}

async function loadPiper(v: NeuralVoice): Promise<Synth> {
  const progress = (l: number, t: number) => post({ type: 'progress', loaded: l, total: t || v.sizeMB * 1e6 });
  const [ort, { phonemize }, config, model] = await Promise.all([
    configureOrt(),
    import('phonemizer'),
    cachedFetch(PIPER_BASE + v.model + '.onnx.json').then((b) => JSON.parse(new TextDecoder().decode(b))),
    cachedFetch(PIPER_BASE + v.model + '.onnx', progress),
  ]);
  const session = await ort.InferenceSession.create(new Uint8Array(model));
  const map = config.phoneme_id_map as Record<string, number[]>;
  const inf = config.inference ?? {};
  const scales = new Float32Array([inf.noise_scale ?? 0.667, inf.length_scale ?? 1, inf.noise_w ?? 0.8]);
  const lang = config.espeak?.voice ?? 'en-us';
  return {
    voice: v.id,
    async speak(text) {
      let phonemes = '';
      for (const [clause, punct] of splitClauses(text)) {
        const p = (await phonemize(clause, lang)).join(' ');
        phonemes += (phonemes ? ' ' : '') + p + punct;
      }
      const ids = phonemeIds(phonemes, map);
      const out = await session.run({
        input: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
        input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
        scales: new ort.Tensor('float32', scales, [3]),
      });
      return { samples: out.output.data as Float32Array, rate: config.audio?.sample_rate ?? 22050 };
    },
  };
}

async function loadKokoro(v: NeuralVoice): Promise<Synth> {
  const [{ KokoroTTS }, { env }] = await Promise.all([import('kokoro-js'), import('@huggingface/transformers')]);
  const wasm = env.backends.onnx.wasm!;
  // transformers.js points the runtime at a CDN; use the copy bundled with this app instead.
  wasm.wasmPaths = undefined as unknown as string;
  wasm.numThreads = 1;
  const files = new Map<string, [number, number]>();
  const tts = await KokoroTTS.from_pretrained(KOKORO_MODEL, {
    dtype: 'q8',
    device: 'wasm',
    progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (p.status !== 'progress' || !p.file) return;
      files.set(p.file, [p.loaded ?? 0, p.total ?? 0]);
      let loaded = 0;
      let total = 0;
      files.forEach(([l, t]) => ((loaded += l), (total += t)));
      post({ type: 'progress', loaded, total });
    },
  });
  return {
    voice: v.id,
    async speak(text) {
      const audio = await tts.generate(text, { voice: v.model as 'af_heart' });
      return { samples: audio.audio, rate: audio.sampling_rate };
    },
  };
}

function load(voiceId: string): Promise<Synth> {
  if (synth) {
    const current = synth;
    return current.then(
      (s) => (s.voice === voiceId ? s : startLoad(voiceId)),
      () => startLoad(voiceId),
    );
  }
  return startLoad(voiceId);
}

function startLoad(voiceId: string): Promise<Synth> {
  const v = voiceById(voiceId);
  if (!v) return Promise.reject(new Error(`unknown voice ${voiceId}`));
  synth = v.engine === 'piper' ? loadPiper(v) : loadKokoro(v);
  synth.then(
    () => post({ type: 'ready', voice: voiceId }),
    () => (synth = undefined),
  );
  return synth;
}

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const job = queue.shift()!;
    try {
      const s = await load(job.voice);
      const t0 = performance.now();
      const { samples, rate } = await s.speak(job.text);
      const wav = floatToWav(samples, rate);
      post({ type: 'audio', id: job.id, wav, seconds: samples.length / rate, genSeconds: (performance.now() - t0) / 1000 }, [wav]);
    } catch (e) {
      post({ type: 'error', id: job.id, message: (e as Error).message || String(e) });
    }
  }
  busy = false;
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === 'load') load(m.voice).catch((err: Error) => post({ type: 'error', message: err.message || String(err) }));
  else if (m.type === 'clear') queue = [];
  else if (m.type === 'speak') {
    queue.push(m);
    void pump();
  }
};
