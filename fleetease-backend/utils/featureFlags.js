const { getJson, setJson } = require('./redis');

const DEFAULT_FLAGS = {
  enable_two_factor_auth: true,
  enable_dark_mode: true,
  enable_redis_cache: true,
  enable_optimistic_ui: true,
  enable_webp_images: true,
  enable_rate_limiting: true,
  enable_idempotency: true,
  enable_maintenance_mode: false,
  enable_live_gps: true,
  enable_fastag_sync: true,
  enable_booking_undo: true,
};

const REDIS_FLAGS_KEY = 'drivio:feature_flags';
const localOverrides = new Map();

function envFlagValue(key) {
  const envKey = `FF_${key.toUpperCase()}`;
  if (process.env[envKey] === undefined) return undefined;
  return ['1', 'true', 'yes', 'on'].includes(String(process.env[envKey]).toLowerCase());
}

async function getAllFlags() {
  let shared = {};
  try {
    shared = (await getJson(REDIS_FLAGS_KEY)) || {};
  } catch {}

  const out = {};
  for (const [k, defVal] of Object.entries(DEFAULT_FLAGS)) {
    const envVal = envFlagValue(k);
    if (localOverrides.has(k)) out[k] = localOverrides.get(k);
    else if (typeof shared[k] === 'boolean') out[k] = shared[k];
    else if (typeof envVal === 'boolean') out[k] = envVal;
    else out[k] = defVal;
  }
  return out;
}

async function isEnabled(flagName) {
  const flags = await getAllFlags();
  return Boolean(flags[flagName]);
}

async function setFlag(flagName, enabled) {
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_FLAGS, flagName)) {
    throw new Error(`Unknown feature flag: ${flagName}`);
  }
  const boolVal = Boolean(enabled);
  localOverrides.set(flagName, boolVal);
  try {
    const shared = (await getJson(REDIS_FLAGS_KEY)) || {};
    shared[flagName] = boolVal;
    await setJson(REDIS_FLAGS_KEY, shared, 86400 * 30);
  } catch {}
  return getAllFlags();
}

module.exports = {
  DEFAULT_FLAGS,
  getAllFlags,
  isEnabled,
  setFlag,
};
