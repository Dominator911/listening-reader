// Cleanup for EPUBs that were made from scanned books (OCR → PDF → EPUB conversions).
// Those carry the printed page furniture into the text: running headers repeated on every
// page, page-number markers like "::: 57:::", headers glued onto the end of sentences, and
// sentences split in two at every page break. Ordinary EPUBs are left untouched.

import type { Block, SpineDoc } from '../parse/types';

/** A paragraph that is only a page number / marker / stray punctuation. */
const PAGE_MARK = /^[\s:;|•·*\-–—_.,'"’‘`]*((page\s+)?(\d{1,4}|[ivxlc]{1,7}))?[\s:;|•·*\-–—_.,'"’‘`]*$/i;
/** Inline scan markers such as "::: 57:::" (sometimes misread as "::; 63:::"). */
const INLINE_MARK = /\s*:[:;]+\s*(\d{1,4}|[ivxlc]{1,7})?\s*[:;]*\s*/gi;
const SENTENCE_END = /[.!?:;"”’)\]…—]$/;

const words = (s: string) => (s.match(/\S+/g) ?? []).length;
const key = (s: string) => s.toLowerCase().replace(/[^\p{L}]+/gu, '');

export interface EpubCleanResult {
  spine: SpineDoc[];
  scanLike: boolean;
  removed: number;
  joined: number;
}

/** Does this book look like a scan conversion? */
export function looksScanned(spine: SpineDoc[]): boolean {
  const texts = spine.flatMap((d) => d.blocks.filter((b) => b.type === 'text').map((b) => b.text));
  if (texts.length < 50) return false;
  const markers = texts.filter((t) => /:{3}/.test(t) || (PAGE_MARK.test(t) && /\d/.test(t))).length;
  const counts = new Map<string, number>();
  for (const t of texts) if (words(t) <= 8 && /\p{L}{3}/u.test(t)) counts.set(key(t), (counts.get(key(t)) ?? 0) + 1);
  const maxRepeat = Math.max(0, ...counts.values());
  return markers >= 10 || maxRepeat >= 15;
}

export function cleanScannedEpub(spine: SpineDoc[]): EpubCleanResult {
  if (!looksScanned(spine)) return { spine, scanLike: false, removed: 0, joined: 0 };

  // Running headers: short lines that repeat many times. Keep the first one (often a real heading).
  const counts = new Map<string, number>();
  for (const d of spine)
    for (const b of d.blocks)
      if (b.type === 'text' && words(b.text) <= 8 && /\p{L}{3}/u.test(b.text)) counts.set(key(b.text), (counts.get(key(b.text)) ?? 0) + 1);
  const heads = new Set([...counts].filter(([, n]) => n >= 4).map(([k]) => k));
  // Uppercase headers that also get glued onto the end of paragraphs ("…throughout THE ENIGMA").
  const glued = new Set<string>();
  for (const d of spine)
    for (const b of d.blocks)
      if (b.type === 'text' && heads.has(key(b.text)) && words(b.text) >= 2 && b.text === b.text.toUpperCase()) glued.add(b.text.trim());

  let removed = 0;
  let joined = 0;
  // A repeated line is a page header when it recurs soon after its last appearance. The first
  // appearance after a long gap is kept: that is the real chapter heading (the same words may
  // appear much earlier on the contents page).
  const HEADER_SPAN = 100;
  const lastAt = new Map<string, number>();
  let pos = 0;
  const out = spine.map((doc) => {
    const blocks: Block[] = [];
    let carry: string[] = [];
    for (const b0 of doc.blocks) {
      if (b0.type !== 'text') {
        blocks.push(carry.length ? { ...b0, anchors: [...carry, ...(b0.anchors ?? [])] } : b0);
        carry = [];
        continue;
      }
      let text = b0.text.replace(INLINE_MARK, ' ').replace(/\s+/g, ' ').trim();
      for (const g of glued) if (text.length > g.length && text.endsWith(' ' + g)) text = text.slice(0, -g.length).trim();
      // A page number left at the start of a continued sentence: "; 63 still lingers…" → "still lingers…"
      text = text.replace(/^[;:,.]?\s*\d{1,4}\s+(?=\p{Ll})/u, '');
      // Footnote numbers after a sentence: "…that it fails. 19 Next" → "…that it fails. Next"
      text = text.replace(/([.!?"”’])\s+\d{1,3}(?=\s+[\p{Lu}"“]|\s*$)/gu, '$1');
      const k = key(text);
      const isHead = heads.has(k) && words(text) <= 8;
      const here = pos++;
      const recent = isHead && lastAt.has(k) && here - lastAt.get(k)! <= HEADER_SPAN;
      if (isHead) lastAt.set(k, here);
      if (!text || PAGE_MARK.test(text) || recent) {
        removed++;
        carry.push(...(b0.anchors ?? []));
        continue;
      }
      const anchors = [...carry, ...(b0.anchors ?? [])];
      carry = [];
      const prev = blocks[blocks.length - 1];
      // A sentence split by a page break: previous paragraph doesn't end a sentence, this one starts lowercase.
      if (prev && prev.type === 'text' && !SENTENCE_END.test(prev.text) && /^[\p{Ll}]/u.test(text) && !isHead) {
        prev.text = /[\p{L}]-$/u.test(prev.text) ? prev.text.slice(0, -1) + text : `${prev.text} ${text}`;
        if (anchors.length) prev.anchors = [...(prev.anchors ?? []), ...anchors];
        joined++;
        continue;
      }
      blocks.push({ ...b0, text, ...(anchors.length ? { anchors } : {}) });
    }
    return { ...doc, blocks };
  });

  // Words broken by a leftover line-end hyphen ("benevo-lent"): join them when the joined
  // word appears elsewhere in the book. Real compounds ("well-known") stay as they are.
  const vocab = new Set<string>();
  for (const d of out) for (const b of d.blocks) for (const w of b.text.match(/[\p{L}]+(?:'[\p{L}]+)?/gu) ?? []) vocab.add(w.toLowerCase());
  for (const d of out)
    for (const b of d.blocks)
      if (b.type === 'text')
        b.text = b.text.replace(/\b([\p{L}]{2,})-([\p{Ll}]{2,})\b/gu, (m, a: string, c: string) => (vocab.has((a + c).toLowerCase()) ? a + c : m));

  return { spine: out, scanLike: true, removed, joined };
}
