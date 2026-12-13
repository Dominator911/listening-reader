import { describe, expect, it } from 'vitest';
import { floatToWav, phonemeIds, splitClauses } from '../src/tts/piper';

const MAP = { _: [0], '^': [1], $: [2], ' ': [3], a: [10], b: [11], ',': [12], ɪ: [13] };

describe('phonemeIds', () => {
  it('wraps phonemes in start/end markers with a pad after each', () => {
    expect(phonemeIds('ab', MAP)).toEqual([1, 0, 10, 0, 11, 0, 2]);
  });
  it('skips phonemes the voice does not know', () => {
    expect(phonemeIds('aXb', MAP)).toEqual([1, 0, 10, 0, 11, 0, 2]);
  });
  it('handles non-ASCII phonemes', () => {
    expect(phonemeIds('ɪ', MAP)).toEqual([1, 0, 13, 0, 2]);
  });
});

describe('splitClauses', () => {
  it('keeps the punctuation that ends each clause', () => {
    expect(splitClauses('Hello, world. How are you?')).toEqual([
      ['Hello', ','],
      ['world', '.'],
      ['How are you', '?'],
    ]);
  });
  it('keeps text without final punctuation', () => {
    expect(splitClauses('no stop here')).toEqual([['no stop here', '']]);
  });
});

describe('floatToWav', () => {
  it('writes a 16-bit mono WAV header and clamps samples', () => {
    const wav = floatToWav(new Float32Array([0, 1, -1, 2]), 22050);
    const v = new DataView(wav);
    expect(new TextDecoder().decode(new Uint8Array(wav, 0, 4))).toBe('RIFF');
    expect(v.getUint32(24, true)).toBe(22050);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(8);
    expect(v.getInt16(46, true)).toBe(32767);
    expect(v.getInt16(48, true)).toBe(-32767);
    expect(v.getInt16(50, true)).toBe(32767);
  });
});
