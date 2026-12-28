'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Eye, EyeOff, RotateCcw, X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Each reading card on the map can be closed on its own (× on the card) and opened
 * again by clicking its pin; a button hides or shows them all (client, 11 Nov 2026).
 * Shared by the plain, map and satellite views and remembered in this browser.
 * Unlocked, a card can also be dragged anywhere on the map (see CardFrame below).
 */

const KEY = 'mts.map-cards-closed';

/** Cards only appear from `xl`; below it a pin always opens the quick view. */
const WIDE = '(min-width: 1280px)';

export type Cards = {
  isOpen: (id: string) => boolean;
  open: (id: string) => void;
  close: (id: string) => void;
  /** Close every card if any is open, otherwise open them all. */
  toggleAll: (ids: string[]) => void;
};

export function useCards(): Cards {
  const [closed, setClosed] = useState<string[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? '[]');
      if (Array.isArray(saved)) setClosed(saved.filter((x) => typeof x === 'string'));
    } catch {
      /* storage blocked or unreadable: every card open */
    }
  }, []);
  const save = (next: string[]) => {
    setClosed(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* not remembered, still applied */
    }
  };
  return {
    isOpen: (id) => !closed.includes(id),
    open: (id) => save(closed.filter((x) => x !== id)),
    close: (id) => save(closed.includes(id) ? closed : [...closed, id]),
    toggleAll: (ids) => save(ids.some((id) => !closed.includes(id)) ? ids : []),
  };
}

/**
 * A pin click: brings back the station's closed card on a wide screen; otherwise
 * falls through to `fallback` (the quick view).
 */
export function pinClick(id: string, cards: Cards, fallback: (e: React.MouseEvent) => void) {
  return (e: React.MouseEvent) => {
    const plain = !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0;
    if (plain && !cards.isOpen(id) && window.matchMedia(WIDE).matches) {
      e.preventDefault();
      cards.open(id);
      return;
    }
    fallback(e);
  };
}

export function CardsToggle({
  anyOpen,
  onToggle,
  className,
}: {
  anyOpen: boolean;
  onToggle: () => void;
  className?: string;
}) {
  const Icon = anyOpen ? EyeOff : Eye;
  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        'flex items-center gap-1.5 whitespace-nowrap rounded-md border bg-card/95 px-2.5 py-1.5 text-[11px] font-semibold shadow-sm backdrop-blur-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {anyOpen ? 'Hide all cards' : 'Show all cards'}
    </button>
  );
}

/** The × on a card. Sits on the card's corner, outside its link. */
export function CardClose({ name, onClose }: { name: string; onClose: () => void }) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label={`Close the ${name} card`}
      title="Close card — click the pin to open it again"
      className="absolute -right-2 -top-2 z-10 flex h-5 w-5 items-center justify-center rounded-full border bg-card text-muted-foreground shadow-sm hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <X className="h-3 w-3" aria-hidden />
    </button>
  );
}

// ── moving a card (client, 28 Dec 2026) ─────────────────────────────────────
/*
 * A card can be dragged anywhere on the map once its "Lock position" box is
 * unticked. Where it was put is kept as an offset from its own pin, so on the
 * street and satellite maps it travels with the pin as the map pans and zooms.
 * Remembered in this browser, separately for the plain schematic and the real map.
 */

export type Offset = { dx: number; dy: number };
export type Box = { left: number; top: number; w: number; h: number };
type Point = { x: number; y: number };

export type CardPlaces = {
  offset: (id: string) => Offset | undefined;
  move: (id: string, at: Offset) => void;
  /** Every card back where the map puts it, and locked again. */
  reset: () => void;
  anyMoved: boolean;
  isLocked: (id: string) => boolean;
  setLocked: (id: string, locked: boolean) => void;
};

export function useCardPlaces(view: 'plain' | 'geo'): CardPlaces {
  const key = `mts.map-card-places.${view}`;
  const [places, setPlaces] = useState<Record<string, Offset>>({});
  // Unlocked only until the page is left: a card is never left loose by accident.
  const [unlocked, setUnlocked] = useState<string[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
      const ok = (o: unknown): o is Offset =>
        typeof o === 'object' &&
        o !== null &&
        Number.isFinite((o as Offset).dx) &&
        Number.isFinite((o as Offset).dy);
      setPlaces(
        Object.fromEntries(Object.entries(saved ?? {}).filter(([, o]) => ok(o))) as Record<
          string,
          Offset
        >,
      );
    } catch {
      /* storage blocked or unreadable: every card where the map puts it */
    }
  }, [key]);
  const save = (next: Record<string, Offset>) => {
    setPlaces(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* not remembered, still applied */
    }
  };
  return {
    offset: (id) => places[id],
    move: (id, at) => save({ ...places, [id]: at }),
    reset: () => {
      save({});
      setUnlocked([]);
    },
    anyMoved: Object.keys(places).length > 0,
    isLocked: (id) => !unlocked.includes(id),
    setLocked: (id, locked) =>
      setUnlocked((u) => (locked ? u.filter((x) => x !== id) : u.includes(id) ? u : [...u, id])),
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)));

/**
 * A card on the map. Locked, it is exactly the card it always was; unlocked, it
 * follows the pointer and reports where it is, so the line to its pin follows too.
 */
export function CardFrame({
  locked,
  moved = false,
  style,
  frameRef,
  onDrag,
  onDrop,
  children,
}: {
  locked: boolean;
  /** It was put somewhere by hand, so it stays over the cards placed around it. */
  moved?: boolean;
  style: CSSProperties;
  frameRef?: (el: HTMLDivElement | null) => void;
  /** While dragging: the card's box inside the map, in pixels. */
  onDrag: (box: Box) => void;
  /** Let go: the box it was left at. */
  onDrop: (box: Box) => void;
  children: ReactNode;
}) {
  const el = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
    w: number;
    h: number;
    pw: number;
    ph: number;
    moved: boolean;
  } | null>(null);
  const dragged = useRef(false);
  const [live, setLive] = useState<Box | null>(null);

  // The latest callbacks, for the listeners a press adds to the page.
  const handlers = useRef({ onDrag, onDrop });
  handlers.current = { onDrag, onDrop };

  const boxAt = (x: number, y: number): Box | null => {
    const d = drag.current;
    if (!d) return null;
    return {
      left: clamp(d.left + x - d.x, 0, d.pw - d.w),
      top: clamp(d.top + y - d.y, 0, d.ph - d.h),
      w: d.w,
      h: d.h,
    };
  };

  /* The move and the release are followed on the whole page, so a quick drag that
     outruns the card still carries it. Nothing is captured: a press that never moves
     stays an ordinary click on the card's link. */
  const startDrag = (e: React.PointerEvent) => {
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d || ev.pointerId !== e.pointerId) return;
      // A few pixels of wobble is still a click on the card, not a drag.
      if (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 4) return;
      d.moved = true;
      const box = boxAt(ev.clientX, ev.clientY)!;
      setLive(box);
      handlers.current.onDrag(box);
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      const d = drag.current;
      const box = boxAt(ev.clientX, ev.clientY);
      drag.current = null;
      if (!d?.moved || !box || ev.type === 'pointercancel') {
        setLive(null);
        return;
      }
      dragged.current = true;
      handlers.current.onDrop(box);
      setLive(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  return (
    <div
      ref={(node) => {
        el.current = node;
        frameRef?.(node);
      }}
      className={cn(
        'pointer-events-auto absolute',
        // A card being moved, or put somewhere on purpose, sits over its neighbours.
        !locked && 'z-20 cursor-grab touch-none select-none active:cursor-grabbing',
        locked && moved && 'z-10',
      )}
      style={live ? { left: live.left, top: live.top, width: style.width } : style}
      onPointerDown={(e) => {
        // A drag the browser ended without a click must not swallow this one.
        dragged.current = false;
        // The ×, the lock box and its label work as they always do.
        if (locked || e.button !== 0 || (e.target as HTMLElement).closest('button, input, label'))
          return;
        // Keeps the browser from dragging the link itself or selecting text.
        e.preventDefault();
        const card = el.current!.getBoundingClientRect();
        const map = (el.current!.offsetParent ??
          el.current!.parentElement)!.getBoundingClientRect();
        drag.current = {
          x: e.clientX,
          y: e.clientY,
          left: card.left - map.left,
          top: card.top - map.top,
          w: card.width,
          h: card.height,
          pw: map.width,
          ph: map.height,
          moved: false,
        };
        startDrag(e);
      }}
      // A drag ends with a click; it must not also open the station.
      onClickCapture={(e) => {
        if (!dragged.current) return;
        dragged.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {children}
    </div>
  );
}

/** The card's "Lock position" box, under its readings. */
export function CardLock({
  name,
  locked,
  onChange,
}: {
  name: string;
  locked: boolean;
  onChange: (locked: boolean) => void;
}) {
  return (
    <label
      className="flex cursor-pointer items-center gap-1.5 border-t px-2 py-1 text-[10px] text-muted-foreground hover:text-foreground"
      title={locked ? 'Untick to drag this card anywhere on the map' : 'Drag the card to move it'}
    >
      <input
        type="checkbox"
        checked={locked}
        onChange={(e) => onChange(e.target.checked)}
        aria-label={`Lock the position of the ${name} card`}
        className="h-3 w-3 accent-[hsl(var(--primary))]"
      />
      {locked ? 'Lock position' : 'Unlocked — drag to move'}
    </label>
  );
}

/**
 * The line from a pin to its card: to the card's near edge, starting just clear of
 * the pin so it never crosses the number.
 */
export function leaderLine(pin: Point, card: Box) {
  const PIN = 14;
  if (card.top + card.h <= pin.y || card.top >= pin.y) {
    const above = card.top + card.h <= pin.y;
    return {
      x1: pin.x,
      y1: pin.y + (above ? -PIN : PIN),
      x2: clamp(pin.x, card.left + 12, card.left + card.w - 12),
      y2: above ? card.top + card.h : card.top,
    };
  }
  // Beside the pin: to the near side.
  const right = card.left >= pin.x;
  return {
    x1: pin.x + (right ? PIN : -PIN),
    y1: pin.y,
    x2: right ? card.left : card.left + card.w,
    y2: clamp(pin.y, card.top + 8, card.top + card.h - 8),
  };
}

/** Shown next to "Hide all cards" once any card has been moved. */
export function ResetPlaces({ onReset }: { onReset: () => void }) {
  return (
    <button
      type="button"
      onClick={onReset}
      className="flex items-center gap-1.5 whitespace-nowrap rounded-md border bg-card/95 px-2.5 py-1.5 text-[11px] font-semibold shadow-sm backdrop-blur-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <RotateCcw className="h-3.5 w-3.5" aria-hidden />
      Reset positions
    </button>
  );
}
