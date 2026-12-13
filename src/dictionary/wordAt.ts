// Finding the word under a finger or the mouse pointer.

export interface WordSpan {
  word: string;
  start: number;
  end: number;
}

let segmenter: Intl.Segmenter | undefined;

/** The word at a character offset, or the word ending right before it. */
export function wordAround(text: string, offset: number): WordSpan | undefined {
  segmenter ??= new Intl.Segmenter('en', { granularity: 'word' });
  let before: WordSpan | undefined;
  for (const s of segmenter.segment(text)) {
    const end = s.index + s.segment.length;
    if (!s.isWordLike) continue;
    const span = { word: s.segment, start: s.index, end };
    if (offset >= s.index && offset < end) return span;
    if (end === offset) before = span;
    if (s.index > offset) break;
  }
  return before;
}

type CaretDoc = Document & {
  caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
};

/** The word at a screen point inside the page's text, with its on-screen rectangle. */
export function wordAtPoint(x: number, y: number): { word: string; rect: DOMRect } | undefined {
  const doc = document as CaretDoc;
  let node: Node | undefined;
  let offset = 0;
  const pos = doc.caretPositionFromPoint?.(x, y);
  if (pos) {
    node = pos.offsetNode;
    offset = pos.offset;
  } else {
    const r = doc.caretRangeFromPoint?.(x, y);
    if (r) {
      node = r.startContainer;
      offset = r.startOffset;
    }
  }
  if (!node || node.nodeType !== Node.TEXT_NODE) return undefined;
  const span = wordAround(node.nodeValue ?? '', offset);
  if (!span) return undefined;
  const range = document.createRange();
  range.setStart(node, span.start);
  range.setEnd(node, span.end);
  const rect = range.getBoundingClientRect();
  // The caret API snaps to the nearest text even when the point is in empty space.
  if (x < rect.left - 4 || x > rect.right + 4 || y < rect.top - 4 || y > rect.bottom + 4) return undefined;
  return { word: span.word, rect };
}
