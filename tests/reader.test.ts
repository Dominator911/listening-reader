import 'fake-indexeddb/auto';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { makeParagraph } from '../src/core/chapters';
import { db, type BookRecord } from '../src/db';

// Rebuilding an older book can take a while on a phone; keep it running for the whole test.
vi.mock('../src/library/importBook', () => ({ reprocessBook: vi.fn(() => new Promise(() => undefined)) }));
const { Reader } = await import('../src/ui/Reader');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Reader', () => {
  it('can go back to the library while an older book is being updated', async () => {
    const book: BookRecord = {
      id: 'old',
      title: 'Old book',
      fileName: 'old.pdf',
      fileSize: 10,
      format: 'pdf',
      addedAt: 1,
      chapterCount: 1,
      warnings: [],
      rate: 1,
      progress: 0,
      chapterProgress: [0],
    };
    await db.books.put(book);
    // No version: imported before pictures were supported.
    await db.content.put({
      id: 'old',
      content: { chapterSource: 'toc', warnings: [], chapters: [{ id: 'c0', title: 'One', depth: 0, paragraphs: [makeParagraph('text', 'Hi.')] }] },
    });

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const onBack = vi.fn();
    await act(async () => root.render(createElement(Reader, { bookId: 'old', onBack })));
    await vi.waitFor(() => expect(host.textContent).toMatch(/Updating this book/));

    const back = [...host.querySelectorAll('button')].find((b) => /back/i.test(b.textContent + (b.getAttribute('aria-label') ?? '')));
    expect(back).toBeDefined();
    act(() => back!.click());
    expect(onBack).toHaveBeenCalled();
    act(() => root.unmount());
  });
});
