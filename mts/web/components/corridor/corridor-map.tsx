'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { StationLive } from '@/lib/api/types';
import { fmtInt, fmtRelative, fmtSigned, fmtValue } from '@/lib/format';
import { cn } from '@/lib/utils';
import { StatusDot, stationTone } from '@/components/status/status-pill';
import { maintenanceNow } from '@/lib/api/endpoints';
import { SHOW_EXTRAS } from '@/lib/extras';
import { THRESHOLDS } from '@/lib/mock/seed/thresholds';
import { Wrench } from 'lucide-react';
import { MapLegend } from './map-legend';
import { forCard, shortTag } from '@/features/station/reading-card';
import {
  CardClose,
  CardFrame,
  CardLock,
  CardsToggle,
  ResetPlaces,
  leaderLine,
  pinClick,
  useCardPlaces,
  useCards,
  type Box,
  type Cards,
} from './map-cards';

/**
 * The corridor, drawn as a schematic.
 *
 * The client's Figure 6 draws a stylised route, not a basemap — and on a corridor
 * where five locations sit within eight kilometres and two are twenty away, that is
 * the right call: a true projection would clump the south-west group into a smudge.
 * So the line is a hand-authored spine and every station is placed from its own
 * `map.x/y`, which means adding a location to the fixtures puts it on the map with
 * no drawing.
 *
 * The two corridors are drawn as two bands with a clear lane for the reading cards
 * — each card sits directly over (or under) its own pin, so no card can cover
 * another station, and none can fall off the top of the frame. Every pin also
 * carries its number, which is what makes the map readable on a phone, where the
 * cards move into the list below.
 *
 * The SVG carries *only* the two lines, stretched to the frame. Everything that
 * has to stay legible — the pins, their numbers, the region labels and the reading
 * cards — is HTML positioned from the same percentages on top of it.
 *
 * That split is deliberate. With the pins inside the SVG, a square viewBox letter-
 * boxed inside a 2:1 frame meant a pin at x=75 drew three hundred pixels from the
 * card at left:75%, and no amount of nudging the fixtures could fix it: one layer
 * was measuring the height and the other the width. Stretching the paths alone
 * costs nothing — a bezier does not mind being wider than it is tall — and lets
 * both layers share one coordinate system.
 *
 * Status is never colour alone — each pin carries a shape as well — because this
 * screen gets printed in black and white into a proposal, and read by people who
 * cannot tell amber from green.
 */

/** A reading card's width on every map view. */
export const CARD_W = 168;

const VB_W = 100;
const VB_H = 100;

/** The north-west branch across the top, the south-west corridor along the foot. */
const NORTHWEST = 'M 6,13 C 22,8 40,6 60,8 C 74,9 84,11 95,14';
const SOUTHWEST = 'M 4,94 C 18,91 30,90 44,87 C 58,84 72,81 96,76';

export function CorridorMap({
  stations,
  className,
  showHealth = false,
  onSelect,
}: {
  stations: StationLive[];
  className?: string;
  /** Open the station's quick view instead of its page (client, 9 Nov 2026). */
  onSelect?: (id: StationLive['location']['id']) => void;
  /** Battery and signal on each card — off unless asked for (client, 9 Nov 2026). */
  showHealth?: boolean;
}) {
  const online = stations.filter((s) => s.status !== 'offline').length;
  const cards = useCards();
  const places = useCardPlaces('plain');
  const ids = stations.map((s) => s.location.id);
  // The map's size in pixels: a moved card is placed, and its line drawn, from it.
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const heights = useRef<Record<string, number>>({});
  const [dragging, setDragging] = useState<{ id: string; box: Box } | null>(null);
  const pinAt = (s: StationLive) => ({
    x: (s.location.map.x / 100) * size.w,
    y: (s.location.map.y / 100) * size.h,
  });
  /** Where a moved card sits now, kept inside the map; undefined if it was never moved. */
  const movedBox = (s: StationLive): Box | undefined => {
    const id = s.location.id;
    if (dragging?.id === id) return dragging.box;
    const off = places.offset(id);
    if (!off || !size.w) return undefined;
    const pin = pinAt(s);
    const h = heights.current[id] ?? 100;
    return {
      left: Math.max(0, Math.min(pin.x + off.dx, size.w - CARD_W)),
      top: Math.max(0, Math.min(pin.y + off.dy, size.h - h)),
      w: CARD_W,
      h,
    };
  };
  const open = stations.filter((s) => cards.isOpen(s.location.id));
  return (
    <div
      ref={frame}
      className={cn('relative w-full overflow-hidden rounded-lg border bg-muted/40', className)}
    >
      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        preserveAspectRatio="none"
        className="block h-full w-full"
        role="presentation"
      >
        {/* The north-west branch is drawn dotted, as the client's figure does. */}
        <path
          d={NORTHWEST}
          fill="none"
          stroke="hsl(var(--primary))"
          strokeWidth="1"
          strokeDasharray="1.6 1.6"
          strokeLinecap="round"
          opacity="0.8"
        />
        <path
          d={SOUTHWEST}
          fill="none"
          stroke="hsl(var(--primary))"
          strokeWidth="1.1"
          strokeLinecap="round"
        />
      </svg>

      <p className="absolute left-3 top-2 hidden text-[11px] uppercase tracking-wide text-muted-foreground sm:block">
        Northwest locations
      </p>
      <p className="absolute bottom-2 left-3 hidden text-[11px] uppercase tracking-wide text-muted-foreground sm:block">
        Southwest corridor — Marrickville to Belmore
      </p>

      {/* A moved card's line back to its pin, under the pins and the cards. */}
      <svg
        className="pointer-events-none absolute inset-0 hidden h-full w-full xl:block"
        aria-hidden
      >
        {open.map((s) => {
          const box = movedBox(s);
          if (!box) return null;
          const l = leaderLine(pinAt(s), box);
          return (
            <line
              key={s.location.id}
              {...l}
              stroke="hsl(var(--muted-foreground))"
              strokeWidth={1}
              strokeDasharray="3 2"
            />
          );
        })}
      </svg>

      {/* The pins. Every one carries its number at every width, which is what makes
          the schematic readable on a phone, where the cards move to the list. */}
      {stations.map((s) => (
        <div key={s.location.id} className="contents">
          <StationPin
            station={s}
            onSelect={onSelect}
            cards={cards}
            stem={cards.isOpen(s.location.id) && !movedBox(s)}
          />
        </div>
      ))}

      {/* Reading cards, positioned from the same percentages. Below `xl` there is
          not room for seven of them without overlap, so the map keeps the numbered
          pins and the cards become the list underneath. */}
      <div className="pointer-events-none absolute inset-0 hidden xl:block">
        {open.map((s) => {
          const id = s.location.id;
          const { x, y, labelSide } = s.location.map;
          const box = movedBox(s);
          const pin = pinAt(s);
          return (
            <CardFrame
              key={id}
              locked={places.isLocked(id)}
              moved={Boolean(box)}
              frameRef={(el) => {
                if (el?.offsetHeight) heights.current[id] = el.offsetHeight;
              }}
              style={
                box
                  ? { left: box.left, top: box.top, width: CARD_W }
                  : {
                      left: `${x}%`,
                      top: `${y}%`,
                      width: CARD_W,
                      transform: `translate(-50%, ${labelSide === 'above' ? 'calc(-100% - 22px)' : '22px'})`,
                    }
              }
              onDrag={(b) => setDragging({ id, box: b })}
              onDrop={(b) => {
                places.move(id, { dx: b.left - pin.x, dy: b.top - pin.y });
                setDragging(null);
              }}
            >
              <StationCardBody
                station={s}
                showHealth={showHealth}
                onSelect={onSelect}
                onClose={() => cards.close(id)}
                lock={{
                  locked: places.isLocked(id),
                  onChange: (locked) => places.setLocked(id, locked),
                }}
              />
            </CardFrame>
          );
        })}
      </div>

      <MapControls
        anyOpen={ids.some(cards.isOpen)}
        onToggleAll={() => cards.toggleAll(ids)}
        onReset={places.anyMoved ? places.reset : undefined}
      >
        <LegendBody online={online} total={stations.length} />
      </MapControls>
    </div>
  );
}

export type Select = (id: StationLive['location']['id']) => void;

/**
 * A plain click opens the quick view over the map; a modified click (new tab,
 * new window) still follows the link to the station page.
 */
export function quickView(station: StationLive, onSelect?: Select) {
  return (e: React.MouseEvent) => {
    if (!onSelect || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    onSelect(station.location.id);
  };
}

const TONE_RING: Record<string, string> = {
  alert: 'border-sev-alert text-sev-alert-strong',
  warning: 'border-sev-warning text-sev-warning-strong',
  offline: 'border-sev-offline text-sev-offline-strong',
  normal: 'border-sev-normal text-sev-normal-strong',
};

/** The numbered ring in the station's status colour — the same on every map view. */
export function PinFace({ station }: { station: StationLive }) {
  const tone = stationTone(station.status);
  return (
    <>
      <span
        className={cn(
          'flex h-7 w-7 items-center justify-center rounded-full border-2 bg-card text-xs font-bold shadow-sm',
          TONE_RING[tone],
        )}
        aria-hidden
      >
        {station.location.ordinal}
      </span>
      {/* Shape, not just hue: an alert carries a triangle a colour-blind reader
        (or a monochrome printout) can still see. */}
      {tone === 'alert' ? (
        <span
          className="absolute -left-2.5 -top-1 text-[11px] leading-none text-sev-alert"
          aria-hidden
        >
          ▲
        </span>
      ) : null}
      {tone === 'offline' ? (
        <span
          className="absolute -left-2.5 -top-1 text-[11px] leading-none text-sev-offline"
          aria-hidden
        >
          ⊘
        </span>
      ) : null}
    </>
  );
}

function StationPin({
  station,
  onSelect,
  cards,
  stem,
}: {
  station: StationLive;
  onSelect?: Select;
  cards: Cards;
  /** The short line to a card in its usual place; a moved card has a line of its own. */
  stem: boolean;
}) {
  const { x, y, labelSide } = station.location.map;
  return (
    <Link
      href={`/stations/${station.location.id}`}
      onClick={pinClick(station.location.id, cards, quickView(station, onSelect))}
      title={station.location.name}
      className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      style={{ left: `${x}%`, top: `${y}%` }}
    >
      <span className="sr-only">{station.location.name}</span>
      <PinFace station={station} />
      {/* A stem pointing at this station's card, so pin and reading read as one. */}
      {stem ? (
        <span
          className={cn(
            'absolute left-1/2 hidden w-px -translate-x-1/2 bg-border xl:block',
            labelSide === 'above' ? 'bottom-7 h-4' : 'top-7 h-4',
          )}
          aria-hidden
        />
      ) : null}
    </Link>
  );
}

/** The reading card itself — the same on the plain, map and satellite views. */
export function StationCardBody({
  station,
  showHealth,
  onSelect,
  onClose,
  lock,
}: {
  station: StationLive;
  showHealth: boolean;
  onSelect?: Select;
  /** The card's ×, on the map views (client, 11 Nov 2026). */
  onClose?: () => void;
  /** The "Lock position" box: untick to drag the card (client, 28 Dec 2026). */
  lock?: { locked: boolean; onChange: (locked: boolean) => void };
}) {
  const tone = stationTone(station.status);
  /* The order the client's Figure 6 lists them in, and never more than four
     measurements — a card that grows past that stops being glanceable. */
  const ORDER = ['rainfall', 'water_level', 'temperature', 'wind_mean', 'float_switch'];
  const shown = forCard(
    station.readings
      .filter((r) => ORDER.includes(r.parameter))
      .sort((a, b) => ORDER.indexOf(a.parameter) - ORDER.indexOf(b.parameter)),
  );

  return (
    <div
      className={cn(
        'relative rounded-md border bg-card/95 shadow-sm backdrop-blur-sm transition-shadow hover:shadow-md',
        lock && !lock.locked && 'border-primary shadow-md ring-2 ring-primary/30',
      )}
    >
      {onClose ? <CardClose name={station.location.name} onClose={onClose} /> : null}
      <Link
        href={`/stations/${station.location.id}`}
        onClick={quickView(station, onSelect)}
        draggable={false}
        className="block rounded-md p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="mb-1 flex items-start justify-between gap-1">
          {/* Wrapping, not truncating: "Marrickville–Dulwich Hill" was an ellipsis
          on every screen, and a location you cannot name is not on the map. */}
          <span className="text-xs font-semibold leading-tight">
            <span className="text-muted-foreground">{station.location.ordinal}.</span>{' '}
            {station.location.name}
          </span>
          <span className="mt-0.5 flex shrink-0 items-center gap-1">
            {maintenanceNow(station.location.id).on ? (
              <Wrench
                className="h-3 w-3 text-sev-warning-strong"
                aria-label="In maintenance mode"
              />
            ) : null}
            <StatusDot tone={tone} />
          </span>
        </div>
        <dl className="space-y-0.5">
          {shown.map((r) => (
            <div
              key={r.sensorId + r.parameter}
              className="flex items-baseline justify-between gap-2 text-[11px]"
            >
              <dt className="truncate text-muted-foreground">
                {shortLabel(r.parameter)}
                {shortTag(shown, r)}
                {r.commissioning ? <NewTag /> : null}
              </dt>
              <dd
                className={cn(
                  'tabular font-medium',
                  r.status === 'alert' && 'text-sev-alert-strong',
                  r.status === 'warning' && 'text-sev-warning-strong',
                )}
              >
                {renderValue(r.parameter, r.value)}
                {/* Figure 6: each reading is shown against its line. */}
                {LINE[r.parameter] !== undefined ? (
                  <span className="font-normal text-muted-foreground"> /{LINE[r.parameter]}</span>
                ) : null}
                <span className="ml-0.5 font-normal text-muted-foreground">{r.unit}</span>
                {r.status === 'alert' ? ' ▲' : ''}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-1 truncate text-[11px] text-muted-foreground">
          {showHealth
            ? `batt ${station.location.loggers[0].batteryPct}% · ${station.location.loggers[0].signal.network} ${station.location.loggers[0].signal.rssiDbm} · `
            : 'updated '}
          {fmtRelative(station.updatedAt, station.updatedAt + 30_000)}
        </p>
      </Link>
      {lock ? (
        <CardLock name={station.location.name} locked={lock.locked} onChange={lock.onChange} />
      ) : null}
    </div>
  );
}

/** Top right of every map view: hide/show the cards, and the legend. Cards only
 *  show from xl, so the controls do too. */
export function MapControls({
  anyOpen,
  onToggleAll,
  onReset,
  children,
}: {
  anyOpen: boolean;
  onToggleAll: () => void;
  /** Present once a card has been moved. */
  onReset?: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="absolute right-3 top-3 z-10 hidden items-start gap-2 xl:flex">
      {onReset ? <ResetPlaces onReset={onReset} /> : null}
      <CardsToggle anyOpen={anyOpen} onToggle={onToggleAll} />
      <MapLegend>{children}</MapLegend>
    </div>
  );
}

/** What the legend says — shared by the plain, map and satellite views. */
export function LegendBody({ online, total }: { online: number; total: number }) {
  return (
    <>
      <p className="mb-1.5 text-muted-foreground">
        {online}/{total} locations reporting · refresh 10 min
      </p>
      <ul className="space-y-1">
        <li className="flex items-center gap-2">
          <StatusDot tone="normal" /> Normal — within thresholds
        </li>
        <li className="flex items-center gap-2">
          <StatusDot tone="warning" /> Approaching threshold
        </li>
        <li className="flex items-center gap-2">
          <StatusDot tone="alert" /> Alert active
        </li>
        <li className="flex items-center gap-2">
          <StatusDot tone="offline" /> Sensor offline
        </li>
      </ul>
      <p className="mt-2 border-t pt-1.5 text-muted-foreground">
        Readings shown as value /threshold
        <br />
        Rain mm/hr · Wind km/h · Temp °C · Level mm
      </p>
      <p
        className={cn(
          'mt-2 flex items-center gap-1.5 border-t pt-1.5 text-muted-foreground',
          !SHOW_EXTRAS && 'hidden',
        )}
      >
        <Wrench className="h-3 w-3 text-sev-warning-strong" aria-hidden /> maintenance mode
      </p>
    </>
  );
}

/** The line each card reading is judged against — the same numbers the rules use. */
const LINE: Record<string, number> = {
  rainfall: THRESHOLDS.rainfall.intensity.value,
  water_level: THRESHOLDS.flood.standingWaterMm,
  temperature: THRESHOLDS.temperature.heat1.value,
  wind_mean: THRESHOLDS.wind.gustWarn.value,
};

function shortLabel(parameter: string): string {
  switch (parameter) {
    case 'rainfall':
      return 'Rain';
    case 'water_level':
      // "Level", so "Level down +18 /80 mm" fits the card width.
      return 'Level';
    case 'temperature':
      return 'Temp';
    case 'wind_mean':
      return 'Wind';
    case 'float_switch':
      return 'Float';
    default:
      return parameter;
  }
}

function renderValue(parameter: string, value: number | null): string {
  if (value === null) return '–';
  if (parameter === 'water_level') return fmtSigned(value);
  if (parameter === 'float_switch') return value === 1 ? 'WET' : 'DRY';
  if (parameter === 'temperature') return fmtValue(value, 1);
  return fmtInt(value);
}

/** On a card: a sensor just added, shown for checking, raising no alert yet. */
export function NewTag() {
  return (
    <span
      className="ml-1 font-medium text-sev-info-strong"
      title="Commissioning: raises no alert until it is put in service"
    >
      new
    </span>
  );
}
