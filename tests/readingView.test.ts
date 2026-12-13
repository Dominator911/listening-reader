import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeParagraph } from '../src/core/chapters';
import { DEFAULT_FILTERS, type Chapter } from '../src/core/types';

vi.mock('../src/library/images', () => ({ loadImage: vi.fn(async () => undefined), releaseBook: vi.fn() }));
const images = await import('../src/library/images');
const { ReadingView } = await import('../src/ui/ReadingView');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chapter: Chapter = { id: 'c0', title: 'One', depth: 0, paragraphs: [makeParagraph('text', 'First sentence. Second sentence.')] };

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  vi.useRealTimers();
  host.remove();
});

function render(onTap: (p: unknown) => void, bookId = 'b1') {
  act(() =>
    root.render(createElement(ReadingView, { bookId, chapter, c: 0, pos: null, filters: DEFAULT_FILTERS, forced: false, playing: false, onTap })),
  );
}

describe('ReadingView', () => {
  it('seeks to a clicked sentence after the double-click window', () => {
    const onTap = vi.fn();
    render(onTap);
    const s = host.querySelector('[data-k="0-1"]')!;
    act(() => void s.dispatchEvent(new PointerEvent('click', { bubbles: true, pointerType: 'mouse', detail: 1 })));
    act(() => void vi.advanceTimersByTime(300));
    expect(onTap).toHaveBeenCalledWith({ c: 0, p: 0, s: 1 });
  });

  it('does not seek after the reader has closed', () => {
    const onTap = vi.fn();
    render(onTap);
    const s = host.querySelector('[data-k="0-1"]')!;
    act(() => void s.dispatchEvent(new PointerEvent('click', { bubbles: true, pointerType: 'mouse', detail: 1 })));
    act(() => root.unmount());
    vi.advanceTimersByTime(300);
    expect(onTap).not.toHaveBeenCalled();
  });

  it("lets go of the book's file when the reader closes", () => {
    render(() => undefined, 'book-7');
    expect(images.releaseBook).not.toHaveBeenCalled();
    act(() => root.unmount());
    expect(images.releaseBook).toHaveBeenCalledWith('book-7');
  });
});
