// Pure helpers for Piper voices: turning espeak phonemes into model input, and audio into WAV.

/** Piper's model input: "^", then each phoneme followed by the pad "_", then "$". */
export function phonemeIds(phonemes: string, map: Record<string, number[]>): number[] {
  const ids = [...(map['^'] ?? []), ...(map._ ?? [])];
  for (const ch of phonemes) {
    const id = map[ch];
    if (!id) continue;
    ids.push(...id, ...(map._ ?? []));
  }
  ids.push(...(map.$ ?? []));
  return ids;
}

/**
 * Split a sentence at punctuation, keeping each mark. The phonemizer drops punctuation, but Piper
 * voices use it for pauses and intonation, so it's put back after each clause's phonemes.
 */
export function splitClauses(text: string): [string, string][] {
  const out: [string, string][] = [];
  const re = /([^,.;:!?…]+)([,.;:!?…]*)/g;
  for (const m of text.matchAll(re)) {
    const clause = m[1].trim();
    if (!clause) continue;
    out.push([clause, m[2] ? m[2][m[2].length - 1].replace('…', '.') : '']);
  }
  return out;
}

/** 16-bit mono PCM WAV. */
export function floatToWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  return buf;
}
