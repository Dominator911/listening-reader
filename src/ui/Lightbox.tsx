import { useEffect, useState } from 'react';
import { Close } from './icons';

/** Full-screen picture. Tap the picture to switch between fit-to-screen and zoomed in. */
export function Lightbox({ url, alt, onClose }: { url: string; alt: string; onClose: () => void }) {
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="lightbox" role="dialog" aria-label={alt || 'Picture'} onClick={onClose}>
      <div className={`lightbox-scroll ${zoomed ? 'zoomed' : ''}`}>
        <img
          src={url}
          alt={alt}
          onClick={(e) => {
            e.stopPropagation();
            setZoomed((z) => !z);
          }}
        />
      </div>
      {alt && <p className="lightbox-caption">{alt}</p>}
      <button className="icon-btn lightbox-close" aria-label="Close picture" onClick={onClose}>
        <Close />
      </button>
    </div>
  );
}
