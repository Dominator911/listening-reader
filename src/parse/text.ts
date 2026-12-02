// Plain-text reader (.txt / .md files and pasted text). Paragraphs are separated by blank
// lines; short lines like "Chapter 3" or "# Title" become headings for chapter detection.

import type { Block, ParsedText } from './types';

/** Decode bytes as UTF-8, falling back to Windows-1252 for older files. Strips a BOM. */
export function decodeText(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes);
  }
  return text.replace(/^﻿/, '');
}

/** True when the first bytes look like text rather than a binary format. */
export function looksLikeText(head: Uint8Array): boolean {
  if (!head.length) return false;
  if ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff)) return true;
  let control = 0;
  for (const b of head) {
    if (b === 0) return false;
    if (b < 9 || (b > 13 && b < 32)) control++;
  }
  return control / head.length < 0.02;
}

const HEADING_RE =
  /^(chapter|part|book|section|letter|canto|volume)\b\.?\s*([0-9]+|[ivxlcdm]+\b|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|the\b)?|^(prologue|epilogue|introduction|preface|foreword|afterword|conclusion|appendix|interlude|postscript)\b/i;

const GUTENBERG_START = /^\*{3}\s*START OF (THE|THIS) PROJECT GUTENBERG/i;
const GUTENBERG_END = /^\*{3}\s*END OF (THE|THIS) PROJECT GUTENBERG/i;

/** Join hard-wrapped lines of one paragraph, repairing words split by a line-end hyphen. */
function joinLines(lines: string[]): string {
  let out = '';
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    if (!out) out = l;
    else if (/[a-z]-$/.test(out) && /^[a-z]/.test(l)) out = out.slice(0, -1) + l;
    else out += ' ' + l;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function toBlock(text: string): Block {
  const md = /^(#{1,6})\s+(.+?)\s*#*$/.exec(text);
  if (md) return { type: 'heading', level: md[1].length, text: md[2] };
  const words = text.split(/\s+/).length;
  if (words <= 12 && HEADING_RE.test(text) && !/[,;]$/.test(text)) return { type: 'heading', level: 2, text: text.replace(/[.:]$/, '') };
  return { type: 'text', text };
}

export function parseText(source: string, title = 'Untitled'): ParsedText {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const warnings: string[] = [];

  // Project Gutenberg files: keep only the book between the START and END markers.
  const start = lines.findIndex((l) => GUTENBERG_START.test(l.trim()));
  const end = lines.findIndex((l) => GUTENBERG_END.test(l.trim()));
  let body = lines;
  if (start >= 0) {
    body = lines.slice(start + 1, end > start ? end : undefined);
    warnings.push('Project Gutenberg header and licence were left out.');
  }

  // Blank lines separate paragraphs. Text without any blank lines uses one paragraph per line.
  const hasBlank = body.some((l, i) => !l.trim() && i > 0 && i < body.length - 1);
  const groups: string[][] = [];
  if (hasBlank) {
    let cur: string[] = [];
    for (const l of body) {
      if (l.trim()) cur.push(l);
      else if (cur.length) {
        groups.push(cur);
        cur = [];
      }
    }
    if (cur.length) groups.push(cur);
  } else {
    for (const l of body) if (l.trim()) groups.push([l]);
  }

  const blocks: Block[] = [];
  for (const g of groups) {
    // A heading line directly above its paragraph ("Chapter 1\nIt was...") is split off.
    const first = g[0].trim();
    if (g.length > 1 && toBlock(first).type === 'heading') {
      blocks.push(toBlock(first));
      g.shift();
    }
    const text = joinLines(g);
    if (text && !/^[\s*_=~-]+$/.test(text)) blocks.push(toBlock(text));
  }

  return { format: 'txt', meta: { title }, blocks, warnings };
}

/** A title for pasted text: its first line if short, otherwise its first few words. */
export function titleFromText(text: string): string {
  const first = text.trim().split('\n')[0]?.trim().replace(/^#+\s*/, '') ?? '';
  if (!first) return 'Pasted text';
  if (first.length <= 60) return first.replace(/[.:]$/, '');
  const words = first.split(/\s+/).slice(0, 8).join(' ');
  return `${words.replace(/[.,;:]$/, '')}…`;
}
