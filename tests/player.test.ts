import { describe, expect, it, vi } from 'vitest';
import { makeParagraph } from '../src/core/chapters';
import { DEFAULT_FILTERS, type BookContent } from '../src/core/types';
import { Player, PREPARING_DELAY_MS } from '../src/player/Player';
import type { SpeechBackend } from '../src/player/backends';

const content: BookContent = {
  chapterSource: 'toc',
  warnings: [],
  chapters: [
    { id: 'c0', title: 'One', depth: 0, paragraphs: [makeParagraph('text', 'A one. A two. A three.'), makeParagraph('text', 'B one.')] },
    { id: 'c1', title: 'Two', depth: 0, paragraphs: [makeParagraph('text', 'C one.')] },
  ],
};

interface Call {
  text: string;
  upcoming: string[];
  start: () => void;
  resolve: (r: 'ended' | 'cancelled') => void;
  reject: (e: Error) => void;
}

class FakeBackend implements SpeechBackend {
  calls: Call[] = [];
  cancelled = 0;
  speak(text: string, _rate: number, upcoming: string[], onStart: () => void) {
    return new Promise<'ended' | 'cancelled'>((resolve, reject) => this.calls.push({ text, upcoming, start: onStart, resolve, reject }));
  }
  cancel() {
    this.cancelled++;
  }
  get last() {
    return this.calls[this.calls.length - 1];
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const make = (backend: FakeBackend, failed?: (e: Error) => void) =>
  new Player({ content, filters: DEFAULT_FILTERS, rate: 1, backend, onBackendFailed: failed });

describe('Player with an AI voice', () => {
  it('speaks each sentence in turn and tells the voice what comes next', async () => {
    const b = new FakeBackend();
    const p = make(b);
    p.play();
    expect(b.last.text).toBe('A one.');
    expect(b.last.upcoming).toEqual(['A two.', 'A three.', 'B one.', 'C one.']);
    b.last.resolve('ended');
    await tick();
    expect(b.last.text).toBe('A two.');
    expect(p.getState().pos).toEqual({ c: 0, p: 0, s: 1 });
  });

  it('shows that the voice is preparing when audio is slow to start, until it starts', () => {
    vi.useFakeTimers();
    try {
      const b = new FakeBackend();
      const p = make(b);
      p.play();
      vi.advanceTimersByTime(PREPARING_DELAY_MS);
      expect(p.getState().preparing).toBe(true);
      b.last.start();
      expect(p.getState().preparing).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not flash the preparing notice when the next sentence starts at once', () => {
    vi.useFakeTimers();
    try {
      const b = new FakeBackend();
      const p = make(b);
      const seen: boolean[] = [];
      p.subscribe((s) => seen.push(!!s.preparing));
      p.play();
      b.last.start();
      vi.advanceTimersByTime(PREPARING_DELAY_MS * 2);
      expect(seen).not.toContain(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores a sentence that finishes after the listener skipped away', async () => {
    const b = new FakeBackend();
    const p = make(b);
    p.play();
    const stale = b.last;
    p.nextChapter();
    expect(b.cancelled).toBeGreaterThan(0);
    expect(b.last.text).toBe('C one.');
    stale.resolve('ended');
    await tick();
    expect(p.getState().pos).toEqual({ c: 1, p: 0, s: 0 });
  });

  it('pausing stops the voice and play resumes the same sentence', async () => {
    const b = new FakeBackend();
    const p = make(b);
    p.play();
    b.last.resolve('ended');
    await tick();
    p.pause();
    expect(p.getState().playing).toBe(false);
    p.play();
    expect(b.last.text).toBe('A two.');
  });

  it('falls back to the device voice with a notice when the AI voice fails', async () => {
    const b = new FakeBackend();
    let failed: Error | undefined;
    const p = make(b, (e) => (failed = e));
    p.play();
    b.last.reject(new Error('download failed'));
    await tick();
    expect(failed?.message).toBe('download failed');
    expect(p.getState().notice).toMatch(/device voice/);
    expect(p.backend).toBeUndefined();
  });

  it('asks for a tap, keeping the AI voice, when the browser blocks audio', async () => {
    const b = new FakeBackend();
    const p = make(b);
    p.play();
    b.last.reject(Object.assign(new Error('play() not allowed'), { name: 'NotAllowedError' }));
    await tick();
    expect(p.getState().playing).toBe(false);
    expect(p.getState().error).toMatch(/Tap play/);
    expect(p.backend).toBe(b);
  });
});
