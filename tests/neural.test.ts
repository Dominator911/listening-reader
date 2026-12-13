import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NeuralBackend } from '../src/tts/neural';
import { voiceById } from '../src/tts/voices';
import type { FromWorker, ToWorker } from '../src/tts/worker';

// A stand-in for the voice worker: records messages; the test answers them.
class FakeWorker {
  static last: FakeWorker;
  sent: ToWorker[] = [];
  onmessage?: (e: { data: FromWorker }) => void;
  onerror?: unknown;
  constructor() {
    FakeWorker.last = this;
  }
  postMessage(m: ToWorker) {
    this.sent.push(m);
  }
  terminate() {}
  reply(m: FromWorker) {
    this.onmessage?.({ data: m });
  }
  speaks() {
    return this.sent.filter((m): m is Extract<ToWorker, { type: 'speak' }> => m.type === 'speak');
  }
}

// Object URLs that are still alive (created and not revoked).
let live: Set<string>;
let created: number;
// Media elements behave like Chrome: pause() during a pending play() rejects it with AbortError.
let playing: HTMLMediaElement | undefined;

beforeEach(() => {
  live = new Set();
  created = 0;
  vi.stubGlobal('Worker', FakeWorker);
  URL.createObjectURL = () => {
    const u = `blob:test/${++created}`;
    live.add(u);
    return u;
  };
  URL.revokeObjectURL = (u: string) => void live.delete(u);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement & { _abort?: () => void }) {
    return new Promise<void>((res, rej) => {
      this._abort = () => rej(Object.assign(new Error('interrupted by pause()'), { name: 'AbortError' }));
      queueMicrotask(() => {
        if (!this._abort) return;
        this._abort = undefined;
        playing = this;
        this.onplaying?.(new Event('playing'));
        res();
      });
    });
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement & { _abort?: () => void }) {
    this._abort?.();
    this._abort = undefined;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const tick = () => new Promise((r) => setTimeout(r, 0));
const audio = (id: number): FromWorker => ({ type: 'audio', id, wav: new ArrayBuffer(8), seconds: 1, genSeconds: 0.1 });

async function finishSentence(w: FakeWorker, p: Promise<unknown>) {
  const req = w.speaks().at(-1)!;
  w.reply(audio(req.id));
  await tick();
  playing!.onended?.(new Event('ended'));
  return p;
}

describe('NeuralBackend', () => {
  it('makes the silent unlock clip once, not once per sentence', async () => {
    const b = new NeuralBackend(voiceById('piper:lessac')!);
    const w = FakeWorker.last;
    expect(
      await finishSentence(
        w,
        b.speak('One.', 1, [], () => undefined),
      ),
    ).toBe('ended');
    expect(
      await finishSentence(
        w,
        b.speak('Two.', 1, [], () => undefined),
      ),
    ).toBe('ended');
    expect(
      await finishSentence(
        w,
        b.speak('Three.', 1, [], () => undefined),
      ),
    ).toBe('ended');
    // One silent clip plus one clip per sentence.
    expect(created).toBe(4);
    b.destroy();
  });

  it('frees audio that arrives for a sentence the listener already jumped away from', async () => {
    const b = new NeuralBackend(voiceById('piper:lessac')!);
    const w = FakeWorker.last;
    void b.speak('Old place.', 1, [], () => undefined).catch(() => undefined);
    const old = w.speaks().at(-1)!;
    void b.speak('New place.', 1, [], () => undefined).catch(() => undefined);
    const before = new Set(live);
    w.reply(audio(old.id)); // the worker finishes the sentence it was already working on
    await tick();
    expect([...live].filter((u) => !before.has(u))).toEqual([]);
    b.destroy();
  });
});
