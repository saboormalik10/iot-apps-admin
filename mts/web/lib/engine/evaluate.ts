import type { AlertRule, RuleWindow } from '@/lib/api/types';

/**
 * The alert engine's rule check, with no database in it, so the same code runs
 * on the server and in the tests.
 *
 * One rule at one station: every minute it measures the reading (the latest
 * value, or for rain the total over the window), compares it with the limit and
 * moves through normal → alert → vigilance → normal:
 *
 *   • Dwell — the reading must stay past the limit this long before the alert
 *     (rising), and back on the safe side this long before it clears (falling).
 *   • Vigilance — after it clears, a watch period; the all-clear comes only when
 *     it ends with no new exceedance.
 *   • Reset on retrigger — an exceedance during vigilance raises the alert again
 *     and the countdown restarts when it falls back. Off: the countdown runs on.
 *
 * It matches lib/rain-sim/engine.ts minute for minute for the 3-day rule, which
 * scripts/engine-tests.ts checks against every rain test scenario.
 */

export const MIN = 60_000;
export const HOUR = 60 * MIN;

export const WINDOW_MS: Record<RuleWindow, number> = {
  instant: 0,
  '1h-rolling': HOUR,
  '3h-rolling': 3 * HOUR,
  '3d-rolling': 72 * HOUR,
};

/** A reading older than this no longer counts as "now" for an instant rule. */
export const STALE_MS = 15 * MIN;

export interface Sample {
  t: number;
  /** For rain: mm fallen since the previous reading. Otherwise the reading itself. */
  v: number;
}

export type EngineStateName = 'normal' | 'alert' | 'vigilance';

export interface EngineState {
  state: EngineStateName;
  /** When the reading went past the limit and has stayed there (rising dwell). */
  overSince?: number;
  /** When it came back and has stayed back (falling dwell). */
  underSince?: number;
  /** During vigilance: when the all-clear is due. */
  endsAt?: number;
  /** The last minute checked. */
  lastT?: number;
}

export type EngineEventKind = 'alert' | 'clear' | 'countdown' | 'retrigger' | 'all-clear';

export interface EngineEvent {
  kind: EngineEventKind;
  t: number;
  /** The measured value at that moment. */
  value: number;
  endsAt?: number;
}

const DURATION = /(\d+(?:\.\d+)?)\s*(minutes?|mins?|hours?|hrs?|h|days?|d)\b/i;

/** "48 hours" → ms; "Rising > 5 min" → 5 min. Undefined when it names no time. */
export function parseDuration(text: string | undefined): number | undefined {
  const m = text?.match(DURATION);
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (unit.startsWith('m')) return n * MIN;
  if (unit.startsWith('h')) return n * HOUR;
  return n * 24 * HOUR;
}

/** "Rising > 5 min · falling < 38 °C > 10 min" → both dwells. A bare time is the rising one. */
export function parseDwell(text: string | undefined): { rise: number; fall: number } {
  if (!text) return { rise: 0, fall: 0 };
  let rise: number | undefined;
  let fall: number | undefined;
  for (const part of text.split(/[·,;]/)) {
    if (/fall/i.test(part)) fall = parseDuration(part) ?? fall;
    else if (/ris/i.test(part)) rise = parseDuration(part) ?? rise;
    else rise = parseDuration(part) ?? rise;
  }
  return { rise: rise ?? 0, fall: fall ?? 0 };
}

/** True when the engine can check this rule from readings alone. */
export function evaluable(rule: AlertRule): boolean {
  return !rule.condition && Number.isFinite(rule.value);
}

/**
 * Runs the rule from `from` to `to` (whole minutes), carrying `state` across runs.
 * `samples` must cover the window before `from`, sorted by time.
 */
export function evaluate(
  rule: Pick<AlertRule, 'operator' | 'value' | 'window' | 'dwell' | 'vigilance' | 'resetOnRetrigger'>,
  samples: Sample[],
  from: number,
  to: number,
  state: EngineState = { state: 'normal' },
): { events: EngineEvent[]; state: EngineState } {
  const sorted = [...samples].sort((a, b) => a.t - b.t);
  const w = WINDOW_MS[rule.window];
  const { rise, fall } = parseDwell(rule.dwell);
  const vigilance = parseDuration(rule.vigilance) ?? 0;
  const limit = Math.round(rule.value * 10);
  const s: EngineState = { ...state };
  const events: EngineEvent[] = [];

  // A rolling total moves only when a reading enters or leaves the window, so
  // it is kept incrementally — the same sweep as lib/rain-sim/engine.ts.
  let added = 0;
  let removed = 0;
  let total = 0;
  // Never checks a minute twice: a second run carries on after the last one.
  const start = Math.max(Math.floor(from / MIN) * MIN, s.lastT !== undefined ? s.lastT + MIN : -Infinity);
  for (let t = start; t <= to; t += MIN) {
    let value: number | undefined;
    if (w > 0) {
      while (added < sorted.length && sorted[added].t <= t) total += Math.round(sorted[added++].v * 10);
      while (removed < added && sorted[removed].t <= t - w) total -= Math.round(sorted[removed++].v * 10);
      value = total / 10;
    } else {
      while (added < sorted.length && sorted[added].t <= t) added++;
      const last = sorted[added - 1];
      value = last && t - last.t <= STALE_MS ? last.v : undefined;
    }
    s.lastT = t;
    if (value === undefined) continue; // no reading: hold the state

    const scaled = Math.round(value * 10);
    const over = rule.operator === 'gte' ? scaled >= limit : scaled <= limit;
    if (over) {
      s.overSince ??= t;
      s.underSince = undefined;
    } else {
      s.underSince ??= t;
      s.overSince = undefined;
    }
    const heldOver = over && t - s.overSince! >= rise;
    const heldUnder = !over && t - s.underSince! >= fall;

    if (s.state === 'normal' && heldOver) {
      s.state = 'alert';
      events.push({ kind: 'alert', t, value });
    } else if (s.state === 'alert' && heldUnder) {
      if (vigilance > 0) {
        s.state = 'vigilance';
        s.endsAt = t + vigilance;
        events.push({ kind: 'countdown', t, value, endsAt: s.endsAt });
      } else {
        s.state = 'normal';
        events.push({ kind: 'clear', t, value });
      }
    } else if (s.state === 'vigilance' && heldOver && rule.resetOnRetrigger) {
      s.state = 'alert';
      s.endsAt = undefined;
      events.push({ kind: 'retrigger', t, value });
    } else if (s.state === 'vigilance' && t >= s.endsAt!) {
      s.state = 'normal';
      s.endsAt = undefined;
      events.push({ kind: 'all-clear', t, value });
    }
  }
  return { events, state: s };
}
