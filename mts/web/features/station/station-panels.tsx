'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowUp, Info } from 'lucide-react';
import type {
  AlertEvent,
  LiveReading,
  Logger,
  StationLive,
  VigilanceStatus,
} from '@/lib/api/types';
import {
  PARAMETER_LABELS,
  buildSeries,
  compass,
  getVigilance,
  listEvents,
  rainTotalsNow,
} from '@/lib/api/endpoints';
import { SeriesChart } from '@/components/charts/series';
import { Meter } from '@/components/charts/meter';
import { StatusPill, readingTone } from '@/components/status/status-pill';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useDataRevision } from '@/lib/use-data';
import { fmtDateTime, fmtInt, fmtSigned, fmtValue } from '@/lib/format';
import { THRESHOLDS, THRESHOLD_LABELS } from '@/lib/mock/seed/thresholds';
import { cn } from '@/lib/utils';
import { STATIONS_BY_ID } from '@/lib/mock/seed/stations';
import { SERIES } from '@/lib/viz/roles';
import { levelThresholds } from './station-charts';
import { grouped, namedLabel, pointLabel, sensorTag } from './reading-card';

/**
 * The station page, grouped (client, 10 Nov 2026: "Please put some thought on this
 * screen. The presentation does not seem very well thought").
 *
 * Read top to bottom it answers: is this station OK → if not, what is wrong → how
 * are flood, rain, wind and weather → is the station itself healthy. Each panel
 * holds one theme: its status, one or two big numbers, the line they are judged
 * against, and one chart with that line drawn. Only what the proposal asks for is
 * shown; instrument models and tip counts sit behind the ⓘ.
 *
 * A station can have two of the same sensor (client, 14 Dec 2026): each then shows
 * its own numbers under its name, and its own line on the panel's one chart.
 */

type Tone = 'normal' | 'warning' | 'alert';
const SILENT_MS = 15 * 60_000;

const worst = (rs: (LiveReading | undefined)[]): Tone =>
  rs.some((r) => r?.status === 'alert')
    ? 'alert'
    : rs.some((r) => r?.status === 'warning')
      ? 'warning'
      : 'normal';

const EDGE: Record<Tone, string> = {
  alert: 'border-l-4 border-l-sev-alert',
  warning: 'border-l-4 border-l-sev-warning',
  normal: '',
};

export function silentLogger(l: Logger, now: number): boolean {
  return now - l.lastSeen > SILENT_MS;
}

// ── the frame every panel shares ────────────────────────────────────────────

function Panel({
  id,
  title,
  tone,
  children,
  className,
}: {
  id: string;
  title: string;
  tone: Tone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      id={id}
      className={cn('min-w-0 scroll-mt-20 rounded-lg border bg-card p-4', EDGE[tone], className)}
    >
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        <StatusPill tone={readingTone(tone)} size="sm" />
      </header>
      {children}
    </section>
  );
}

/** A big figure: name, value, unit, and (optionally) the detail a technician wants behind ⓘ. */
function Figure({
  label,
  value,
  unit,
  tone = 'normal',
  sub,
  detail,
  size = 'lg',
}: {
  label: string;
  value: string;
  unit?: string;
  tone?: Tone;
  sub?: ReactNode;
  detail?: string;
  size?: 'lg' | 'md';
}) {
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        {label}
        {detail ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`About ${label}`}
              >
                <Info className="h-3.5 w-3.5" aria-hidden />
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs text-xs">{detail}</TooltipContent>
          </Tooltip>
        ) : null}
      </p>
      <p
        className={cn(
          'tabular font-semibold leading-tight',
          size === 'lg' ? 'text-3xl' : 'text-xl',
          tone === 'alert' && 'text-sev-alert-strong',
          tone === 'warning' && 'text-sev-warning-strong',
        )}
      >
        {value}
        {unit ? (
          <span className="ml-1 text-sm font-normal text-muted-foreground">{unit}</span>
        ) : null}
        {tone === 'alert' ? <span className="ml-1 text-base">▲</span> : null}
      </p>
      {sub ? <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p> : null}
    </div>
  );
}

function ChartCaption({ children }: { children: ReactNode }) {
  return <p className="mb-1 mt-4 text-xs font-medium text-muted-foreground">{children}</p>;
}

const tone = (r?: LiveReading): Tone =>
  r?.status === 'alert' ? 'alert' : r?.status === 'warning' ? 'warning' : 'normal';
const modelOf = (station: StationLive, r?: LiveReading) =>
  r
    ? station.location.sensors.find((s) => s.sensorId === r.sensorId && s.parameter === r.parameter)
        ?.model
    : undefined;

const of = (station: StationLive, ...parameters: LiveReading['parameter'][]) =>
  station.readings.filter((r) => parameters.includes(r.parameter));
/** Changes when a sensor is added or taken out, so the charts are drawn again. */
const idsOf = (rs: LiveReading[]) => rs.map((r) => r.sensorId).join();

/** Colours for the sensors after the first, clear of every panel's own colour. */
const otherColor = (i: number) => [SERIES[1], SERIES[4], SERIES[3]][(i - 1) % 3];

/** A second sensor's line: the same colour, dashed; from the third, a colour of its own. */
const lineStyle = (i: number) => (i < 2 ? { dashed: i === 1 } : { color: otherColor(i) });

/**
 * The sensor's name over its numbers — where there is another to tell it from, or
 * where it is new and not yet in service.
 */
function SensorName({
  show,
  commissioning,
  children,
}: {
  show: boolean;
  commissioning?: boolean;
  children: ReactNode;
}) {
  if (!show && !commissioning) return null;
  return (
    <h3 className="mb-1 flex flex-wrap items-center gap-2 text-sm font-medium">
      {children}
      {commissioning ? <NewBadge /> : null}
    </h3>
  );
}

/** A sensor just added: its reading is shown, but it raises no alert yet. */
function NewBadge() {
  return (
    <span
      className="rounded-full bg-sev-info-tint px-2 py-0.5 text-[11px] font-medium text-sev-info-strong"
      title="Commissioning: shown for checking. It raises no alert until it is put in service."
    >
      New · not in service yet
    </span>
  );
}

// ── 1. what is wrong, and is the station healthy ────────────────────────────

const PANEL_OF: Record<string, string> = {
  water_level: 'flood',
  float_switch: 'flood',
  rainfall: 'rain',
  wind_mean: 'wind',
  wind_gust: 'wind',
  temperature: 'weather',
  humidity: 'weather',
  pressure: 'weather',
};

export function StatusSummary({ station, now }: { station: StationLive; now: number }) {
  const flagged = grouped(station.readings).filter(
    (r) => r.status === 'alert' || r.status === 'warning',
  );
  const quiet = station.location.loggers.filter((l) => silentLogger(l, now));
  return (
    <section className="rounded-lg border bg-card">
      <div
        className={cn(
          'flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2.5 text-sm',
          flagged.some((r) => r.status === 'alert')
            ? 'bg-sev-alert-tint'
            : flagged.length
              ? 'bg-sev-warning-tint'
              : 'bg-sev-normal-tint',
        )}
      >
        {flagged.length ? (
          flagged.map((r) => (
            <a
              key={r.sensorId + r.parameter}
              href={`#${PANEL_OF[r.parameter] ?? 'flood'}`}
              className={cn(
                'font-medium hover:underline',
                r.status === 'alert' ? 'text-sev-alert-strong' : 'text-sev-warning-strong',
              )}
            >
              {r.status === 'alert' ? '▲ ' : '● '}
              {PARAMETER_LABELS[r.parameter]}
              {sensorTag(station.readings, r) ? ` (${sensorTag(station.readings, r)})` : ''}{' '}
              {valueText(r)} —{' '}
              {r.status === 'alert' ? 'over its alert threshold' : 'approaching its threshold'}
            </a>
          ))
        ) : (
          <p className="font-medium text-sev-normal-strong">
            ✓ All readings within their thresholds
          </p>
        )}
        {quiet.length ? (
          <p className="font-medium text-sev-warning-strong">
            ● No data from {quiet.map((l) => l.id).join(', ')} for over 15 minutes
          </p>
        ) : null}
      </div>
      {/* Station health: the station itself, not a reading — a strip, not a card. */}
      <dl className="flex flex-col gap-y-1.5 px-4 py-2 text-xs">
        {station.location.loggers.map((l) => {
          const silent = silentLogger(l, now);
          return (
            <div key={l.id} className="flex flex-wrap items-center gap-x-5 gap-y-0.5">
              <span className="font-semibold text-foreground">
                {station.location.loggers.length > 1
                  ? (pointLabel(`-${l.id.includes('UP') ? 'UP' : 'DN'}-`) ?? l.label)
                  : 'Station health'}
              </span>
              <span>
                <span className="text-muted-foreground">Battery </span>
                <span className="tabular font-medium">{l.batteryPct}%</span>
                <span className="text-muted-foreground">
                  {' '}
                  · {l.charging ? 'solar charging' : 'on battery'}
                </span>
              </span>
              <span>
                <span className="text-muted-foreground">Signal </span>
                <span className="tabular font-medium">
                  {l.signal.network} {l.signal.rssiDbm} dBm
                </span>
                <span className="text-muted-foreground">
                  {' '}
                  ({l.signal.rssiDbm >= -85 ? 'good' : l.signal.rssiDbm >= -100 ? 'fair' : 'poor'})
                </span>
              </span>
              <span className={cn(silent && 'font-medium text-sev-warning-strong')}>
                {silent ? (
                  `No data since ${fmtDateTime(l.lastSeen)} — logger or network`
                ) : (
                  <>
                    <span className="text-muted-foreground">Last connected </span>
                    <span className="tabular font-medium">{fmtDateTime(l.lastSeen)}</span>
                  </>
                )}
              </span>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function valueText(r: LiveReading): string {
  if (r.value === null) return '–';
  if (r.parameter === 'float_switch') return r.value === 1 ? 'WET' : 'DRY';
  if (r.parameter === 'water_level') return `${fmtSigned(r.value)} mm`;
  return `${fmtValue(r.value, r.parameter === 'wind_mean' || r.parameter === 'wind_gust' ? 0 : 1)} ${r.unit}`;
}

// ── 2. flood ────────────────────────────────────────────────────────────────

const MARK: Record<string, string> = {
  'evt-duty-start': 'Duty pump on',
  'evt-standby-start': 'Standby on',
  'evt-rail-foot': 'Rail foot',
  'evt-rail-foot-clear': 'Below rail foot',
  'evt-trending-down': 'Trending down',
  'evt-pumps-off': 'Pumps off',
  'evt-canterbury-ptz': 'Standing water',
  'evt-dulwich-watch': 'Rise watch',
};

export function FloodPanel({ station, now }: { station: StationLive; now: number }) {
  const revision = useDataRevision();
  const minute = Math.floor(now / 60_000);
  const levels = station.readings.filter((r) => r.parameter === 'water_level');
  const floats = station.readings.filter((r) => r.parameter === 'float_switch');
  const [events, setEvents] = useState<AlertEvent[]>([]);
  useEffect(() => {
    listEvents({ locationId: station.location.id, withinDays: 1, pageSize: 100 }).then((p) =>
      setEvents(p.items),
    );
  }, [station.location.id, minute, revision]);
  const series = useMemo(
    () =>
      levels.map((r) => ({
        id: r.sensorId,
        label: levels.length > 1 ? (sensorTag(station.readings, r) ?? r.name) : 'Water level',
        points: buildSeries(
          'water_level',
          station.location.id,
          now - 3 * 3_600_000,
          now,
          120,
          r.sensorId,
        ),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [station.location.id, minute, idsOf(levels)],
  );
  if (!levels.length && !floats.length) return null;

  const lines = levelThresholds(station.location).sort((a, b) => a.value - b.value);
  /* Each radar beside the float switch at the same point; whatever is left over —
     a second float, or a float with no radar — gets a place of its own. */
  const wheres = [...new Set([...levels, ...floats].map((r) => pointLabel(r.sensorId)))];
  const points = wheres.flatMap((where) => {
    const lv = levels.filter((r) => pointLabel(r.sensorId) === where);
    const fl = floats.filter((r) => pointLabel(r.sensorId) === where);
    return Array.from({ length: Math.max(lv.length, fl.length) }, (_, i) => ({
      where,
      lv: lv[i] as LiveReading | undefined,
      float: fl[i] as LiveReading | undefined,
    }));
  });
  const named = (r: LiveReading, what: string) =>
    namedLabel(station.readings, r, what) + (r.commissioning ? ' · new, not in service yet' : '');
  const markers = events
    .filter((e) => MARK[e.id])
    .map((e) => ({
      t: e.t,
      label: MARK[e.id],
      tone: e.severity === 'alert' ? ('alert' as const) : ('info' as const),
    }));
  const on = events.find((e) => e.id === 'evt-duty-start')?.t;
  const off = events.find((e) => e.id === 'evt-pumps-off')?.t;

  return (
    <Panel id="flood" title="Flood" tone={worst([...levels, ...floats])}>
      <div className={cn('grid gap-4', points.length > 1 && 'sm:grid-cols-2')}>
        {points.map(({ lv, float }) => {
          const next =
            !lv || lv.value === null ? undefined : lines.find((l) => l.value > (lv.value ?? 0));
          return (
            <div
              key={(lv ?? float)!.sensorId}
              className="flex flex-wrap items-start gap-x-8 gap-y-3"
            >
              {lv ? (
                <Figure
                  label={named(lv, 'Water level')}
                  value={lv.value === null ? '–' : fmtSigned(lv.value)}
                  unit="mm"
                  tone={tone(lv)}
                  detail={`${modelOf(station, lv)}.`}
                  sub={
                    lv.value === null
                      ? 'No radar data — flood alerting continues from the float switch'
                      : next
                        ? `${fmtInt(next.value - lv.value)} mm below ${next.label}`
                        : `Above ${lines[lines.length - 1].label}`
                  }
                />
              ) : null}
              {float ? (
                <Figure
                  label={named(float, 'Float switch')}
                  value={float.value === 1 ? 'WET' : 'DRY'}
                  tone={tone(float)}
                  size="md"
                  detail={`${modelOf(station, float)}. ${float.note ?? ''}`}
                  sub={
                    float.note?.includes('DISAGREE') ? (
                      <span className="font-semibold text-sev-alert-strong">
                        Disagrees with the radar
                      </span>
                    ) : float.note?.includes('agree') ? (
                      'Agrees with the radar'
                    ) : undefined
                  }
                />
              ) : null}
            </div>
          );
        })}
      </div>
      {series.length ? (
        <>
          <ChartCaption>Water level — last 3 hours (mm)</ChartCaption>
          <SeriesChart
            height={220}
            series={series.map((s, i) => ({
              key: s.id,
              label: s.label,
              points: s.points,
              parameter: 'water_level' as const,
              kind: series.length > 1 ? undefined : ('area' as const),
              ...lineStyle(i),
            }))}
            thresholds={levelThresholds(station.location)}
            markers={markers}
            bands={
              station.location.pumpStation && on
                ? [{ from: on, to: off ?? now, label: 'pumps running', tone: 'warning' as const }]
                : []
            }
            emptyText="No radar data in this period: flood alerting continues from the float switch."
          />
        </>
      ) : null}
    </Panel>
  );
}

// ── 3. rain ─────────────────────────────────────────────────────────────────

export function RainPanel({ station, now }: { station: StationLive; now: number }) {
  const gauges = of(station, 'rainfall');
  const r = gauges[0] as LiveReading | undefined;
  const minute = Math.floor(now / 60_000);
  const revision = useDataRevision();
  const [vig, setVig] = useState<VigilanceStatus | null>(null);
  useEffect(() => {
    if (!r) return;
    getVigilance().then((all) =>
      setVig(all.find((v) => v.locationId === station.location.id) ?? null),
    );
  }, [station.location.id, minute, revision, r]);
  const day = useMemo(
    () =>
      gauges.map((g) => ({
        id: g.sensorId,
        name: g.name,
        points: buildSeries(
          'rainfall',
          station.location.id,
          now - 24 * 3_600_000,
          now,
          49,
          g.sensorId,
        ),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [station.location.id, Math.floor(minute / 10), gauges.map((g) => g.sensorId + g.name).join()],
  );
  if (!r) return null;
  const two = gauges.length > 1;
  // The rules run on the gauge the station was set up with, not on one added later.
  const ruleGauge = gauges.find((g) =>
    STATIONS_BY_ID[station.location.id].sensors.some((x) => x.sensorId === g.sensorId),
  );
  // A rule over its line is an alert; one in its vigilance countdown still needs watching.
  const rules = ruleGauge ? (vig?.rules ?? []) : [];
  const rainTone: Tone =
    worst(gauges) === 'alert' || rules.some((x) => x.state === 'breached')
      ? 'alert'
      : worst(gauges) === 'warning' || rules.some((x) => x.state === 'vigilance')
        ? 'warning'
        : 'normal';
  const mm = (v: number | null) => (v === null ? '–' : fmtValue(v, 1));

  return (
    <Panel id="rain" title="Rain" tone={rainTone}>
      <div className={cn('grid gap-4', two && 'sm:grid-cols-2')}>
        {gauges.map((g) => {
          const totals = rainTotalsNow(station.location.id, g.sensorId);
          return (
            <div key={g.sensorId} className="min-w-0">
              <SensorName show={two} commissioning={g.commissioning}>
                {g.name}
              </SensorName>
              <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
                <Figure
                  label="Rainfall, last hour"
                  value={mm(g.value)}
                  unit="mm/hr"
                  tone={tone(g)}
                  detail={`${modelOf(station, g)}. ${g.note ?? ''}`}
                  sub={`Alert at ≥ ${THRESHOLDS.rainfall.intensity.value} mm/hr`}
                />
                <dl className="flex gap-5 text-xs">
                  {(
                    [
                      ['10 min', totals.m10],
                      ['6 h', totals.h6],
                      ['24 h', totals.h24],
                    ] as const
                  ).map(([label, v]) => (
                    <div key={label}>
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="tabular text-base font-semibold">
                        {mm(v)}{' '}
                        <span className="text-xs font-normal text-muted-foreground">mm</span>
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          );
        })}
      </div>
      {rules.length && two ? (
        <p className="mt-4 text-xs text-muted-foreground">Alert rules, from {ruleGauge!.name}</p>
      ) : null}
      {rules.length ? (
        <div className={cn('grid gap-3 sm:grid-cols-3', two ? 'mt-1.5' : 'mt-4')}>
          {rules.map((rule) => (
            <Meter
              key={rule.id}
              label={`Rain in ${rule.windowLabel}`}
              sublabel={rule.state === 'vigilance' ? 'vigilance running' : undefined}
              value={rule.tallyMm}
              limit={rule.thresholdMm}
              unit="mm"
              compact
            />
          ))}
        </div>
      ) : null}
      <ChartCaption>Rainfall — last 24 hours, rolling 1-hour total (mm)</ChartCaption>
      <SeriesChart
        height={160}
        series={day.map((g, i) => ({
          key: g.id,
          label: two ? g.name : 'Rainfall',
          points: g.points,
          parameter: 'rainfall' as const,
          kind: 'bar' as const,
          /* One gauge's bars turn red over the line. Two gauges need their colours to
             say which is which, so there the drawn line alone shows it. */
          ...(two
            ? { color: i ? otherColor(i) : undefined }
            : { alertAbove: THRESHOLDS.rainfall.intensity.value }),
        }))}
        thresholds={[
          {
            value: THRESHOLDS.rainfall.intensity.value,
            label: THRESHOLD_LABELS.rainIntensity,
            tone: 'critical',
          },
        ]}
      />
    </Panel>
  );
}

// ── 4. wind ─────────────────────────────────────────────────────────────────

export function WindPanel({ station, now }: { station: StationLive; now: number }) {
  const winds = of(station, 'wind_mean', 'wind_gust', 'wind_dir');
  const ids = [...new Set(winds.map((r) => r.sensorId))];
  const sensors = ids.map((id) => {
    const at = (p: LiveReading['parameter']) =>
      winds.find((r) => r.sensorId === id && r.parameter === p);
    return {
      id,
      name: winds.find((r) => r.sensorId === id)!.name,
      commissioning: winds.find((r) => r.sensorId === id)!.commissioning,
      mean: at('wind_mean'),
      gust: at('wind_gust'),
      dir: at('wind_dir'),
    };
  });
  const two = sensors.length > 1;
  const minute = Math.floor(now / 60_000);
  const day = useMemo(() => {
    const from = now - 24 * 3_600_000;
    return sensors.flatMap(({ id, name }, i) => {
      // Mean solid, gust dashed; a second anemometer is the second colour.
      const color = i ? otherColor(i) : undefined;
      return [
        {
          key: `${id}-mean`,
          label: two ? `${name} — mean` : 'Mean',
          points: buildSeries('wind_mean', station.location.id, from, now, 97, id),
          parameter: 'wind_mean' as const,
          color,
        },
        {
          key: `${id}-gust`,
          label: two ? `${name} — gust` : 'Gust',
          points: buildSeries('wind_gust', station.location.id, from, now, 97, id),
          parameter: 'wind_gust' as const,
          dashed: true,
          color,
        },
      ];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [station.location.id, Math.floor(minute / 10), sensors.map((x) => x.id + x.name).join()]);
  if (!sensors.length) return null;
  const W = THRESHOLDS.wind;

  return (
    <Panel id="wind" title="Wind" tone={worst(winds)}>
      <div className="space-y-4">
        {sensors.map(({ id, name, commissioning, mean, gust, dir }) => (
          <div key={id}>
            <SensorName show={two} commissioning={commissioning}>
              {name}
            </SensorName>
            <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
              {mean ? (
                <Figure
                  label="Speed (2-min mean)"
                  value={fmtValue(mean.value, 0)}
                  unit="km/h"
                  tone={tone(mean)}
                  detail={`${modelOf(station, mean)}, 10 m.`}
                />
              ) : null}
              {gust ? (
                <Figure
                  label="Gust (3-second)"
                  value={fmtValue(gust.value, 0)}
                  unit="km/h"
                  tone={tone(gust)}
                  sub={`TSR at ≥ ${W.gustWarn.value} / ${W.gustAlert.value} · block line ≥ ${W.extreme.value}`}
                />
              ) : null}
              {dir && dir.value !== null ? (
                <div className="flex items-center gap-3">
                  {/* The arrow points where the wind is GOING; the words say where it is FROM. */}
                  <span
                    className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border"
                    aria-hidden
                  >
                    <ArrowUp
                      className="h-6 w-6 text-[hsl(var(--chart-7))]"
                      style={{ transform: `rotate(${(dir.value + 180) % 360}deg)` }}
                    />
                  </span>
                  <div>
                    <p className="text-xs text-muted-foreground">Direction</p>
                    <p className="tabular text-xl font-semibold">
                      {compass(dir.value)}{' '}
                      <span className="text-sm font-normal text-muted-foreground">
                        {fmtInt(dir.value)}°
                      </span>
                    </p>
                    <p className="text-xs text-muted-foreground">where it blows from</p>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      <ChartCaption>Wind — last 24 hours (km/h) · solid: mean · dashed: gust</ChartCaption>
      <SeriesChart
        height={180}
        series={day}
        thresholds={[
          { value: W.gustWarn.value, label: THRESHOLD_LABELS.windGust, tone: 'critical' },
        ]}
      />
    </Panel>
  );
}

// ── 5. weather ──────────────────────────────────────────────────────────────

export function WeatherPanel({ station, now }: { station: StationLive; now: number }) {
  const readings = of(station, 'temperature', 'humidity', 'pressure');
  const ids = [...new Set(readings.map((r) => r.sensorId))];
  const sensors = ids.map((id) => {
    const at = (p: LiveReading['parameter']) =>
      readings.find((r) => r.sensorId === id && r.parameter === p);
    return {
      id,
      name: readings.find((r) => r.sensorId === id)!.name,
      commissioning: readings.find((r) => r.sensorId === id)!.commissioning,
      temp: at('temperature'),
      rh: at('humidity'),
      pres: at('pressure'),
    };
  });
  const two = sensors.length > 1;
  const minute = Math.floor(now / 60_000);
  const day = useMemo(
    () =>
      sensors
        .filter((x) => x.temp)
        .map(({ id, name }, i) => ({
          key: id,
          label: two ? name : 'Temperature',
          points: buildSeries(
            'temperature',
            station.location.id,
            now - 24 * 3_600_000,
            now,
            97,
            id,
          ),
          parameter: 'temperature' as const,
          kind: two ? undefined : ('area' as const),
          ...lineStyle(i),
        })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [station.location.id, Math.floor(minute / 10), sensors.map((x) => x.id + x.name).join()],
  );
  if (!sensors.length) return null;
  const T = THRESHOLDS.temperature;

  return (
    <Panel id="weather" title="Weather" tone={worst(readings)}>
      <div className="space-y-4">
        {sensors.map(({ id, name, commissioning, temp, rh, pres }) => (
          <div key={id}>
            <SensorName show={two} commissioning={commissioning}>
              {name}
            </SensorName>
            <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
              {temp ? (
                <Figure
                  label="Air temperature"
                  value={fmtValue(temp.value, 1)}
                  unit="°C"
                  tone={tone(temp)}
                  detail={`${modelOf(station, temp)}, 1.5–2 m above rail.`}
                  sub={`Heat alerts at ≥ ${T.heat1.value} / ${T.heat2.value} °C`}
                />
              ) : null}
              {rh ? (
                <Figure label="Humidity" value={fmtValue(rh.value, 0)} unit="%RH" size="md" />
              ) : null}
              {pres ? (
                <Figure
                  label="Pressure"
                  value={fmtValue(pres.value, 1)}
                  unit="hPa"
                  size="md"
                  sub={pres.note}
                />
              ) : null}
            </div>
          </div>
        ))}
      </div>
      {day.length ? (
        <>
          <ChartCaption>Air temperature — last 24 hours (°C)</ChartCaption>
          <SeriesChart
            height={180}
            series={day}
            thresholds={[
              { value: T.heat1.value, label: THRESHOLD_LABELS.tempHeat1, tone: 'critical' },
            ]}
          />
        </>
      ) : null}
    </Panel>
  );
}
