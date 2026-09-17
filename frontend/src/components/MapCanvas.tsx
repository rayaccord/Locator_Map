'use client';

import { useEffect } from 'react';
import L from 'leaflet';
import {
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  useMap
} from 'react-leaflet';
import type { LocationRecord } from '@/lib/types';

const icon = L.divIcon({
  className: 'restaurant-map-marker',
  html: `
    <div
      style="
        width: 36px;
        height: 36px;
        border-radius: 50%;
        background: #f97316;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 3px 8px rgba(0, 0, 0, 0.3);
        border: 3px solid white;
      "
    >
      <span
        style="
          color: white;
          font-size: 19px;
          line-height: 1;
          font-family: Arial, sans-serif;
        "
      >
        🍴
      </span>
    </div>
  `,
  iconSize: [42, 42],
  iconAnchor: [21, 21],
  popupAnchor: [0, -21]
});

type BoundsShape = {
  north: number;
  south: number;
  east: number;
  west: number;
};

type Props = {
  locations: LocationRecord[];
  selected: LocationRecord | null;
  onSelect: (id: number) => void;
  onViewportChanged: (
    bounds: BoundsShape
  ) => void;
  center: {
    lat: number;
    lng: number;
  } | null;
  lgaCenter: {
    lat: number;
    lng: number;
  } | null;
};

const DEFAULT_CENTER: [number, number] = [
  6.5244,
  3.3792
];

const DEFAULT_ZOOM = 11;

/*
 * Reports the current map viewport.
 */
function ViewportListener({
  onViewportChanged
}: {
  onViewportChanged: (
    bounds: BoundsShape
  ) => void;
}) {
  const map = useMap();

  useEffect(() => {
    const updateBounds = () => {
      const bounds =
        map.getBounds();

      onViewportChanged({
        north: Number(
          bounds
            .getNorth()
            .toFixed(6)
        ),

        south: Number(
          bounds
            .getSouth()
            .toFixed(6)
        ),

        east: Number(
          bounds
            .getEast()
            .toFixed(6)
        ),

        west: Number(
          bounds
            .getWest()
            .toFixed(6)
        )
      });
    };

    updateBounds();

    map.on(
      'moveend',
      updateBounds
    );

    return () => {
      map.off(
        'moveend',
        updateBounds
      );
    };
  }, [
    map,
    onViewportChanged
  ]);

  return null;
}

/*
 * Controls map movement.
 *
 * Priority:
 *
 * 1. Selected restaurant
 * 2. Selected LGA
 * 3. User's location
 */
function SelectedLocationSync({
  selected,
  lgaCenter,
  center
}: {
  selected: LocationRecord | null;

  lgaCenter: {
    lat: number;
    lng: number;
  } | null;

  center: {
    lat: number;
    lng: number;
  } | null;
}) {
  const map = useMap();

  /*
   * PRIORITY 1:
   *
   * Customer clicked a restaurant.
   */
  useEffect(() => {
    if (!selected) {
      return;
    }

    const lat =
      Number(selected.latitude);

    const lng =
      Number(selected.longitude);

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng)
    ) {
      return;
    }

    map.setView(
      [lat, lng],
      15,
      {
        animate: true
      }
    );
  }, [
    selected,
    map
  ]);

  /*
   * PRIORITY 2:
   *
   * Customer selected an LGA.
   */
  useEffect(() => {
    if (
      !lgaCenter ||
      selected
    ) {
      return;
    }

    map.setView(
      [
        lgaCenter.lat,
        lgaCenter.lng
      ],
      13,
      {
        animate: true
      }
    );
  }, [
    lgaCenter,
    selected,
    map
  ]);

  /*
   * PRIORITY 3:
   *
   * Customer selected "Use My Location".
   */
  useEffect(() => {
    if (
      !center ||
      selected ||
      lgaCenter
    ) {
      return;
    }

    map.setView(
      [
        center.lat,
        center.lng
      ],
      13,
      {
        animate: true
      }
    );
  }, [
    center,
    selected,
    lgaCenter,
    map
  ]);

  return null;
}

/*
 * Automatically fits restaurants only when
 * there is no selected restaurant and no selected LGA.
 */
function FitBoundsOnData({
  locations,
  selected,
  lgaCenter
}: {
  locations: LocationRecord[];
  selected: LocationRecord | null;
  lgaCenter: {
    lat: number;
    lng: number;
  } | null;
}) {
  const map = useMap();

  useEffect(() => {
    /*
     * LGA or restaurant selection controls
     * the map instead.
     */
    if (
      selected ||
      lgaCenter
    ) {
      return;
    }

    const validLocations =
      locations.filter(
        (location) => {
          const lat =
            Number(
              location.latitude
            );

          const lng =
            Number(
              location.longitude
            );

          return (
            Number.isFinite(lat) &&
            Number.isFinite(lng)
          );
        }
      );

    if (
      validLocations.length === 0
    ) {
      return;
    }

    /*
     * One restaurant.
     */
    if (
      validLocations.length === 1
    ) {
      const location =
        validLocations[0];

      map.setView(
        [
          Number(
            location.latitude
          ),
          Number(
            location.longitude
          )
        ],
        14,
        {
          animate: true
        }
      );

      return;
    }

    /*
     * Multiple restaurants.
     *
     * Show all restaurant markers.
     */
    const bounds =
      L.latLngBounds(
        validLocations.map(
          (location) => [
            Number(
              location.latitude
            ),
            Number(
              location.longitude
            )
          ]
        )
      );

    map.fitBounds(
      bounds,
      {
        padding: [50, 50],
        maxZoom: 14,
        animate: true
      }
    );
  }, [
    locations,
    selected,
    lgaCenter,
    map
  ]);

  return null;
}

export default function MapCanvas({
  locations,
  selected,
  onSelect,
  onViewportChanged,
  center,
  lgaCenter
}: Props) {
  return (
    <MapContainer
      center={DEFAULT_CENTER}
      zoom={DEFAULT_ZOOM}
      className="h-full w-full rounded-xl"
      zoomControl
      scrollWheelZoom
    >
      <TileLayer
        attribution="&copy; OpenStreetMap contributors"
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />

      <ViewportListener
        onViewportChanged={
          onViewportChanged
        }
      />

      <SelectedLocationSync
        selected={selected}
        lgaCenter={lgaCenter}
        center={center}
      />

      <FitBoundsOnData
        locations={locations}
        selected={selected}
        lgaCenter={lgaCenter}
      />

      {locations
        .filter(
          (location) =>
            Number.isFinite(
              Number(
                location.latitude
              )
            ) &&
            Number.isFinite(
              Number(
                location.longitude
              )
            )
        )
        .map((location) => (
          <Marker
            key={location.id}
            icon={icon}
            position={[
              Number(
                location.latitude
              ),
              Number(
                location.longitude
              )
            ]}
            eventHandlers={{
              click: () =>
                onSelect(
                  location.id
                )
            }}
          >
            <Popup>
              <div className="min-w-[230px] space-y-2">
                <h3 className="text-base font-semibold text-sky-500">
                  {location.store_name}
                </h3>

                <p className="text-xs text-slate-600">
                  {location.address}
                </p>

                {location.opening_hours ? (
                  <p className="text-xs text-slate-600">
                    Hours:{' '}
                    {location.opening_hours}
                  </p>
                ) : null}

                {location.contact ? (
                  <p className="text-xs text-slate-600">
                    Contact:{' '}
                    {location.contact}
                  </p>
                ) : null}

                {location.zone ? (
                  <p className="text-xs text-slate-600">
                    Zone:{' '}
                    {location.zone}
                  </p>
                ) : null}

                {location.lga ? (
                  <p className="text-xs text-slate-600">
                    LGA:{' '}
                    {location.lga}
                  </p>
                ) : null}

                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
                    onClick={() => {
                      const saved =
                        JSON.parse(
                          localStorage.getItem(
                            'savedLocations'
                          ) || '[]'
                        );

                      const alreadySaved =
                        saved.some(
                          (
                            item: LocationRecord
                          ) =>
                            item.id ===
                            location.id
                        );

                      if (
                        !alreadySaved
                      ) {
                        localStorage.setItem(
                          'savedLocations',
                          JSON.stringify(
                            [
                              ...saved,
                              location
                            ]
                          )
                        );
                      }
                    }}
                  >
                    Save
                  </button>

                  <a
                    className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white"
                    href={
                      location.google_maps_link ||
                      `https://www.google.com/maps/dir/?api=1&destination=${location.latitude},${location.longitude}`
                    }
                    target="_blank"
                    rel="noreferrer"
                  >
                    Route
                  </a>
                </div>
              </div>
            </Popup>
          </Marker>
        ))}
    </MapContainer>
  );
}