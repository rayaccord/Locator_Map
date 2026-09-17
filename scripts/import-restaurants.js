require('dotenv').config();

const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { parse } = require('csv-parse/sync');

const ROOT = path.resolve(__dirname, '..');

const CSV_FILES = [
  {
    file: 'ZONE 001,Lekki, VI, Ikoyi-Grid view.csv',
    sourceZone: 'ZONE 001'
  },
  {
    file: 'ZONE 002, Surulere, Ikeja,-Grid view.csv',
    sourceZone: 'ZONE 002'
  }
];

function getDatabaseUrl() {
  return (
    process.env.DATABASE_URL ||
    'postgresql://postgres:postgres@localhost:5432/store_locator'
  );
}

function clean(value) {
  if (value === undefined || value === null) {
    return '';
  }

  return String(value).trim();
}

function firstValue(row, fields) {
  for (const field of fields) {
    const value = clean(row[field]);

    if (value) {
      return value;
    }
  }

  return '';
}

function normalizeRestaurant(row, sourceZone) {
  const restaurantName = firstValue(row, [
    'restaurantName',
    'Restaurant Name',
    'Name'
  ]);

  const area = firstValue(row, [
    'area',
    'Area/Locality'
  ]);

  const state = firstValue(row, [
    'state',
    'State (select)',
    'State'
  ]);

  const city = clean(row.City);

  const notes = firstValue(row, [
    'Notes',
    'Notes 2',
    'comments'
  ]);

  const phone = clean(row.phone);

  const rating = clean(row.rating);
  const reviews = clean(row.reviews);

  /*
   * We deliberately do NOT convert sourceZone into the real
   * delivery zone yet because the two supplied CSV filenames
   * do not match their actual restaurant areas.
   */
  return {
    restaurant_name: restaurantName,
    area,
    state,
    city,
    phone,
    notes,
    rating,
    reviews,
    source_zone: sourceZone
  };
}

async function ensureImportTable(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS restaurant_import_staging (
      id SERIAL PRIMARY KEY,

      restaurant_name TEXT NOT NULL,

      area TEXT,
      state TEXT,
      city TEXT,

      phone TEXT,
      notes TEXT,

      rating TEXT,
      reviews TEXT,

      source_zone TEXT NOT NULL,

      assigned_zone TEXT,

      assigned_lga TEXT,

      address TEXT,

      latitude DOUBLE PRECISION,
      longitude DOUBLE PRECISION,

      import_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (
          import_status IN (
            'pending',
            'ready',
            'imported',
            'needs_review'
          )
        ),

      import_error TEXT,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS
    idx_restaurant_import_staging_status
    ON restaurant_import_staging(import_status)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS
    idx_restaurant_import_staging_source_zone
    ON restaurant_import_staging(source_zone)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS
    idx_restaurant_import_staging_state
    ON restaurant_import_staging(state)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS
    idx_restaurant_import_staging_area
    ON restaurant_import_staging(area)
  `);
}

function readCsv(fileName) {
  const filePath = path.join(ROOT, fileName);

  if (!fs.existsSync(filePath)) {
    throw new Error(`CSV file not found: ${filePath}`);
  }

  const content = fs.readFileSync(filePath, 'utf8');

  return parse(content, {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    relax_column_count: true,
    trim: true
  });
}

async function importCsv(pool, csvConfig) {
  console.log(`\nReading: ${csvConfig.file}`);

  const rows = readCsv(csvConfig.file);

  console.log(`Found ${rows.length} records`);

  let inserted = 0;
  let skipped = 0;

  for (const row of rows) {
    const restaurant = normalizeRestaurant(
      row,
      csvConfig.sourceZone
    );

    if (!restaurant.restaurant_name) {
      skipped += 1;
      continue;
    }

    const existing = await pool.query(
      `
      SELECT id
      FROM restaurant_import_staging
      WHERE LOWER(restaurant_name) = LOWER($1)
      AND LOWER(COALESCE(state, '')) = LOWER(COALESCE($2, ''))
      AND LOWER(COALESCE(area, '')) = LOWER(COALESCE($3, ''))
      LIMIT 1
      `,
      [
        restaurant.restaurant_name,
        restaurant.state,
        restaurant.area
      ]
    );

    if (existing.rows.length > 0) {
      skipped += 1;
      continue;
    }

    await pool.query(
      `
      INSERT INTO restaurant_import_staging (
        restaurant_name,
        area,
        state,
        city,
        phone,
        notes,
        rating,
        reviews,
        source_zone,
        import_status
      )
      VALUES (
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7,
        $8,
        $9,
        'pending'
      )
      `,
      [
        restaurant.restaurant_name,
        restaurant.area || null,
        restaurant.state || null,
        restaurant.city || null,
        restaurant.phone || null,
        restaurant.notes || null,
        restaurant.rating || null,
        restaurant.reviews || null,
        restaurant.source_zone
      ]
    );

    inserted += 1;
  }

  console.log(`Inserted: ${inserted}`);
  console.log(`Skipped duplicates/empty names: ${skipped}`);
}

async function showSummary(pool) {
  const result = await pool.query(`
    SELECT
      source_zone,
      state,
      COUNT(*)::INTEGER AS restaurant_count
    FROM restaurant_import_staging
    GROUP BY source_zone, state
    ORDER BY source_zone, state
  `);

  console.log('\nIMPORT SUMMARY');
  console.log('==============');

  for (const row of result.rows) {
    console.log(
      `${row.source_zone} | ${row.state || 'Unknown'} | ${row.restaurant_count} restaurants`
    );
  }

  const total = await pool.query(`
    SELECT COUNT(*)::INTEGER AS total
    FROM restaurant_import_staging
  `);

  console.log(`\nTotal staged restaurants: ${total.rows[0].total}`);
}

async function main() {
  const pool = new Pool({
    connectionString: getDatabaseUrl(),
    ssl:
      process.env.DATABASE_SSL === 'true'
        ? { rejectUnauthorized: false }
        : undefined
  });

  try {
    console.log('Connecting to PostgreSQL...');

    await pool.query('SELECT 1');

    console.log('PostgreSQL connected.');

    await ensureImportTable(pool);

    for (const csvConfig of CSV_FILES) {
      await importCsv(pool, csvConfig);
    }

    await showSummary(pool);

    console.log(`
IMPORT COMPLETE.

The restaurants are currently in:

restaurant_import_staging

They have NOT been inserted into the live locations table yet.

This is intentional because the supplied CSV filenames and
their actual restaurant areas do not currently agree.
`);

  } catch (error) {
    console.error('\nIMPORT FAILED');
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();