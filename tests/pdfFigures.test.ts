import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { figureBoxes } from '../src/parse/pdfFigures';

const W = 400;
const H = 600;
type Op = [number, unknown[]];
const run = (ops: Op[]) => figureBoxes(ops.map((o) => o[0]), ops.map((o) => o[1]), W, H);
const path = (x0: number, y0: number, x1: number, y1: number): Op => [OPS.constructPath, [OPS.fill, [null], new Float32Array([x0, y0, x1, y1])]];

describe('figureBoxes', () => {
  it('places an image by the current transform', () => {
    expect(run([[OPS.save, []], [OPS.transform, [200, 0, 0, 100, 50, 300]], [OPS.paintImageXObject, ['img1', 1, 1]], [OPS.restore, []]])).toEqual([[50, 300, 250, 400]]);
  });

  it('merges overlapping drawings into one figure', () => {
    expect(run([path(50, 50, 200, 150), path(190, 60, 300, 200)])).toEqual([[50, 50, 300, 200]]);
  });

  it('drops tiny marks and full-page backgrounds', () => {
    expect(run([path(10, 10, 30, 30)])).toEqual([]);
    expect(run([path(0, 0, 400, 600)])).toEqual([]);
  });

  it('ignores thin rules', () => {
    expect(run([path(50, 300, 350, 301)])).toEqual([]);
  });

  it('restores the transform after save/restore', () => {
    const ops: Op[] = [[OPS.save, []], [OPS.transform, [1, 0, 0, 1, 1000, 1000]], [OPS.restore, []], path(50, 50, 200, 200)];
    expect(run(ops)).toEqual([[50, 50, 200, 200]]);
  });

  it('applies form XObject matrices', () => {
    const ops: Op[] = [[OPS.paintFormXObjectBegin, [[1, 0, 0, 1, 100, 100], [0, 0, 100, 100]]], path(0, 0, 150, 150), [OPS.paintFormXObjectEnd, []]];
    expect(run(ops)).toEqual([[100, 100, 250, 250]]);
  });
});

describe('figures in a parsed PDF', async () => {
  const { createRequire } = await import('node:module');
  const { GlobalWorkerOptions } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  GlobalWorkerOptions.workerSrc = createRequire(import.meta.url).resolve('pdfjs-dist/legacy/build/pdf.worker.mjs');
  const { makePdf } = await import('./fixtures');
  const { parsePdf } = await import('../src/parse/pdf');
  const { buildContent } = await import('../src/core/chapters');
  const { rgb } = await import('pdf-lib');

  const bytes = await makePdf({
    pages: 1,
    body: () => ['The chart below shows the growth of sales over five years.', '@skip 230', 'After the chart, the text continues here.'],
    draw: (page, _i, font) => {
      // A bar chart between y=360 and y=530 with axis labels.
      page.drawLine({ start: { x: 80, y: 370 }, end: { x: 360, y: 370 }, thickness: 1 });
      [60, 100, 140, 90, 150].forEach((h, k) => page.drawRectangle({ x: 100 + k * 50, y: 370, width: 30, height: h, color: rgb(0.2, 0.4, 0.8) }));
      ['2019', '2020', '2021', '2022', '2023'].forEach((t, k) => page.drawText(t, { x: 100 + k * 50, y: 358, size: 8, font }));
      page.drawText('Figure 1: Sales by year.', { x: 100, y: 345, size: 8, font });
    },
  });
  const book = await parsePdf(bytes);
  const paras = buildContent(book).chapters.flatMap((c) => c.paragraphs);

  it('finds the chart region', () => {
    expect(book.pages[0].figures).toHaveLength(1);
  });

  it('places the figure between the surrounding paragraphs and drops its labels', () => {
    expect(paras.map((p) => p.kind)).toEqual(['text', 'image', 'text', 'text']);
    expect(paras[2].text).toBe('Figure 1: Sales by year.');
    expect(paras[1].img).toMatchObject({ kind: 'pdf', page: 0 });
    expect(paras[1].sentences).toEqual(['Figure.']);
    expect(paras.map((p) => p.text).join(' ')).not.toMatch(/2019/);
  });
});
