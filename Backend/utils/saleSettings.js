// Persistence for the storewide sale toggle (Admin Dashboard -> Storewide Sale).
//
// The setting lives in the store_settings table and is mirrored into memory by
// utils/salePricing.js, which every pricing code path reads synchronously.
import sql from '../db/index.js';
import { isSaleActive, setSaleActive } from './salePricing.js';

const SALE_SETTING_KEY = 'store_sale_active';
const REFRESH_INTERVAL_MS = 30 * 1000;

// Compare against the string form: store_settings.value is a text column.
const toBool = (value) => value === true || value === 'true';

/** Create the settings table (idempotent) and seed the sale as off. */
export const ensureSaleSettingsTable = async () => {
  await sql`
    CREATE TABLE IF NOT EXISTS store_settings (
      key text PRIMARY KEY,
      value text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `;
  await sql`
    INSERT INTO store_settings (key, value)
    VALUES (${SALE_SETTING_KEY}, 'false')
    ON CONFLICT (key) DO NOTHING
  `;
};

/** Refresh the in-memory sale state from the database. Keeps the current state on failure. */
export const loadSaleSettings = async () => {
  try {
    const [row] = await sql`
      SELECT value FROM store_settings WHERE key = ${SALE_SETTING_KEY}
    `;
    if (row) setSaleActive(toBool(row.value));
  } catch (err) {
    console.error('Load sale settings error:', err.message);
  }
  return isSaleActive();
};

/** Persist the sale state and update the in-memory copy. Throws on database failure. */
export const updateSaleActive = async (active) => {
  const value = Boolean(active) ? 'true' : 'false';
  const [row] = await sql`
    INSERT INTO store_settings (key, value, updated_at)
    VALUES (${SALE_SETTING_KEY}, ${value}, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
    RETURNING value
  `;
  setSaleActive(toBool(row?.value ?? value));
  return isSaleActive();
};

/**
 * Ensure the table exists, load the setting, then keep polling so every instance
 * stays in step. Resolves once the initial load has been attempted, even when the
 * database is unavailable (the state then stays off and the poller keeps retrying).
 */
export const startSaleSettings = async () => {
  const timer = setInterval(() => {
    loadSaleSettings();
  }, REFRESH_INTERVAL_MS);
  timer.unref();

  try {
    await ensureSaleSettingsTable();
    await loadSaleSettings();
  } catch (err) {
    console.error('Sale settings init error:', err.message);
  }
};
