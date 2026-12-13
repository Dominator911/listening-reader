// Chapter detection.
//   EPUB: table of contents (nav/NCX) → spine order.
//   PDF:  outline/bookmarks → headings ("Chapter 3", large type) → even ~15-minute sections.
// Also classifies front matter, notes and index so they can be skipped by default.

import type { Block, ParsedBook, ParsedEpub, ParsedPdf, ParsedText, SpineDoc, TocEntry } from '../parse/types';
import { cleanScannedEpub } from './epubClean';
import { cleanPdf, type PdfPara } from './pdfClean';
import { splitSentences } from './sentences';
import type { BookContent, Chapter, ChapterSource, Paragraph, SkipReason } from './types';
import { CONTENT_VERSION, wordCount } from './types';

/** Average chapter length (words) we aim for when choosing TOC depth: ~12 min at 1x. */
export const TARGET_CHAPTER_WORDS = 2000;
/** Fallback section length: ~15 minutes at 1x (≈170 words/min). */
export const SECTION_WORDS = 2550;

const FRONT_TYPES = new Set(['cover', 'titlepage', 'halftitlepage', 'copyright-page', 'toc', 'imprint', 'loi', 'lot', 'imprimatur']);
const NOTE_TYPES = new Set(['endnotes', 'footnotes', 'rearnotes']);
const FRONT_TITLE =
  /^(cover|title( page)?|half[- ]title|copyright( page)?|contents|table of contents|imprint|also by .{1,60}|by the same author|other (books|titles) by .{1,60}|praise for .{1,80}|about the publisher)$/i;
const COPYRIGHT = /all rights reserved|\bisbn\b|library of congress|first published|cataloging[- ]in[- ]publication/i;
const CHAPTER_RE =
  /^(chapter|part|book|section|letter|canto|volume)\b\.?\s*([0-9]+|[ivxlcdm]+\b|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|the\b)?|^(prologue|epilogue|introduction|preface|foreword|afterword|conclusion|appendix|interlude|postscript)\b/i;

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function makeParagraph(kind: Paragraph['kind'], text: string, skip?: SkipReason, extra: Partial<Paragraph> = {}): Paragraph {
  let sentences: string[];
  if (kind === 'table') sentences = [describeTable(extra as { rows?: number; cols?: number }, text)];
  else if (kind === 'image') sentences = text ? [`Image: ${text.replace(/[.\s]+$/, '')}.`] : extra.img?.kind === 'pdf' ? ['Figure.'] : [];
  else sentences = splitSentences(text);
  const p: Paragraph = { kind, text, sentences, ...extra };
  if (skip) p.skip = skip;
  return p;
}

function describeTable(t: { rows?: number; cols?: number }, text: string): string {
  if (t.rows && t.cols) return `Table with ${t.rows} rows and ${t.cols} columns, not read aloud.`;
  return text.length < 80 ? `Table: ${text}.` : 'Table, not read aloud.';
}

/** Merge chapters that are only a heading (e.g. "Part One") into the chapter that follows. */
export function mergeTinyChapters(chapters: Chapter[]): Chapter[] {
  const out: Chapter[] = [];
  for (let i = 0; i < chapters.length; i++) {
    const c = chapters[i];
    const next = chapters[i + 1];
    const headingOnly = c.paragraphs.every((p) => p.kind === 'heading' || !p.sentences.length);
    const skipped = c.paragraphs.some((p) => p.skip === 'front' || p.skip === 'index');
    const nextSkipped = !!next && next.paragraphs.length > 0 && next.paragraphs.every((p) => p.skip);
    if (next && headingOnly && !skipped && !nextSkipped && c.paragraphs.length) {
      chapters[i + 1] = {
        ...next,
        title:
          !c.paragraphs.some((p) => p.kind === 'heading') || norm(c.title) === norm(next.title)
            ? next.title
            : `${c.title}: ${next.title}`,
        depth: Math.min(c.depth, next.depth),
        paragraphs: [...c.paragraphs, ...next.paragraphs],
      };
      continue;
    }
    if (c.paragraphs.length) out.push(c);
  }
  return out.map((c, i) => ({ ...c, id: `c${i}` }));
}

interface Start {
  idx: number;
  title: string;
  depth: number;
}

/** Sort, de-duplicate, and pick the deepest TOC level that still gives chapters of a useful length. */
export function chooseStarts(starts: Start[], wordsAt: number[]): Start[] {
  const sorted = starts
    .map((s, order) => ({ ...s, order }))
    .sort((a, b) => a.idx - b.idx || a.depth - b.depth || a.order - b.order)
    .filter((s, i, arr) => i === 0 || s.idx !== arr[i - 1].idx);
  if (!sorted.length) return [];
  const total = wordsAt[wordsAt.length - 1];
  const depths = [...new Set(sorted.map((s) => s.depth))].sort((a, b) => a - b);
  let best = depths[0];
  for (const d of depths) {
    const chosen = sorted.filter((s) => s.depth <= d);
    const covered = total - wordsAt[chosen[0].idx];
    // Heading-only entries ("Part One" pages) get merged later, so they don't count as chapters.
    const real = chosen.filter((s, i) => (wordsAt[chosen[i + 1]?.idx ?? wordsAt.length - 1] ?? total) - wordsAt[s.idx] >= 50).length;
    if (real && covered / real >= TARGET_CHAPTER_WORDS) best = d;
  }
  return sorted.filter((s) => s.depth <= best).map(({ order: _o, ...s }) => (void _o, s));
}

/** Cumulative word counts: wordsAt[i] = words in paragraphs [0, i). */
function cumulativeWords(paras: Paragraph[]): number[] {
  const out = [0];
  for (const p of paras) out.push(out[out.length - 1] + wordCount(p.text));
  return out;
}

function sliceChapters(paras: Paragraph[], starts: Start[], leading: (from: number, to: number) => Chapter[]): Chapter[] {
  const chapters: Chapter[] = [];
  if (starts.length && starts[0].idx > 0) chapters.push(...leading(0, starts[0].idx));
  starts.forEach((s, i) => {
    const end = starts[i + 1]?.idx ?? paras.length;
    chapters.push({ id: '', title: s.title, depth: s.depth, paragraphs: paras.slice(s.idx, end) });
  });
  return chapters;
}

// ───────────────────────────── EPUB ─────────────────────────────

function firstHeading(blocks: Block[]): string | undefined {
  return blocks.find((b) => b.type === 'heading' && b.text)?.text;
}

/**
 * The <title> of a content file, unless it is a converter's placeholder. Calibre, for example,
 * titles every split file "index", which must not make the whole book look like an Index.
 */
export function meaningfulDocTitle(t?: string): string | undefined {
  const s = t?.trim();
  if (!s) return undefined;
  if (/^(index|text|content|untitled|unknown|cover\d+|part\d+|section\d+|chapter\d+|page\d+|\d+)$/i.test(s)) return undefined;
  if (/\.x?html?$|_split_\d+/i.test(s)) return undefined;
  return s;
}

export function classifyEpubDoc(doc: SpineDoc, landmarkTypes: string[], tocTitles: Set<string>): SkipReason | undefined {
  const types = new Set([...doc.semantics, ...landmarkTypes.flatMap((t) => t.split(/\s+/))]);
  const title = firstHeading(doc.blocks) ?? meaningfulDocTitle(doc.title) ?? '';
  const text = doc.blocks.map((b) => b.text).join(' ');
  const w = wordCount(text);
  if (types.has('index') || /^index$/i.test(title.trim())) return 'index';
  const textBlocks = doc.blocks.filter((b) => b.type === 'text' || b.type === 'footnote');
  const noteShare = textBlocks.length ? textBlocks.filter((b) => b.type === 'footnote').length / textBlocks.length : 0;
  if ([...types].some((t) => NOTE_TYPES.has(t)) || /^(end)?notes$/i.test(title.trim()) || (textBlocks.length >= 3 && noteShare >= 0.6)) {
    return 'footnote';
  }
  if ([...types].some((t) => FRONT_TYPES.has(t)) || FRONT_TITLE.test(title.trim())) return 'front';
  if (w < 600 && COPYRIGHT.test(text)) return 'front';
  const nonEmpty = doc.blocks.filter((b) => b.text);
  if (nonEmpty.length >= 5 && nonEmpty.filter((b) => tocTitles.has(norm(b.text))).length / nonEmpty.length >= 0.6) return 'front';
  return undefined;
}

function blockToParagraph(b: Block, docSkip?: SkipReason): Paragraph {
  const skip: SkipReason | undefined = b.type === 'footnote' ? 'footnote' : docSkip;
  switch (b.type) {
    case 'heading':
      return makeParagraph('heading', b.text, skip, { level: b.level });
    case 'table':
      return makeParagraph('table', b.text, skip, { rows: b.rows, cols: b.cols } as Partial<Paragraph>);
    case 'image':
      return makeParagraph('image', b.text, skip, b.src ? { img: { kind: 'epub', href: b.src } } : {});
    default:
      return makeParagraph('text', b.text, skip);
  }
}

const squash = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^\p{L}\p{N}]+/gu, '');
const LABEL = /^\s*(ch(apter)?|part|book|section)\.?\s*([0-9]+|[ivxlcdm]+\b|one|two|three|four|five|six|seven|eight|nine|ten)?\s*[:.\-–—]*\s*/i;

/** "Ch. 03: The Power Of Parasites" → "thepowerofparasites". */
export function titleCore(t: string): string {
  return squash(t.replace(LABEL, ''));
}

/** Same for a line of text, also dropping scan page markers: "Chapter 2::: THE•ENIGMA::: 23" → "theenigma". */
function lineCore(t: string): string {
  const s = t
    .replace(/:{2,}/g, ' ')
    .replace(/\s+(\d{1,4}|[ivxlc]{1,6})\s*$/i, '')
    .replace(LABEL, '');
  return squash(s);
}

/**
 * Locate TOC entries by their titles, in order. Each match must come a minimum distance after
 * the previous one, so a contents page listing every title can't swallow the chapters.
 */
export function matchTitles(toc: TocEntry[], paras: Paragraph[]): Start[] {
  const n = paras.length;
  const cores = paras.map((p) => ((p.kind === 'heading' || p.kind === 'text') && wordCount(p.text) <= 12 ? lineCore(p.text) : ''));
  // Contents-page lines sit 1–2 paragraphs apart; real chapters are further apart than this.
  const minGap = Math.max(3, Math.min(8, (0.3 * n) / Math.max(1, toc.length)));

  // Candidate positions for every entry.
  const cands: number[][] = toc.map((t) => {
    const core = titleCore(t.title);
    if (core.length < 3) return [];
    const hits: number[] = [];
    for (let i = 0; i < n && hits.length < 40; i++) {
      const c = cores[i];
      if (c && (c === core || (c.length >= 6 && (core.includes(c) || c.includes(core))))) hits.push(i);
    }
    return hits;
  });

  // Longest chain of matches in TOC order, each at least minGap after the previous one
  // (so a contents page or a trailing outline that lists every title can't take over).
  type Node = { k: number; pos: number; score: number; prev: Node | null };
  const nodes: Node[] = [];
  let best: Node | null = null;
  for (let k = 0; k < cands.length; k++) {
    for (const pos of cands[k]) {
      let prev: Node | null = null;
      for (const nd of nodes) {
        if (nd.k < k && nd.pos <= pos - minGap && (!prev || nd.score > prev.score || (nd.score === prev.score && nd.pos > prev.pos))) prev = nd;
      }
      const node: Node = { k, pos, score: (prev?.score ?? 0) + 1, prev };
      nodes.push(node);
      if (!best || node.score > best.score) best = node;
    }
  }
  const out: Start[] = [];
  for (let nd: Node | null = best; nd; nd = nd.prev) out.unshift({ idx: nd.pos, title: toc[nd.k].title, depth: toc[nd.k].depth });
  return out;
}

export function epubChapters(book: ParsedEpub): BookContent {
  const warnings: string[] = [];
  const cleaned = cleanScannedEpub(book.spine);
  const spine = cleaned.spine;
  if (cleaned.scanLike) {
    warnings.push(
      `This EPUB looks like it was made from a scanned book: ${cleaned.removed} page headers and page numbers were removed and ` +
        `${cleaned.joined} sentences split by page breaks were rejoined. Scanning mistakes in the words themselves can remain.`,
    );
  }
  const tocTitles = new Set(book.toc.map((t) => norm(t.title)));
  const landmarksByHref = new Map<string, string[]>();
  for (const l of book.landmarks) landmarksByHref.set(l.href, [...(landmarksByHref.get(l.href) ?? []), l.type]);

  const paras: Paragraph[] = [];
  const paraDoc: number[] = [];
  const docStart = new Map<string, number>();
  const anchorAt = new Map<string, number>();
  const docSkips: (SkipReason | undefined)[] = [];

  spine.forEach((doc, d) => {
    const skip = classifyEpubDoc(doc, landmarksByHref.get(doc.href) ?? [], tocTitles);
    docSkips.push(skip);
    if (!docStart.has(doc.href)) docStart.set(doc.href, paras.length);
    for (const b of doc.blocks) {
      for (const a of b.anchors ?? []) {
        const key = `${doc.href}#${a}`;
        if (!anchorAt.has(key)) anchorAt.set(key, paras.length);
      }
      paras.push(blockToParagraph(b, skip));
      paraDoc.push(d);
    }
  });
  const wordsAt = cumulativeWords(paras);

  const docTitle = (d: number, n: number) => {
    const doc = spine[d];
    const h = firstHeading(doc.blocks);
    if (h) return h;
    const t = meaningfulDocTitle(doc.title);
    if (t && norm(t) !== norm(book.meta.title)) return t;
    const skip = docSkips[d];
    if (skip === 'front') return doc.semantics.includes('copyright-page') ? 'Copyright' : doc.semantics.includes('cover') ? 'Cover' : 'Front matter';
    return `Section ${n}`;
  };
  const byDoc = (from: number, to: number): Chapter[] => {
    const out: Chapter[] = [];
    for (let i = from; i < to; ) {
      const d = paraDoc[i];
      let j = i;
      while (j < to && paraDoc[j] === d) j++;
      out.push({ id: '', title: docTitle(d, out.length + 1), depth: 0, paragraphs: paras.slice(i, j) });
      i = j;
    }
    return out;
  };

  // Resolve TOC entries to paragraph indexes: exact anchor, then the same id in any file
  // (converters sometimes split files after building the TOC), then the start of the file.
  const anchorById = new Map<string, number>();
  for (const [key, idx] of anchorAt) {
    const id = key.slice(key.indexOf('#') + 1);
    if (!anchorById.has(id)) anchorById.set(id, idx);
  }
  let broken = 0;
  const resolve = (t: TocEntry): number | undefined => {
    if (!t.href) return undefined;
    let idx = t.fragment ? (anchorAt.get(`${t.href}#${t.fragment}`) ?? anchorById.get(t.fragment)) : undefined;
    if (t.fragment && idx === undefined) broken++;
    idx ??= docStart.get(t.href);
    return idx !== undefined && idx < paras.length ? idx : undefined;
  };
  const tocStarts: Start[] = [];
  for (const t of book.toc) {
    const idx = resolve(t);
    if (idx !== undefined) tocStarts.push({ idx, title: t.title, depth: t.depth });
  }
  let starts = chooseStarts(tocStarts, wordsAt);
  // Most links point nowhere (e.g. a book converted from a scanned PDF whose TOC still uses
  // page numbers): find each chapter by its title in the text instead.
  if (book.toc.length >= 3 && broken >= book.toc.length / 2) {
    const byTitle = chooseStarts(matchTitles(book.toc, paras), wordsAt);
    if (byTitle.length >= 2) {
      starts = byTitle;
      warnings.push('The table of contents links were broken; chapters were found by matching their titles in the text.');
    }
  }
  const total = wordsAt[wordsAt.length - 1] || 1;
  const usable = starts.length >= 2 && wordsAt[starts[0].idx] / total < 0.5;

  let chapters: Chapter[];
  let source: ChapterSource;
  if (usable) {
    chapters = starts[0].idx > 0 ? byDoc(0, starts[0].idx) : [];
    starts.forEach((s, i) => {
      const end = starts[i + 1]?.idx ?? paras.length;
      // Documents inside a TOC range that classify differently (e.g. an untitled Notes or Index
      // file after the last chapter) become chapters of their own so they can be skipped.
      let segStart = s.idx;
      let title = s.title;
      for (let k = s.idx + 1; k <= end; k++) {
        const boundary = k === end || (paraDoc[k] !== paraDoc[k - 1] && docSkips[paraDoc[k]] !== docSkips[paraDoc[segStart]]);
        if (!boundary) continue;
        chapters.push({ id: '', title, depth: s.depth, paragraphs: paras.slice(segStart, k) });
        if (k < end) {
          segStart = k;
          title = docTitle(paraDoc[k], chapters.length + 1);
        }
      }
    });
    source = 'toc';
  } else {
    if (book.toc.length) warnings.push('The table of contents did not match the text well; chapters follow the reading order instead.');
    // One chapter per document, folding heading-less continuation files into the previous chapter.
    chapters = [];
    for (const c of byDoc(0, paras.length)) {
      const prev = chapters[chapters.length - 1];
      const hasHeading = c.paragraphs.some((p) => p.kind === 'heading');
      const skip = c.paragraphs[0]?.skip;
      const prevSkip = prev?.paragraphs[0]?.skip;
      if (prev && !hasHeading && !skip && !prevSkip && /^Section \d+$/.test(c.title)) prev.paragraphs.push(...c.paragraphs);
      else chapters.push(c);
    }
    source = 'spine';
  }
  return { chapters: mergeTinyChapters(chapters), chapterSource: source, warnings };
}

// ───────────────────────────── PDF ─────────────────────────────

function pdfParagraph(p: PdfPara): Paragraph {
  if (p.kind === 'table') return makeParagraph('table', p.text, p.skip, { rows: p.rows, cols: p.cols } as Partial<Paragraph>);
  if (p.kind === 'figure') return makeParagraph('image', '', p.skip, { img: { kind: 'pdf', page: p.page, box: p.box! } });
  return makeParagraph(p.kind, p.text, p.skip);
}

export function evenSections(paras: Paragraph[], from = 0, sectionWords = SECTION_WORDS): Chapter[] {
  const out: Chapter[] = [];
  let cur: Paragraph[] = [];
  let w = 0;
  for (let i = from; i < paras.length; i++) {
    cur.push(paras[i]);
    w += wordCount(paras[i].text);
    // Prefer to break before a heading once we are reasonably close to the target.
    const nextIsHeading = paras[i + 1]?.kind === 'heading';
    if (w >= sectionWords || (nextIsHeading && w >= sectionWords * 0.6)) {
      out.push({ id: '', title: `Section ${out.length + 1}`, depth: 0, paragraphs: cur });
      cur = [];
      w = 0;
    }
  }
  if (cur.length) {
    // Fold a short tail into the previous section.
    if (out.length && w < sectionWords * 0.25) out[out.length - 1].paragraphs.push(...cur);
    else out.push({ id: '', title: `Section ${out.length + 1}`, depth: 0, paragraphs: cur });
  }
  return out;
}

export function headingStarts(pp: PdfPara[], wordsAt: number[]): { starts: Start[]; via: 'pattern' | 'size' } | undefined {
  const isCandidate = (p: PdfPara) => !p.skip && p.kind !== 'table' && wordCount(p.text) <= 15;
  const withSubtitle = (i: number, maxWords = 3): Start => {
    const p = pp[i];
    const next = pp[i + 1];
    let title = p.text;
    // "CHAPTER 3" followed by its name in large type on the same page.
    if (next && next.kind === 'heading' && next.page === p.page && wordCount(next.text) <= 12 && !CHAPTER_RE.test(next.text) && wordCount(p.text) <= maxWords) {
      title = `${p.text}: ${next.text}`;
    }
    return { idx: i, title, depth: 0 };
  };

  // 1. Explicit patterns ("Chapter 3", "Part II", "Epilogue") set as a heading or at the top of a page.
  const pattern: Start[] = [];
  pp.forEach((p, i) => {
    if (isCandidate(p) && CHAPTER_RE.test(p.text) && (p.kind === 'heading' || p.pageTop)) pattern.push(withSubtitle(i));
  });
  if (pattern.length >= 3) return { starts: pattern, via: 'pattern' };

  // 2. Font size: the threshold that yields the most chapters while keeping them a useful length.
  const heads = pp.map((p, i) => ({ p, i })).filter(({ p }) => isCandidate(p) && p.kind === 'heading');
  const sizes = [...new Set(heads.map(({ p }) => Math.round(p.fontSize * 2) / 2))].sort((a, b) => b - a);
  const total = wordsAt[wordsAt.length - 1];
  let best: Start[] | undefined;
  for (const s of sizes) {
    const idxs = heads.filter(({ p }) => p.fontSize >= s - 0.25).map(({ i }) => i);
    // Consecutive heading paragraphs belong to one title.
    const starts: Start[] = [];
    for (const i of idxs) {
      const prev = starts[starts.length - 1];
      // A heading directly after a start is its subtitle, not a new chapter.
      if (prev && i === prev.idx + 1) continue;
      starts.push(withSubtitle(i, 6));
    }
    if (starts.length < 3) continue;
    const avg = (total - wordsAt[starts[0].idx]) / starts.length;
    if (avg >= 1200 && (!best || starts.length > best.length)) best = starts;
  }
  return best ? { starts: best, via: 'size' } : undefined;
}

function outlineStarts(outline: TocEntry[], pp: PdfPara[], wordsAt: number[]): Start[] {
  const raw: Start[] = [];
  for (const e of outline) {
    if (e.pageIndex === undefined) continue;
    const onPage = pp.map((p, i) => ({ p, i })).filter(({ p }) => p.page === e.pageIndex && p.skip !== 'footnote');
    const key = norm(e.title).slice(0, 24);
    let idx = key ? onPage.find(({ p }) => norm(p.text).startsWith(key) || key.startsWith(norm(p.text).slice(0, 24)) && norm(p.text).length > 3)?.i : undefined;
    if (idx === undefined && e.top !== undefined) idx = onPage.find(({ p }) => p.y <= e.top! + 2)?.i;
    if (idx === undefined) idx = onPage[0]?.i ?? pp.findIndex((p) => p.page > e.pageIndex!);
    if (idx !== undefined && idx >= 0) raw.push({ idx, title: e.title, depth: e.depth });
  }
  return chooseStarts(raw, wordsAt);
}

export function pdfChapters(book: ParsedPdf): BookContent {
  const warnings: string[] = [];
  if (book.textLayer === 'scanned' || book.textLayer === 'garbled') {
    return { chapters: [], chapterSource: 'sections', warnings: [...book.warnings] };
  }
  const clean = cleanPdf(book);
  const pp = clean.paras;
  const paras = pp.map(pdfParagraph);
  const wordsAt = cumulativeWords(paras);
  const leading = (from: number, to: number): Chapter[] => [{ id: '', title: 'Opening pages', depth: 0, paragraphs: paras.slice(from, to) }];

  let chapters: Chapter[] | undefined;
  let source: ChapterSource = 'sections';

  if (book.outline.length) {
    const starts = outlineStarts(book.outline, pp, wordsAt);
    const total = wordsAt[wordsAt.length - 1] || 1;
    if (starts.length >= 2 && wordsAt[starts[0].idx] / total < 0.5) {
      chapters = sliceChapters(paras, starts, leading);
      source = 'outline';
    } else warnings.push('The PDF bookmarks did not match the text well; detecting chapters from headings instead.');
  }
  if (!chapters) {
    const h = headingStarts(pp, wordsAt);
    if (h) {
      chapters = sliceChapters(paras, h.starts, leading);
      source = 'headings';
    }
  }
  if (!chapters) {
    const firstBody = paras.findIndex((p) => !p.skip);
    const lead = firstBody > 0 ? leading(0, firstBody) : [];
    chapters = [...lead, ...evenSections(paras, Math.max(0, firstBody))];
    source = 'sections';
    warnings.push('No chapters found; the book is split into sections of about 15 minutes each (at 1x).');
  }
  return { chapters: mergeTinyChapters(chapters), chapterSource: source, warnings };
}

/**
 * Chapters titled Notes / Index / Contents are skipped by default even when the file structure
 * didn't reveal it (e.g. they share a file with body chapters). Tapping one still plays it.
 */
export function skipByTitle(chapters: Chapter[]): Chapter[] {
  return chapters.map((ch) => {
    const t = ch.title.trim().replace(/\s+/g, ' ');
    const reason: SkipReason | undefined = /^i ?ndex$/i.test(t)
      ? 'index'
      : /^(end ?)?notes$/i.test(t)
        ? 'footnote'
        : /^(table of )?contents$/i.test(t)
          ? 'front'
          : undefined;
    if (!reason) return ch;
    return { ...ch, paragraphs: ch.paragraphs.map((p) => (p.skip ? p : { ...p, skip: reason })) };
  });
}

// ───────────────────────────── Plain text ─────────────────────────────

export function textChapters(book: ParsedText): BookContent {
  const paras = book.blocks.map((b) => makeParagraph(b.type === 'heading' ? 'heading' : 'text', b.text, undefined, b.level ? { level: b.level } : {}));
  if (!paras.length) return { chapters: [], chapterSource: 'sections', warnings: [] };
  const wordsAt = cumulativeWords(paras);
  const total = wordsAt[wordsAt.length - 1];
  const headings = paras.map((p, i) => ({ p, i })).filter(({ p }) => p.kind === 'heading');
  const leading = (from: number, to: number): Chapter[] => [{ id: '', title: 'Opening', depth: 0, paragraphs: paras.slice(from, to) }];

  // Use headings as chapters when there are enough of them (shallowest level that gives ≥2).
  const levels = [...new Set(headings.map(({ p }) => p.level ?? 2))].sort((a, b) => a - b);
  for (const lvl of levels) {
    const starts = headings.filter(({ p }) => (p.level ?? 2) <= lvl).map(({ p, i }) => ({ idx: i, title: p.text, depth: 0 }));
    if (starts.length >= 2) return { chapters: mergeTinyChapters(sliceChapters(paras, starts, leading)), chapterSource: 'headings', warnings: [] };
  }
  // Short text: one chapter, named after the text.
  if (total <= SECTION_WORDS * 1.25) return { chapters: [{ id: 'c0', title: book.meta.title, depth: 0, paragraphs: paras }], chapterSource: 'sections', warnings: [] };
  const chapters = evenSections(paras).map((c, i) => ({ ...c, id: `c${i}` }));
  return { chapters, chapterSource: 'sections', warnings: ['No chapters found; the text is split into sections of about 15 minutes each (at 1x).'] };
}

export function buildContent(book: ParsedBook): BookContent {
  const content = book.format === 'epub' ? epubChapters(book) : book.format === 'pdf' ? pdfChapters(book) : textChapters(book);
  return { ...content, chapters: skipByTitle(content.chapters), version: CONTENT_VERSION };
}
