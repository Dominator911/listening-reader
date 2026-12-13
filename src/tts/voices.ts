// The free AI voices on offer. Models download from Hugging Face once and stay cached.

export type Engine = 'piper' | 'kokoro';

export interface NeuralVoice {
  id: string;
  engine: Engine;
  name: string;
  accent: 'US' | 'UK';
  gender: 'F' | 'M';
  /** Download size of the model, shared by all Kokoro voices. */
  sizeMB: number;
  /** Piper: model path under PIPER_BASE, without extension. Kokoro: the voice name. */
  model: string;
}

export const PIPER_BASE = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/';
export const KOKORO_MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';

const piper = (id: string, name: string, accent: 'US' | 'UK', gender: 'F' | 'M', model: string): NeuralVoice => ({
  id: `piper:${id}`,
  engine: 'piper',
  name,
  accent,
  gender,
  sizeMB: 63,
  model,
});
const kokoro = (id: string, name: string, accent: 'US' | 'UK', gender: 'F' | 'M'): NeuralVoice => ({
  id: `kokoro:${id}`,
  engine: 'kokoro',
  name,
  accent,
  gender,
  sizeMB: 92,
  model: id,
});

export const VOICES: NeuralVoice[] = [
  piper('lessac', 'Lessac', 'US', 'F', 'en_US/lessac/medium/en_US-lessac-medium'),
  piper('amy', 'Amy', 'US', 'F', 'en_US/amy/medium/en_US-amy-medium'),
  piper('hfc_female', 'Hannah', 'US', 'F', 'en_US/hfc_female/medium/en_US-hfc_female-medium'),
  piper('ryan', 'Ryan', 'US', 'M', 'en_US/ryan/medium/en_US-ryan-medium'),
  piper('joe', 'Joe', 'US', 'M', 'en_US/joe/medium/en_US-joe-medium'),
  piper('alba', 'Alba', 'UK', 'F', 'en_GB/alba/medium/en_GB-alba-medium'),
  piper('cori', 'Cori', 'UK', 'F', 'en_GB/cori/medium/en_GB-cori-medium'),
  piper('northern_english_male', 'Northern English', 'UK', 'M', 'en_GB/northern_english_male/medium/en_GB-northern_english_male-medium'),
  kokoro('af_heart', 'Heart', 'US', 'F'),
  kokoro('af_bella', 'Bella', 'US', 'F'),
  kokoro('am_michael', 'Michael', 'US', 'M'),
  kokoro('am_fenrir', 'Fenrir', 'US', 'M'),
  kokoro('bf_emma', 'Emma', 'UK', 'F'),
  kokoro('bm_george', 'George', 'UK', 'M'),
];

export const voiceById = (id?: string) => VOICES.find((v) => v.id === id);
export const defaultVoice = (engine: Engine) => VOICES.find((v) => v.engine === engine)!;

/** Cache Storage name for downloaded Piper models (Kokoro uses transformers.js's own cache). */
export const VOICE_CACHE = 'voices-v1';
export const KOKORO_CACHE = 'transformers-cache';
