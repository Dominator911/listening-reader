import { describe, expect, it } from 'vitest';
import { buildContent } from '../src/core/chapters';
import { sniffFormat } from '../src/parse/index';
import { decodeText, parseText, titleFromText } from '../src/parse/text';

const para = (n: number) => Array.from({ length: n }, (_, i) => `Sentence number ${i} goes here.`).join(' ');

describe('plain text', () => {
  it('splits paragraphs on blank lines and joins wrapped lines', () => {
    const book = parseText('First line\nwraps here.\n\nSecond para-\ngraph.', 'T');
    expect(book.blocks.map((b) => b.text)).toEqual(['First line wraps here.', 'Second paragraph.']);
  });

  it('uses one paragraph per line when there are no blank lines', () => {
    expect(parseText('One.\nTwo.\nThree.').blocks).toHaveLength(3);
  });

  it('makes a short paste a single chapter named after its title', () => {
    const c = buildContent(parseText('Hello there. How are you?', 'Greeting'));
    expect(c.chapters).toHaveLength(1);
    expect(c.chapters[0].title).toBe('Greeting');
    expect(c.chapters[0].paragraphs[0].sentences).toEqual(['Hello there.', 'How are you?']);
  });

  it('detects chapter headings and markdown headings', () => {
    const txt = `Chapter 1\n\n${para(30)}\n\nChapter 2\n${para(30)}\n\n# Epilogue\n\n${para(30)}`;
    const c = buildContent(parseText(txt, 'Book'));
    expect(c.chapterSource).toBe('headings');
    expect(c.chapters.map((ch) => ch.title)).toEqual(['Chapter 1', 'Chapter 2', 'Epilogue']);
  });

  it('drops the Project Gutenberg header and licence', () => {
    const txt = `The Project Gutenberg eBook\n\n*** START OF THE PROJECT GUTENBERG EBOOK X ***\n\nReal text.\n\n*** END OF THE PROJECT GUTENBERG EBOOK X ***\n\nLicence.`;
    expect(parseText(txt).blocks.map((b) => b.text)).toEqual(['Real text.']);
  });

  it('splits long text without headings into sections', () => {
    const txt = Array.from({ length: 60 }, () => para(20)).join('\n\n');
    expect(buildContent(parseText(txt)).chapters.length).toBeGreaterThan(1);
  });

  it('sniffs text files and decodes Windows-1252', () => {
    const enc = new TextEncoder().encode('Plain words.');
    expect(sniffFormat(enc, 'notes')).toBe('txt');
    expect(sniffFormat(new Uint8Array([0, 1, 2, 3]), 'x.bin')).toBeUndefined();
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBe('café');
  });

  it('titles pasted text from its first line', () => {
    expect(titleFromText('My Notes\nbody')).toBe('My Notes');
    expect(titleFromText('word '.repeat(40))).toBe('word word word word word word word word…');
  });
});
