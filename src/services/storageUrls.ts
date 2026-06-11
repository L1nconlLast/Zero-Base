import type { SupabaseClient } from '@supabase/supabase-js';

// ============================================================
// Resolução de URLs de Storage (signed URLs com retrocompat)
// ------------------------------------------------------------
// Estratégia de migração de bucket público → privado SEM quebrar dados:
//   - Uploads novos persistem o PATH (ex.: "uid/123-arquivo.png").
//   - Linhas antigas persistem a URL pública completa.
//   - Na LEITURA, resolvemos:
//       * path            → createSignedUrl (com fallback getPublicUrl)
//       * URL do n/ bucket → extrai o path e assina
//       * URL externa      → passthrough (usada como está)
//   - Fallback gracioso: se a assinatura falhar, cai em getPublicUrl
//     (funciona enquanto o bucket é público) — a exibição NUNCA quebra.
// ============================================================

const OBJECT_MARKER = '/storage/v1/object/';

export interface ResolvedStorageRef {
  /** Path dentro do bucket (quando o valor é um path ou uma URL pública/assinada do nosso bucket). */
  path: string | null;
  /** URL externa/legada a usar como está (não é do nosso bucket, ou não parseável). */
  passthroughUrl: string | null;
}

/**
 * Decide, de forma pura, se um valor armazenado é um path do bucket,
 * uma URL pública/assinada do próprio bucket (da qual extraímos o path),
 * ou uma URL externa (passthrough). Sem efeitos colaterais.
 */
export function extractStoragePath(
  bucket: string,
  stored: string | null | undefined,
): ResolvedStorageRef {
  if (!stored) return { path: null, passthroughUrl: null };

  const value = stored.trim();
  if (!value) return { path: null, passthroughUrl: null };

  // Sem esquema → já é um path do storage.
  if (!/^https?:\/\//i.test(value)) {
    return { path: value.replace(/^\/+/, ''), passthroughUrl: null };
  }

  const idx = value.indexOf(OBJECT_MARKER);
  if (idx === -1) return { path: null, passthroughUrl: value };

  // Ex.: "public/avatars/uid/123.png?token=..." ou "sign/avatars/uid/123.png?..."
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

/** Resolve um único valor armazenado para uma URL exibível (assinada, com fallback público). */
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
    // cai no fallback público abaixo
  }

  const { data } = client.storage.from(bucket).getPublicUrl(path);
  return data?.publicUrl ?? null;
}

/** Resolve em lote (1 chamada createSignedUrls para todos os paths). Mantém a ordem da entrada. */
export async function resolveSignedUrls(
  client: SupabaseClient,
  bucket: string,
  storedValues: Array<string | null | undefined>,
  expiresIn = 3600,
): Promise<Array<string | null>> {
  const refs = storedValues.map((value) => extractStoragePath(bucket, value));
  const pathIndices: number[] = [];
  const paths: string[] = [];

  refs.forEach((ref, index) => {
    if (ref.path) {
      pathIndices.push(index);
      paths.push(ref.path);
    }
  });

  const signedByIndex = new Map<number, string>();
  if (paths.length > 0) {
    try {
      const { data, error } = await client.storage.from(bucket).createSignedUrls(paths, expiresIn);
      if (!error && data) {
        data.forEach((entry, j) => {
          if (entry.signedUrl) signedByIndex.set(pathIndices[j], entry.signedUrl);
        });
      }
    } catch {
      // fallback por item abaixo
    }
  }

  return refs.map((ref, index) => {
    if (ref.passthroughUrl) return ref.passthroughUrl;
    if (!ref.path) return null;
    const signed = signedByIndex.get(index);
    if (signed) return signed;
    const { data } = client.storage.from(bucket).getPublicUrl(ref.path);
    return data?.publicUrl ?? null;
  });
}
