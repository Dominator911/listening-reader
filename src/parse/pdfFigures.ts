// Finds where a PDF page draws pictures: images, and vector drawings such as charts. Works on
// pdf.js's operator list, so no rendering is needed at import time.

import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** [x0, y0, x1, y1] in PDF points, origin bottom-left. */
export type Box = [number, number, number, number];
type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const PAINT_OPS = new Set<number>([
  OPS.fill,
  OPS.eoFill,
  OPS.stroke,
  OPS.closeStroke,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
]);
const IMAGE_OPS = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);

/** Boxes closer than this many points are one figure (a chart's bars, axes and legend). */
const MERGE_GAP = 6;
/** Rules, underlines and table borders are thinner than this. */
const MIN_SIDE = 2;
const MIN_AREA_SHARE = 0.03;
const MAX_AREA_SHARE = 0.9;

const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

function transformBox(m: Matrix, x0: number, y0: number, x1: number, y1: number): Box {
  const pts = [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1],
  ].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

const near = (a: Box, b: Box) => a[0] <= b[2] + MERGE_GAP && b[0] <= a[2] + MERGE_GAP && a[1] <= b[3] + MERGE_GAP && b[1] <= a[3] + MERGE_GAP;
const union = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const area = (b: Box) => (b[2] - b[0]) * (b[3] - b[1]);

/** Merge touching boxes until none touch. */
export function mergeBoxes(boxes: Box[]): Box[] {
  const out = boxes.map((b) => [...b] as Box);
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < out.length && !merged; i++) {
      for (let j = i + 1; j < out.length; j++) {
        if (near(out[i], out[j])) {
          out[i] = union(out[i], out[j]);
          out.splice(j, 1);
          merged = true;
          break;
        }
      }
    }
  }
  return out;
}

export function figureBoxes(fnArray: ArrayLike<number>, argsArray: ArrayLike<unknown>, pageW: number, pageH: number): Box[] {
  let ctm: Matrix = IDENTITY;
  const stack: Matrix[] = [];
  const found: Box[] = [];
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i] as unknown[] | null;
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? IDENTITY;
    else if (fn === OPS.transform) ctm = multiply(ctm, args as Matrix);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      const m = (args?.[0] as Matrix | undefined) ?? IDENTITY;
      ctm = multiply(ctm, Array.from(m) as Matrix);
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? IDENTITY;
    else if (IMAGE_OPS.has(fn)) found.push(transformBox(ctm, 0, 0, 1, 1));
    else if (fn === OPS.constructPath && args && PAINT_OPS.has(args[0] as number)) {
      const mm = args[2] as ArrayLike<number> | null | undefined;
      if (!mm || mm.length < 4 || !Number.isFinite(mm[0])) continue;
      // Thin strokes (axes, gridlines) are kept: they join a chart's parts when merging.
      found.push(transformBox(ctm, mm[0], mm[1], mm[2], mm[3]));
    }
  }
  const pageArea = pageW * pageH;
  return mergeBoxes(found)
    .map((b): Box => [Math.max(0, b[0]), Math.max(0, b[1]), Math.min(pageW, b[2]), Math.min(pageH, b[3])])
    .filter((b) => b[2] - b[0] >= MIN_SIDE && b[3] - b[1] >= MIN_SIDE)
    .filter((b) => area(b) >= pageArea * MIN_AREA_SHARE && area(b) < pageArea * MAX_AREA_SHARE)
    .map((b) => b.map((v) => Math.round(v * 10) / 10) as Box);
}
