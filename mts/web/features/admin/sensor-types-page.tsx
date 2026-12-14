'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { InstrumentKind, SensorType } from '@/lib/api/types';
import {
  MEASURES_OF_KIND,
  listSensorTypes,
  removeSensorType,
  saveSensorType,
} from '@/lib/api/endpoints';
import { LoadingState } from '@/components/screen-states';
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
import { Field, sel } from './sensor-dialogs';

/**
 * The types of sensor MTS uses — and nothing about any one station (client, 14 Dec
 * 2026: "The administration of sensors should be adding sensor type rather than
 * adding sensor and tying it to a station"). The sensors themselves are added on a
 * station's edit page, picked from this list.
 */

const KINDS = Object.keys(MEASURES_OF_KIND) as InstrumentKind[];
type Dlg = { mode: 'add' } | { mode: 'edit' | 'remove'; type: SensorType } | null;

export function SensorTypesPage() {
  const { can, revision } = useActing();
  const [types, setTypes] = useState<SensorType[] | null>(null);
  const [dlg, setDlg] = useState<Dlg>(null);
  const load = useCallback(() => {
    listSensorTypes().then(setTypes);
  }, []);
  useEffect(load, [load, revision]);

  if (!types) return <LoadingState label="Loading the sensor types…" />;
  const allowed = can('addSensors');

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        The types of sensor a station can have. To fit one to a station, open the station under{' '}
        <Link
          href="/admin/stations"
          className="font-medium text-primary-strong underline-offset-2 hover:underline"
        >
          Stations
        </Link>{' '}
        and choose Add sensor.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {allowed ? (
          <Button size="sm" onClick={() => setDlg({ mode: 'add' })}>
            <Plus className="h-4 w-4" /> Add sensor type
          </Button>
        ) : null}
        <span className="text-xs text-muted-foreground">{types.length} types</span>
      </div>
      {!allowed ? <RightNotice right="addSensors" /> : null}

      <section className="min-w-0 rounded-lg border bg-card">
        {/* phone: one card per type */}
        <ul className="divide-y md:hidden">
          {types.map((t) => (
            <li key={t.id} className="space-y-1.5 px-4 py-3">
              <p className="font-medium">{t.name}</p>
              <p className="text-xs text-muted-foreground">
                {MEASURES_OF_KIND[t.kind].label} · {t.model}
              </p>
              <UsedBy type={t} />
              {allowed ? <Actions type={t} onPick={setDlg} /> : null}
            </li>
          ))}
        </ul>
        <div className="scroll-x-hint hidden overflow-x-auto md:block">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="bg-header text-header-foreground">
              <tr>
                {['Sensor type', 'Measures', 'Model', 'Used by', 'Actions'].map((h) => (
                  <th key={h} className="whitespace-nowrap px-4 py-2 text-left text-xs font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {types.map((t) => (
                <tr key={t.id} className="border-b last:border-0 hover:bg-muted/40">
                  <td className="px-4 py-2 font-medium">{t.name}</td>
                  <td className="px-4 py-2">
                    {MEASURES_OF_KIND[t.kind].label}
                    <span className="block text-xs text-muted-foreground">
                      {MEASURES_OF_KIND[t.kind].units}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-xs text-muted-foreground">{t.model}</td>
                  <td className="max-w-xs px-4 py-2">
                    <UsedBy type={t} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-2">
                    {allowed ? (
                      <Actions type={t} onPick={setDlg} />
                    ) : (
                      <span className="text-xs text-muted-foreground">View only</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {dlg?.mode === 'add' || dlg?.mode === 'edit' ? (
        <TypeDialog
          type={dlg.mode === 'edit' ? dlg.type : undefined}
          types={types}
          onClose={() => setDlg(null)}
        />
      ) : null}
      {dlg?.mode === 'remove' ? (
        <RemoveDialog type={dlg.type} onClose={() => setDlg(null)} />
      ) : null}
    </div>
  );
}

/** Where the type is fitted; each station opens its edit page. */
function UsedBy({ type }: { type: SensorType }) {
  if (!type.stations?.length)
    return <span className="text-xs text-muted-foreground">Not used yet</span>;
  return (
    <p className="text-xs">
      {type.stations.map((s, i) => (
        <span key={s.id}>
          {i ? ', ' : ''}
          <Link
            href={`/admin/stations/${s.id}#sensors`}
            className="hover:text-primary hover:underline"
          >
            {s.name}
          </Link>
        </span>
      ))}
    </p>
  );
}

function Actions({ type, onPick }: { type: SensorType; onPick: (d: Dlg) => void }) {
  const used = Boolean(type.sensorCount);
  return (
    <span className="flex items-center gap-3 text-xs">
      <button
        type="button"
        onClick={() => onPick({ mode: 'edit', type })}
        aria-label={`Edit ${type.name}`}
        className="inline-flex items-center gap-1 rounded font-medium text-primary-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
      </button>
      <button
        type="button"
        onClick={() => onPick({ mode: 'remove', type })}
        disabled={used}
        aria-label={`Remove ${type.name}`}
        title={used ? 'In use — decommission its sensors first' : undefined}
        className="inline-flex items-center gap-1 rounded text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden /> Remove
      </button>
    </span>
  );
}

function TypeDialog({
  type,
  types,
  onClose,
}: {
  type?: SensorType;
  types: SensorType[];
  onClose: () => void;
}) {
  const [name, setName] = useState(type?.name ?? '');
  const [kind, setKind] = useState<InstrumentKind>(type?.kind ?? 'rain');
  const [model, setModel] = useState(type?.model ?? '');
  const [code, setCode] = useState(type?.code ?? '');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const used = Boolean(type?.sensorCount);

  // "Davis 6465 rain collector" → DAVIS
  const suggestedCode =
    (model.trim() || name.trim())
      .toUpperCase()
      .split(/\s+/)[0]
      ?.replace(/[^A-Z0-9]/g, '')
      .slice(0, 8) || 'SENSOR';
  const finalCode = code.trim() || suggestedCode;
  const errors = {
    name: !name.trim()
      ? 'Name the sensor type.'
      : types.some((t) => t.id !== type?.id && t.name.toLowerCase() === name.trim().toLowerCase())
        ? 'There is already a sensor type with this name.'
        : undefined,
    model: model.trim() ? undefined : 'Enter the make and model.',
    code: /^[A-Z0-9]+$/.test(finalCode) ? undefined : 'Letters and numbers only.',
  };
  const invalid = Object.values(errors).some(Boolean);

  const save = async () => {
    setTouched(true);
    if (invalid) return;
    setSaving(true);
    await saveSensorType({
      id: type?.id,
      name: name.trim(),
      kind,
      model: model.trim(),
      code: finalCode,
    });
    toast({
      variant: 'success',
      title: `${name.trim()} ${type ? 'saved' : 'added'} (simulated)`,
      description: type
        ? 'Recorded in the audit trail.'
        : 'It can now be added to a station, under Stations → Edit.',
    });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{type ? `Edit ${type.name}` : 'Add a sensor type'}</DialogTitle>
          <DialogDescription>
            {type
              ? 'Changes show on every sensor of this type.'
              : 'Once defined, it can be added to any station.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Name" error={touched ? errors.name : undefined}>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Rain gauge"
              className="h-9"
            />
          </Field>
          <Field
            label="What it measures"
            hint={
              used
                ? 'Fixed while sensors of this type are in use.'
                : `Shown in ${MEASURES_OF_KIND[kind].units}.`
            }
          >
            <select
              className={sel}
              value={kind}
              disabled={used}
              onChange={(e) => setKind(e.target.value as InstrumentKind)}
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {MEASURES_OF_KIND[k].label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Make and model" error={touched ? errors.model : undefined}>
            <Input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="RIMCO 7499 tipping bucket"
              className="h-9"
            />
          </Field>
          <Field
            label="Short code"
            error={touched ? errors.code : undefined}
            hint={`Used in suggested sensor IDs, for example MKV-${finalCode}-01.`}
          >
            <Input
              value={code}
              placeholder={suggestedCode}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              className="tabular h-9"
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {type ? 'Save' : 'Add sensor type'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog({ type, onClose }: { type: SensorType; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Remove {type.name}?</DialogTitle>
          <DialogDescription>
            No station uses it. It will no longer be offered when adding a sensor.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={async () => {
              await removeSensorType(type.id);
              toast({ variant: 'success', title: `${type.name} removed (simulated)` });
              onClose();
            }}
          >
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
