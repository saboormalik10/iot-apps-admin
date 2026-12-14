'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import type {
  AlertRule,
  BucketMm,
  Instrument,
  InstrumentKind,
  LocationId,
  Organization,
  ParameterId,
  SensorType,
  StationMeasure,
  TrackDirection,
} from '@/lib/api/types';
import {
  addInstrument,
  addStation,
  listInstruments,
  listRules,
  listSensorTypes,
  saveRule,
} from '@/lib/api/endpoints';
import { RightNotice } from '@/components/admin/right-notice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/lib/hooks/use-toast';
import { useActing } from '@/lib/use-data';
import { cn } from '@/lib/utils';

/**
 * Setting up a station, start to finish (client, 13 Oct 2026: "think of the setup
 * for adding station and the sensors in each station").
 *
 *   1. Station   — where it is and which logger it reports through
 *   2. Sensors   — what is fitted, each with its sensor ID and serial number
 *   3. Alerts    — which of the alert rules start watching it
 *   4. Review    — one look at everything, then save
 *
 * The station and its sensors start in Commissioning: nothing they report feeds
 * an alert until they are put in service.
 */

const STEPS = ['Station', 'Sensors', 'Alerts', 'Review'] as const;
const BUCKETS: BucketMm[] = [0.1, 0.2, 0.5, 1.0];

/** Which instrument a rule reads from. */
const KIND_OF_PARAMETER: Partial<Record<ParameterId, InstrumentKind>> = {
  rainfall: 'rain',
  water_level: 'level',
  float_switch: 'float',
  temperature: 'gmx',
  humidity: 'gmx',
  pressure: 'gmx',
  wind_mean: 'wind',
  wind_gust: 'wind',
  wind_dir: 'wind',
};

/** What a station "measures", for the station list, from its sensors. */
const MEASURE_OF_KIND: Record<InstrumentKind, StationMeasure> = {
  rain: 'rain',
  level: 'flood',
  float: 'flood',
  gmx: 'temp',
  wind: 'wind',
};

interface SensorDraft {
  key: number;
  typeId: string;
  name: string;
  sensorId: string;
  serial: string;
  bucketMm: BucketMm;
}

const sel = 'h-9 w-full rounded-md border bg-background px-2 text-sm';

export function AddStationWizard({ orgs, onClose }: { orgs: Organization[]; onClose: () => void }) {
  const { can } = useActing();
  const [step, setStep] = useState(0);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);

  // 1. Station
  const [orgId, setOrgId] = useState(orgs[0]?.id ?? 'mts');
  const [name, setName] = useState('');
  const [chainage, setChainage] = useState('');
  const [track, setTrack] = useState<TrackDirection>('both');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [loggerId, setLoggerId] = useState('');

  // 2. Sensors
  const [existing, setExisting] = useState<Instrument[]>([]);
  const [types, setTypes] = useState<SensorType[]>([]);
  const [sensors, setSensors] = useState<SensorDraft[]>([]);
  const [pumps, setPumps] = useState(false);
  const mayAddSensors = can('addSensors', orgId);

  // 3. Alerts
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [ruleOn, setRuleOn] = useState<Record<string, boolean>>({});

  useEffect(() => {
    listInstruments().then(setExisting);
    listRules().then(setRules);
    listSensorTypes().then(setTypes);
  }, []);

  const prefix = loggerId.trim() ? loggerId.trim().replace(/-\d+$/, '') + '-' : 'NEW-';
  /* What each chosen sensor will be saved as. Two of the same type are told apart by
     a number — "Rain gauge 2", HLP-RIMCO-02 — unless they are named by hand. */
  const chosen = sensors.map((d, at) => {
    const type = types.find((t) => t.id === d.typeId)!;
    const nth = sensors.slice(0, at + 1).filter((x) => x.typeId === d.typeId).length;
    return {
      ...d,
      type,
      suggestedName: nth === 1 ? type.name : `${type.name} ${nth}`,
      suggestedId: `${prefix}${type.code}-${String(nth).padStart(2, '0')}`,
    };
  });
  const nameOf = (d: (typeof chosen)[number]) => d.name.trim() || d.suggestedName;
  const sensorIdOf = (d: (typeof chosen)[number]) => d.sensorId.trim() || d.suggestedId;
  const kinds = [...new Set(chosen.map((d) => d.type.kind))];
  const applicable = useMemo(
    () =>
      rules.filter(
        (r) => r.enabled && kinds.includes(KIND_OF_PARAMETER[r.parameter] as InstrumentKind),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rules, kinds.join()],
  );
  const applies = (r: AlertRule) => ruleOn[r.id] ?? true;

  const gpsGiven = lat.trim() !== '' || lng.trim() !== '';
  const latN = Number(lat);
  const lngN = Number(lng);
  const stationErrors = {
    name: name.trim() ? undefined : 'Name the station.',
    loggerId: loggerId.trim() ? undefined : 'Enter the logger ID (for example HLP-01).',
    gps:
      gpsGiven &&
      !(
        Number.isFinite(latN) &&
        Number.isFinite(lngN) &&
        Math.abs(latN) <= 90 &&
        Math.abs(lngN) <= 180
      )
        ? 'Latitude −90 to 90, longitude −180 to 180 — or leave both blank.'
        : undefined,
  };
  const sensorErrors: Record<number, string> = {};
  for (const d of chosen) {
    const others = chosen.filter((x) => x.key !== d.key);
    if (others.some((x) => nameOf(x).toLowerCase() === nameOf(d).toLowerCase()))
      sensorErrors[d.key] = 'Two sensors have this name. Give each its own.';
    else if (!d.serial.trim()) sensorErrors[d.key] = 'Enter the serial number from the instrument.';
    else if (
      existing.some((i) => i.sensorId === sensorIdOf(d)) ||
      others.some((x) => sensorIdOf(x) === sensorIdOf(d))
    )
      sensorErrors[d.key] = 'That sensor ID is already used.';
  }
  const stepInvalid =
    step === 0
      ? Object.values(stationErrors).some(Boolean)
      : step === 1
        ? Object.keys(sensorErrors).length > 0 || (!chosen.length && !pumps)
        : false;

  const next = () => {
    setTouched(true);
    if (stepInvalid) return;
    setTouched(false);
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };

  const save = async () => {
    setSaving(true);
    const measures = [
      ...new Set([
        ...kinds.map((k) => MEASURE_OF_KIND[k]),
        ...(pumps ? (['pump'] as StationMeasure[]) : []),
      ]),
    ];
    const id = await addStation({
      orgId,
      name: name.trim(),
      chainage: chainage.trim() || 'to be confirmed',
      gps: gpsGiven ? { lat: latN, lng: lngN } : undefined,
      loggerId: loggerId.trim(),
      track,
      measures,
    });
    // The sensors and the rule changes do not depend on each other; save them together.
    await Promise.all([
      ...chosen.map((d) =>
        addInstrument({
          sensorId: sensorIdOf(d),
          name: nameOf(d),
          locationId: id as LocationId,
          loggerId: loggerId.trim(),
          typeId: d.typeId,
          serial: d.serial.trim(),
          bucketMm: d.type.kind === 'rain' ? d.bucketMm : undefined,
          mounting: d.type.mounting,
        }),
      ),
      ...applicable
        .filter(applies)
        .map((r) => saveRule(r.id, { appliesTo: [...r.appliesTo, id as LocationId] })),
    ]);
    toast({
      variant: 'success',
      title: `${name.trim()} added (simulated)`,
      description: `${chosen.length} sensor${chosen.length === 1 ? '' : 's'} · ${applicable.filter(applies).length} alert rules · Commissioning`,
    });
    onClose();
  };

  const err = (e?: string) =>
    touched && e ? <span className="mt-1 block text-xs text-sev-alert-strong">{e}</span> : null;
  const label = 'mb-1 block text-xs text-muted-foreground';
  const set = (key: number, patch: Partial<SensorDraft>) =>
    setSensors((s) => s.map((d) => (d.key === key ? { ...d, ...patch } : d)));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add station</DialogTitle>
          <DialogDescription>
            Set up the station, its sensors and its alerts. It starts in Commissioning.
          </DialogDescription>
        </DialogHeader>

        {/* Where you are in the four steps. */}
        <ol className="flex items-center gap-1 text-xs" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li
              key={s}
              className="flex flex-1 items-center gap-1.5"
              aria-current={i === step ? 'step' : undefined}
            >
              <span
                className={cn(
                  'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold',
                  i < step && 'border-primary bg-primary text-primary-foreground',
                  i === step && 'border-primary text-primary',
                  i > step && 'text-muted-foreground',
                )}
              >
                {i < step ? <Check className="h-3.5 w-3.5" aria-hidden /> : i + 1}
              </span>
              <span
                className={cn(
                  'font-medium',
                  i === step ? 'text-foreground' : 'text-muted-foreground',
                )}
              >
                {s}
              </span>
              {i < STEPS.length - 1 ? (
                <span className="mx-1 h-px flex-1 bg-border" aria-hidden />
              ) : null}
            </li>
          ))}
        </ol>

        {step === 0 ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {orgs.length > 1 ? (
              <label className="block text-sm sm:col-span-2">
                <span className={label}>Organisation</span>
                <select value={orgId} onChange={(e) => setOrgId(e.target.value)} className={sel}>
                  {orgs.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="block text-sm">
              <span className={label}>Station name</span>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Hurlstone Park"
                className="h-9"
              />
              {err(stationErrors.name)}
            </label>
            <label className="block text-sm">
              <span className={label}>Logger ID</span>
              <Input
                value={loggerId}
                onChange={(e) => setLoggerId(e.target.value.toUpperCase())}
                placeholder="HLP-01"
                className="tabular h-9"
              />
              {err(stationErrors.loggerId)}
            </label>
            <label className="block text-sm">
              <span className={label}>Chainage</span>
              <Input
                value={chainage}
                onChange={(e) => setChainage(e.target.value)}
                placeholder="MSW 8.100–8.250"
                className="h-9"
              />
            </label>
            <label className="block text-sm">
              <span className={label}>Track</span>
              <select
                value={track}
                onChange={(e) => setTrack(e.target.value as TrackDirection)}
                className={sel}
              >
                <option value="both">Both</option>
                <option value="up">Up</option>
                <option value="down">Down</option>
              </select>
            </label>
            <label className="block text-sm">
              <span className={label}>GPS latitude</span>
              <Input
                value={lat}
                onChange={(e) => setLat(e.target.value)}
                placeholder="-33.9123"
                className="tabular h-9"
                inputMode="decimal"
              />
            </label>
            <label className="block text-sm">
              <span className={label}>GPS longitude</span>
              <Input
                value={lng}
                onChange={(e) => setLng(e.target.value)}
                placeholder="151.1234"
                className="tabular h-9"
                inputMode="decimal"
              />
            </label>
            <div className="sm:col-span-2">
              {err(stationErrors.gps)}
              <p className="text-[11px] text-muted-foreground">
                Leave GPS blank until the site survey; it shows as “pending survey”.
              </p>
            </div>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              Choose what is fitted at {name.trim() || 'the station'}. Choose a type twice if there
              are two. Each sensor is wired to {loggerId.trim() || 'the logger'}.
            </p>
            {!mayAddSensors ? <RightNotice right="addSensors" /> : null}
            <div className="flex flex-wrap gap-1.5">
              {types.map((t) => (
                <Button
                  key={t.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!mayAddSensors}
                  onClick={() =>
                    setSensors((s) => [
                      ...s,
                      {
                        key: Math.max(0, ...s.map((d) => d.key)) + 1,
                        typeId: t.id,
                        name: '',
                        sensorId: '',
                        serial: '',
                        bucketMm: 0.2,
                      },
                    ])
                  }
                >
                  <Plus className="h-3.5 w-3.5" /> {t.name}
                </Button>
              ))}
            </div>
            {chosen.map((d) => (
              <div key={d.key} className="rounded-md border border-primary/50 bg-primary/5 p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0">
                    <span className="block text-sm font-medium">{nameOf(d)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {d.type.name} · {d.type.model}
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setSensors((s) => s.filter((x) => x.key !== d.key))}
                    aria-label={`Remove ${nameOf(d)}`}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <label className="block text-sm">
                    <span className={label}>Name</span>
                    <Input
                      value={d.name}
                      placeholder={d.suggestedName}
                      onChange={(e) => set(d.key, { name: e.target.value })}
                      className="h-9"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className={label}>Serial number</span>
                    <Input
                      value={d.serial}
                      onChange={(e) => set(d.key, { serial: e.target.value })}
                      className="tabular h-9"
                    />
                  </label>
                  <label className="block text-sm">
                    <span className={label}>Sensor ID</span>
                    <Input
                      value={d.sensorId}
                      placeholder={d.suggestedId}
                      onChange={(e) => set(d.key, { sensorId: e.target.value.toUpperCase() })}
                      className="tabular h-9"
                    />
                  </label>
                  {d.type.kind === 'rain' ? (
                    <label className="block text-sm">
                      <span className={label}>Bucket size</span>
                      <select
                        value={d.bucketMm}
                        onChange={(e) =>
                          set(d.key, { bucketMm: Number(e.target.value) as BucketMm })
                        }
                        className={sel}
                      >
                        {BUCKETS.map((b) => (
                          <option key={b} value={b}>
                            {b} mm per tip
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  <div className="sm:col-span-2">{err(sensorErrors[d.key])}</div>
                </div>
              </div>
            ))}
            <label
              className={cn(
                'flex cursor-pointer items-start gap-2 rounded-md border p-3',
                pumps && 'border-primary/50 bg-primary/5',
              )}
            >
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                checked={pumps}
                onChange={(e) => setPumps(e.target.checked)}
              />
              <span>
                <span className="block text-sm font-medium">Pump station</span>
                <span className="block text-xs text-muted-foreground">
                  Duty and standby pumps controlled by the logger
                </span>
              </span>
            </label>
            {touched && !chosen.length && !pumps ? (
              <span className="block text-xs text-sev-alert-strong">
                Choose at least one sensor.
              </span>
            ) : null}
          </div>
        ) : null}

        {step === 2 ? (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              These alert rules read the sensors you chose. Ticked rules start watching{' '}
              {name.trim()} with their thresholds; change a threshold under Alert rules.
            </p>
            {applicable.length ? (
              <ul className="divide-y rounded-md border">
                {applicable.map((r) => (
                  <li key={r.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2">
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        checked={applies(r)}
                        onChange={(e) => setRuleOn((s) => ({ ...s, [r.id]: e.target.checked }))}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">{r.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          {r.message?.slice(0, 90)}
                        </span>
                      </span>
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[11px] font-medium',
                          r.severity === 'alert'
                            ? 'bg-sev-alert-tint text-sev-alert-strong'
                            : 'bg-sev-warning-tint text-sev-warning-strong',
                        )}
                      >
                        {r.severity === 'alert' ? 'Alert' : 'Warning'}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-md border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
                No alert rule reads these sensors.
              </p>
            )}
          </div>
        ) : null}

        {step === 3 ? (
          <dl className="divide-y rounded-md border text-sm">
            <Review label="Station">
              {name.trim()} · logger <span className="tabular">{loggerId.trim()}</span> ·{' '}
              {chainage.trim() || 'chainage to be confirmed'} · {track} track
              {gpsGiven ? ` · ${latN.toFixed(5)}, ${lngN.toFixed(5)}` : ' · GPS pending survey'}
            </Review>
            <Review label="Sensors">
              {chosen.length || pumps ? (
                <ul className="space-y-0.5">
                  {chosen.map((d) => (
                    <li key={d.key}>
                      <span className="font-medium">{nameOf(d)}</span> —{' '}
                      <span className="tabular">{sensorIdOf(d)}</span>, serial {d.serial.trim()}
                      {d.type.kind === 'rain' ? `, ${d.bucketMm} mm bucket` : ''}
                    </li>
                  ))}
                  {pumps ? <li>Pump station (duty + standby)</li> : null}
                </ul>
              ) : (
                'None'
              )}
            </Review>
            <Review label="Alerts">
              {applicable.filter(applies).length
                ? applicable
                    .filter(applies)
                    .map((r) => r.name)
                    .join(', ')
                : 'None'}
            </Review>
            <Review label="Status">
              Commissioning — no alerts are raised from it until its sensors are put in service.
            </Review>
          </dl>
        ) : null}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="outline" onClick={step === 0 ? onClose : () => setStep(step - 1)}>
            {step === 0 ? 'Cancel' : 'Back'}
          </Button>
          {step < STEPS.length - 1 ? (
            <Button onClick={next}>Next: {STEPS[step + 1]}</Button>
          ) : (
            <Button onClick={save} disabled={saving}>
              {saving ? 'Adding…' : 'Add station'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Review({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 px-3 py-2 sm:grid-cols-[7rem_1fr]">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
