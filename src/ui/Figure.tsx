import { useEffect, useRef, useState } from 'react';
import type { ImageRef } from '../core/types';
import { loadImage } from '../library/images';

/** A picture from the book, loaded only when it scrolls near the screen. */
export function Figure({ bookId, img, alt, onOpen }: { bookId: string; img: ImageRef; alt: string; onOpen: (url: string, alt: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string | null>(); // undefined = not loaded yet, null = missing
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let alive = true;
    const load = () => void loadImage(bookId, img).then((u) => alive && setUrl(u ?? null));
    if (typeof IntersectionObserver === 'undefined') {
      load();
      return () => void (alive = false);
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          load();
        }
      },
      { rootMargin: '600px 0px' },
    );
    io.observe(el);
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [bookId, img]);

  if (url === null) return null;
  return (
    <div ref={box} className={`figure-box ${url ? '' : 'loading'}`}>
      {url && (
        <button
          className="figure-btn"
          aria-label={alt ? `Open picture: ${alt}` : 'Open picture'}
          onClick={(e) => {
            e.stopPropagation();
            onOpen(url, alt);
          }}
        >
          <img src={url} alt={alt} />
        </button>
      )}
    </div>
  );
}
