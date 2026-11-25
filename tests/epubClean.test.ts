// EPUBs converted from scanned books (OCR → EPUB, e.g. via Calibre): placeholder "index" file
// titles, a TOC whose links point at old page numbers, and page furniture in the text.
import { describe, expect, it } from 'vitest';
import { buildContent, matchTitles, meaningfulDocTitle, skipByTitle, titleCore, makeParagraph } from '../src/core/chapters';
import { cleanScannedEpub, looksScanned } from '../src/core/epubClean';
import { DEFAULT_FILTERS, chapterAudible, type Chapter } from '../src/core/types';
import type { Block, ParsedEpub, SpineDoc, TocEntry } from '../src/parse/types';

const t = (text: string, anchors?: string[]): Block => ({ type: 'text', text, ...(anchors ? { anchors } : {}) });
const doc = (href: string, blocks: Block[]): SpineDoc => ({ href, linear: true, semantics: [], blocks, noterefsRemoved: 0, title: 'index' });
const prose = (tag: string, n: number) => Array.from({ length: n }, (_, i) => t(`This is ${tag} sentence number ${i} of the body, ending properly.`));

/** A scanned-looking book: contents page, three chapters, running heads and page markers. */
function scannedBook(): ParsedEpub {
  const chapter = (head: string, tag: string, page: number): Block[] => {
    const out: Block[] = [t(head)];
    for (let p = 0; p < 6; p++) {
      out.push(...prose(`${tag}${p}`, 4));
      out.push(t('The Sample Book'), t(`::: ${page + p}:::`), t(head));
    }
    // A sentence split by a page break, with the header glued to its end.
    out.push(t(`The argument continues across the page and ${head}`), t(`::: ${page + 6}:::`), t('finally ends here.'));
    return out;
  };
  const spine = [
    doc('index_split_000.html', [
      t('CONTENTS'),
      t('Chapter 1::: THE FIRST IDEA::: 1'),
      t('Chapter 2::: THE SECOND IDEA::: 23'),
      t('Chapter 3::: THE THIRD IDEA::: 45'),
      ...chapter('THE FIRST IDEA', 'one', 1),
    ]),
    doc('index_split_001.html', [...chapter('THE SECOND IDEA', 'two', 23), ...chapter('THE THIRD IDEA', 'three', 45)]),
    doc('index_split_002.html', [t('NOTES'), t('1. A note.'), t('2. Another note.')]),
  ];
  const toc: TocEntry[] = [
    { title: 'Contents', href: 'index_split_000.html', fragment: '5', depth: 0 },
    { title: 'Ch. 01: The First Idea', href: 'index_split_000.html', fragment: '9', depth: 0 },
    { title: 'Ch. 02: The Second Idea', href: 'index_split_000.html', fragment: '29', depth: 0 },
    { title: 'Ch. 03: The Third Idea', href: 'index_split_000.html', fragment: '51', depth: 0 },
    { title: 'Notes', href: 'index_split_000.html', fragment: '70', depth: 0 },
  ];
  return { format: 'epub', meta: { title: 'The Sample Book' }, toc, tocSource: 'ncx', landmarks: [], spine, warnings: [] };
}

describe('placeholder file titles', () => {
  it('ignores converter placeholders like "index"', () => {
    for (const x of ['index', 'Index', 'text', 'index_split_003.html', 'part0004', '12', ' ']) expect(meaningfulDocTitle(x)).toBeUndefined();
    expect(meaningfulDocTitle('Notes')).toBe('Notes');
    expect(meaningfulDocTitle('The Index Card')).toBe('The Index Card');
  });

  it('does not skip a whole book whose files are all titled "index"', () => {
    const book = scannedBook();
    const c = buildContent(book);
    const audible = c.chapters.filter((ch) => chapterAudible(ch, DEFAULT_FILTERS));
    expect(audible.length).toBeGreaterThanOrEqual(3);
  });
});

describe('scan cleanup', () => {
  const book = scannedBook();
  const cleaned = cleanScannedEpub(book.spine);
  const texts = cleaned.spine.flatMap((d) => d.blocks.map((b) => b.text));

  it('recognises a scanned book, and leaves normal books alone', () => {
    expect(looksScanned(book.spine)).toBe(true);
    const normal = [doc('a.xhtml', prose('n', 80))];
    expect(cleanScannedEpub(normal).spine).toBe(normal);
  });

  it('removes page markers and repeated running heads', () => {
    expect(texts.some((x) => x.includes(':::'))).toBe(false);
    expect(texts.filter((x) => x === 'The Sample Book').length).toBeLessThanOrEqual(1);
    // Each chapter heading survives once, at the chapter start. (Contents lines lose the
    // header-like ending, "Chapter 2 THE SECOND IDEA" → "Chapter 2"; the contents page is skipped anyway.)
    expect(texts.filter((x) => x === 'THE SECOND IDEA')).toHaveLength(1);
    expect(texts).toContain('Chapter 2');
  });

  it('rejoins sentences split by a page break and strips glued headers', () => {
    expect(texts).toContain('The argument continues across the page and finally ends here.');
  });

  it('cleans stray page numbers, footnote numbers and broken hyphens', () => {
    const extra = [doc('x.html', [...prose('z', 60), t('A benevolent ruler.'), t('He was benevo-lent and well-known. 19 Then'), t('::; 63:::'), t('; 63 still going on.')])];
    for (let i = 0; i < 12; i++) extra[0].blocks.push(t('::: 5:::'));
    const out = cleanScannedEpub(extra).spine[0].blocks.map((b) => b.text);
    expect(out).toContain('He was benevolent and well-known. Then still going on.');
  });
});

describe('finding chapters by title when TOC links are broken', () => {
  it('normalises titles', () => {
    expect(titleCore('Ch. 03: The Power Of Parasites')).toBe('thepowerofparasites');
    expect(titleCore('Genetic Mutiny & Gender')).toBe(titleCore('GENETIC MUTINY AND GENDER'));
  });

  it('places chapters at their headings, not on the contents page', () => {
    const c = buildContent(scannedBook());
    expect(c.chapterSource).toBe('toc');
    const titles = c.chapters.map((ch) => ch.title);
    expect(titles).toEqual(expect.arrayContaining(['Ch. 01: The First Idea', 'Ch. 02: The Second Idea', 'Ch. 03: The Third Idea', 'Notes']));
    const ch2 = c.chapters.find((ch) => ch.title === 'Ch. 02: The Second Idea')!;
    expect(ch2.paragraphs[0].text).toBe('THE SECOND IDEA');
    expect(ch2.paragraphs.length).toBeGreaterThan(20);
    expect(c.warnings.join(' ')).toMatch(/scanned book/);
  });

  it('ignores a trailing outline that repeats every title', () => {
    const x8 = Array(8).fill('x');
    // Contents list at the start and an outline at the end both repeat every title back to back.
    const lines = ['Alpha', 'Beta', 'Gamma', 'Delta', ...x8, 'Alpha', ...x8, 'Beta', ...x8, 'Gamma', ...x8, 'Delta', ...x8, 'Outline', 'Alpha', 'Beta', 'Gamma', 'Delta'];
    const paras = lines.map((s) => makeParagraph('text', s === 'x' ? 'Some body text here.' : s));
    const toc: TocEntry[] = ['Alpha', 'Beta', 'Gamma', 'Delta'].map((title) => ({ title, depth: 0 }));
    expect(matchTitles(toc, paras).map((s) => [s.title, lines[s.idx], s.idx])).toEqual([
      ['Alpha', 'Alpha', 12],
      ['Beta', 'Beta', 21],
      ['Gamma', 'Gamma', 30],
      ['Delta', 'Delta', 39],
    ]);
  });
});

describe('skipByTitle', () => {
  it('skips Notes, Index and Contents chapters by default', () => {
    const ch = (title: string): Chapter => ({ id: '', title, depth: 0, paragraphs: [makeParagraph('text', 'Some words here.')] });
    const out = skipByTitle([ch('Notes'), ch('I NDEX'), ch('Contents'), ch('Notes on a Scandal')]);
    expect(out.map((c) => c.paragraphs[0].skip)).toEqual(['footnote', 'index', 'front', undefined]);
  });
});
