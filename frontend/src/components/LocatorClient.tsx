'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type {
  LocationRecord,
  ZoneRecord
} from '@/lib/types';
import { api } from '@/lib/api';

const MapCanvas = dynamic(() => import('./MapCanvas'), {
  ssr: false
});

type FilterState = {
  q: string;
  city: string;
  postal: string;
  state: string;
  zone: string;
  lga: string;
  category: string;
  radius: string;
};

const initialFilters: FilterState = {
  q: '',
  city: '',
  postal: '',
  state: '',
  zone: '',
  lga: '',
  category: 'all',
  radius: ''
};

export default function LocatorClient() {
  const [filters, setFilters] =
    useState<FilterState>(initialFilters);

  const [draftFilters, setDraftFilters] =
    useState<FilterState>(initialFilters);

  const [listHidden, setListHidden] =
    useState(false);

  const [locations, setLocations] =
    useState<LocationRecord[]>([]);

  const [zones, setZones] =
    useState<ZoneRecord[]>([]);

  const [selectedId, setSelectedId] =
    useState<number | null>(null);

  const [viewport, setViewport] = useState<{
    north: number;
    south: number;
    east: number;
    west: number;
  } | null>(null);

  const [center, setCenter] = useState<{
    lat: number;
    lng: number;
  } | null>(null);

  const [isApplying, setIsApplying] =
    useState(false);

  const timerRef =
    useRef<NodeJS.Timeout | null>(null);

  const hasActiveFilters =
    Boolean(filters.q.trim()) ||
    Boolean(filters.city.trim()) ||
    Boolean(filters.postal.trim()) ||
    Boolean(filters.state.trim()) ||
    Boolean(filters.zone.trim()) ||
    Boolean(filters.lga.trim()) ||
    (filters.category &&
      filters.category !== 'all') ||
    Boolean(filters.radius);

  const queryString = useMemo(() => {
    const params = new URLSearchParams();

    if (filters.q.trim()) {
      params.set('q', filters.q.trim());
    }

    if (filters.city.trim()) {
      params.set('city', filters.city.trim());
    }

    if (filters.postal.trim()) {
      params.set('postal', filters.postal.trim());
    }

    if (filters.state.trim()) {
      params.set('state', filters.state.trim());
    }

    if (filters.zone.trim()) {
      params.set('zone', filters.zone.trim());
    }

    if (filters.category) {
      params.set('category', filters.category);
    }

    if (filters.radius) {
      params.set('radius', filters.radius);

      if (center) {
        params.set('lat', String(center.lat));
        params.set('lng', String(center.lng));
      }
    }

    return params.toString();
  }, [filters, center]);

  useEffect(() => {
    api<{ data: ZoneRecord[] }>('/api/zones')
      .then((payload) => {
        const loadedZones = (payload.data || []).map(
          (zone) => ({
            ...zone,

            state: String(
              zone.state || ''
            ).trim(),

            name: String(
              zone.name || ''
            ).trim(),

            lgas: Array.isArray(zone.lgas)
              ? zone.lgas.map((lga) => ({
                  ...lga,

                  id: Number(lga.id),

                  zone_id: Number(
                    lga.zone_id
                  ),

                  name: String(
                    lga.name || ''
                  ).trim(),

                  latitude:
                    lga.latitude === null ||
                    lga.latitude === undefined
                      ? null
                      : Number(
                          lga.latitude
                        ),

                  longitude:
                    lga.longitude === null ||
                    lga.longitude === undefined
                      ? null
                      : Number(
                          lga.longitude
                        )
                }))
              : []
          })
        );

        console.log(
          'LOCATOR ZONES:',
          loadedZones
        );

        setZones(loadedZones);
      })
      .catch(() => {
        setZones([]);
      });
  }, []);

  const onViewportChanged = (
    bounds: {
      north: number;
      south: number;
      east: number;
      west: number;
    }
  ) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }

    timerRef.current = setTimeout(
      () => setViewport(bounds),
      200
    );
  };

  const selected =
    locations.find(
      (item) => item.id === selectedId
    ) || null;

  /*
   * Find the currently selected LGA.
   */
  const selectedLga = useMemo(() => {
    if (
      !draftFilters.state ||
      !draftFilters.zone ||
      !draftFilters.lga
    ) {
      return null;
    }

    const zone = zones.find(
      (item) =>
        String(item.state || '')
          .trim()
          .toLowerCase() ===
          String(draftFilters.state || '')
            .trim()
            .toLowerCase() &&
        String(item.name || '')
          .trim()
          .toLowerCase() ===
          String(draftFilters.zone || '')
            .trim()
            .toLowerCase()
    );

    if (!zone) {
      return null;
    }

    return (
      (zone.lgas || []).find(
        (lga) =>
          String(lga.name || '')
            .trim()
            .toLowerCase() ===
          String(draftFilters.lga || '')
            .trim()
            .toLowerCase()
      ) || null
    );
  }, [
    zones,
    draftFilters.state,
    draftFilters.zone,
    draftFilters.lga
  ]);

  /*
   * Convert selected LGA coordinates
   * into the map center.
   */
  const lgaCenter = useMemo(() => {
    if (!selectedLga) {
      return null;
    }

    const lat = Number(
      selectedLga.latitude
    );

    const lng = Number(
      selectedLga.longitude
    );

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng)
    ) {
      return null;
    }

    return {
      lat,
      lng
    };
  }, [selectedLga]);

  const appliedSummary = useMemo(() => {
    const parts: string[] = [];

    if (filters.q.trim()) {
      parts.push(
        `Name: ${filters.q.trim()}`
      );
    }

    if (filters.city.trim()) {
      parts.push(
        `City: ${filters.city.trim()}`
      );
    }

    if (filters.postal.trim()) {
      parts.push(
        `Postal: ${filters.postal.trim()}`
      );
    }

    if (filters.state.trim()) {
      parts.push(
        `State: ${filters.state.trim()}`
      );
    }

    if (filters.zone.trim()) {
      parts.push(
        `Zone: ${filters.zone.trim()}`
      );
    }

    if (filters.lga.trim()) {
      parts.push(
        `LGA: ${filters.lga.trim()}`
      );
    }

    if (
      filters.category &&
      filters.category !== 'all'
    ) {
      parts.push(
        `Category: ${filters.category}`
      );
    }

    if (filters.radius) {
      parts.push(
        `Radius: ${filters.radius} km`
      );
    }

    return parts.join(' · ');
  }, [filters]);

  const handleApply = async () => {
    if (isApplying) {
      return;
    }

    setIsApplying(true);

    /*
     * Analytics only.
     */
    try {
      await api(
        '/api/filter-applications',
        'POST',
        {
          ...draftFilters,

          centerLat: center
            ? center.lat
            : null,

          centerLng: center
            ? center.lng
            : null
        }
      );
    } catch {
      // Analytics failure should not stop search.
    }

    /*
     * Clear previous restaurant selection.
     *
     * This is important because the selected
     * restaurant must not override the LGA map.
     */
    setSelectedId(null);

    const nextFilters = {
      ...draftFilters
    };

    setFilters(nextFilters);

    const params =
      new URLSearchParams();

    if (nextFilters.q.trim()) {
      params.set(
        'q',
        nextFilters.q.trim()
      );
    }

    if (nextFilters.city.trim()) {
      params.set(
        'city',
        nextFilters.city.trim()
      );
    }

    if (nextFilters.postal.trim()) {
      params.set(
        'postal',
        nextFilters.postal.trim()
      );
    }

    if (nextFilters.state.trim()) {
      params.set(
        'state',
        nextFilters.state.trim()
      );
    }

    if (nextFilters.zone.trim()) {
      params.set(
        'zone',
        nextFilters.zone.trim()
      );
    }

    /*
     * IMPORTANT:
     *
     * LGA is the customer's geographic area.
     *
     * We intentionally DO NOT send LGA
     * as an exact restaurant filter.
     *
     * Zone determines eligible restaurants.
     */

    if (
      nextFilters.category &&
      nextFilters.category !== 'all'
    ) {
      params.set(
        'category',
        nextFilters.category
      );
    }

    if (nextFilters.radius) {
      params.set(
        'radius',
        nextFilters.radius
      );

      if (center) {
        params.set(
          'lat',
          String(center.lat)
        );

        params.set(
          'lng',
          String(center.lng)
        );
      }
    }

    try {
      const payload =
        await api<{
          data: LocationRecord[];
        }>(
          `/api/locations?${params.toString()}`
        );

      const newLocations =
        payload.data || [];

      console.log(
        'LOCATOR LOCATIONS:',
        newLocations
      );

      setLocations(
        newLocations
      );

      /*
       * DO NOT automatically select
       * the first restaurant.
       *
       * The LGA must control the map
       * until the customer clicks a restaurant.
       */
    } catch (error) {
      console.error(
        'LOCATOR LOCATIONS ERROR:',
        error
      );

      setLocations([]);

      setSelectedId(null);
    } finally {
      setIsApplying(false);
    }
  };

  const badgeClassForCategory = (
    category: string
  ) => {
    switch (
      category.toLowerCase()
    ) {
      case 'apparel':
        return 'border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-200';

      case 'store':
        return 'border-blue-400/40 bg-blue-500/15 text-blue-200';

      case 'pharmacy':
        return 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200';

      case 'restaurant':
        return 'border-amber-400/40 bg-amber-500/15 text-amber-200';

      case 'pop-up':
        return 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200';

      default:
        return 'border-slate-400/40 bg-slate-500/10 text-slate-200';
    }
  };

  return (
    <div className="mx-auto max-w-[1400px] p-4">
      <header className="mb-4 flex items-center justify-between">
        <div>
          <p className="text-xs uppercase tracking-[0.1em] text-mint">
            Find A Healthy Spot
          </p>

          <h1 className="text-2xl font-semibold">
            Store Locator
          </h1>
        </div>

        <button
          className="rounded-lg border border-line bg-panel px-3 py-2 text-sm md:hidden"
          onClick={() =>
            setListHidden(
              (prev) => !prev
            )
          }
        >
          Toggle List/Map
        </button>
      </header>

      <main className="grid min-h-[72vh] grid-cols-1 gap-4 md:grid-cols-[380px_1fr]">
        <aside
          className={`${
            listHidden
              ? 'hidden md:block'
              : 'block'
          } space-y-3 rounded-2xl border border-line bg-panel/85 p-4`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-panelAlt/60 text-mint">
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  aria-hidden="true"
                >
                  <path
                    fill="currentColor"
                    d="M12 3c-3.3 0-6 2.7-6 6 0 4.2 5.2 10.2 5.4 10.4a1 1 0 0 0 1.2 0C12.8 19.2 18 13.2 18 9c0-3.3-2.7-6-6-6Zm0 8.2a2.2 2.2 0 1 1 0-4.4 2.2 2.2 0 0 1 0 4.4Z"
                  />
                </svg>
              </span>

              <div>
                <h2 className="text-lg font-semibold">
                  Locations
                </h2>

                <p className="text-xs text-slate-400">
                  {locations.length} of{' '}
                  {locations.length}{' '}
                  shown
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-line bg-panelAlt/40 px-3 py-2">
            <div className="flex items-center gap-2 text-slate-300">
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4"
                aria-hidden="true"
              >
                <path
                  fill="currentColor"
                  d="M10.5 3a7.5 7.5 0 0 1 5.9 12.1l3.2 3.2-1.4 1.4-3.2-3.2A7.5 7.5 0 1 1 10.5 3Zm0 2a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z"
                />
              </svg>

              <input
                className="w-full bg-transparent text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none"
                placeholder="Search by name, city, or postal code..."
                value={draftFilters.q}
                onChange={(e) =>
                  setDraftFilters(
                    (p) => ({
                      ...p,
                      q: e.target.value
                    })
                  )
                }
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2">
            {/* STATE */}

            <select
              className="rounded-xl border border-line bg-panelAlt/40 p-2 text-sm"
              value={draftFilters.state}
              onChange={(e) =>
                setDraftFilters(
                  (previous) => ({
                    ...previous,
                    state: e.target.value,
                    zone: '',
                    lga: ''
                  })
                )
              }
            >
              <option value="">
                All States
              </option>

              <option value="Lagos">
                Lagos
              </option>

              <option value="Abuja">
                Abuja
              </option>

              <option value="Kano">
                Kano
              </option>

              <option value="Ogun">
                Ogun
              </option>

              <option value="Oyo">
                Oyo
              </option>
            </select>

            {/* ZONE */}

            <select
              className="rounded-xl border border-line bg-panelAlt/40 p-2 text-sm"
              value={draftFilters.zone}
              onChange={(e) =>
                setDraftFilters(
                  (previous) => ({
                    ...previous,
                    zone: e.target.value,
                    lga: ''
                  })
                )
              }
              disabled={
                !draftFilters.state
              }
            >
              <option value="">
                {!draftFilters.state
                  ? 'Select State First'
                  : 'All Zones'}
              </option>

              {zones
                .filter(
                  (zone) =>
                    String(
                      zone.state || ''
                    )
                      .trim()
                      .toLowerCase() ===
                    String(
                      draftFilters.state ||
                        ''
                    )
                      .trim()
                      .toLowerCase()
                )
                .map((zone) => (
                  <option
                    key={zone.id}
                    value={zone.name}
                  >
                    {zone.name}
                  </option>
                ))}
            </select>

            {/* LGA */}

            <select
              className="rounded-xl border border-line bg-panelAlt/40 p-2 text-sm"
              value={draftFilters.lga}
              onChange={(e) =>
                setDraftFilters(
                  (previous) => ({
                    ...previous,
                    lga: e.target.value
                  })
                )
              }
              disabled={
                !draftFilters.zone
              }
            >
              <option value="">
                {!draftFilters.zone
                  ? 'Select Zone First'
                  : 'All LGAs'}
              </option>

              {zones
                .filter(
                  (zone) =>
                    String(
                      zone.state || ''
                    )
                      .trim()
                      .toLowerCase() ===
                      String(
                        draftFilters.state ||
                          ''
                      )
                        .trim()
                        .toLowerCase() &&
                    String(
                      zone.name || ''
                    )
                      .trim()
                      .toLowerCase() ===
                      String(
                        draftFilters.zone ||
                          ''
                      )
                        .trim()
                        .toLowerCase()
                )
                .flatMap(
                  (zone) =>
                    zone.lgas || []
                )
                .map((lga) => (
                  <option
                    key={lga.id}
                    value={lga.name}
                  >
                    {lga.name}
                  </option>
                ))}
            </select>

            {/* CATEGORY + DISTANCE */}

            <div className="grid grid-cols-2 gap-2">
              <select
                className="rounded-xl border border-line bg-panelAlt/40 p-2 text-sm"
                value={
                  draftFilters.category
                }
                onChange={(e) =>
                  setDraftFilters(
                    (p) => ({
                      ...p,
                      category:
                        e.target.value
                    })
                  )
                }
              >
                <option value="all">
                  All Categories
                </option>

                <option value="Store">
                  Store
                </option>

                <option value="Restaurant">
                  Restaurant
                </option>

                <option value="Pharmacy">
                  Pharmacy
                </option>

                <option value="Pop-Up">
                  Pop-Up
                </option>

                <option value="Apparel">
                  Apparel
                </option>
              </select>

              <select
                className="rounded-xl border border-line bg-panelAlt/40 p-2 text-sm"
                value={
                  draftFilters.radius
                }
                onChange={(e) =>
                  setDraftFilters(
                    (p) => ({
                      ...p,
                      radius:
                        e.target.value
                    })
                  )
                }
              >
                <option value="">
                  Any Distance
                </option>

                <option value="2">
                  2 km
                </option>

                <option value="5">
                  5 km
                </option>

                <option value="10">
                  10 km
                </option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              className="rounded-xl border border-line bg-panelAlt/40 p-2 text-sm"
              onClick={() => {
                navigator.geolocation?.getCurrentPosition(
                  (pos) => {
                    setCenter({
                      lat: pos.coords.latitude,
                      lng: pos.coords.longitude
                    });
                  }
                );
              }}
            >
              Use My Location
            </button>

            <button
              type="button"
              disabled={isApplying}
              className={`rounded-xl p-2 text-sm font-semibold text-ink transition ${
                isApplying
                  ? 'cursor-not-allowed bg-slate-500/60 opacity-70'
                  : 'bg-gradient-to-r from-mint to-emerald-400 hover:opacity-90'
              }`}
              onClick={handleApply}
            >
              {isApplying ? (
                <span className="flex items-center justify-center gap-2">
                  <span
                    className="h-4 w-4 animate-spin rounded-full border-2 border-ink/30 border-t-ink"
                    aria-hidden="true"
                  />

                  Applying...
                </span>
              ) : (
                'Apply'
              )}
            </button>
          </div>

          {appliedSummary ? (
            <p className="rounded-xl border border-line bg-panelAlt/40 px-3 py-2 text-xs text-slate-200">
              {appliedSummary}
            </p>
          ) : null}

          <ul className="grid max-h-[62vh] gap-3 overflow-y-auto pr-1">
            {locations.map(
              (location) => (
                <li
                  key={location.id}
                  className={`cursor-pointer rounded-2xl border p-4 ${
                    selectedId ===
                    location.id
                      ? 'border-mint shadow-glow'
                      : 'border-line bg-panelAlt/30'
                  }`}
                  onClick={() =>
                    setSelectedId(
                      location.id
                    )
                  }
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold">
                      {location.store_name}
                    </h3>

                    <span
                      className={`rounded-full border px-2 py-0.5 text-xs ${badgeClassForCategory(
                        location.category
                      )}`}
                    >
                      {location.category}
                    </span>
                  </div>

                  <div className="mt-2 space-y-1 text-sm text-slate-300">
                    <p className="flex items-center gap-2">
                      <span className="text-slate-400">
                        <svg
                          viewBox="0 0 24 24"
                          className="h-4 w-4"
                          aria-hidden="true"
                        >
                          <path
                            fill="currentColor"
                            d="M12 3c-3.3 0-6 2.7-6 6 0 4.2 5.2 10.2 5.4 10.4a1 1 0 0 0 1.2 0C12.8 19.2 18 13.2 18 9c0-3.3-2.7-6-6-6Zm0 8.2a2.2 2.2 0 1 1 0-4.4 2.2 2.2 0 0 1 0 4.4Z"
                          />
                        </svg>
                      </span>

                      {location.address}
                    </p>

                    <p className="flex items-center gap-2">
                      <span className="text-slate-400">
                        <svg
                          viewBox="0 0 24 24"
                          className="h-4 w-4"
                          aria-hidden="true"
                        >
                          <path
                            fill="currentColor"
                            d="M12 6a1 1 0 0 1 1 1v4.2l2.8 1.6a1 1 0 1 1-1 1.8L11 12.3V7a1 1 0 0 1 1-1Zm0-4a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z"
                          />
                        </svg>
                      </span>

                      {location.opening_hours}
                    </p>

                    {location.contact ? (
                      <p className="flex items-center gap-2">
                        <span className="text-slate-400">
                          <svg
                            viewBox="0 0 24 24"
                            className="h-4 w-4"
                            aria-hidden="true"
                          >
                            <path
                              fill="currentColor"
                              d="M20.6 14.6a1 1 0 0 1-.3.7l-2.4 2.4a2.5 2.5 0 0 1-2.6.6 16.7 16.7 0 0 1-6.1-4 16.7 16.7 0 0 1-4-6.1 2.5 2.5 0 0 1 .6-2.6l2.4-2.4a1 1 0 0 1 1.6.4l1.1 3.1a1 1 0 0 1-.2 1L8.9 9.6a12.2 12.2 0 0 0 5.5 5.5l1.9-1.9a12.2 12.2 0 0 0 5.5 5.5l1.9-1.9a1 1 0 0 1 1-.2l3.1 1.1a1 1 0 0 1 .6.9Z"
                            />
                          </svg>
                        </span>

                        {location.contact}
                      </p>
                    ) : null}
                  </div>

                  <a
                    className="mt-2 inline-flex items-center gap-2 text-sm font-semibold text-mint"
                    href={
                      location.google_maps_link ||
                      `https://www.google.com/maps?q=${location.latitude},${location.longitude}`
                    }
                    target="_blank"
                    rel="noreferrer"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      className="h-4 w-4"
                      aria-hidden="true"
                    >
                      <path
                        fill="currentColor"
                        d="M21 3 2 10l7 2 2 7 10-16ZM9.7 12.3 17 7l-5.3 7.3Z"
                      />
                    </svg>

                    Get Directions
                  </a>
                </li>
              )
            )}
          </ul>
        </aside>

        <section className="min-h-[72vh] rounded-2xl border border-line">
          <MapCanvas
            locations={locations}
            selected={selected}
            onSelect={(id) =>
              setSelectedId(id)
            }
            onViewportChanged={
              onViewportChanged
            }
            center={center}
            lgaCenter={lgaCenter}
          />
        </section>
      </main>
    </div>
  );
}