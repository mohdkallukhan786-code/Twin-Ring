const { getPool } = require('./database');

const { DEFAULTS, normalize } = require('./system-settings-core');
let cached = { value: null, expiresAt: 0 };

async function getSystemSettings(force = false) {
  if (!force && cached.value && cached.expiresAt > Date.now()) return cached.value;
  const db = getPool();
  if (!db) return { ...DEFAULTS, gamePeriods: { ...DEFAULTS.gamePeriods }, announcement: { ...DEFAULTS.announcement } };
  const r = await db.query("SELECT setting_value FROM app_settings WHERE setting_key='system_configuration'");
  const value = normalize(r.rows[0]?.setting_value || {});
  cached = { value, expiresAt: Date.now() + 3000 };
  return value;
}
async function saveSystemSettings(value) {
  const db = getPool();
  const normalized = normalize(value);
  await db.query(`INSERT INTO app_settings(setting_key,setting_value,updated_at) VALUES('system_configuration',$1::jsonb,NOW())
    ON CONFLICT(setting_key) DO UPDATE SET setting_value=EXCLUDED.setting_value,updated_at=NOW()`, [JSON.stringify(normalized)]);
  cached = { value: normalized, expiresAt: Date.now() + 3000 };
  return normalized;
}
function clearSettingsCache() { cached = { value: null, expiresAt: 0 }; }
module.exports = { DEFAULTS, normalize, getSystemSettings, saveSystemSettings, clearSettingsCache };
