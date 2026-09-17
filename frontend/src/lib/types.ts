export type LocationRecord = {
  id: number;
  store_name: string;
  category: string;
  address: string;
  state?: string;
  zone?: string;
  lga?: string;
  latitude: number;
  longitude: number;
  opening_hours: string;
  contact: string | null;
  google_maps_link: string | null;
  status: 'active' | 'inactive';
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  distance_km?: number;
};

export type LgaRecord = {
  id: number;
  name: string;
  zone_id: number;
};

export type ZoneRecord = {
  id: number;
  state: string;
  name: string;
  lgas: LgaRecord[];
};
