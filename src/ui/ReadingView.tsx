import { memo, useEffect, useRef, useState } from 'react';
import type { Chapter, PlaybackFilters, Position } from '../core/types';
import { isAudible } from '../core/types';
import { wordAtPoint } from '../dictionary/wordAt';
import { DefinitionCard } from './DefinitionCard';
import { releaseBook } from '../library/images';
import { Figure } from './Figure';
import { Target } from './icons';
import { Lightbox } from './Lightbox';

/** Press-and-hold duration and allowed finger movement for looking up a word. */
const HOLD_MS = 450;
const HOLD_SLOP = 10;
const DOUBLE_CLICK_MS = 260;

const SKIP_LABEL = { footnote: 'footnote', front: 'front matter', index: 'index' } as const;

interface Props {
  bookId: string;
  chapter: Chapter;
  c: number;
  pos: Position | null;
  filters: PlaybackFilters;
  forced: boolean;
  playing: boolean;
  onTap: (pos: Position) => void;
}

/** Chapter text, rendered once per chapter; the spoken sentence is highlighted via the DOM. */
export function ReadingView({ bookId, chapter, c, pos, filters, forced, playing, onTap }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [picture, setPicture] = useState<{ url: string; alt: string }>();
  const [defining, setDefining] = useState<string>();
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number }>(undefined);
  const suppressClick = useRef(false);
  const pendingClick = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastUserScroll = useRef(0);
  const [detached, setDetached] = useState(false);

  // Leaving the book: drop a pending click-to-seek, and close the book's file used for pictures.
  useEffect(
    () => () => {
      clearTimeout(pendingClick.current);
      releaseBook(bookId);
    },
    [bookId],
  );

  // Highlight + auto-scroll on every sentence change.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    el.querySelector('.now')?.classList.remove('now');
    if (!pos || pos.c !== c) return;
    const span = el.querySelector<HTMLElement>(`[data-k="${pos.p}-${pos.s}"]`);
    if (!span) return;
    span.classList.add('now');
    if (Date.now() - lastUserScroll.current > 5000) {
      span.scrollIntoView({ block: 'center', behavior: playing ? 'smooth' : 'auto' });
      setDetached(false);
    }
  }, [pos?.c, pos?.p, pos?.s, c, chapter, playing]);

  const userScrolled = () => {
    lastUserScroll.current = Date.now();
    if (playing) setDetached(true);
  };

  const define = (x: number, y: number) => {
    const hit = wordAtPoint(x, y);
    if (!hit) return false;
    window.getSelection()?.removeAllRanges();
    setDefining(hit.word);
    return true;
  };

  // Press and hold a word (touch) to look it up.
  const cancelHold = () => {
    if (hold.current) clearTimeout(hold.current.timer);
    hold.current = undefined;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    suppressClick.current = false;
    if (e.pointerType === 'mouse') return;
    cancelHold();
    const { clientX: x, clientY: y } = e;
    hold.current = {
      x,
      y,
      timer: setTimeout(() => {
        hold.current = undefined;
        if (define(x, y)) suppressClick.current = true;
      }, HOLD_MS),
    };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const h = hold.current;
    if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > HOLD_SLOP) cancelHold();
  };

  const seekTo = (target: HTMLElement) => {
    const k = target.closest<HTMLElement>('[data-k]')?.dataset.k;
    if (!k) return;
    const [p, s] = k.split('-').map(Number);
    onTap({ c, p, s });
  };

  const recenter = () => {
    lastUserScroll.current = 0;
    setDetached(false);
    root.current?.querySelector('.now')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  return (
    <>
      <div
        className="reading"
        ref={root}
        onWheel={userScrolled}
        onTouchMove={userScrolled}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={cancelHold}
        onPointerCancel={cancelHold}
        onContextMenu={(e) => {
          // iOS/Android open their own menu on a long press; the hold handler shows the definition.
          if (hold.current || suppressClick.current) e.preventDefault();
        }}
        onDoubleClick={(e) => {
          clearTimeout(pendingClick.current);
          define(e.clientX, e.clientY);
        }}
        onClick={(e) => {
          if (suppressClick.current) {
            suppressClick.current = false;
            return;
          }
          const target = e.target as HTMLElement;
          if (e.detail > 1) return;
          // With a mouse, wait briefly so a double-click (look up) doesn't also jump playback.
          if ((e.nativeEvent as PointerEvent).pointerType === 'mouse') {
            clearTimeout(pendingClick.current);
            pendingClick.current = setTimeout(() => seekTo(target), DOUBLE_CLICK_MS);
          } else seekTo(target);
        }}
      >
        <ChapterText bookId={bookId} chapter={chapter} filters={filters} forced={forced} onPicture={setPicture} />
        {detached && (
          <button className="recenter" onClick={recenter}>
            <Target /> Back to current sentence
          </button>
        )}
      </div>
      {defining && <DefinitionCard raw={defining} onClose={() => setDefining(undefined)} />}
      {picture && <Lightbox url={picture.url} alt={picture.alt} onClose={() => setPicture(undefined)} />}
    </>
  );
}

interface TextProps {
  bookId: string;
  chapter: Chapter;
  filters: PlaybackFilters;
  forced: boolean;
  onPicture: (p: { url: string; alt: string }) => void;
}

const ChapterText = memo(function ChapterText({ bookId, chapter, filters, forced, onPicture }: TextProps) {
  return (
    <article className="chapter-text">
      {chapter.paragraphs.map((para, p) => {
        const skipped = !forced && !isAudible(para, filters) && para.sentences.length > 0;
        const cls = [para.kind, para.skip ?? '', skipped ? 'skipped' : ''].join(' ');
        const sentences = para.sentences.map((s, i) => (
          <span key={i} data-k={`${p}-${i}`} className="s">
            {s}{' '}
          </span>
        ));
        if (para.kind === 'heading') {
          const Tag = (para.level ?? 1) <= 1 ? 'h2' : 'h3';
          return (
            <Tag key={p} className={cls}>
              {sentences.length ? sentences : para.text}
            </Tag>
          );
        }
        if (para.img) {
          // Pictures always show; whether they're announced follows the figures setting.
          return (
            <figure key={p} className="picture">
              <Figure bookId={bookId} img={para.img} alt={para.text} onOpen={(url, alt) => onPicture({ url, alt })} />
              {sentences.length > 0 && <figcaption className={skipped ? 'skipped' : ''}>{sentences}</figcaption>}
            </figure>
          );
        }
        if (!para.sentences.length) return null;
        return (
          <p key={p} className={cls}>
            {skipped && para.skip && <span className="skip-tag">{SKIP_LABEL[para.skip]} · skipped</span>}
            {sentences}
          </p>
        );
      })}
    </article>
  );
});
