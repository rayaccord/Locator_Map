require('dotenv').config();

const path = require('path');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const cors = require('cors');
const bcrypt = require('bcryptjs');


const { getDb } = require('./src/db');
const { geocodeAddress, reverseGeocode } = require('./src/geocode');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';
const COOKIE_SECURE = process.env.COOKIE_SECURE === 'true';
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN || 'http://localhost:3001';



const sessionDir = path.join(__dirname, 'data');

if (!fs.existsSync(sessionDir)) {
  fs.mkdirSync(sessionDir, { recursive: true });
}

app.use(
  helmet({
    contentSecurityPolicy: false
  })
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(
  cors({
    origin: FRONTEND_ORIGIN.split(',').map((item) => item.trim()),
    credentials: true
  })
);

app.set('trust proxy', 1);

app.use(
  session({
    secret: process.env.SESSION_SECRET || 'replace-this-in-production',
    resave: false,
    saveUninitialized: false,
    rolling: true,
    proxy: COOKIE_SECURE,

    cookie: {
      httpOnly: true,
      secure: COOKIE_SECURE,
      sameSite: COOKIE_SECURE ? 'none' : 'lax',
      maxAge: 1000 * 60 * 60 * 8
    }
  })
);

app.use(express.static(path.join(__dirname, 'public')));

function requireAdmin(req, res, next) {
  if (!req.session || !req.session.adminId) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

function normalizeLocationPayload(payload) {
  return {
    store_name: String(payload.store_name || '').trim(),
    category: String(payload.category || '').trim(),
    address: String(payload.address || '').trim(),
    state: String(payload.state || '').trim(),
    zone: String(payload.zone || '').trim(),
    lga: String(payload.lga || '').trim(),
    latitude:
      payload.latitude === undefined || payload.latitude === null || payload.latitude === ''
        ? null
        : Number(payload.latitude),
    longitude:
      payload.longitude === undefined || payload.longitude === null || payload.longitude === ''
        ? null
        : Number(payload.longitude),
    opening_hours: String(payload.opening_hours || '').trim(),
    contact: String(payload.contact || '').trim() || null,
    google_maps_link: String(payload.google_maps_link || '').trim() || null,
    status: payload.status === 'inactive' ? 'inactive' : 'active'
  };
}

async function validateLocationGeography(db, location) {
  if (!location.state && !location.zone && !location.lga) {
    return null;
  }

  if (!location.state) {
    return 'State is required when assigning a zone or LGA';
  }

  if (!location.zone) {
    return 'Zone is required when assigning an LGA';
  }

  const zone = await db.get(
    `SELECT id, state, name
     FROM zones
     WHERE LOWER(state) = LOWER(?)
     AND LOWER(name) = LOWER(?)`,
    [location.state, location.zone]
  );

  if (!zone) {
    return 'Selected zone does not belong to the selected state';
  }

  if (location.lga) {
    const lga = await db.get(
      `SELECT id, name
       FROM lgas
       WHERE zone_id = ?
       AND LOWER(name) = LOWER(?)`,
      [zone.id, location.lga]
    );

    if (!lga) {
      return 'Selected LGA does not belong to the selected zone';
    }
  }

  return null;
}

function validateRequired(location) {
  const requiredFields = ['store_name', 'category', 'opening_hours'];
  for (const field of requiredFields) {
    if (!location[field]) {
      return `${field} is required`;
    }
  }

  if (location.latitude !== null && Number.isNaN(location.latitude)) return 'latitude must be numeric';
  if (location.longitude !== null && Number.isNaN(location.longitude)) return 'longitude must be numeric';

  return null;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

async function enrichLocationFromGeo(location) {
  const hasAddress = Boolean(location.address);
  const hasCoords = location.latitude !== null && location.longitude !== null;

  if (!hasAddress && !hasCoords) {
    throw new Error('Either address or latitude/longitude is required');
  }

  if (hasAddress && !hasCoords) {
    const result = await geocodeAddress(location.address);
    location.latitude = result.latitude;
    location.longitude = result.longitude;
    location.address = result.formattedAddress;
  }

  if (!hasAddress && hasCoords) {
    const result = await reverseGeocode(location.latitude, location.longitude);
    location.address = result.formattedAddress;
  }

  if (hasAddress && hasCoords && !location.google_maps_link) {
    location.google_maps_link = `https://www.google.com/maps?q=${location.latitude},${location.longitude}`;
  }

  if (!location.google_maps_link) {
    location.google_maps_link = `https://www.google.com/maps?q=${location.latitude},${location.longitude}`;
  }

  return location;
}

app.get('/api/locations', async (req, res) => {
  try {
    const db = await getDb();
    const q = String(req.query.q || '').trim().toLowerCase();
    const postal = String(req.query.postal || '').trim().toLowerCase();
    const city = String(req.query.city || '').trim().toLowerCase();
    const category = String(req.query.category || '').trim();
    const state = String(req.query.state || '').trim();
const zone = String(req.query.zone || '').trim();
const lga = String(req.query.lga || '').trim();
    const radiusKm = req.query.radius ? Number(req.query.radius) : null;
    const centerLat = req.query.lat ? Number(req.query.lat) : null;
    const centerLng = req.query.lng ? Number(req.query.lng) : null;
    const north = req.query.north ? Number(req.query.north) : null;
    const south = req.query.south ? Number(req.query.south) : null;
    const east = req.query.east ? Number(req.query.east) : null;
    const west = req.query.west ? Number(req.query.west) : null;

    let sql = 'SELECT * FROM locations WHERE deleted_at IS NULL AND status = ?';
    const params = ['active'];

    if (q) {
      sql += ' AND (LOWER(store_name) LIKE ? OR LOWER(address) LIKE ?)';
      params.push(`%${q}%`, `%${q}%`);
    }

    if (postal) {
      sql += ' AND LOWER(address) LIKE ?';
      params.push(`%${postal}%`);
    }

    if (city) {
      sql += ' AND LOWER(address) LIKE ?';
      params.push(`%${city}%`);
    }


if (state) {
  sql += ' AND LOWER(state) = LOWER(?)';
  params.push(state);
}

if (zone) {
  sql += ' AND LOWER(zone) = LOWER(?)';
  params.push(zone);
}

/*
 * LGA is customer geography inside a delivery zone.
 *
 * Restaurants are assigned to the zone, not restricted
 * to the customer's exact LGA.
 *
 * Therefore, when a customer selects an LGA, we do NOT
 * filter restaurants by locations.lga.
 *
 * Example:
 *
 * AFRICA KITCHEN AND FOOD
 * ├── Agege
 * ├── Akoka
 * └── Alimosho
 *
 * Customer in Agege
 *        ↓
 * AFRICA KITCHEN AND FOOD
 *        ↓
 * return restaurants assigned to that zone
 */

if (category && category !== 'all') {
      
      sql += ' AND category = ?';
      params.push(category);
    }

    if (
      north !== null &&
      south !== null &&
      east !== null &&
      west !== null &&
      !Number.isNaN(north) &&
      !Number.isNaN(south) &&
      !Number.isNaN(east) &&
      !Number.isNaN(west)
    ) {
      sql += ' AND latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?';
      params.push(Math.min(south, north), Math.max(south, north), Math.min(west, east), Math.max(west, east));
    }

    sql += ' ORDER BY store_name ASC';

    let locations = await db.all(sql, params);

    if (
      radiusKm !== null &&
      !Number.isNaN(radiusKm) &&
      centerLat !== null &&
      centerLng !== null &&
      !Number.isNaN(centerLat) &&
      !Number.isNaN(centerLng)
    ) {
      locations = locations
        .map((loc) => ({
          ...loc,
          distance_km: haversineKm(centerLat, centerLng, loc.latitude, loc.longitude)
        }))
        .filter((loc) => loc.distance_km <= radiusKm)
        .sort((a, b) => a.distance_km - b.distance_km);
    }

    res.json({ data: locations });
    } catch (error) {
    console.error('FAILED TO FETCH LOCATIONS:', error);

    res.status(500).json({
      error: error.message || 'Failed to fetch locations'
    });
  }
});

app.post('/api/filter-applications', async (req, res) => {
  try {
    const payload = req.body || {};
    const query = String(payload.q || '').trim() || null;
    const city = String(payload.city || '').trim() || null;
    const postal = String(payload.postal || '').trim() || null;
    const category = String(payload.category || '').trim() || null;
    const radiusKm =
      payload.radius === undefined || payload.radius === null || payload.radius === ''
        ? null
        : Number(payload.radius);
    const centerLat =
      payload.centerLat === undefined || payload.centerLat === null || payload.centerLat === ''
        ? null
        : Number(payload.centerLat);
    const centerLng =
      payload.centerLng === undefined || payload.centerLng === null || payload.centerLng === ''
        ? null
        : Number(payload.centerLng);

    if (radiusKm !== null && Number.isNaN(radiusKm)) {
      return res.status(400).json({ error: 'radius must be numeric' });
    }
    if (centerLat !== null && Number.isNaN(centerLat)) {
      return res.status(400).json({ error: 'centerLat must be numeric' });
    }
    if (centerLng !== null && Number.isNaN(centerLng)) {
      return res.status(400).json({ error: 'centerLng must be numeric' });
    }

    const db = await getDb();
    const result = await db.run(
      `INSERT INTO filter_applications
      (query, city, postal, category, radius_km, center_lat, center_lng)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [query, city, postal, category, radiusKm, centerLat, centerLng]
    );

    const created = await db.get('SELECT * FROM filter_applications WHERE id = ?', [result.lastID]);
    res.status(201).json({ data: created });
  } catch (error) {
    res.status(500).json({ error: 'Failed to store applied filters' });
  }
});

app.post('/api/admin/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'username and password are required' });
    }

    const db = await getDb();
    const admin = await db.get('SELECT * FROM admins WHERE username = ?', [username]);

    if (!admin) return res.status(401).json({ error: 'Invalid credentials' });

    const valid = await bcrypt.compare(password, admin.password_hash);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

   req.session.adminId = admin.id;
req.session.adminUsername = admin.username;

req.session.save((err) => {
  if (err) {
    return res.status(500).json({ error: 'Session save failed' });
  }

  res.json({
    ok: true,
    username: admin.username
  });
});
  } catch (error) {
    res.status(500).json({ error: 'Login failed' });
  }
});

app.post('/api/admin/logout', requireAdmin, (req, res) => {
  req.session.destroy(() => {
    res.json({ ok: true });
  });
});

app.get('/api/admin/session', (req, res) => {
  if (!req.session || !req.session.adminId) {
    return res.json({ authenticated: false });
  }

  res.json({ authenticated: true, username: req.session.adminUsername });
});

app.get('/api/zones', async (req, res) => {
  try {
    const state = String(req.query.state || '').trim();

    const db = await getDb();

    let zones;

    if (state) {
      zones = await db.all(
        `SELECT
           z.id,
           z.state,
           z.name,
           COALESCE(
             JSON_AGG(
               JSON_BUILD_OBJECT(
  'id', l.id,
  'name', l.name,
  'zone_id', l.zone_id,
  'latitude', l.latitude,
  'longitude', l.longitude
)
               ORDER BY l.name ASC
             ) FILTER (WHERE l.id IS NOT NULL),
             '[]'
           ) AS lgas
         FROM zones z
         LEFT JOIN lgas l
           ON l.zone_id = z.id
         WHERE z.state = ?
         GROUP BY z.id
         ORDER BY z.name ASC`,
        [state]
      );
    } else {
      zones = await db.all(
        `SELECT
           z.id,
           z.state,
           z.name,
           COALESCE(
             JSON_AGG(
               JSON_BUILD_OBJECT(
                 'id', l.id,
                 'name', l.name,
                 'zone_id', l.zone_id
               )
               ORDER BY l.name ASC
             ) FILTER (WHERE l.id IS NOT NULL),
             '[]'
           ) AS lgas
         FROM zones z
         LEFT JOIN lgas l
           ON l.zone_id = z.id
         GROUP BY z.id
         ORDER BY z.state ASC, z.name ASC`
      );
    }

    res.json({
      data: zones
    });
  } catch (error) {
    console.error('Failed to fetch public zones:', error);

    res.status(500).json({
      error: 'Failed to fetch zones'
    });
  }
});


app.get('/api/admin/zones', requireAdmin, async (req, res) => {
  try {
    const db = await getDb();

    // Get all zones first.
    const zones = await db.all(`
      SELECT
        id,
        state,
        name,
        created_at,
        updated_at
      FROM zones
      ORDER BY state ASC, name ASC
    `);

    // Get all LGAs separately.
    const lgas = await db.all(`
  SELECT
    id,
    zone_id,
    name,
    latitude,
    longitude,
    created_at,
    updated_at
  FROM lgas
  ORDER BY name ASC
`);

    // Attach each LGA to its zone.
    const zonesWithLgas = zones.map((zone) => ({
      ...zone,
      lgas: lgas.filter(
        (lga) => Number(lga.zone_id) === Number(zone.id)
      )
    }));

    console.log(
      'ADMIN ZONES:',
      JSON.stringify(zonesWithLgas, null, 2)
    );

    res.json({
      data: zonesWithLgas
    });
  } catch (error) {
    console.error('Failed to fetch zones:', error);

    res.status(500).json({
      error: error.message || 'Failed to fetch zones'
    });
  }
});


app.post('/api/admin/zones', requireAdmin, async (req, res) => {
  try {
    const state = String(req.body.state || '').trim();
    const name = String(req.body.name || '').trim();

    if (!state) {
      return res.status(400).json({
        error: 'State is required'
      });
    }

    if (!name) {
      return res.status(400).json({
        error: 'Zone name is required'
      });
    }

    const db = await getDb();

    const result = await db.run(
      `INSERT INTO zones
       (state, name)
       VALUES (?, ?)`,
      [state, name]
    );

    const zone = await db.get(
      `SELECT * FROM zones WHERE id = ?`,
      [result.lastID]
    );

    res.status(201).json({
      data: {
        ...zone,
        lgas: []
      }
    });
} catch (error) {
  console.error('Failed to create zone:', error);

  if (error.code === '23505') {
    return res.status(409).json({
      error: 'A zone with this name already exists for this state.'
    });
  }

  res.status(400).json({
    error: error.message || 'Failed to create zone'
  });
}});

app.put('/api/admin/zones/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (Number.isNaN(id)) {
      return res.status(400).json({
        error: 'Invalid zone id'
      });
    }

    const state = String(req.body.state || '').trim();
    const name = String(req.body.name || '').trim();

    if (!state) {
      return res.status(400).json({
        error: 'State is required'
      });
    }

    if (!name) {
      return res.status(400).json({
        error: 'Zone name is required'
      });
    }

    const db = await getDb();

    const existing = await db.get(
      `SELECT * FROM zones WHERE id = ?`,
      [id]
    );

    if (!existing) {
      return res.status(404).json({
        error: 'Zone not found'
      });
    }

    await db.run(
      `UPDATE zones
       SET state = ?,
           name = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [state, name, id]
    );

    // Keep existing locations synchronized with the renamed zone.
    await db.run(
      `UPDATE locations
       SET state = ?,
           zone = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE state = ?
       AND zone = ?`,
      [
        state,
        name,
        existing.state,
        existing.name
      ]
    );

    const updated = await db.get(
      `SELECT * FROM zones WHERE id = ?`,
      [id]
    );

    const lgas = await db.all(
      `SELECT *
       FROM lgas
       WHERE zone_id = ?
       ORDER BY name ASC`,
      [id]
    );

    res.json({
      data: {
        ...updated,
        lgas
      }
    });
  } catch (error) {
    console.error('Failed to update zone:', error);

    if (error.code === '23505') {
      return res.status(409).json({
        error: 'This zone already exists for this state'
      });
    }

    res.status(400).json({
      error: error.message || 'Failed to update zone'
    });
  }
});

app.delete('/api/admin/zones/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (Number.isNaN(id)) {
      return res.status(400).json({
        error: 'Invalid zone id'
      });
    }

    const db = await getDb();

    const zone = await db.get(
      `SELECT * FROM zones WHERE id = ?`,
      [id]
    );

    if (!zone) {
      return res.status(404).json({
        error: 'Zone not found'
      });
    }

    const assignedLocation = await db.get(
      `SELECT id
       FROM locations
       WHERE deleted_at IS NULL
       AND state = ?
       AND zone = ?
       LIMIT 1`,
      [zone.state, zone.name]
    );

    if (assignedLocation) {
      return res.status(409).json({
        error: 'This zone cannot be deleted because locations are assigned to it'
      });
    }

    await db.run(
      `DELETE FROM zones WHERE id = ?`,
      [id]
    );

    res.json({
      ok: true
    });
  } catch (error) {
    console.error('Failed to delete zone:', error);

    res.status(500).json({
      error: 'Failed to delete zone'
    });
  }
});

app.post('/api/admin/zones/:id/lgas', requireAdmin, async (req, res) => {
  try {
    const zoneId = Number(req.params.id);
const name = String(req.body.name || '').trim();

const latitude =
  req.body.latitude === undefined ||
  req.body.latitude === null ||
  req.body.latitude === ''
    ? null
    : Number(req.body.latitude);

const longitude =
  req.body.longitude === undefined ||
  req.body.longitude === null ||
  req.body.longitude === ''
    ? null
    : Number(req.body.longitude);

    if (Number.isNaN(zoneId)) {
      return res.status(400).json({
        error: 'Invalid zone id'
      });
    }

    if (!name) {
      return res.status(400).json({
        error: 'LGA name is required'
      });
    }

    if (latitude !== null && Number.isNaN(latitude)) {
  return res.status(400).json({
    error: 'latitude must be numeric'
  });
}

if (longitude !== null && Number.isNaN(longitude)) {
  return res.status(400).json({
    error: 'longitude must be numeric'
  });
}

    const db = await getDb();

    const zone = await db.get(
      `SELECT * FROM zones WHERE id = ?`,
      [zoneId]
    );

    if (!zone) {
      return res.status(404).json({
        error: 'Zone not found'
      });
    }

    const result = await db.run(
  `INSERT INTO lgas
   (zone_id, name, latitude, longitude)
   VALUES (?, ?, ?, ?)`,
  [
    zoneId,
    name,
    latitude,
    longitude
  ]
);

    console.log('LGA CREATED:', {
  id: result.lastID,
  zoneId,
  name
});

    const lga = await db.get(
      `SELECT * FROM lgas WHERE id = ?`,
      [result.lastID]
    );

    res.status(201).json({
      data: lga
    });
  } catch (error) {
    console.error('Failed to create LGA:', error);

    if (error.code === '23505') {
      return res.status(409).json({
        error: 'This LGA already exists in this zone'
      });
    }

    res.status(400).json({
      error: error.message || 'Failed to create LGA'
    });
  }
});

app.put('/api/admin/lgas/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
const name = String(req.body.name || '').trim();

const latitude =
  req.body.latitude === undefined ||
  req.body.latitude === null ||
  req.body.latitude === ''
    ? null
    : Number(req.body.latitude);

const longitude =
  req.body.longitude === undefined ||
  req.body.longitude === null ||
  req.body.longitude === ''
    ? null
    : Number(req.body.longitude);

    if (Number.isNaN(id)) {
      return res.status(400).json({
        error: 'Invalid LGA id'
      });
    }

    if (!name) {
      return res.status(400).json({
        error: 'LGA name is required'
      });
    }
    if (latitude !== null && Number.isNaN(latitude)) {
  return res.status(400).json({
    error: 'latitude must be numeric'
  });
}

if (longitude !== null && Number.isNaN(longitude)) {
  return res.status(400).json({
    error: 'longitude must be numeric'
  });
}

    const db = await getDb();

    const existing = await db.get(
      `SELECT
         l.*,
         z.state,
         z.name AS zone_name
       FROM lgas l
       INNER JOIN zones z ON z.id = l.zone_id
       WHERE l.id = ?`,
      [id]
    );

    if (!existing) {
      return res.status(404).json({
        error: 'LGA not found'
      });
    }

await db.run(
  `UPDATE lgas
   SET name = ?,
       latitude = ?,
       longitude = ?,
       updated_at = CURRENT_TIMESTAMP
   WHERE id = ?`,
  [
    name,
    latitude,
    longitude,
    id
  ]
);

    // Keep locations synchronized with the renamed LGA.
    await db.run(
      `UPDATE locations
       SET lga = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE state = ?
       AND zone = ?
       AND lga = ?`,
      [
        name,
        existing.state,
        existing.zone_name,
        existing.name
      ]
    );

    const updated = await db.get(
      `SELECT * FROM lgas WHERE id = ?`,
      [id]
    );

    res.json({
      data: updated
    });
  } catch (error) {
    console.error('Failed to update LGA:', error);

    if (error.code === '23505') {
      return res.status(409).json({
        error: 'This LGA already exists in this zone'
      });
    }

    res.status(400).json({
      error: error.message || 'Failed to update LGA'
    });
  }
});

app.delete('/api/admin/lgas/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (Number.isNaN(id)) {
      return res.status(400).json({
        error: 'Invalid LGA id'
      });
    }

    const db = await getDb();

    const existing = await db.get(
      `SELECT
         l.*,
         z.state,
         z.name AS zone_name
       FROM lgas l
       INNER JOIN zones z ON z.id = l.zone_id
       WHERE l.id = ?`,
      [id]
    );

    if (!existing) {
      return res.status(404).json({
        error: 'LGA not found'
      });
    }

    const assignedLocation = await db.get(
      `SELECT id
       FROM locations
       WHERE deleted_at IS NULL
       AND state = ?
       AND zone = ?
       AND lga = ?
       LIMIT 1`,
      [
        existing.state,
        existing.zone_name,
        existing.name
      ]
    );

    if (assignedLocation) {
      return res.status(409).json({
        error: 'This LGA cannot be deleted because locations are assigned to it'
      });
    }

    await db.run(
      `DELETE FROM lgas WHERE id = ?`,
      [id]
    );

    res.json({
      ok: true
    });
  } catch (error) {
    console.error('Failed to delete LGA:', error);

    res.status(500).json({
      error: 'Failed to delete LGA'
    });
  }
});



app.get('/api/admin/locations', requireAdmin, async (req, res) => {
  try {
    const db = await getDb();
    const showDeleted = req.query.showDeleted === 'true';

    let sql = 'SELECT * FROM locations';
    if (!showDeleted) sql += ' WHERE deleted_at IS NULL';
    sql += ' ORDER BY updated_at DESC';

    const locations = await db.all(sql);
    res.json({ data: locations });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch admin locations' });
  }
});

app.post('/api/admin/locations', requireAdmin, async (req, res) => {
  try {
    console.log('SAVE REQUEST BODY:', req.body);
console.log('SESSION:', req.session);

    let location = normalizeLocationPayload(req.body);
const validationError = validateRequired(location);

if (validationError) {
  return res.status(400).json({ error: validationError });
}

// TEMP DISABLED
// location = await enrichLocationFromGeo(location);

const db = await getDb();
    const result = await db.run(
`INSERT INTO locations
      (store_name, category, address, state, zone, lga, latitude, longitude, opening_hours, contact, google_maps_link, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
  location.store_name,
  location.category,
  location.address,
  location.state,
  location.zone,
  location.lga,
  location.latitude,
  location.longitude,
  location.opening_hours,
  location.contact,
  location.google_maps_link,
  location.status
]
    );

    const created = await db.get('SELECT * FROM locations WHERE id = ?', [result.lastID]);
    res.status(201).json({ data: created });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Failed to create location' });
  }
});

app.put('/api/admin/locations/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid id' });

    let location = normalizeLocationPayload(req.body);

const validationError = validateRequired(location);

if (validationError) {
  return res.status(400).json({
    error: validationError
  });
}

// TEMP DISABLED
// location = await enrichLocationFromGeo(location);


    const db = await getDb();
    const existing = await db.get('SELECT id FROM locations WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!existing) return res.status(404).json({ error: 'Location not found' });

    await db.run(
      `UPDATE locations SET
        store_name = ?,
category = ?,
address = ?,
state = ?,
zone = ?,
lga = ?,
latitude = ?,
longitude = ?,
        opening_hours = ?,
        contact = ?,
        google_maps_link = ?,
        status = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`,
      [
  location.store_name,
  location.category,
  location.address,
  location.state,
  location.zone,
  location.lga,
  location.latitude,
  location.longitude,
  location.opening_hours,
  location.contact,
  location.google_maps_link,
  location.status,
  id
]
    );

    const updated = await db.get('SELECT * FROM locations WHERE id = ?', [id]);
    res.json({ data: updated });
  } catch (error) {
    res.status(400).json({ error: error.message || 'Failed to update location' });
  }
});

app.patch('/api/admin/locations/:id/status', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const status = req.body.status === 'inactive' ? 'inactive' : 'active';

    const db = await getDb();
    const existing = await db.get('SELECT id FROM locations WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!existing) return res.status(404).json({ error: 'Location not found' });

    await db.run('UPDATE locations SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [status, id]);
    const updated = await db.get('SELECT * FROM locations WHERE id = ?', [id]);
    res.json({ data: updated });
  } catch (error) {
    res.status(400).json({ error: 'Failed to update status' });
  }
});

app.delete('/api/admin/locations/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid id' });

    const db = await getDb();
    const existing = await db.get('SELECT id FROM locations WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!existing) return res.status(404).json({ error: 'Location not found' });

    await db.run(
      'UPDATE locations SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [id]
    );

    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete location' });
  }
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.listen(PORT, HOST, async () => {
  await getDb();
  console.log(`Store locator running on http://${HOST}:${PORT}`);
});
