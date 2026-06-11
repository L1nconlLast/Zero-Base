import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { extractStoragePath, resolveSignedUrl } from '../services/storageUrls';

const makeFakeClient = (opts: { signFails?: boolean; sink?: Array<{ path: string; expiresIn: number }> } = {}): SupabaseClient => {
  const api = {
    createSignedUrl: vi.fn(async (path: string, expiresIn: number) => {
      opts.sink?.push({ path, expiresIn });
      if (opts.signFails) return { data: null, error: new Error('sign failed') };
      return { data: { signedUrl: `SIGNED:${path}?exp=${expiresIn}` }, error: null };
    }),
    getPublicUrl: vi.fn((path: string) => ({ data: { publicUrl: `PUBLIC:${path}` } })),
  };
  return { storage: { from: () => api } } as unknown as SupabaseClient;
};

describe('extractStoragePath (server)', () => {
  it('path nu (sem esquema) é tratado como path', () => {
    expect(extractStoragePath('avatars', 'uid/123.png')).toEqual({
      path: 'uid/123.png',
      passthroughUrl: null,
    });
  });

  it('extrai path de URL pública do bucket', () => {
    const url = 'https://p.supabase.co/storage/v1/object/public/avatars/uid/123.png';
    expect(extractStoragePath('avatars', url).path).toBe('uid/123.png');
  });

  it('extrai path de URL assinada e descarta query (auto-cura)', () => {
    const url = 'https://p.supabase.co/storage/v1/object/sign/avatars/uid/123.png?token=x';
    expect(extractStoragePath('avatars', url).path).toBe('uid/123.png');
  });

  it('passthrough para outro bucket / URL externa / vazio', () => {
    const other = 'https://p.supabase.co/storage/v1/object/public/group-message-attachments/a/b.png';
    expect(extractStoragePath('avatars', other)).toEqual({ path: null, passthroughUrl: other });
    expect(extractStoragePath('avatars', 'https://cdn.x.com/a.png').passthroughUrl).toBe('https://cdn.x.com/a.png');
    expect(extractStoragePath('avatars', null)).toEqual({ path: null, passthroughUrl: null });
  });
});

describe('resolveSignedUrl (server)', () => {
  it('assina o path e propaga o expiresIn', async () => {
    const sink: Array<{ path: string; expiresIn: number }> = [];
    const client = makeFakeClient({ sink });
    expect(await resolveSignedUrl(client, 'avatars', 'uid/1.png', 90)).toBe('SIGNED:uid/1.png?exp=90');
    expect(sink).toEqual([{ path: 'uid/1.png', expiresIn: 90 }]);
  });

  it('cai no fallback público quando a assinatura falha', async () => {
    const client = makeFakeClient({ signFails: true });
    expect(await resolveSignedUrl(client, 'avatars', 'uid/1.png')).toBe('PUBLIC:uid/1.png');
  });

  it('passthrough de URL externa, sem assinar', async () => {
    const sink: Array<{ path: string; expiresIn: number }> = [];
    const client = makeFakeClient({ sink });
    expect(await resolveSignedUrl(client, 'avatars', 'https://cdn.x.com/a.png')).toBe('https://cdn.x.com/a.png');
    expect(sink).toHaveLength(0);
  });
});
