require('dotenv').config();

const { Pool } = require('pg');

function getDatabaseUrl() {
  return (
    process.env.DATABASE_URL ||
    'postgresql://postgres:postgres@localhost:5432/store_locator'
  );
}

function clean(value) {
  return String(value || '').trim();
}

function normalize(value) {
  return clean(value)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/*
 * Build a useful search address from the information
 * we actually have.
 *
 * We do NOT pretend this is a verified street address.
 */
function buildSearchAddress(record) {
  const parts = [
    record.restaurant_name,
    record.area,
    record.state,
    'Nigeria'
  ].filter(Boolean);

  return parts.join(', ');
}

/*
 * Match a prepared LGA against the real LGAs in the DB.
 *
 * We only assign when exactly one LGA in the database
 * matches the restaurant's suggested LGA.
 */
async function findZoneAndLga(pool, suggestedLga) {
  if (!suggestedLga) {
    return null;
  }

  const result = await pool.query(
    `
    SELECT
      l.id AS lga_id,
      l.name AS lga_name,
      z.id AS zone_id,
      z.name AS zone_name,
      z.state
    FROM lgas l
    INNER JOIN zones z
      ON z.id = l.zone_id
    WHERE LOWER(TRIM(l.name)) = LOWER(TRIM($1))
    ORDER BY z.id
    `,
    [suggestedLga]
  );

  /*
   * No match.
   */
  if (result.rows.length === 0) {
    return null;
  }

  /*
   * More than one match means we cannot safely choose
   * the zone automatically.
   */
  if (result.rows.length > 1) {
    return {
      ambiguous: true,
      matches: result.rows
    };
  }

  return {
    ambiguous: false,
    ...result.rows[0]
  };
}

/*
 * Geocode using OpenStreetMap Nominatim.
 *
 * We use the restaurant name + area + state first.
 * If that fails, we try the area itself.
 *
 * Nominatim requires a User-Agent and requests must
 * be spaced out.
 */
async function geocode(query) {
  const url =
    'https://nominatim.openstreetmap.org/search?' +
    new URLSearchParams({
      q: query,
      format: 'jsonv2',
      limit: '1',
      countrycodes: 'ng'
    }).toString();

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Winnie-Store-Locator/1.0'
    }
  });

  if (!response.ok) {
    throw new Error(
      `Geocoding failed with HTTP ${response.status}`
    );
  }

  const data = await response.json();

  if (!Array.isArray(data) || data.length === 0) {
    return null;
  }

  const result = data[0];

  const latitude = Number(result.lat);
  const longitude = Number(result.lon);

  if (
    Number.isNaN(latitude) ||
    Number.isNaN(longitude)
  ) {
    return null;
  }

  return {
    latitude,
    longitude,
    display_name: clean(result.display_name)
  };
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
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

    /*
     * Add all preparation fields we need.
     */

    await pool.query(`
      ALTER TABLE restaurant_import_staging
      ADD COLUMN IF NOT EXISTS search_address TEXT
    `);

    await pool.query(`
      ALTER TABLE restaurant_import_staging
      ADD COLUMN IF NOT EXISTS geocoded_address TEXT
    `);

    await pool.query(`
      ALTER TABLE restaurant_import_staging
      ADD COLUMN IF NOT EXISTS category TEXT
    `);

    await pool.query(`
      ALTER TABLE restaurant_import_staging
      ADD COLUMN IF NOT EXISTS opening_hours TEXT
    `);

    /*
     * Make sure assignments remain empty until
     * this script successfully matches them.
     */

    await pool.query(`
      UPDATE restaurant_import_staging
      SET
        assigned_zone = NULL,
        assigned_lga = NULL,
        search_address = NULL,
        geocoded_address = NULL,
        latitude = NULL,
        longitude = NULL,
        updated_at = CURRENT_TIMESTAMP
      WHERE import_status <> 'imported'
    `);

    /*
     * Show the actual zones and LGAs currently
     * configured in the application.
     */

    const geography = await pool.query(`
      SELECT
        z.id AS zone_id,
        z.state,
        z.name AS zone_name,
        l.id AS lga_id,
        l.name AS lga_name
      FROM zones z
      LEFT JOIN lgas l
        ON l.zone_id = z.id
      ORDER BY z.state, z.name, l.name
    `);

    console.log('\nCURRENT DATABASE GEOGRAPHY');
    console.log('==========================');

    if (geography.rows.length === 0) {
      console.log('No zones/LGAs have been created yet.');
    } else {
      let lastZone = '';

      for (const row of geography.rows) {
        const zoneKey =
          `${row.state} → ${row.zone_name}`;

        if (zoneKey !== lastZone) {
          console.log(`\n${zoneKey}`);
          lastZone = zoneKey;
        }

        if (row.lga_name) {
          console.log(`  └─ ${row.lga_name}`);
        } else {
          console.log('  └─ No LGAs yet');
        }
      }
    }

    /*
     * Get staged restaurants.
     *
     * We process records that have a suggested LGA.
     */
    const restaurants = await pool.query(`
      SELECT
        id,
        restaurant_name,
        state,
        area,
        city,
        suggested_lga,
        phone,
        rating,
        reviews
      FROM restaurant_import_staging
      WHERE import_status <> 'imported'
      ORDER BY id
    `);

    console.log(
      `\nRestaurants to process: ${restaurants.rows.length}`
    );

    let matched = 0;
    let unmatched = 0;
    let ambiguous = 0;
    let geocoded = 0;
    let geocodeFailed = 0;

    /*
     * Process one restaurant at a time.
     *
     * This is intentionally slow because public
     * geocoding services have rate limits.
     */
    for (const record of restaurants.rows) {
      console.log(
        `\n#${record.id} ${record.restaurant_name}`
      );

      /*
       * -----------------------------
       * ZONE / LGA MATCHING
       * -----------------------------
       */

      const match = await findZoneAndLga(
        pool,
        record.suggested_lga
      );

      if (!match) {
        console.log(
          `  LGA: ${record.suggested_lga || 'None'} → NO MATCH`
        );

        await pool.query(
          `
          UPDATE restaurant_import_staging
          SET
            assigned_zone = NULL,
            assigned_lga = NULL,
            assignment_status = 'needs_review',
            import_status = 'needs_review',
            import_error = $1,
            updated_at = CURRENT_TIMESTAMP
          WHERE id = $2
          `,
          [
            `No matching LGA "${record.suggested_lga || ''}" exists in the database.`,
            record.id
          ]
        );

        unmatched += 1;
        continue;
      }

      if (match.ambiguous) {
        console.log(
          `  LGA: ${record.suggested_lga} → AMBIGUOUS`
        );

        for (const option of match.matches) {
          console.log(
            `    ${option.state} → ${option.zone_name} → ${option.lga_name}`
          );
        }

        await pool.query(
          `
          UPDATE restaurant_import_staging
          SET
            assigned_zone = NULL,
            assigned_lga = NULL,
            assignment_status = 'needs_review',
            import_status = 'needs_review',
            import_error = $1,
            updated_at = CURRENT_TIMESTAMP
          WHERE id = $2
          `,
          [
            `LGA "${record.suggested_lga}" exists in multiple zones. Manual zone assignment required.`,
            record.id
          ]
        );

        ambiguous += 1;
        continue;
      }

      /*
       * Verify state as an additional safety check.
       */
      if (
        normalize(match.state) !==
        normalize(record.state)
      ) {
        console.log(
          `  State mismatch: restaurant=${record.state}, zone=${match.state}`
        );

        await pool.query(
          `
          UPDATE restaurant_import_staging
          SET
            assigned_zone = NULL,
            assigned_lga = NULL,
            assignment_status = 'needs_review',
            import_status = 'needs_review',
            import_error = $1,
            updated_at = CURRENT_TIMESTAMP
          WHERE id = $2
          `,
          [
            `State mismatch: restaurant is ${record.state}, but matched LGA belongs to ${match.state}.`,
            record.id
          ]
        );

        unmatched += 1;
        continue;
      }

      console.log(
        `  Matched: ${match.state} → ${match.zone_name} → ${match.lga_name}`
      );

      /*
       * -----------------------------
       * ADDRESS PREPARATION
       * -----------------------------
       */

      const searchAddress = buildSearchAddress(
        record
      );

      await pool.query(
        `
        UPDATE restaurant_import_staging
        SET
          assigned_zone = $1,
          assigned_lga = $2,
          search_address = $3,
          assignment_status = 'matched',
          import_status = 'pending',
          import_error = NULL,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = $4
        `,
        [
          match.zone_name,
          match.lga_name,
          searchAddress,
          record.id
        ]
      );

      matched += 1;

      /*
       * -----------------------------
       * GEOCODING
       * -----------------------------
       */

      console.log(
        `  Geocoding: ${searchAddress}`
      );

      let geo = null;

      try {
        geo = await geocode(searchAddress);

        /*
         * If restaurant-specific search fails,
         * try the area.
         */
        if (!geo && record.area) {
          const fallbackQuery = [
            record.area,
            record.state,
            'Nigeria'
          ]
            .filter(Boolean)
            .join(', ');

          console.log(
            `  Trying area fallback: ${fallbackQuery}`
          );

          geo = await geocode(fallbackQuery);
        }
      } catch (error) {
        console.log(
          `  Geocoding error: ${error.message}`
        );
      }

      if (geo) {
        console.log(
          `  Coordinates: ${geo.latitude}, ${geo.longitude}`
        );

        await pool.query(
          `
          UPDATE restaurant_import_staging
          SET
            latitude = $1,
            longitude = $2,
            geocoded_address = $3,
            updated_at = CURRENT_TIMESTAMP
          WHERE id = $4
          `,
          [
            geo.latitude,
            geo.longitude,
            geo.display_name || null,
            record.id
          ]
        );

        geocoded += 1;
      } else {
        console.log('  Coordinates: NOT FOUND');

        await pool.query(
          `
          UPDATE restaurant_import_staging
          SET
            import_status = 'needs_review',
            import_error = $1,
            updated_at = CURRENT_TIMESTAMP
          WHERE id = $2
          `,
          [
            'Could not obtain coordinates from geocoding service.',
            record.id
          ]
        );

        geocodeFailed += 1;
      }

      /*
       * Nominatim asks clients to keep requests
       * to roughly one request per second.
       */
      await sleep(1100);
    }

    /*
     * -----------------------------
     * FINAL PREPARATION STATUS
     * -----------------------------
     */

    await pool.query(`
      UPDATE restaurant_import_staging
      SET
        category = COALESCE(
          NULLIF(category, ''),
          'Restaurant'
        ),
        opening_hours = COALESCE(
          NULLIF(opening_hours, ''),
          'Contact restaurant for opening hours'
        ),
        updated_at = CURRENT_TIMESTAMP
      WHERE import_status <> 'imported'
    `);

    /*
     * A record is ready for live import only when:
     *
     * - state exists
     * - assigned zone exists
     * - assigned LGA exists
     * - address/search address exists
     * - latitude exists
     * - longitude exists
     */
    await pool.query(`
      UPDATE restaurant_import_staging
      SET
        import_status = CASE
          WHEN state IS NOT NULL
            AND TRIM(state) <> ''
            AND assigned_zone IS NOT NULL
            AND TRIM(assigned_zone) <> ''
            AND assigned_lga IS NOT NULL
            AND TRIM(assigned_lga) <> ''
            AND search_address IS NOT NULL
            AND TRIM(search_address) <> ''
            AND latitude IS NOT NULL
            AND longitude IS NOT NULL
          THEN 'ready'

          ELSE 'needs_review'
        END,
        updated_at = CURRENT_TIMESTAMP
    `);

    /*
     * Summary.
     */

    const summary = await pool.query(`
      SELECT
        import_status,
        COUNT(*)::INTEGER AS count
      FROM restaurant_import_staging
      GROUP BY import_status
      ORDER BY import_status
    `);

    console.log('\n');
    console.log('======================================');
    console.log('ZONE / LGA / GEOCODING SUMMARY');
    console.log('======================================');

    console.log(
      `LGA/Zone matched: ${matched}`
    );

    console.log(
      `No LGA match: ${unmatched}`
    );

    console.log(
      `Ambiguous LGA matches: ${ambiguous}`
    );

    console.log(
      `Successfully geocoded: ${geocoded}`
    );

    console.log(
      `Geocoding failed: ${geocodeFailed}`
    );

    console.log('\nFINAL IMPORT STATUS');
    console.log('===================');

    for (const row of summary.rows) {
      console.log(
        `${row.import_status}: ${row.count}`
      );
    }

    /*
     * Show records ready for live import.
     */

    const ready = await pool.query(`
      SELECT
        id,
        restaurant_name,
        state,
        assigned_zone,
        assigned_lga,
        search_address,
        latitude,
        longitude
      FROM restaurant_import_staging
      WHERE import_status = 'ready'
      ORDER BY id
    `);

    console.log('\nREADY FOR LIVE LOCATIONS');
    console.log('========================');

    if (ready.rows.length === 0) {
      console.log('No restaurants are ready yet.');
    } else {
      for (const row of ready.rows) {
        console.log(
          `#${row.id} | ` +
          `${row.restaurant_name} | ` +
          `${row.state} | ` +
          `${row.assigned_zone} | ` +
          `${row.assigned_lga} | ` +
          `${row.latitude}, ${row.longitude}`
        );
      }
    }

    console.log(`
======================================

STAGING PREPARATION COMPLETE.

Nothing has been inserted into locations.

The restaurants have now been checked against
the actual zones/LGAs in PostgreSQL.

The next step will be the LIVE IMPORT.

We will only move records marked:

    import_status = 'ready'

into locations.

Records marked:

    needs_review

will remain safely in staging.
`);
  } catch (error) {
    console.error('\nASSIGNMENT/GEOCODING FAILED');
    console.error(error);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();