import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { extractStoragePath, resolveSignedUrl, resolveSignedUrls } from './storageUrls';

const BUCKET = 'avatars';

/**
 * Client de storage fake e configurável para exercitar resolveSignedUrl(s)
 * sem rede: registra o expiresIn recebido e permite simular falha de assinatura.
 */
interface FakeStorageOptions {
  signFails?: boolean;
  calls?: { single: Array<{ path: string; expiresIn: number }>; batch: Array<{ paths: string[]; expiresIn: number }> };
}

const makeFakeClient = (opts: FakeStorageOptions = {}): SupabaseClient => {
  const calls = opts.calls ?? { single: [], batch: [] };
  const api = {
    createSignedUrl: vi.fn(async (path: string, expiresIn: number) => {
      calls.single.push({ path, expiresIn });
      if (opts.signFails) return { data: null, error: new Error('sign failed') };
      return { data: { signedUrl: `SIGNED:${path}?exp=${expiresIn}` }, error: null };
    }),
    createSignedUrls: vi.fn(async (paths: string[], expiresIn: number) => {
      calls.batch.push({ paths, expiresIn });
      if (opts.signFails) return { data: null, error: new Error('sign failed') };
      return { data: paths.map((p) => ({ signedUrl: `SIGNED:${p}?exp=${expiresIn}`, error: null, path: p })), error: null };
    }),
    getPublicUrl: vi.fn((path: string) => ({ data: { publicUrl: `PUBLIC:${path}` } })),
  };
  return { storage: { from: () => api } } as unknown as SupabaseClient;
};

describe('extractStoragePath', () => {
  it('retorna vazio para null/undefined/string vazia', () => {
    expect(extractStoragePath(BUCKET, null)).toEqual({ path: null, passthroughUrl: null });
    expect(extractStoragePath(BUCKET, undefined)).toEqual({ path: null, passthroughUrl: null });
    expect(extractStoragePath(BUCKET, '   ')).toEqual({ path: null, passthroughUrl: null });
  });

  it('trata valor sem esquema como path (e remove barras iniciais)', () => {
    expect(extractStoragePath(BUCKET, 'uid/123-avatar.png')).toEqual({
      path: 'uid/123-avatar.png',
      passthroughUrl: null,
    });
    expect(extractStoragePath(BUCKET, '/uid/123-avatar.png').path).toBe('uid/123-avatar.png');
  });

  it('extrai o path de uma URL pública do próprio bucket', () => {
    const url = 'https://proj.supabase.co/storage/v1/object/public/avatars/uid/123-avatar.png';
    expect(extractStoragePath(BUCKET, url)).toEqual({
      path: 'uid/123-avatar.png',
      passthroughUrl: null,
    });
  });

  it('extrai o path de uma URL assinada (sign) e descarta a query', () => {
    const url = 'https://proj.supabase.co/storage/v1/object/sign/avatars/uid/123.png?token=abc&x=1';
    expect(extractStoragePath(BUCKET, url).path).toBe('uid/123.png');
  });

  it('decodifica path com caracteres escapados', () => {
    const url = 'https://proj.supabase.co/storage/v1/object/public/avatars/uid/arquivo%20final.png';
    expect(extractStoragePath(BUCKET, url).path).toBe('uid/arquivo final.png');
  });

  it('faz passthrough de URL de OUTRO bucket', () => {
    const url = 'https://proj.supabase.co/storage/v1/object/public/group-message-attachments/g/u/x.png';
    expect(extractStoragePath(BUCKET, url)).toEqual({ path: null, passthroughUrl: url });
  });

  it('faz passthrough de URL externa (não-Supabase)', () => {
    const url = 'https://cdn.exemplo.com/imagens/x.png';
    expect(extractStoragePath(BUCKET, url)).toEqual({ path: null, passthroughUrl: url });
  });
});

describe('resolveSignedUrl', () => {
  it('assina o path e propaga o expiresIn configurado', async () => {
    const calls = { single: [] as Array<{ path: string; expiresIn: number }>, batch: [] as Array<{ paths: string[]; expiresIn: number }> };
    const client = makeFakeClient({ calls });
    const result = await resolveSignedUrl(client, BUCKET, 'uid/123.png', 120);
    expect(result).toBe('SIGNED:uid/123.png?exp=120');
    expect(calls.single).toEqual([{ path: 'uid/123.png', expiresIn: 120 }]);
  });

  it('faz fallback para URL pública quando a assinatura falha (nunca quebra exibição)', async () => {
    const client = makeFakeClient({ signFails: true });
    const result = await resolveSignedUrl(client, BUCKET, 'uid/123.png');
    expect(result).toBe('PUBLIC:uid/123.png');
  });

  it('retorna a URL externa via passthrough sem chamar a assinatura', async () => {
    const calls = { single: [] as Array<{ path: string; expiresIn: number }>, batch: [] as Array<{ paths: string[]; expiresIn: number }> };
    const client = makeFakeClient({ calls });
    const result = await resolveSignedUrl(client, BUCKET, 'https://cdn.exemplo.com/x.png');
    expect(result).toBe('https://cdn.exemplo.com/x.png');
    expect(calls.single).toHaveLength(0);
  });

  it('retorna null para valor vazio', async () => {
    const client = makeFakeClient();
    expect(await resolveSignedUrl(client, BUCKET, null)).toBeNull();
  });
});

describe('resolveSignedUrls (lote)', () => {
  it('preserva a ordem misturando assinado, passthrough e null em 1 chamada batch', async () => {
    const calls = { single: [] as Array<{ path: string; expiresIn: number }>, batch: [] as Array<{ paths: string[]; expiresIn: number }> };
    const client = makeFakeClient({ calls });
    const out = await resolveSignedUrls(
      client,
      BUCKET,
      ['uid/a.png', 'https://cdn.exemplo.com/ext.png', null, 'uid/b.png'],
      300,
    );
    expect(out).toEqual([
      'SIGNED:uid/a.png?exp=300',
      'https://cdn.exemplo.com/ext.png',
      null,
      'SIGNED:uid/b.png?exp=300',
    ]);
    // Um único batch com apenas os paths (sem os passthrough/null).
    expect(calls.batch).toEqual([{ paths: ['uid/a.png', 'uid/b.png'], expiresIn: 300 }]);
  });

  it('faz fallback público por item quando o batch falha', async () => {
    const client = makeFakeClient({ signFails: true });
    const out = await resolveSignedUrls(client, BUCKET, ['uid/a.png', 'uid/b.png']);
    expect(out).toEqual(['PUBLIC:uid/a.png', 'PUBLIC:uid/b.png']);
  });
});
