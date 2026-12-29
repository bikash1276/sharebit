import { createClient } from '@supabase/supabase-js';

const CONFIG_KEY = 'sharebite_supabase_config_v1';

export function getSavedSupabaseConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.url && parsed?.anonKey) {
        return { url: parsed.url.trim(), anonKey: parsed.anonKey.trim(), source: 'browser' };
      }
    }
  } catch {
    // ignore storage errors
  }

  const envUrl = import.meta?.env?.VITE_SUPABASE_URL;
  const envKey = import.meta?.env?.VITE_SUPABASE_ANON_KEY;
  if (envUrl && envKey && !envUrl.includes('your-project-id')) {
    return { url: envUrl.trim(), anonKey: envKey.trim(), source: 'env' };
  }

  return null;
}

export function saveSupabaseConfig(url, anonKey) {
  const cleanUrl = (url || '').trim().replace(/\/+$/, '');
  const cleanKey = (anonKey || '').trim();
  if (!cleanUrl || !cleanKey) {
    localStorage.removeItem(CONFIG_KEY);
    return null;
  }
  const config = { url: cleanUrl, anonKey: cleanKey };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  return { ...config, source: 'browser' };
}

let cachedClient = null;
let cachedSig = '';

export function clearSupabaseConfig() {
  localStorage.removeItem(CONFIG_KEY);
  cachedClient = null;
  cachedSig = '';
}

export function getSupabaseClient() {
  const config = getSavedSupabaseConfig();
  if (!config) return null;
  const sig = `${config.url}::${config.anonKey}`;
  if (cachedClient && cachedSig === sig) return cachedClient;
  try {
    cachedClient = createClient(config.url, config.anonKey);
    cachedSig = sig;
    return cachedClient;
  } catch {
    return null;
  }
}

export async function testSupabaseConnection(url, anonKey) {
  try {
    const client = createClient(url.trim(), anonKey.trim());
    const { error } = await client.from('profiles').select('test_id').limit(1);
    if (error) {
      return { ok: false, message: error.message };
    }
    return { ok: true, message: 'Connected to Supabase successfully!' };
  } catch (err) {
    return { ok: false, message: err?.message || 'Unable to reach Supabase URL.' };
  }
}

/**
 * Push a newly created or updated record to Supabase when connected.
 * Fails silently with a warning so local-first UX never breaks.
 */
export async function syncRecordToSupabase(table, record, conflictColumn = 'id') {
  const client = getSupabaseClient();
  if (!client) return { synced: false, reason: 'not_configured' };
  try {
    const { error } = await client.from(table).upsert(record, { onConflict: conflictColumn });
    if (error) return { synced: false, reason: error.message };
    return { synced: true };
  } catch (err) {
    return { synced: false, reason: err?.message || 'network_error' };
  }
}
