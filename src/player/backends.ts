// A source of speech other than the browser's built-in voices (the AI voices).

export interface SpeechBackend {
  /**
   * Speak one sentence. `upcoming` are the sentences likely to follow, so audio can be prepared
   * ahead. `onStart` fires when sound actually begins. Resolves 'ended' when finished or
   * 'cancelled' after cancel(); rejects if the voice can't be used at all.
   */
  speak(text: string, rate: number, upcoming: string[], onStart: () => void): Promise<'ended' | 'cancelled'>;
  /** Stop the current sentence. */
  cancel(): void;
  destroy?(): void;
}
