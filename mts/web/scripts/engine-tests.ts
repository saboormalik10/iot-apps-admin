/**
 * Checks the alert engine (lib/engine/evaluate.ts).   yarn test:engine
 * 1. For the 3-day rule it must give exactly what the tested rain engine gives,
 *    minute for minute, on every rain scenario — in one run and in many short runs.
 * 2. Dwell, vigilance, reset-on-retrigger and missing data, on small made-up series.
 */
import { HOUR, MIN, THREE_DAY_RULE, runRainRule } from '../lib/rain-sim/engine';
import { SCENARIOS, SCENARIO_START, tipsFor } from '../lib/rain-sim/scenarios';
import { evaluate, parseDuration, parseDwell, type EngineState, type Sample } from '../lib/engine/evaluate';

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, extra = '') => {
  if (cond) pass++;
  else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond || !extra ? '' : `  — ${extra}`}`);
};
const show = (e: { kind: string; t: number }[]) => e.map((x) => `${x.kind}@${(x.t - SCENARIO_START) / MIN}`).join(' ');

const THREE_DAY = {
  operator: 'gte' as const,
  value: THREE_DAY_RULE.thresholdMm,
  window: '3d-rolling' as const,
  vigilance: `${THREE_DAY_RULE.vigilanceHours} hours`,
  resetOnRetrigger: true,
};

// 1. the same answers as the rain engine
for (const s of SCENARIOS) {
  const tips = tipsFor(s);
  const to = SCENARIO_START + s.runH * HOUR;
  const want = runRainRule(tips, THREE_DAY_RULE, SCENARIO_START, to).events;
  const got = evaluate(THREE_DAY, tips.map((x) => ({ t: x.t, v: x.mm })), SCENARIO_START, to).events;
  ok(`3-day rule, ${s.id}: same events as the rain engine`, show(want) === show(got), `want ${show(want)} got ${show(got)}`);

  // in 6-hour runs, carrying the state, as the server does when files arrive
  let state: EngineState = { state: 'normal' };
  const chunks: { kind: string; t: number }[] = [];
  for (let from = SCENARIO_START; from <= to; from += 6 * HOUR) {
    const r = evaluate(THREE_DAY, tips.filter((x) => x.t <= Math.min(to, from + 6 * HOUR - MIN)).map((x) => ({ t: x.t, v: x.mm })), from, Math.min(to, from + 6 * HOUR - MIN), state);
    chunks.push(...r.events);
    state = r.state;
  }
  ok(`3-day rule, ${s.id}: same events in 6-hour runs`, show(want) === show(chunks), `want ${show(want)} got ${show(chunks)}`);
}

// 2. the timing settings, on made-up series
const T0 = SCENARIO_START;
const every = (fromMin: number, toMin: number, v: (m: number) => number): Sample[] =>
  Array.from({ length: toMin - fromMin + 1 }, (_, i) => ({ t: T0 + (fromMin + i) * MIN, v: v(fromMin + i) }));

ok('dwell parsed: rising and falling', JSON.stringify(parseDwell('Rising > 5 min · falling < 38 °C > 10 min')) === JSON.stringify({ rise: 5 * MIN, fall: 10 * MIN }));
ok('dwell parsed: falling only', JSON.stringify(parseDwell('falling for 10 min after a block')) === JSON.stringify({ rise: 0, fall: 10 * MIN }));
ok('dwell parsed: no time', JSON.stringify(parseDwell('Per rule')) === JSON.stringify({ rise: 0, fall: 0 }));
ok('vigilance parsed', parseDuration('48 hours') === 48 * HOUR && parseDuration('6 hours') === 6 * HOUR && parseDuration(undefined) === undefined);

const heat = { operator: 'gte' as const, value: 38, window: 'instant' as const, dwell: 'Rising > 5 min · falling < 38 °C > 10 min', resetOnRetrigger: false };
// 38 °C from minute 10 to 13 only: a spike shorter than the dwell
let r = evaluate(heat, every(0, 60, (m) => (m >= 10 && m <= 13 ? 39 : 30)), T0, T0 + 60 * MIN);
ok('a short spike does not alert (rising dwell)', r.events.length === 0, show(r.events));
// hot from 10 to 40: alert at 15, clear 10 min after it cools (41 + 10 = 51)
r = evaluate(heat, every(0, 90, (m) => (m >= 10 && m <= 40 ? 39 : 30)), T0, T0 + 90 * MIN);
ok('alert after 5 min over, clear after 10 min back', show(r.events) === 'alert@15 clear@51', show(r.events));
// a dip shorter than the falling dwell keeps the alert
r = evaluate(heat, every(0, 90, (m) => (m >= 10 && m <= 60 && !(m >= 30 && m <= 34) ? 39 : 30)), T0, T0 + 90 * MIN);
ok('a short dip does not clear (falling dwell)', show(r.events) === 'alert@15 clear@71', show(r.events));

const rain1h = { operator: 'gte' as const, value: 25, window: '1h-rolling' as const, vigilance: '6 hours', resetOnRetrigger: true };
const burst = (at: number[]) => at.flatMap((m) => Array.from({ length: 30 }, (_, i) => ({ t: T0 + (m + i) * MIN, v: 1 })));
r = evaluate(rain1h, burst([0]), T0, T0 + 10 * HOUR);
ok('1-hour rain: alert, countdown, all-clear after 6 h', show(r.events) === `alert@24 countdown@65 all-clear@${65 + 360}`, show(r.events));
r = evaluate(rain1h, burst([0, 180]), T0, T0 + 12 * HOUR);
ok('reset on: rain in vigilance restarts the countdown', show(r.events) === `alert@24 countdown@65 retrigger@204 countdown@245 all-clear@${245 + 360}`, show(r.events));
r = evaluate({ ...rain1h, resetOnRetrigger: false }, burst([0, 180]), T0, T0 + 12 * HOUR);
ok('reset off: the countdown runs on', show(r.events) === `alert@24 countdown@65 all-clear@${65 + 360}`, show(r.events));

const level = { operator: 'gte' as const, value: 200, window: 'instant' as const, resetOnRetrigger: false };
r = evaluate(level, [{ t: T0, v: 250 }], T0, T0 + 60 * MIN);
ok('missing data holds the state (no false clear)', show(r.events) === 'alert@0', show(r.events));
const low = { operator: 'lte' as const, value: 5, window: 'instant' as const, resetOnRetrigger: false };
r = evaluate(low, every(0, 20, (m) => (m >= 5 ? 3 : 10)), T0, T0 + 20 * MIN);
ok('"≤" rules alert below the limit', show(r.events) === 'alert@5', show(r.events));
const twice = evaluate(level, [{ t: T0, v: 250 }], T0, T0 + 10 * MIN);
const again = evaluate(level, [{ t: T0, v: 250 }], T0, T0 + 10 * MIN, twice.state);
ok('a minute is never checked twice', again.events.length === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
