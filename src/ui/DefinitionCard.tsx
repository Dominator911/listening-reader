import { useEffect, useState } from 'react';
import { cleanWord, lookup, type Definition } from '../dictionary/lookup';
import { Close } from './icons';

type State = { kind: 'loading' } | { kind: 'found'; def: Definition } | { kind: 'missing' } | { kind: 'offline' };

/** Definition of a word, shown over the bottom of the reader while audio keeps playing. */
export function DefinitionCard({ raw, onClose }: { raw: string; onClose: () => void }) {
  const word = cleanWord(raw);
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    if (!word) return;
    let alive = true;
    setState({ kind: 'loading' });
    lookup(word)
      .then((def) => alive && setState(def ? { kind: 'found', def } : { kind: 'missing' }))
      .catch(() => alive && setState({ kind: 'offline' }));
    return () => {
      alive = false;
    };
  }, [word]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!word) return null;
  const wiki = `https://en.wiktionary.org/wiki/${encodeURIComponent(word)}`;
  return (
    <>
      {/* Closes on a new press, not on click: the finger lifting after a hold would close it at once. */}
      <div className="def-scrim" onPointerDown={onClose} />
      <div className="def-card" role="dialog" aria-label={`Definition of ${word}`}>
        <div className="def-head">
          <div>
            <strong className="def-word">{state.kind === 'found' ? state.def.word : word}</strong>
            {state.kind === 'found' && state.def.phonetic && <span className="def-phon">{state.def.phonetic}</span>}
          </div>
          {state.kind === 'found' && state.def.audio && (
            <button className="btn small" onClick={() => void new Audio(state.def.audio).play().catch(() => undefined)}>
              ▶ Say it
            </button>
          )}
          <button className="icon-btn" aria-label="Close definition" onClick={onClose}>
            <Close />
          </button>
        </div>
        <div className="def-body">
          {state.kind === 'loading' && <p className="muted">Looking up…</p>}
          {state.kind === 'missing' && <p className="muted">No definition found for “{word}”.</p>}
          {state.kind === 'offline' && <p className="muted">Couldn't reach the dictionary. Check your connection.</p>}
          {state.kind === 'found' &&
            state.def.meanings.map((m) => (
              <section key={m.partOfSpeech}>
                <h4>{m.partOfSpeech}</h4>
                <ol>
                  {m.definitions.map((d, i) => (
                    <li key={i}>{d}</li>
                  ))}
                </ol>
              </section>
            ))}
          <a className="link" href={wiki} target="_blank" rel="noreferrer">
            Look up on Wiktionary
          </a>
        </div>
      </div>
    </>
  );
}
