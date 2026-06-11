import type { SupabaseClient } from '@supabase/supabase-js';

// ============================================================
// Resolução de URLs de Storage no servidor (signed URLs + retrocompat).
// Espelha src/services/storageUrls.ts (client). Lógica pura testável.
//   - path persistido        → createSignedUrl (fallback getPublicUrl)
//   - URL pública/assinada do n/ bucket → extrai o path e assina
//   - URL externa/legada     → passthrough
// Fallback gracioso: nunca quebra a exibição enquanto o bucket é público.
// ============================================================

const OBJECT_MARKER = '/storage/v1/object/';

export interface ResolvedStorageRef {
  path: string | null;
  passthroughUrl: string | null;
}

export function extractStoragePath(
  bucket: string,
  stored: string | null | undefined,
): ResolvedStorageRef {
  if (!stored) return { path: null, passthroughUrl: null };

  const value = stored.trim();
  if (!value) return { path: null, passthroughUrl: null };

  if (!/^https?:\/\//i.test(value)) {
    return { path: value.replace(/^\/+/, ''), passthroughUrl: null };
  }

  const idx = value.indexOf(OBJECT_MARKER);
  if (idx === -1) return { path: null, passthroughUrl: value };

  const after = value.slice(idx + OBJECT_MARKER.length);
  const match = after.match(/^(?:public|sign)\/([^/]+)\/(.+)$/);
  if (!match || match[1] !== bucket) return { path: null, passthroughUrl: value };

  const rawPath = match[2].split('?')[0];
  let path: string;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    path = rawPath;
  }
  return { path, passthroughUrl: null };
}

export async function resolveSignedUrl(
  client: SupabaseClient,
  bucket: string,
  stored: string | null | undefined,
  expiresIn = 3600,
): Promise<string | null> {
  const { path, passthroughUrl } = extractStoragePath(bucket, stored);
  if (passthroughUrl) return passthroughUrl;
  if (!path) return null;

  try {
    const { data, error } = await client.storage.from(bucket).createSignedUrl(path, expiresIn);
    if (!error && data?.signedUrl) return data.signedUrl;
  } catch {
    // fallback público abaixo
  }

  const { data } = client.storage.from(bucket).getPublicUrl(path);
  return data?.publicUrl ?? null;
}
