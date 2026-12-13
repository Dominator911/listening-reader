// Word definitions from the free dictionaryapi.dev service. Only the single word is sent.

export interface Definition {
  word: string;
  phonetic?: string;
  /** Pronunciation recording, when the dictionary has one. */
  audio?: string;
  meanings: { partOfSpeech: string; definitions: string[] }[];
}

const API = 'https://api.dictionaryapi.dev/api/v2/entries/en/';
const MAX_DEFS = 3;
const cache = new Map<string, Definition | null>();

/** The dictionary form of a tapped word: lowercase, no surrounding punctuation. */
export function cleanWord(raw: string): string | undefined {
  const w = raw
    .trim()
    .replace(/[’‘]/g, "'")
    .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')
    .toLowerCase();
  return /^\p{L}[\p{L}'-]*$/u.test(w) ? w : undefined;
}

/** The word itself, then likely base forms (cats → cat, running → run, studies → study). */
export function candidates(word: string): string[] {
  const out = [word];
  const add = (w: string) => w.length >= 2 && !out.includes(w) && out.push(w);
  const undouble = (w: string) => (/([bdgklmnprt])\1$/.test(w) ? w.slice(0, -1) : w);
  if (word.endsWith('ies')) add(word.slice(0, -3) + 'y');
  if (word.endsWith('es')) add(word.slice(0, -2));
  if (word.endsWith('s') && !word.endsWith('ss')) add(word.slice(0, -1));
  if (word.endsWith('ied')) add(word.slice(0, -3) + 'y');
  if (word.endsWith('ed')) {
    add(word.slice(0, -1));
    add(undouble(word.slice(0, -2)));
  }
  if (word.endsWith('ing')) {
    const stem = word.slice(0, -3);
    add(undouble(stem));
    add(stem + 'e');
  }
  if (word.endsWith('ily')) add(word.slice(0, -3) + 'y');
  if (word.endsWith('ly')) add(word.slice(0, -2));
  if (word.endsWith('ier')) add(word.slice(0, -3) + 'y');
  if (word.endsWith('iest')) add(word.slice(0, -4) + 'y');
  if (word.endsWith('er')) add(undouble(word.slice(0, -2)));
  if (word.endsWith('est')) add(undouble(word.slice(0, -3)));
  if (word.endsWith("'s")) add(word.slice(0, -2));
  return out;
}

interface ApiEntry {
  word: string;
  phonetic?: string;
  phonetics?: { text?: string; audio?: string }[];
  meanings?: { partOfSpeech: string; definitions: { definition: string }[] }[];
}

function toDefinition(entries: ApiEntry[]): Definition | null {
  if (!entries.length) return null;
  const phonetics = entries.flatMap((e) => e.phonetics ?? []);
  const withAudio = phonetics.find((p) => p.audio && p.text);
  const meanings = new Map<string, string[]>();
  for (const m of entries.flatMap((e) => e.meanings ?? [])) {
    const list = meanings.get(m.partOfSpeech) ?? [];
    for (const d of m.definitions) if (list.length < MAX_DEFS) list.push(d.definition);
    meanings.set(m.partOfSpeech, list);
  }
  if (!meanings.size) return null;
  return {
    word: entries[0].word,
    phonetic: withAudio?.text ?? entries[0].phonetic ?? phonetics.find((p) => p.text)?.text,
    audio: withAudio?.audio || phonetics.find((p) => p.audio)?.audio || undefined,
    meanings: [...meanings].map(([partOfSpeech, definitions]) => ({ partOfSpeech, definitions })),
  };
}

/**
 * Look a word up, trying base forms if the exact word isn't listed. Resolves null when the
 * dictionary doesn't know it; rejects when the dictionary can't be reached.
 */
export async function lookup(word: string, fetcher: typeof fetch = fetch): Promise<Definition | null> {
  if (cache.has(word)) return cache.get(word)!;
  let result: Definition | null = null;
  for (const w of candidates(word)) {
    const res = await fetcher(API + encodeURIComponent(w));
    if (res.status === 404) continue;
    if (!res.ok) throw new Error(`Dictionary error ${res.status}`);
    result = toDefinition((await res.json()) as ApiEntry[]);
    if (result) break;
  }
  cache.set(word, result);
  return result;
}
