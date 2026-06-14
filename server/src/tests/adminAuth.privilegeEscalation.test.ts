import request from 'supertest';
import express from 'express';
import { afterEach, beforeEach, describe, it } from 'vitest';
import { SignJWT } from 'jose';

import { authMiddleware } from '../middlewares/auth.middleware';
import { adminAuthMiddleware } from '../middlewares/adminAuth.middleware';

// ============================================================
// Regressao de seguranca (OWASP A01 — Broken Access Control):
// adminAuthMiddleware NAO pode reconhecer admin via user_metadata.role,
// pois user_metadata e gravavel pelo proprio usuario no Supabase
// (supabase.auth.updateUser({ data: { role: 'admin' } })).
// Fontes confiaveis: app_metadata.role, top-level role, allowlist de email.
//
// App isolado: monta authMiddleware + adminAuthMiddleware numa rota /ping de
// teste, exercitando exatamente a decisao de autorizacao sem depender de
// rotas/handlers de producao. Producao permanece intocada.
// ============================================================

const app = express();
app.get('/ping', authMiddleware, adminAuthMiddleware, (_req, res) => {
  res.status(200).json({ ok: true });
});

const ATTACKER_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';

const SUPABASE_URL = 'https://example.supabase.co';
const JWT_SECRET = 'test-secret';

const signToken = async (
  userId: string,
  extraClaims: Record<string, unknown>,
): Promise<string> => {
  const issuer = `${SUPABASE_URL}/auth/v1`;
  return await new SignJWT({ role: 'authenticated', ...extraClaims })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setAudience('authenticated')
    .setIssuer(issuer)
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(Buffer.from(JWT_SECRET, 'utf-8'));
};

beforeEach(() => {
  process.env.SUPABASE_URL = SUPABASE_URL;
  process.env.SUPABASE_JWT_SECRET = JWT_SECRET;
  // Garante que a allowlist de email nao interfere nestes casos.
  delete process.env.MENTOR_ADMIN_EMAIL;
  delete process.env.MENTOR_ADMIN_EMAILS;
});

afterEach(() => {
  delete process.env.MENTOR_ADMIN_EMAIL;
  delete process.env.MENTOR_ADMIN_EMAILS;
});

describe('Admin authorization - privilege escalation', () => {
  it('NEGA acesso admin quando role vem apenas de user_metadata (403)', async () => {
    const token = await signToken(ATTACKER_ID, {
      email: 'attacker@zerobase.dev',
      user_metadata: { role: 'admin' },
      app_metadata: {},
    });

    await request(app)
      .get('/ping')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);
  });

  it('PERMITE acesso admin quando role vem de app_metadata (200)', async () => {
    const token = await signToken(ADMIN_ID, {
      email: 'owner@zerobase.dev',
      user_metadata: {},
      app_metadata: { role: 'admin' },
    });

    await request(app)
      .get('/ping')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  });
});
