import { createClient } from '@supabase/supabase-js';

// Public client configuration (publishable/anon key is intentionally client-safe;
// all sensitive data and mutations are protected by Supabase Auth + RLS + RPCs).
const DEFAULT_SUPABASE_URL = 'https://uuxpuyvquaotylxnlfnp.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_PMBiyYIk3FUBJRiI0T6IyQ__P6dnStX';

export function getSupabaseConfig() {
  const envUrl = import.meta?.env?.VITE_SUPABASE_URL;
  const envKey =
    import.meta?.env?.VITE_SUPABASE_ANON_KEY ||
    import.meta?.env?.VITE_SUPABASE_PUBLISHABLE_KEY;

  if (envUrl && envKey && !envUrl.includes('your-project-id')) {
    return {
      url: envUrl.trim().replace(/\/+$/, ''),
      anonKey: envKey.trim(),
      source: 'env'
    };
  }

  return {
    url: DEFAULT_SUPABASE_URL,
    anonKey: DEFAULT_SUPABASE_PUBLISHABLE_KEY,
    source: 'project'
  };
}

let cachedClient = null;
let cachedSig = '';

export function getSupabaseClient() {
  const cfg = getSupabaseConfig();
  if (!cfg?.url || !cfg?.anonKey) return null;
  const sig = `${cfg.url}::${cfg.anonKey}`;
  if (cachedClient && cachedSig === sig) return cachedClient;

  cachedClient = createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'sharebite_auth_session_v2'
    }
  });
  cachedSig = sig;
  return cachedClient;
}

/**
 * Compress an image File to a JPEG Blob (max dimension 900px) so uploads are fast
 * and friendly to both Supabase Storage and mobile connections.
 */
export async function compressImageFile(file, maxDim = 900, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Selected file is not a valid image.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error('Could not process image.'));
              return;
            }
            resolve({ blob, dataUrl: canvas.toDataURL('image/jpeg', quality) });
          },
          'image/jpeg',
          quality
        );
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Upload an optional food image to Supabase Storage (`food-images` bucket).
 * Falls back to a compressed JPEG data URL if the bucket hasn't been created yet.
 */
export async function uploadFoodImage(file, userId) {
  const { blob, dataUrl } = await compressImageFile(file);
  const client = getSupabaseClient();
  if (!client || !userId) return { url: dataUrl, storedIn: 'inline' };

  const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await client.storage.from('food-images').upload(path, blob, {
    contentType: 'image/jpeg',
    upsert: false
  });

  if (error) {
    return { url: dataUrl, storedIn: 'inline', warning: error.message };
  }

  const { data } = client.storage.from('food-images').getPublicUrl(path);
  return { url: data?.publicUrl || dataUrl, storedIn: 'storage' };
}
