'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';

type LgaRecord = {
  id: number;
  name: string;
  zone_id: number;
  latitude: number | null;
  longitude: number | null;
};

type ZoneRecord = {
  id: number;
  state: string;
  name: string;
  lgas: LgaRecord[];
};

const STATES = [
  'Lagos',
  'Abuja',
  'Kano',
  'Ogun',
  'Oyo'
];

type ZoneManagementClientProps = {
  onZonesChanged?: () => void | Promise<void>;
};

export default function ZoneManagementClient({
  onZonesChanged
}: ZoneManagementClientProps) {
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [selectedState, setSelectedState] = useState('Lagos');

  const [zoneName, setZoneName] = useState('');
  const [editingZoneId, setEditingZoneId] = useState<number | null>(null);

const [lgaNames, setLgaNames] = useState<Record<number, string>>({});
const [lgaLatitudes, setLgaLatitudes] = useState<Record<number, string>>({});
const [lgaLongitudes, setLgaLongitudes] = useState<Record<number, string>>({});
const [editingLgaId, setEditingLgaId] = useState<number | null>(null);
const [editingLgaZoneId, setEditingLgaZoneId] = useState<number | null>(null);

  const [loading, setLoading] = useState(false);
  const [savingZone, setSavingZone] = useState(false);
  const [savingLga, setSavingLga] = useState(false);

  const [error, setError] = useState('');

  async function loadZones() {
    try {
      setLoading(true);
      setError('');

      const response = await api<{ data: ZoneRecord[] }>(
        '/api/admin/zones'
      );

      setZones(response.data || []);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to load zones'
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadZones();
  }, []);

  const filteredZones = useMemo(() => {
    return zones.filter(
      (zone) => zone.state === selectedState
    );
  }, [zones, selectedState]);

  async function handleZoneSubmit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (savingZone) return;

    const name = zoneName.trim();

    if (!name) {
      setError('Zone name is required');
      return;
    }

    try {
      setSavingZone(true);
      setError('');

      if (editingZoneId) {
        await api(
          `/api/admin/zones/${editingZoneId}`,
          'PUT',
          {
            state: selectedState,
            name
          }
        );
      } else {
        await api(
          '/api/admin/zones',
          'POST',
          {
            state: selectedState,
            name
          }
        );
      }

setZoneName('');
setEditingZoneId(null);

await loadZones();
await onZonesChanged?.();

} catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to save zone'
      );
    } finally {
      setSavingZone(false);
    }
  }

  function startEditZone(zone: ZoneRecord) {
    setEditingZoneId(zone.id);
    setZoneName(zone.name);
    setSelectedState(zone.state);
  }

  function resetZoneForm() {
    setEditingZoneId(null);
    setZoneName('');
  }

  async function deleteZone(zone: ZoneRecord) {
    const confirmed = window.confirm(
      `Delete "${zone.name}"?`
    );

    if (!confirmed) return;

    try {
      setError('');

await api(
  `/api/admin/zones/${zone.id}`,
  'DELETE'
);

await loadZones();
await onZonesChanged?.();

} catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to delete zone'
      );
    }
  }

  async function handleLgaSubmit(
  event: FormEvent<HTMLFormElement>,
  zoneId: number
) {
  event.preventDefault();

  if (savingLga) return;

  const name = (lgaNames[zoneId] || '').trim();
  const latitudeText = (lgaLatitudes[zoneId] || '').trim();
  const longitudeText = (lgaLongitudes[zoneId] || '').trim();

  if (!name) {
    setError('LGA name is required');
    return;
  }

  const latitude = Number(latitudeText);
  const longitude = Number(longitudeText);

  if (!Number.isFinite(latitude)) {
    setError('Valid LGA latitude is required');
    return;
  }

  if (!Number.isFinite(longitude)) {
    setError('Valid LGA longitude is required');
    return;
  }

  if (latitude < -90 || latitude > 90) {
    setError('LGA latitude must be between -90 and 90');
    return;
  }

  if (longitude < -180 || longitude > 180) {
    setError('LGA longitude must be between -180 and 180');
    return;
  }

  try {
    setSavingLga(true);
    setError('');

    if (editingLgaId) {
      await api(
        `/api/admin/lgas/${editingLgaId}`,
        'PUT',
        {
          name,
          latitude,
          longitude
        }
      );
    } else {
      await api(
        `/api/admin/zones/${zoneId}/lgas`,
        'POST',
        {
          name,
          latitude,
          longitude
        }
      );
    }

    setLgaNames((previous) => ({
      ...previous,
      [zoneId]: ''
    }));

    setLgaLatitudes((previous) => ({
      ...previous,
      [zoneId]: ''
    }));

    setLgaLongitudes((previous) => ({
      ...previous,
      [zoneId]: ''
    }));

    setEditingLgaId(null);
    setEditingLgaZoneId(null);

    await loadZones();
    await onZonesChanged?.();

  } catch (err) {
    setError(
      err instanceof Error
        ? err.message
        : 'Failed to save LGA'
    );
  } finally {
    setSavingLga(false);
  }
}

  function startEditLga(
  zoneId: number,
  lga: LgaRecord
) {
  setEditingLgaId(lga.id);
  setEditingLgaZoneId(zoneId);

  setLgaNames((previous) => ({
    ...previous,
    [zoneId]: lga.name
  }));

  setLgaLatitudes((previous) => ({
    ...previous,
    [zoneId]:
      lga.latitude !== null && lga.latitude !== undefined
        ? String(lga.latitude)
        : ''
  }));

  setLgaLongitudes((previous) => ({
    ...previous,
    [zoneId]:
      lga.longitude !== null && lga.longitude !== undefined
        ? String(lga.longitude)
        : ''
  }));
}

function cancelLgaEdit(zoneId: number) {
  setEditingLgaId(null);
  setEditingLgaZoneId(null);

  setLgaNames((previous) => ({
    ...previous,
    [zoneId]: ''
  }));

  setLgaLatitudes((previous) => ({
    ...previous,
    [zoneId]: ''
  }));

  setLgaLongitudes((previous) => ({
    ...previous,
    [zoneId]: ''
  }));
}

  async function deleteLga(
    zoneId: number,
    lga: LgaRecord
  ) {
    const confirmed = window.confirm(
      `Delete LGA "${lga.name}"?`
    );

    if (!confirmed) return;

    try {
      setError('');

      await api(
        `/api/admin/lgas/${lga.id}`,
        'DELETE'
      );

      if (editingLgaId === lga.id) {
  setEditingLgaId(null);
  setEditingLgaZoneId(null);
}
      setLgaNames((previous) => ({
        ...previous,
        [zoneId]: ''
      }));

      await loadZones();
await onZonesChanged?.();

    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to delete LGA'
      );
    }
  }

  return (
    <section className="mb-4 rounded-xl border border-line bg-panel/90 p-4">
      <div className="mb-4">
        <p className="text-xs uppercase tracking-[0.1em] text-mint">
          Geography
        </p>

        <h2 className="text-xl font-semibold">
          Zone Management
        </h2>

        <p className="mt-1 text-sm text-slate-400">
          Define delivery zones and attach Local Government
          Areas (LGAs) to each zone.
        </p>
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-red-400/40 bg-red-500/10 p-3 text-sm text-red-200">
          {error}
        </div>
      )}

      {/* STATE + ZONE FORM */}

      <form
        onSubmit={handleZoneSubmit}
        className="grid gap-2 md:grid-cols-[180px_1fr_auto_auto]"
      >
        <select
          className="rounded-lg border border-line bg-panelAlt/40 p-2"
          value={selectedState}
          onChange={(event) => {
            setSelectedState(event.target.value);
            resetZoneForm();
          }}
        >
          {STATES.map((state) => (
            <option key={state} value={state}>
              {state}
            </option>
          ))}
        </select>

        <input
          className="rounded-lg border border-line bg-panelAlt/40 p-2"
          value={zoneName}
          onChange={(event) =>
            setZoneName(event.target.value)
          }
          placeholder="Zone Name"
        />

        <button
          type="submit"
          disabled={savingZone}
          className="rounded-lg bg-mint px-4 py-2 font-medium text-black disabled:opacity-50"
        >
          {savingZone
            ? 'Saving...'
            : editingZoneId
              ? 'Update Zone'
              : 'Add Zone'}
        </button>

        {editingZoneId && (
          <button
            type="button"
            onClick={resetZoneForm}
            className="rounded-lg border border-line px-4 py-2"
          >
            Cancel
          </button>
        )}
      </form>

      {/* ZONES */}

      <div className="mt-5 grid gap-3">
        {loading ? (
          <div className="rounded-lg border border-line p-4 text-sm text-slate-400">
            Loading zones...
          </div>
        ) : filteredZones.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line p-5 text-sm text-slate-400">
            No zones have been created for {selectedState} yet.
          </div>
        ) : (
          filteredZones.map((zone) => (
            <div
              key={zone.id}
              className="rounded-xl border border-line bg-panelAlt/20 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-semibold">
                    {zone.name}
                  </h3>

                  <p className="text-xs text-slate-400">
                    {zone.lgas?.length || 0} LGA
                    {(zone.lgas?.length || 0) === 1
                      ? ''
                      : 's'}
                  </p>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      startEditZone(zone)
                    }
                    className="rounded border border-line px-3 py-1 text-sm"
                  >
                    Edit
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      deleteZone(zone)
                    }
                    className="rounded border border-red-400/40 px-3 py-1 text-sm text-red-300"
                  >
                    Delete
                  </button>
                </div>
              </div>

              {/* LGA LIST */}

              <div className="mt-4">
                {zone.lgas?.length > 0 ? (
                  <div className="grid gap-2">
                    {zone.lgas.map((lga) => (
                      <div
                        key={lga.id}
                        className="flex items-center justify-between rounded-lg border border-line/60 px-3 py-2"
                      >
                        <span className="text-sm">
                          {lga.name}
                        </span>

                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              startEditLga(
                                zone.id,
                                lga
                              )
                            }
                            className="text-xs text-slate-300 hover:text-white"
                          >
                            Edit
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              deleteLga(
                                zone.id,
                                lga
                              )
                            }
                            className="text-xs text-red-300"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-slate-500">
                    No LGAs attached to this zone yet.
                  </p>
                )}

                {/* ADD / EDIT LGA */}

<form
  onSubmit={(event) =>
    handleLgaSubmit(
      event,
      zone.id
    )
  }
  className="mt-3 grid gap-2 md:grid-cols-[1fr_140px_140px_auto_auto]"
>
  <input
    className="min-w-0 rounded-lg border border-line bg-panelAlt/40 p-2 text-sm"
    value={lgaNames[zone.id] || ''}
    onChange={(event) =>
      setLgaNames((previous) => ({
        ...previous,
        [zone.id]: event.target.value
      }))
    }
    placeholder="LGA name"
  />

  <input
    type="number"
    step="any"
    className="min-w-0 rounded-lg border border-line bg-panelAlt/40 p-2 text-sm"
    value={lgaLatitudes[zone.id] || ''}
    onChange={(event) =>
      setLgaLatitudes((previous) => ({
        ...previous,
        [zone.id]: event.target.value
      }))
    }
    placeholder="Latitude"
  />

  <input
    type="number"
    step="any"
    className="min-w-0 rounded-lg border border-line bg-panelAlt/40 p-2 text-sm"
    value={lgaLongitudes[zone.id] || ''}
    onChange={(event) =>
      setLgaLongitudes((previous) => ({
        ...previous,
        [zone.id]: event.target.value
      }))
    }
    placeholder="Longitude"
  />

  <button
    type="submit"
    disabled={savingLga}
    className="rounded-lg border border-line px-3 py-2 text-sm"
  >
    {editingLgaZoneId === zone.id
      ? 'Update LGA'
      : 'Add LGA'}
  </button>
  
                  <button
                    type="submit"
                    disabled={savingLga}
                    className="rounded-lg border border-line px-3 py-2 text-sm"
                  >
                    {editingLgaZoneId === zone.id
  ? 'Update LGA'
  : 'Add LGA'}
                  </button>

{editingLgaZoneId === zone.id &&
  editingLgaId &&
  zone.lgas?.some(
    (lga) =>
      lga.id === editingLgaId
  ) && (
                          <button
                        type="button"
                        onClick={() =>
                          cancelLgaEdit(
                            zone.id
                          )
                        }
                        className="rounded-lg border border-line px-3 py-2 text-sm"
                      >
                        Cancel
                      </button>
                    )}
                </form>
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}