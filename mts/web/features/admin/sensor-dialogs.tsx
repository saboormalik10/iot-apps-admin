'use client';

import { useMemo, useState } from 'react';
import {
  BUCKET_SIZES,
  type BucketMm,
  type Instrument,
  type LocationId,
  type SensorType,
} from '@/lib/api/types';
import { addInstrument, updateInstrument } from '@/lib/api/endpoints';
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
import { useDemoClock } from '@/lib/demo-clock';
import { useActing } from '@/lib/use-data';
import { toast } from '@/lib/hooks/use-toast';
import { cn } from '@/lib/utils';

/**
 * Adding and changing a station's sensors, from its edit page (Admin → Stations →
 * Edit). What can be added comes from the types under Admin → Sensor types.
 */

export type SensorDialog =
  { mode: 'add' } | { mode: 'edit' | 'replace' | 'decommission'; item: Instrument } | null;

/** The station a sensor is added to, and the loggers it can be wired to. */
export interface SensorPlace {
  id: string;
  name: string;
  loggerIds: string[];
}

/** Another sensor at the same station already has this name. */
const nameTaken = (items: Instrument[], locationId: string, name: string, except?: string) =>
  items.some(
    (i) =>
      i.locationId === locationId &&
      i.status !== 'decommissioned' &&
      i.sensorId !== except &&
      i.name.toLowerCase() === name.toLowerCase(),
  );

export function SensorStatus({ status }: { status: Instrument['status'] }) {
  const s = {
    'in-service': ['In service', 'bg-sev-normal-tint text-sev-normal-strong', 'bg-sev-normal'],
    commissioning: ['Commissioning', 'bg-sev-info-tint text-sev-info-strong', 'bg-sev-info'],
    decommissioned: ['Decommissioned', 'bg-muted text-muted-foreground', 'bg-sev-offline'],
  }[status];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium',
        s[1],
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', s[2])} aria-hidden />
      {s[0]}
    </span>
  );
}

export function SensorActions({
  item,
  onPick,
}: {
  item: Instrument;
  onPick: (d: SensorDialog) => void;
}) {
  const { can } = useActing();
  if (item.status === 'decommissioned')
    return <span className="text-xs text-muted-foreground">Kept for history</span>;
  // The sensors right covers changing them too, not only adding (Super User grants it).
  if (!can('addSensors')) return <span className="text-xs text-muted-foreground">View only</span>;
  return (
    <div className="flex flex-wrap justify-end gap-1">
      {item.status === 'commissioning' ? (
        <Button
          size="sm"
          className="h-7 text-xs"
          onClick={() =>
            updateInstrument(
              item.sensorId,
              { status: 'in-service' },
              'Sensor put in service',
              'commissioning checks complete; its readings now show on the station page and the map',
            ).then(() =>
              toast({
                variant: 'success',
                title: `${item.name} in service (simulated)`,
                description: `Its readings now show on the ${item.locationName} page and the map.`,
              }),
            )
          }
        >
          Put in service
        </Button>
      ) : null}
      <Button
        size="sm"
        variant="outline"
        className="h-7 text-xs"
        onClick={() => onPick({ mode: 'edit', item })}
      >
        Edit
      </Button>
      <Button
        size="sm"
        variant="outline"
        className="h-7 text-xs"
        onClick={() => onPick({ mode: 'replace', item })}
      >
        Replace
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className="h-7 text-xs text-sev-alert-strong"
        onClick={() => onPick({ mode: 'decommission', item })}
      >
        Decommission
      </Button>
    </div>
  );
}

export function Field({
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

export const sel = 'h-9 w-full rounded-md border bg-background px-2 text-sm';

/**
 * A rain gauge's bucket size: the rain per tip. The logger counts tips; the
 * rainfall is tips × this, so it must match the gauge as fitted.
 */
function BucketField({ value, onChange }: { value: BucketMm; onChange: (v: BucketMm) => void }) {
  return (
    <Field
      label="Bucket size (rain per tip)"
      hint="Must match the gauge as fitted — every tip is counted as this much rain."
    >
      <select
        className={sel}
        value={value}
        onChange={(e) => onChange(Number(e.target.value) as BucketMm)}
      >
        {BUCKET_SIZES.map((b) => (
          <option key={b} value={b}>
            {b.toFixed(1)} mm{b === 0.2 ? ' (RIMCO 7499 standard)' : ''}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function AddSensorDialog({
  items,
  types,
  station,
  onClose,
}: {
  items: Instrument[];
  types: SensorType[];
  station: SensorPlace;
  onClose: () => void;
}) {
  const locationId = station.id;
  const [loggerId, setLoggerId] = useState(station.loggerIds[0]);
  const [typeId, setTypeId] = useState(types[0].id);
  const type = types.find((t) => t.id === typeId) ?? types[0];
  const kind = type.kind;
  const prefix = loggerId.replace(/-\d+$/, '-');
  const suggested = useMemo(() => {
    const { code } = type;
    for (let n = 1; n < 100; n++) {
      const id = `${prefix}${code}-${String(n).padStart(2, '0')}`;
      if (!items.some((i) => i.sensorId === id)) return id;
    }
    return `${prefix}${code}-XX`;
  }, [items, prefix, type]);
  // "Rain gauge", then "Rain gauge 2" — two of the same sensor are told apart by name.
  const suggestedName = useMemo(() => {
    const base = type.name;
    for (let n = 1; ; n++) {
      const name = n === 1 ? base : `${base} ${n}`;
      if (!nameTaken(items, locationId, name)) return name;
    }
  }, [items, locationId, type]);
  const [typedName, setTypedName] = useState('');
  const [sensorId, setSensorId] = useState('');
  const [serial, setSerial] = useState('');
  const [bucket, setBucket] = useState<BucketMm>(0.2);
  const [mounting, setMounting] = useState('');
  const [certificate, setCertificate] = useState('');
  const [calDue, setCalDue] = useState('');
  const [touched, setTouched] = useState(false);

  const id = sensorId.trim() || suggested;
  const name = typedName.trim() || suggestedName;
  const live = items.filter((i) => i.status !== 'decommissioned');
  const sameHere = live.filter((i) => i.loggerId === loggerId && i.kind === kind);
  const newKindHere = !live.some((i) => i.locationId === locationId && i.kind === kind);
  const errors = {
    name: nameTaken(items, locationId, name)
      ? `${station.name} already has a sensor with this name.`
      : undefined,
    sensorId: items.some((i) => i.sensorId === id)
      ? 'That sensor ID is already in the register.'
      : undefined,
    serial: serial.trim() ? undefined : 'Enter the serial number from the instrument.',
  };
  const invalid = Object.values(errors).some(Boolean);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a sensor to {station.name}</DialogTitle>
          <DialogDescription>
            It starts in Commissioning. Its readings show once you put it in service.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {station.loggerIds.length > 1 ? (
            <Field label="Logger">
              <select
                className={sel}
                value={loggerId}
                onChange={(e) => setLoggerId(e.target.value)}
              >
                {station.loggerIds.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Field
            label="Type of sensor"
            hint={`${type.model}. Not in the list? Add it under Sensor types.`}
          >
            <select className={sel} value={type.id} onChange={(e) => setTypeId(e.target.value)}>
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Name"
            error={touched ? errors.name : undefined}
            hint="How it is shown. Two of the same sensor need different names."
          >
            <Input
              value={typedName}
              placeholder={suggestedName}
              onChange={(e) => setTypedName(e.target.value)}
              className="h-9"
            />
          </Field>
          <Field
            label="Sensor ID"
            error={touched ? errors.sensorId : undefined}
            hint="Suggested from the logger and instrument — edit if your naming differs."
          >
            <Input
              value={sensorId}
              placeholder={suggested}
              onChange={(e) => setSensorId(e.target.value.toUpperCase())}
              className="tabular h-9"
            />
          </Field>
          <Field label="Serial number" error={touched ? errors.serial : undefined}>
            <Input
              value={serial}
              onChange={(e) => setSerial(e.target.value)}
              className="tabular h-9"
            />
          </Field>
          {kind === 'rain' ? <BucketField value={bucket} onChange={setBucket} /> : null}
          <Field label="Mounting">
            <Input
              value={mounting}
              placeholder={type.mounting}
              onChange={(e) => setMounting(e.target.value)}
              className="h-9"
            />
          </Field>
          <Field label="Calibration certificate">
            <Input
              value={certificate}
              placeholder="CAL-2026-…"
              onChange={(e) => setCertificate(e.target.value)}
              className="tabular h-9"
            />
          </Field>
          <Field label="Calibration due">
            <Input
              type="date"
              value={calDue}
              onChange={(e) => setCalDue(e.target.value)}
              className="h-9"
            />
          </Field>
        </div>
        <p
          className={cn(
            'rounded-md border p-2 text-xs',
            newKindHere
              ? 'border-sev-warning/50 bg-sev-warning-tint text-sev-warning-strong'
              : 'bg-muted/40 text-muted-foreground',
          )}
        >
          {newKindHere
            ? `This kind of sensor is new at ${station.name}: a non-like-for-like change, submitted to the CCB before installation (§13).`
            : `${station.name} already has this type of sensor; this one is added beside it.`}{' '}
          {sameHere.length
            ? `Wired to ${loggerId}; its terminal is assigned at installation, as ${sameHere[0].sensorId} uses ${sameHere[0].terminal}.`
            : `Wired to ${loggerId} on the terminal the §4.3 schedule assigns.`}
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={async () => {
              setTouched(true);
              if (invalid) return;
              await addInstrument({
                sensorId: id,
                name,
                locationId: locationId as LocationId,
                loggerId,
                typeId: type.id,
                serial: serial.trim(),
                bucketMm: kind === 'rain' ? bucket : undefined,
                mounting: mounting.trim() || type.mounting,
                certificate: certificate.trim() || undefined,
                calibrationDueAt: calDue ? new Date(`${calDue}T00:00:00`).getTime() : undefined,
              });
              toast({
                variant: 'success',
                title: `${name} added (simulated)`,
                description: `${station.name} · Commissioning · recorded in the audit trail`,
              });
              onClose();
            }}
          >
            Add sensor
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ChangeSensorDialog({
  mode,
  item,
  items,
  onClose,
}: {
  mode: 'edit' | 'replace' | 'decommission';
  item: Instrument;
  /** The register, to keep names unique within the station. */
  items: Instrument[];
  onClose: () => void;
}) {
  const now = useDemoClock();
  const [name, setName] = useState(item.name);
  const [serial, setSerial] = useState(mode === 'edit' ? item.serial : '');
  const [bucket, setBucket] = useState<BucketMm>(item.bucketMm ?? 0.2);
  const [mounting, setMounting] = useState(item.mounting);
  const [certificate, setCertificate] = useState(mode === 'edit' ? (item.certificate ?? '') : '');
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const title = {
    edit: `Edit ${item.sensorId}`,
    replace: `Replace ${item.sensorId} (like-for-like)`,
    decommission: `Decommission ${item.sensorId}`,
  }[mode];
  const error =
    mode === 'decommission'
      ? reason.trim()
        ? undefined
        : 'Say why — it is kept with the record.'
      : serial.trim()
        ? mode === 'replace' && serial.trim() === item.serial
          ? 'A replacement has a new serial number.'
          : undefined
        : 'Enter the serial number.';
  const nameError =
    mode !== 'edit'
      ? undefined
      : !name.trim()
        ? 'Name the sensor.'
        : nameTaken(items, item.locationId, name.trim(), item.sensorId)
          ? `${item.locationName} already has a sensor with this name.`
          : undefined;

  const save = async () => {
    setTouched(true);
    if (error || nameError) return;
    if (mode === 'edit') {
      const nameNote = name.trim() !== item.name ? `name ${item.name} → ${name.trim()}; ` : '';
      const bucketNote =
        item.kind === 'rain' && bucket !== item.bucketMm
          ? `; bucket ${item.bucketMm} → ${bucket} mm`
          : '';
      await updateInstrument(
        item.sensorId,
        {
          name: name.trim(),
          serial: serial.trim(),
          mounting,
          certificate: certificate || undefined,
          ...(item.kind === 'rain' ? { bucketMm: bucket } : {}),
        },
        'Sensor details edited',
        `${nameNote}serial, mounting or certificate corrected${bucketNote}`,
      );
    } else if (mode === 'replace') {
      await updateInstrument(
        item.sensorId,
        {
          serial: serial.trim(),
          certificate: certificate || undefined,
          status: 'commissioning',
          installedAt: now,
          ...(item.kind === 'rain' ? { bucketMm: bucket } : {}),
        },
        'Sensor replaced (like-for-like)',
        `${item.serial} → ${serial.trim()}; same sensor ID and terminal, maintenance not CCB. Commissioning.`,
      );
    } else {
      await updateInstrument(
        item.sensorId,
        { status: 'decommissioned', note: reason.trim() },
        'Sensor decommissioned',
        reason.trim(),
      );
    }
    toast({
      variant: 'success',
      title: `${title} — done (simulated)`,
      description: 'Recorded in the audit trail.',
    });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {item.typeName} at {item.locationName} · {item.loggerId} {item.terminal}
          </DialogDescription>
        </DialogHeader>
        {mode === 'decommission' ? (
          <Field
            label="Reason"
            error={touched ? error : undefined}
            hint="The device stays in the register as decommissioned; its history and readings are kept."
          >
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Removed — location no longer monitored for rain"
              className="h-9"
            />
          </Field>
        ) : (
          <div className="space-y-3">
            {mode === 'edit' ? (
              <Field label="Name" error={touched ? nameError : undefined}>
                <Input value={name} onChange={(e) => setName(e.target.value)} className="h-9" />
              </Field>
            ) : null}
            <Field
              label={mode === 'replace' ? 'New serial number' : 'Serial number'}
              error={touched ? error : undefined}
            >
              <Input
                value={serial}
                onChange={(e) => setSerial(e.target.value)}
                className="tabular h-9"
              />
            </Field>
            {item.kind === 'rain' ? <BucketField value={bucket} onChange={setBucket} /> : null}
            {mode === 'edit' ? (
              <Field label="Mounting">
                <Input
                  value={mounting}
                  onChange={(e) => setMounting(e.target.value)}
                  className="h-9"
                />
              </Field>
            ) : null}
            <Field
              label={
                mode === 'replace' ? 'Certificate for the new unit' : 'Calibration certificate'
              }
            >
              <Input
                value={certificate}
                onChange={(e) => setCertificate(e.target.value)}
                className="tabular h-9"
              />
            </Field>
            {mode === 'replace' ? (
              <p className="rounded-md bg-muted/40 p-2 text-xs text-muted-foreground">
                Same sensor ID and terminal, so its history continues unbroken. It goes back to
                Commissioning, and its readings are hidden, until you put it in service.
              </p>
            ) : null}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={mode === 'decommission' ? 'destructive' : 'default'} onClick={save}>
            {mode === 'decommission' ? 'Decommission' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
