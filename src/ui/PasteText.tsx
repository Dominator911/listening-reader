import { useEffect, useRef, useState } from 'react';
import { Close } from './icons';

interface Props {
  onClose: () => void;
  onSubmit: (text: string, title: string) => Promise<void>;
}

/** Sheet for pasting text to listen to. */
export function PasteText({ onClose, onSubmit }: Props) {
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    area.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const words = (text.match(/\S+/g) ?? []).length;

  async function submit() {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await onSubmit(text, title);
    } finally {
      setBusy(false);
    }
  }

  async function pasteFromClipboard() {
    try {
      const t = await navigator.clipboard.readText();
      if (t) setText((cur) => (cur ? `${cur}\n\n${t}` : t));
    } catch {
      area.current?.focus();
    }
  }

  return (
    <>
      <div className="scrim show" onClick={onClose} />
      <div className="sheet paste-sheet" role="dialog" aria-label="Paste text">
        <div className="drawer-head">
          <h2>Paste text</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Close />
          </button>
        </div>
        <form
          className="sheet-body paste-body"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <input className="paste-title" type="text" placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
          <textarea
            ref={area}
            className="paste-text"
            placeholder="Paste or type the text you want read aloud…"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit();
            }}
          />
          <div className="paste-actions">
            <span className="muted small">{words ? `${words.toLocaleString()} words · about ${Math.max(1, Math.round(words / 170))} min at 1x` : 'Saved in your library, on this device only.'}</span>
            {'clipboard' in navigator && 'readText' in navigator.clipboard && (
              <button type="button" className="btn small" onClick={() => void pasteFromClipboard()}>
                Paste
              </button>
            )}
            <button type="submit" className="btn primary small" disabled={!text.trim() || busy}>
              {busy ? 'Adding…' : 'Listen'}
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
