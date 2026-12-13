// AI voice backend: asks the worker for each sentence's audio (and a few sentences ahead), and
// plays it through an <audio> element at the chosen speed.

import type { SpeechBackend } from '../player/backends';
import { floatToWav } from './piper';
import type { NeuralVoice } from './voices';
import type { FromWorker, ToWorker } from './worker';

interface Clip {
  url: string;
  seconds: number;
  genSeconds: number;
}

export interface NeuralEvents {
  onProgress?: (loaded: number, total: number) => void;
  onReady?: () => void;
  onLoadError?: (message: string) => void;
  /** The voice repeatedly takes longer to generate than to play at this speed. */
  onSlow?: () => void;
}

/** Clips kept in memory: the current sentence, the ones ahead, and a few behind for skipping back. */
const MAX_CLIPS = 16;
/** Consecutive sentences the voice must fall behind on before suggesting a change. */
const SLOW_AFTER = 3;

// A tenth of a second of silence, played inside the user's tap to unlock audio on iOS. Made once.
let silent: string | undefined;
const silentUrl = () => (silent ??= URL.createObjectURL(new Blob([floatToWav(new Float32Array(2205), 22050)], { type: 'audio/wav' })));

export class NeuralBackend implements SpeechBackend {
  private worker: Worker;
  private audio: HTMLAudioElement;
  private clips = new Map<string, Promise<Clip>>();
  private settled = new Map<string, Clip>();
  private waiting = new Map<number, { resolve: (c: Clip) => void; reject: (e: Error) => void }>();
  /** The worker request id for each sentence's audio. */
  private ids = new Map<string, number>();
  private nextId = 1;
  private current?: (r: 'ended' | 'cancelled') => void;
  private unlocked = false;
  private produced = false;
  private slowRun = 0;
  private warnedSlow = false;
  private loadFailed?: Error;
  ready = false;

  constructor(
    readonly voice: NeuralVoice,
    private events: NeuralEvents = {},
  ) {
    this.audio = new Audio();
    this.audio.preload = 'auto';
    (this.audio as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = true;
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.onMessage(e.data);
    this.worker.onerror = (e) => this.fail(new Error(e.message || 'the voice engine failed to start'));
    this.send({ type: 'load', voice: voice.id });
  }

  private send(m: ToWorker) {
    this.worker.postMessage(m);
  }

  private onMessage(m: FromWorker) {
    if (m.type === 'progress') this.events.onProgress?.(m.loaded, m.total);
    else if (m.type === 'ready') {
      this.ready = true;
      this.events.onReady?.();
    } else if (m.type === 'audio') {
      this.produced = true;
      const w = this.waiting.get(m.id);
      if (!w) return; // no longer wanted (the listener jumped elsewhere)
      this.waiting.delete(m.id);
      w.resolve({ url: URL.createObjectURL(new Blob([m.wav], { type: 'audio/wav' })), seconds: m.seconds, genSeconds: m.genSeconds });
    } else if (m.type === 'error') {
      if (m.id === undefined) return this.fail(new Error(m.message));
      this.waiting.get(m.id)?.reject(new Error(m.message));
      this.waiting.delete(m.id);
    }
  }

  /** The model couldn't load: every pending and future sentence fails, so the player falls back. */
  private fail(e: Error) {
    this.loadFailed = e;
    this.events.onLoadError?.(e.message);
    this.waiting.forEach((w) => w.reject(e));
    this.waiting.clear();
  }

  private request(text: string): Promise<Clip> {
    let p = this.clips.get(text);
    if (p) {
      // Refresh its place in the LRU order.
      this.clips.delete(text);
      this.clips.set(text, p);
      return p;
    }
    if (this.loadFailed) return Promise.reject(this.loadFailed);
    const id = this.nextId++;
    const clip = new Promise<Clip>((resolve, reject) => this.waiting.set(id, { resolve, reject }));
    this.ids.set(text, id);
    clip.then(
      (c) => {
        // Dropped while it was being made: nothing will play it, so free it now.
        if (this.clips.get(text) === clip) this.settled.set(text, c);
        else URL.revokeObjectURL(c.url);
      },
      () => this.clips.get(text) === clip && this.clips.delete(text),
    );
    this.clips.set(text, clip);
    this.send({ type: 'speak', id, text, voice: this.voice.id });
    while (this.clips.size > MAX_CLIPS) this.drop(this.clips.keys().next().value!);
    return clip;
  }

  /** Forget a sentence's audio: free it if made, stop waiting for it if not. */
  private drop(text: string) {
    const c = this.settled.get(text);
    if (c) URL.revokeObjectURL(c.url);
    else {
      const id = this.ids.get(text);
      if (id !== undefined) this.waiting.delete(id);
    }
    this.settled.delete(text);
    this.clips.delete(text);
    this.ids.delete(text);
  }

  /** Must run inside the tap that started playback: iOS only lets audio start from a user gesture. */
  private unlock() {
    if (this.unlocked) return;
    this.unlocked = true;
    this.audio.src = silentUrl();
    // Only a refusal means it didn't take; being interrupted by the real sentence is expected.
    void this.audio.play().catch((e: Error) => e.name === 'NotAllowedError' && (this.unlocked = false));
  }

  async speak(text: string, rate: number, upcoming: string[], onStart: () => void): Promise<'ended' | 'cancelled'> {
    this.cancel();
    this.unlock();
    let cancelled = false;
    const done = new Promise<'cancelled'>((res) => (this.current = () => ((cancelled = true), res('cancelled'))));
    if (!this.clips.has(text)) {
      // Jumped somewhere new: drop queued audio for the old place so this sentence comes next.
      this.send({ type: 'clear' });
      for (const t of [...this.clips.keys()]) if (!this.settled.has(t)) this.drop(t);
    }
    const wasReady = this.settled.has(text);
    const clipP = this.request(text);
    for (const t of upcoming) void this.request(t).catch(() => undefined);

    let clip: Clip;
    try {
      const r = await Promise.race([clipP, done]);
      if (r === 'cancelled') return 'cancelled';
      clip = r;
    } catch (e) {
      if (this.loadFailed || !this.produced) throw e;
      // One sentence the voice can't say (odd characters): skip it rather than abandon the voice.
      return 'ended';
    }
    this.trackSpeed(clip, rate, wasReady);
    if (cancelled) return 'cancelled';

    const a = this.audio;
    a.src = clip.url;
    a.playbackRate = rate;
    const ended = new Promise<'ended'>((res, rej) => {
      a.onended = () => res('ended');
      a.onerror = () => rej(new Error('audio playback failed'));
    });
    a.onplaying = () => !cancelled && onStart();
    await a.play(); // NotAllowedError when the browser wants a fresh tap (e.g. after the screen locked)
    const r = await Promise.race([ended, done]);
    if (r === 'ended') this.current = undefined;
    return r;
  }

  private trackSpeed(clip: Clip, rate: number, wasReady: boolean) {
    const behind = !wasReady && clip.genSeconds > (clip.seconds / rate) * 1.05;
    this.slowRun = behind ? this.slowRun + 1 : 0;
    if (this.slowRun >= SLOW_AFTER && !this.warnedSlow) {
      this.warnedSlow = true;
      this.events.onSlow?.();
    }
  }

  cancel() {
    this.audio.pause();
    this.current?.('cancelled');
    this.current = undefined;
  }

  destroy() {
    this.cancel();
    this.worker.terminate();
    this.settled.forEach((c) => URL.revokeObjectURL(c.url));
    this.clips.clear();
    this.settled.clear();
  }
}
