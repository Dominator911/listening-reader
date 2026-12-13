import { useEffect, useState } from 'react';
import type { Prefs } from '../prefs';
import { NeuralBackend } from './neural';
import { defaultVoice, KOKORO_CACHE, VOICE_CACHE, voiceById } from './voices';

export interface VoiceStatus {
  phase: 'off' | 'loading' | 'ready' | 'error';
  loaded?: number;
  total?: number;
  message?: string;
  /** The voice can't keep up at the current speed on this device. */
  slow?: boolean;
}

/** The AI voice chosen in settings (undefined for device voices) and its download status. */
export function useNeuralVoice(prefs: Pick<Prefs, 'voiceType' | 'neuralVoice'>): [NeuralBackend | undefined, VoiceStatus] {
  const engine = prefs.voiceType === 'device' ? undefined : prefs.voiceType;
  const chosen = voiceById(prefs.neuralVoice);
  const voice = engine ? (chosen?.engine === engine ? chosen : defaultVoice(engine)) : undefined;
  const [backend, setBackend] = useState<NeuralBackend>();
  const [status, setStatus] = useState<VoiceStatus>({ phase: 'off' });

  useEffect(() => {
    if (!voice || typeof Worker === 'undefined') {
      setBackend(undefined);
      setStatus({ phase: 'off' });
      return;
    }
    setStatus({ phase: 'loading' });
    const b = new NeuralBackend(voice, {
      onProgress: (loaded, total) => setStatus((s) => (s.phase === 'loading' ? { phase: 'loading', loaded, total } : s)),
      onReady: () => setStatus({ phase: 'ready' }),
      onLoadError: (message) => setStatus({ phase: 'error', message }),
      onSlow: () => setStatus((s) => ({ ...s, slow: true })),
    });
    setBackend(b);
    return () => b.destroy();
  }, [voice?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  return [backend, status];
}

/** Delete every downloaded AI voice model. */
export async function clearDownloadedVoices(): Promise<void> {
  if (typeof caches === 'undefined') return;
  await Promise.all([caches.delete(VOICE_CACHE), caches.delete(KOKORO_CACHE), caches.delete('ort-runtime')]);
}
