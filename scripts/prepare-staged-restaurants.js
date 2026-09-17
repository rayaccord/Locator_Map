require('dotenv').config();

const { Pool } = require('pg');

function getDatabaseUrl() {
  return (
    process.env.DATABASE_URL ||
    'postgresql://postgres:postgres@localhost:5432/store_locator'
  );
}

function normalize(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/*
 * These are suggestions based on the restaurant's
 * Area/Locality.
 *
 * We are NOT assigning delivery zones here.
 * Zone assignment will be done separately.
 */
function suggestLga(area, state) {
  const a = normalize(area);
  const s = normalize(state);

  if (s === 'lagos') {
    if (
      a === 'lekki' ||
      a === 'lekki phase 1' ||
      a === 'victoria island' ||
      a === 'ikoyi'
    ) {
      return 'Eti-Osa';
    }

    if (a === 'lagos island') {
      return 'Lagos Island';
    }
  }

  if (s === 'ogun') {
    if (a === 'ota') {
      return 'Ado-Odo/Ota';
    }

    if (a === 'sagamu') {
      return 'Sagamu';
    }

    if (a === 'ijebu-ode') {
      return 'Ijebu Ode';
    }

    /*
     * Abeokuta contains two LGAs.
     * We should not guess which one until the
     * actual restaurant address is available.
     */
    if (a === 'abeokuta') {
      return null;
    }
  }

  return null;
}

function getAssignmentStatus(state, area, suggestedLga) {
  if (!state) {
    return 'needs_review';
  }

  if (!area) {
    return 'needs_review';
  }

  if (!suggestedLga) {
    return 'needs_review';
  }

  return 'ready_for_zone';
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
     * Add preparation fields to the existing staging table.
     */

    await pool.query(`
      ALTER TABLE restaurant_import_staging
      ADD COLUMN IF NOT EXISTS suggested_lga TEXT
    `);

    await pool.query(`
      ALTER TABLE restaurant_import_staging
      ADD COLUMN IF NOT EXISTS assignment_status TEXT
    `);

    await pool.query(`
      ALTER TABLE restaurant_import_staging
      ADD COLUMN IF NOT EXISTS assigned_zone TEXT
    `);

    await pool.query(`
      ALTER TABLE restaurant_import_staging
      ADD COLUMN IF NOT EXISTS assigned_lga TEXT
    `);

    /*
     * The 16 "Unknown" records are clearly Lagos records
     * because their city is Lagos and their areas are
     * Lekki / Lekki Phase 1 / Ikoyi.
     *
     * We normalize those states to Lagos.
     */
    await pool.query(`
      UPDATE restaurant_import_staging
      SET
        state = 'Lagos',
        import_error = NULL,
        updated_at = CURRENT_TIMESTAMP
      WHERE
        (state IS NULL OR TRIM(state) = '')
        AND LOWER(COALESCE(city, '')) = 'lagos'
        AND LOWER(COALESCE(area, '')) IN (
          'lekki',
          'lekki phase 1',
          'ikoyi'
        )
    `);

    /*
     * Generate LGA suggestions.
     */

    const records = await pool.query(`
      SELECT
        id,
        restaurant_name,
        state,
        area
      FROM restaurant_import_staging
      ORDER BY id
    `);

    let readyForZone = 0;
    let needsReview = 0;

    for (const record of records.rows) {
      const suggestedLga = suggestLga(
        record.area,
        record.state
      );

      const assignmentStatus = getAssignmentStatus(
        record.state,
        record.area,
        suggestedLga
      );

      await pool.query(
        `
        UPDATE restaurant_import_staging
        SET
          suggested_lga = $1,
          assignment_status = $2,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = $3
        `,
        [
          suggestedLga,
          assignmentStatus,
          record.id
        ]
      );

      if (assignmentStatus === 'ready_for_zone') {
        readyForZone += 1;
      } else {
        needsReview += 1;
      }
    }

    /*
     * Clear any accidental zone/LGA assignments.
     *
     * We deliberately leave these empty until the
     * client's actual zone structure is confirmed.
     */
    await pool.query(`
      UPDATE restaurant_import_staging
      SET
        assigned_zone = NULL,
        assigned_lga = NULL,
        updated_at = CURRENT_TIMESTAMP
    `);

    /*
     * Summary by state / suggested LGA.
     */

    const summary = await pool.query(`
      SELECT
        COALESCE(state, 'Unknown') AS state,
        COALESCE(suggested_lga, 'Needs review') AS suggested_lga,
        COUNT(*)::INTEGER AS count
      FROM restaurant_import_staging
      GROUP BY state, suggested_lga
      ORDER BY state, suggested_lga
    `);

    console.log('\nRESTAURANT ASSIGNMENT PREPARATION');
    console.log('=================================');

    for (const row of summary.rows) {
      console.log(
        `${row.state} | ${row.suggested_lga} | ${row.count} restaurants`
      );
    }

    /*
     * Show restaurants requiring manual review.
     */

    const review = await pool.query(`
      SELECT
        id,
        restaurant_name,
        state,
        area,
        suggested_lga
      FROM restaurant_import_staging
      WHERE assignment_status = 'needs_review'
      ORDER BY id
    `);

    console.log('\nRESTAURANTS NEEDING LGA REVIEW');
    console.log('==============================');

    if (review.rows.length === 0) {
      console.log('None.');
    } else {
      for (const row of review.rows) {
        console.log(
          `#${row.id} | ` +
          `${row.restaurant_name} | ` +
          `${row.state || 'Unknown'} | ` +
          `${row.area || 'Unknown'} | ` +
          `Suggested LGA: ${row.suggested_lga || 'Needs review'}`
        );
      }
    }

    /*
     * Overall status.
     */

    console.log('\nSTATUS');
    console.log('======');

    console.log(
      `Ready for zone assignment: ${readyForZone}`
    );

    console.log(
      `Needs LGA review: ${needsReview}`
    );

    console.log(`
PREPARATION COMPLETE.

The restaurants are still in:

restaurant_import_staging

Nothing has been inserted into locations.

State and suggested LGA have now been prepared.

Zone assignments are intentionally still empty.

The next step is:

STATE → ZONE → LGA → RESTAURANT

Once the actual zone structure is confirmed, we can
assign the restaurants to their delivery zones and
then prepare them for geocoding and live import.
`);
  } catch (error) {
    console.error('\nPREPARATION FAILED');
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();