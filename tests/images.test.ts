import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { db } from '../src/db';
import { imageBlob } from '../src/library/images';
import { makeEpub3 } from './fixtures';

describe('imageBlob', async () => {
  const bytes = await makeEpub3();
  await db.files.put({ id: 'img-book', data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer });

  it('reads a picture from the stored EPUB with its type', async () => {
    const blob = await imageBlob('img-book', { kind: 'epub', href: 'OEBPS/images/cover.png' });
    expect(blob?.size).toBe(4);
    expect(blob?.type).toBe('image/png');
  });

  it('finds files whose name differs only in letter case', async () => {
    expect(await imageBlob('img-book', { kind: 'epub', href: 'oebps/IMAGES/cover.png' })).toBeDefined();
  });

  it('returns undefined for a missing picture or book', async () => {
    expect(await imageBlob('img-book', { kind: 'epub', href: 'OEBPS/images/map.png' })).toBeUndefined();
    expect(await imageBlob('no-such-book', { kind: 'epub', href: 'x.png' })).toBeUndefined();
  });

  it('decodes data: links', async () => {
    const blob = await imageBlob('img-book', { kind: 'epub', href: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' });
    expect(blob?.type).toBe('image/gif');
  });
});
