// Pictures are not copied at import: they are read from the stored original file when shown.
//   EPUB: the image file inside the zip.  PDF: the figure's region of the page, rendered by pdf.js.

import type JSZip from 'jszip';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { ImageRef } from '../core/types';
import { db } from '../db';

/** Pixels per PDF point when rendering a figure: sharp on phone screens, still small. */
const PDF_SCALE = 2.5;
const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  avif: 'image/avif',
};

// One open archive / document per book, shared by all its pictures.
const zips = new Map<string, Promise<{ zip: JSZip; lower: Map<string, string> } | undefined>>();
const pdfs = new Map<string, Promise<PDFDocumentProxy | undefined>>();
const urls = new Map<string, Promise<string | undefined>>();

async function original(bookId: string): Promise<ArrayBuffer | undefined> {
  const f = await db.files.get(bookId);
  return f?.data ?? (await f?.blob?.arrayBuffer());
}

function openZip(bookId: string) {
  let p = zips.get(bookId);
  if (!p) {
    p = (async () => {
      const data = await original(bookId);
      if (!data) return undefined;
      const { default: JSZipCtor } = await import('jszip');
      const zip = await JSZipCtor.loadAsync(data);
      const lower = new Map<string, string>();
      zip.forEach((path) => lower.set(path.toLowerCase(), path));
      return { zip, lower };
    })().catch(() => undefined);
    zips.set(bookId, p);
  }
  return p;
}

function openPdf(bookId: string) {
  let p = pdfs.get(bookId);
  if (!p) {
    p = (async () => {
      const data = await original(bookId);
      if (!data) return undefined;
      const [pdfjs] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('../parse/pdfWorker')]);
      return pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), useSystemFonts: true, verbosity: 0 }).promise;
    })().catch(() => undefined);
    pdfs.set(bookId, p);
  }
  return p;
}

function dataUrlBlob(href: string): Blob | undefined {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(href);
  if (!m) return undefined;
  const body = m[2] ? Uint8Array.from(atob(m[3]), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(m[3]));
  return new Blob([body], { type: m[1] || 'application/octet-stream' });
}

async function renderPdfRegion(bookId: string, ref: Extract<ImageRef, { kind: 'pdf' }>): Promise<Blob | undefined> {
  const pdf = await openPdf(bookId);
  if (!pdf || typeof document === 'undefined') return undefined;
  const page = await pdf.getPage(ref.page + 1);
  const viewport = page.getViewport({ scale: PDF_SCALE });
  const [ax, ay] = viewport.convertToViewportPoint(ref.box[0], ref.box[1]);
  const [bx, by] = viewport.convertToViewportPoint(ref.box[2], ref.box[3]);
  const x = Math.floor(Math.min(ax, bx));
  const y = Math.floor(Math.min(ay, by));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(Math.abs(bx - ax));
  canvas.height = Math.ceil(Math.abs(by - ay));
  const ctx = canvas.getContext('2d');
  if (!ctx || !canvas.width || !canvas.height) return undefined;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Shift the page so only the figure's region lands on the canvas.
  await page.render({ canvas, canvasContext: ctx, viewport, transform: [1, 0, 0, 1, -x, -y], background: 'white' }).promise;
  return new Promise((res) => canvas.toBlob((b) => res(b ?? undefined), 'image/png'));
}

/** The picture's bytes, or undefined if it can't be found. Never throws. */
export async function imageBlob(bookId: string, ref: ImageRef): Promise<Blob | undefined> {
  try {
    if (ref.kind === 'pdf') return await renderPdfRegion(bookId, ref);
    if (/^data:/i.test(ref.href)) return dataUrlBlob(ref.href);
    const z = await openZip(bookId);
    const path = z && (z.zip.file(ref.href) ? ref.href : z.lower.get(ref.href.toLowerCase()));
    const file = path ? z.zip.file(path) : null;
    if (!file) return undefined;
    const ext = path!.split('.').pop()?.toLowerCase() ?? '';
    return new Blob([await file.async('arraybuffer')], { type: MIME[ext] ?? 'application/octet-stream' });
  } catch {
    return undefined;
  }
}

const refKey = (bookId: string, ref: ImageRef) => `${bookId}|${ref.kind === 'pdf' ? `${ref.page}:${ref.box.join(',')}` : ref.href}`;

/** An object URL for the picture (cached for the session), or undefined if it can't be found. */
export function loadImage(bookId: string, ref: ImageRef): Promise<string | undefined> {
  const key = refKey(bookId, ref);
  let p = urls.get(key);
  if (!p) {
    p = imageBlob(bookId, ref).then((b) => (b ? URL.createObjectURL(b) : undefined));
    urls.set(key, p);
  }
  return p;
}

/** Close a book's open archive/document when leaving it (object URLs stay valid). */
export function releaseBook(bookId: string) {
  zips.delete(bookId);
  void pdfs.get(bookId)?.then((d) => d?.loadingTask.destroy());
  pdfs.delete(bookId);
}
