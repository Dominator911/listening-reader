import { describe, expect, it } from 'vitest';
import { candidates, cleanWord, lookup } from '../src/dictionary/lookup';

const entry = (word: string, defs: Record<string, string[]>, extra: object = {}) => [
  {
    word,
    phonetics: [{ text: '/kæt/', audio: '' }, { text: '/kat/', audio: 'https://example.org/cat.mp3' }],
    meanings: Object.entries(defs).map(([partOfSpeech, d]) => ({ partOfSpeech, definitions: d.map((definition) => ({ definition })) })),
    ...extra,
  },
];

function fakeFetch(known: Record<string, unknown>) {
  const calls: string[] = [];
  const fn = (async (url: string) => {
    const w = decodeURIComponent(String(url).split('/').pop()!);
    calls.push(w);
    if (w in known) return new Response(JSON.stringify(known[w]), { status: 200 });
    return new Response('{"title":"No Definitions Found"}', { status: 404 });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe('cleanWord', () => {
  it('strips quotes and punctuation and lowercases', () => expect(cleanWord('“Dog,”')).toBe('dog'));
  it('keeps apostrophes inside words', () => expect(cleanWord("don't")).toBe("don't"));
  it('keeps hyphenated words', () => expect(cleanWord('well-known.')).toBe('well-known'));
  it('rejects punctuation and numbers', () => {
    expect(cleanWord('—')).toBeUndefined();
    expect(cleanWord('1999')).toBeUndefined();
    expect(cleanWord('  ')).toBeUndefined();
  });
});

describe('candidates', () => {
  it('tries the word first, then simple stems', () => {
    expect(candidates('running')[0]).toBe('running');
    expect(candidates('running')).toContain('run');
    expect(candidates('cats')).toContain('cat');
    expect(candidates('studies')).toContain('study');
    expect(candidates('walked')).toContain('walk');
    expect(candidates('quickly')).toContain('quick');
  });
  it('does not repeat or produce tiny stems', () => {
    const c = candidates('is');
    expect(new Set(c).size).toBe(c.length);
    expect(c.every((w) => w.length >= 2)).toBe(true);
  });
});

describe('lookup', () => {
  it('falls back to a stem when the inflected form is unknown', async () => {
    const { fn } = fakeFetch({ cat: entry('cat', { noun: ['A small animal.'] }) });
    const d = await lookup('cats', fn);
    expect(d?.word).toBe('cat');
    expect(d?.meanings[0]).toEqual({ partOfSpeech: 'noun', definitions: ['A small animal.'] });
  });

  it('keeps at most three definitions per part of speech and picks a phonetic with audio', async () => {
    const { fn } = fakeFetch({ run: entry('run', { verb: ['a', 'b', 'c', 'd'], noun: ['e'] }) });
    const d = await lookup('run', fn);
    expect(d?.meanings.map((m) => m.definitions.length)).toEqual([3, 1]);
    expect(d?.phonetic).toBe('/kat/');
    expect(d?.audio).toBe('https://example.org/cat.mp3');
  });

  it('returns null when nothing is found', async () => {
    const { fn } = fakeFetch({});
    expect(await lookup('zzzq', fn)).toBeNull();
  });

  it('throws on a network failure so the card can say it is offline', async () => {
    const fn = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    await expect(lookup('offline', fn)).rejects.toThrow();
  });

  it('caches results', async () => {
    const { fn, calls } = fakeFetch({ tree: entry('tree', { noun: ['A plant.'] }) });
    await lookup('tree', fn);
    await lookup('tree', fn);
    expect(calls).toEqual(['tree']);
  });
});

describe('wordAround', async () => {
  const { wordAround } = await import('../src/dictionary/wordAt');
  it('finds the word containing an offset', () => {
    expect(wordAround('The quick brown fox.', 6)).toEqual({ word: 'quick', start: 4, end: 9 });
  });
  it('treats an offset just after a word as that word', () => {
    expect(wordAround('The quick brown fox.', 19)?.word).toBe('fox');
  });
  it('keeps contractions together', () => {
    expect(wordAround("She didn't go.", 6)?.word).toBe("didn't");
  });
  it('returns undefined on spaces between words and punctuation', () => {
    expect(wordAround('a  — b', 3)).toBeUndefined();
  });
});
