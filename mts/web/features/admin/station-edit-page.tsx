'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ExternalLink, Plus } from 'lucide-react';
import type { Instrument, SensorType, StationRecord, TrackDirection } from '@/lib/api/types';
import {
  listInstruments,
  listSensorTypes,
  listStationRecords,
  updateStation,
} from '@/lib/api/endpoints';
import { LoadingState } from '@/components/screen-states';
import { RightNotice } from '@/components/admin/right-notice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useDemoClock } from '@/lib/demo-clock';
import { fmtDate } from '@/lib/format';
import { toast } from '@/lib/hooks/use-toast';
import { useActing } from '@/lib/use-data';
import { cn } from '@/lib/utils';
import {
  AddSensorDialog,
  ChangeSensorDialog,
  SensorActions,
  SensorStatus,
  type SensorDialog,
} from './sensor-dialogs';

/**
 * One station's set-up, in one place (client, 14 Dec 2026: "the edit station should
 * be where I can edit station information or add sensors to the station"). Its
 * details on top, the sensors fitted there underneath.
 */
export function StationEditPage({ id }: { id: string }) {
  const { can, revision } = useActing();
  const now = useDemoClock();
  const [station, setStation] = useState<StationRecord | null | undefined>();
  const [others, setOthers] = useState<StationRecord[]>([]);
  const [items, setItems] = useState<Instrument[] | null>(null);
  const [types, setTypes] = useState<SensorType[] | null>(null);
  const [dlg, setDlg] = useState<SensorDialog>(null);

  const load = useCallback(() => {
    listStationRecords().then((all) => {
      setStation(all.find((s) => s.id === id) ?? null);
      setOthers(all.filter((s) => s.id !== id));
    });
    listInstruments().then(setItems);
    listSensorTypes().then(setTypes);
  }, [id]);
  useEffect(load, [load, revision]);

  if (station === undefined || !items || !types)
    return <LoadingState label="Loading the station…" />;
  if (station === null)
    return (
      <div className="space-y-3">
        <BackLink />
        <p className="rounded-lg border border-dashed bg-card px-4 py-8 text-center text-sm text-muted-foreground">
          This station is not in the list. The prototype keeps added stations only until the page is
          reloaded.
        </p>
      </div>
    );

  const fitted = items
    .filter((i) => i.locationId === id)
    // Decommissioned sensors are kept for their history, after the ones in use.
    .sort((a, b) => Number(a.status === 'decommissioned') - Number(b.status === 'decommissioned'));
  const inUse = fitted.filter((i) => i.status !== 'decommissioned').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <BackLink />
          <h2 className="text-lg font-semibold">
            {station.ordinal}. {station.name}
          </h2>
        </div>
        {station.status === 'live' ? (
          <Button asChild size="sm" variant="outline">
            <Link href={`/stations/${station.id}`}>
              <ExternalLink className="h-4 w-4" /> View live
            </Link>
          </Button>
        ) : null}
      </div>

      <DetailsForm key={station.id} station={station} others={others} />

      <section id="sensors" className="min-w-0 scroll-mt-20 rounded-lg border bg-card">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <div>
            <h3 className="font-semibold">Sensors</h3>
            <p className="text-xs text-muted-foreground">
              {inUse} fitted. A station can have two of the same sensor, each with its own name. A
              new sensor shows on the map straight away, marked new; it raises alerts once you put
              it in service.
            </p>
          </div>
          {can('addSensors', station.orgId) && types.length ? (
            <Button size="sm" onClick={() => setDlg({ mode: 'add' })}>
              <Plus className="h-4 w-4" /> Add sensor
            </Button>
          ) : null}
        </header>
        {!can('addSensors', station.orgId) ? (
          <div className="px-4 pt-3">
            <RightNotice right="addSensors" orgName={station.orgName} />
          </div>
        ) : null}

        {fitted.length ? (
          <>
            {/* phone: one card per sensor */}
            <ul className="divide-y md:hidden">
              {fitted.map((i) => (
                <li
                  key={i.sensorId}
                  className={cn(
                    'space-y-2 px-4 py-3',
                    i.status === 'decommissioned' && 'opacity-60',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium">{i.name}</p>
                      <p className="text-xs text-muted-foreground">{typeLine(i)}</p>
                      <p className="tabular text-xs text-muted-foreground">
                        {i.sensorId} · serial {i.serial}
                      </p>
                      {i.calibrationDueAt ? (
                        <p className="text-xs text-muted-foreground">
                          Calibration due <CalibrationDue item={i} now={now} />
                        </p>
                      ) : null}
                    </div>
                    <SensorStatus status={i.status} />
                  </div>
                  <SensorActions item={i} onPick={setDlg} />
                </li>
              ))}
            </ul>
            <div className="scroll-x-hint hidden overflow-x-auto md:block">
              <table className="w-full min-w-[860px] text-sm">
                <thead className="bg-header text-header-foreground">
                  <tr>
                    {['Name', 'Type', 'Sensor ID', 'Serial', 'Calibration due', 'Status', ''].map(
                      (h) => (
                        <th
                          key={h}
                          className="whitespace-nowrap px-4 py-2 text-left text-xs font-medium"
                        >
                          {h || <span className="sr-only">Actions</span>}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {fitted.map((i) => (
                    <tr
                      key={i.sensorId}
                      className={cn(
                        'border-b last:border-0 hover:bg-muted/40',
                        i.status === 'decommissioned' && 'text-muted-foreground',
                      )}
                    >
                      <td className="px-4 py-2 font-medium">{i.name}</td>
                      <td className="px-4 py-2 text-xs text-muted-foreground">{typeLine(i)}</td>
                      <td className="tabular whitespace-nowrap px-4 py-2 text-xs">{i.sensorId}</td>
                      <td className="tabular whitespace-nowrap px-4 py-2 text-xs">{i.serial}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-xs">
                        <CalibrationDue item={i} now={now} />
                      </td>
                      <td className="px-4 py-2">
                        <SensorStatus status={i.status} />
                      </td>
                      <td className="px-4 py-2 text-right">
                        <SensorActions item={i} onPick={setDlg} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">
            No sensors yet. Add the first one to start setting this station up.
          </p>
        )}
      </section>

      {dlg?.mode === 'add' ? (
        <AddSensorDialog
          items={items}
          types={types}
          station={{
            id: station.id,
            name: station.name,
            loggerIds: station.loggerId.split(', '),
          }}
          onClose={() => setDlg(null)}
        />
      ) : null}
      {dlg && dlg.mode !== 'add' ? (
        <ChangeSensorDialog
          mode={dlg.mode}
          item={dlg.item}
          items={items}
          onClose={() => setDlg(null)}
        />
      ) : null}
    </div>
  );
}

const typeLine = (i: Instrument) =>
  `${i.typeName} · ${i.model}${i.bucketMm ? ` · ${i.bucketMm} mm bucket` : ''}`;

/** The date, called out when it has passed or is within 45 days. */
function CalibrationDue({ item, now }: { item: Instrument; now: number }) {
  const due = item.calibrationDueAt;
  if (!due) return <>—</>;
  const inUse = item.status !== 'decommissioned' && now > 0;
  const late = inUse && due < now;
  const soon = inUse && !late && due - now < 45 * 86_400_000;
  return (
    <span
      className={cn(
        'tabular',
        late && 'font-semibold text-sev-alert-strong',
        soon && 'font-semibold text-sev-warning-strong',
      )}
    >
      {fmtDate(due)}
      {late ? ' · overdue' : soon ? ' · due soon' : ''}
    </span>
  );
}

function BackLink() {
  return (
    <Link
      href="/admin/stations"
      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
    >
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> All stations
    </Link>
  );
}

const draftOf = (s: StationRecord) => ({
  name: s.name,
  chainage: s.chainage,
  track: s.track,
  loggerId: s.loggerId,
  lat: s.gps ? String(s.gps.lat) : '',
  lng: s.gps ? String(s.gps.lng) : '',
});

function DetailsForm({ station, others }: { station: StationRecord; others: StationRecord[] }) {
  const { can } = useActing();
  const saved = draftOf(station);
  const [draft, setDraft] = useState(saved);
  const [saving, setSaving] = useState(false);
  const allowed = can('addStations', station.orgId);
  /* A live station's data arrives under its logger ID, so changing the ID would
     cut the station off from its readings. Before it goes live it is only a label. */
  const loggerFixed = station.status === 'live';

  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));
  const dirty = (Object.keys(saved) as (keyof typeof saved)[]).some((k) => draft[k] !== saved[k]);

  const name = draft.name.trim();
  const loggerId = draft.loggerId.trim();
  const gpsGiven = draft.lat.trim() !== '' || draft.lng.trim() !== '';
  const inRange = (v: string, max: number) =>
    v.trim() !== '' && Number.isFinite(Number(v)) && Math.abs(Number(v)) <= max;
  const errors = {
    name: !name
      ? 'Name the station.'
      : others.some((s) => s.orgId === station.orgId && s.name.toLowerCase() === name.toLowerCase())
        ? 'Another station already has this name.'
        : undefined,
    loggerId: loggerFixed
      ? undefined
      : !loggerId
        ? 'Enter the logger ID (for example HLP-01).'
        : others.some((s) => s.loggerId.split(', ').includes(loggerId))
          ? 'Another station already uses this logger.'
          : undefined,
    gps:
      gpsGiven && !(inRange(draft.lat, 90) && inRange(draft.lng, 180))
        ? 'Latitude −90 to 90 and longitude −180 to 180 — or leave both blank.'
        : undefined,
  };
  const invalid = Object.values(errors).some(Boolean);

  const save = async () => {
    if (invalid) return;
    setSaving(true);
    const chainage = draft.chainage.trim() || 'to be confirmed';
    await updateStation(station.id, {
      name,
      chainage,
      track: draft.track,
      loggerId,
      gps: gpsGiven ? { lat: Number(draft.lat), lng: Number(draft.lng) } : undefined,
    });
    // As the register now holds it, so the form reads as saved.
    set({
      name,
      chainage,
      loggerId,
      lat: gpsGiven ? String(Number(draft.lat)) : '',
      lng: gpsGiven ? String(Number(draft.lng)) : '',
    });
    setSaving(false);
    toast({
      variant: 'success',
      title: `${name} saved (simulated)`,
      description: 'Recorded in the audit trail.',
    });
  };

  return (
    <form
      className="rounded-lg border bg-card"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <header className="border-b px-4 py-3">
        <h3 className="font-semibold">Station details</h3>
      </header>
      {!allowed ? (
        <div className="px-4 pt-3">
          <RightNotice right="addStations" orgName={station.orgName} />
        </div>
      ) : null}
      <fieldset
        disabled={!allowed || saving}
        className="grid gap-x-4 gap-y-3 p-4 sm:grid-cols-2 lg:grid-cols-3"
      >
        <Labelled label="Station name" error={errors.name}>
          <Input
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
            className="h-9"
          />
        </Labelled>
        <Labelled label="Chainage">
          <Input
            value={draft.chainage}
            onChange={(e) => set({ chainage: e.target.value })}
            placeholder="MSW 8.100–8.250"
            className="h-9"
          />
        </Labelled>
        <Labelled label="Track">
          <select
            value={draft.track}
            onChange={(e) => set({ track: e.target.value as TrackDirection })}
            className="h-9 w-full rounded-md border bg-background px-2 text-sm"
          >
            <option value="both">Both</option>
            <option value="up">Up</option>
            <option value="down">Down</option>
          </select>
        </Labelled>
        <Labelled
          label="Logger ID"
          error={errors.loggerId}
          hint={
            loggerFixed
              ? 'Fixed while the station is live: its data arrives under this ID.'
              : undefined
          }
        >
          <Input
            value={draft.loggerId}
            onChange={(e) => set({ loggerId: e.target.value.toUpperCase() })}
            disabled={loggerFixed}
            className="tabular h-9"
          />
        </Labelled>
        <Labelled
          label="GPS latitude"
          error={errors.gps}
          hint={errors.gps ? undefined : 'Leave both blank until the site survey.'}
        >
          <Input
            value={draft.lat}
            onChange={(e) => set({ lat: e.target.value })}
            placeholder="-33.9123"
            inputMode="decimal"
            className="tabular h-9"
          />
        </Labelled>
        <Labelled label="GPS longitude">
          <Input
            value={draft.lng}
            onChange={(e) => set({ lng: e.target.value })}
            placeholder="151.1234"
            inputMode="decimal"
            className="tabular h-9"
          />
        </Labelled>
      </fieldset>
      {allowed ? (
        <footer className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3">
          {dirty ? (
            <span className="mr-auto text-xs text-muted-foreground">Unsaved changes</span>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!dirty || saving}
            onClick={() => setDraft(saved)}
          >
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!dirty || invalid || saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </Button>
        </footer>
      ) : null}
    </form>
  );
}

function Labelled({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-xs text-muted-foreground">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] text-muted-foreground">{hint}</span> : null}
      {error ? <span className="mt-1 block text-xs text-sev-alert-strong">{error}</span> : null}
    </label>
  );
}
