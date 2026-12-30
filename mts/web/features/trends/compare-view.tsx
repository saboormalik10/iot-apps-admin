'use client';

import { scopedStations } from '@/lib/mock/store';
import { useMemo } from 'react';
import type { ParameterId, Reading } from '@/lib/api/types';
import { buildSeries, stationName, statusFor } from '@/lib/api/endpoints';
import { ChartFrame } from '@/components/charts/chart-frame';
import { SeriesChart, type SeriesSpec, type ThresholdMark } from '@/components/charts/series';
import { fmtDateTime, fmtValue } from '@/lib/format';
import { THRESHOLDS } from '@/lib/mock/seed/thresholds';
import { SERIES } from '@/lib/viz/roles';

/**
 * By parameter (client, 27 Nov 2026): pick one measurement and every station
 * that has it is a line on the one chart, so the locations compare at a glance.
 */

const F = THRESHOLDS.flood;

export const COMPARABLE: {
  id: ParameterId;
  label: string;
  unit: string;
  kind?: 'bar';
  thresholds: ThresholdMark[];
}[] = [
  {
    id: 'water_level',
    label: 'Water level',
    unit: 'mm',
    thresholds: [
      { value: F.railFootMm, label: `rail foot ${F.railFootMm} mm (block line)`, tone: 'critical' },
      {
        value: F.standingWaterMm,
        label: `standing water +${F.standingWaterMm} mm`,
        tone: 'setpoint',
      },
    ],
  },
  {
    id: 'rainfall',
    label: 'Rainfall (1-hour total)',
    unit: 'mm/hr',
    kind: 'bar',
    thresholds: [
      {
        value: THRESHOLDS.rainfall.intensity.value,
        label: `≥ ${THRESHOLDS.rainfall.intensity.value} mm/hr`,
        tone: 'critical',
      },
    ],
  },
  {
    id: 'temperature',
    label: 'Air temperature',
    unit: '°C',
    thresholds: [
      {
        value: THRESHOLDS.temperature.heat1.value,
        label: `≥ ${THRESHOLDS.temperature.heat1.value} °C`,
        tone: 'critical',
      },
    ],
  },
  { id: 'humidity', label: 'Relative humidity', unit: '%RH', thresholds: [] },
  { id: 'wind_mean', label: 'Wind speed (2-min mean)', unit: 'km/h', thresholds: [] },
  {
    id: 'wind_gust',
    label: 'Wind gust (3-second)',
    unit: 'km/h',
    thresholds: [
      {
        value: THRESHOLDS.wind.gustWarn.value,
        label: `≥ ${THRESHOLDS.wind.gustWarn.value} km/h`,
        tone: 'critical',
      },
    ],
  },
];

/**
 * Colour follows the station, never its place in the list, so a station wears
 * the same colour whichever measurement is picked. Lady Game Drive's two tunnels
 * share one colour; the down tunnel is dashed.
 */
const colorOf = (ordinal: number) => SERIES[Math.min(ordinal, SERIES.length) - 1];

export function CompareView({
  parameter,
  from,
  to,
  count,
}: {
  parameter: ParameterId;
  from: number;
  to: number;
  count: number;
}) {
  const spec = COMPARABLE.find((c) => c.id === parameter)!;
  const minute = Math.floor(to / 60_000);

  const lines = useMemo(() => {
    const out: (SeriesSpec & { points: Reading[] })[] = [];
    for (const station of scopedStations()) {
      for (const sensor of station.sensors.filter((s) => s.parameter === parameter)) {
        const down = sensor.sensorId.includes('-DN-');
        const where = sensor.sensorId.includes('-UP-') ? ' — up' : down ? ' — down' : '';
        out.push({
          key: sensor.sensorId,
          label: `${station.ordinal}. ${stationName(station.id)}${where}`,
          points: buildSeries(parameter, station.id, from, to, count, sensor.sensorId),
          color: colorOf(station.ordinal),
          dashed: down,
          kind: spec.kind === 'bar' ? 'bar' : 'line',
        });
      }
    }
    return out;
    // The demo clock ticks every second; redraw once a minute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parameter, from, count, minute]);

  const latest = (p: Reading[]) => p[p.length - 1]?.v ?? null;
  const worst = lines.reduce<'normal' | 'warning' | 'alert'>((acc, l) => {
    const st = statusFor(parameter, latest(l.points));
    return st === 'alert' || acc === 'alert'
      ? 'alert'
      : st === 'warning' || acc === 'warning'
        ? 'warning'
        : acc;
  }, 'normal');

  return (
    <ChartFrame
      as="h2"
      title={`${spec.label} — by station`}
      unit={spec.unit}
      nowTone={worst}
      footnote={`${lines.length} ${lines.length === 1 ? 'station' : 'stations'} measure this. Hover the chart to read every station at that time.`}
      table={{
        head: ['Station', 'Now', 'Peak in range', 'Peak at'],
        rows: lines.map((l) => {
          const peak = l.points.reduce(
            (a, b) => ((b.v ?? -Infinity) > (a.v ?? -Infinity) ? b : a),
            l.points[0],
          );
          return [
            l.label,
            fmtValue(latest(l.points)),
            fmtValue(peak?.v ?? null),
            peak ? fmtDateTime(peak.t) : '–',
          ];
        }),
      }}
    >
      <SeriesChart series={lines} thresholds={spec.thresholds} height={360} legend />
    </ChartFrame>
  );
}
