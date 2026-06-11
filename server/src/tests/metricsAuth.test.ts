import request from 'supertest';
import { afterEach, beforeEach, describe, it } from 'vitest';

import { app } from '../app';

// Protege o endpoint /metrics (info disclosure operacional).
// dev/test: aberto · produção: exige METRICS_TOKEN (fail-closed).

const originalNodeEnv = process.env.NODE_ENV;
const originalMetricsToken = process.env.METRICS_TOKEN;

beforeEach(() => {
  delete process.env.METRICS_TOKEN;
});

afterEach(() => {
  process.env.NODE_ENV = originalNodeEnv;
  if (originalMetricsToken === undefined) delete process.env.METRICS_TOKEN;
  else process.env.METRICS_TOKEN = originalMetricsToken;
});

describe('GET /metrics — proteção', () => {
  it('libera em ambiente de teste/dev (200)', async () => {
    process.env.NODE_ENV = 'test';
    await request(app).get('/metrics').expect(200);
  });

  it('em produção sem METRICS_TOKEN configurado → 503 (fail-closed)', async () => {
    process.env.NODE_ENV = 'production';
    await request(app).get('/metrics').expect(503);
  });

  it('em produção sem o token correto → 401', async () => {
    process.env.NODE_ENV = 'production';
    process.env.METRICS_TOKEN = 'segredo-scrape';
    await request(app).get('/metrics').expect(401);
    await request(app).get('/metrics').set('X-Metrics-Token', 'errado').expect(401);
  });

  it('em produção com o token correto → 200 (Bearer e X-Metrics-Token)', async () => {
    process.env.NODE_ENV = 'production';
    process.env.METRICS_TOKEN = 'segredo-scrape';
    await request(app).get('/metrics').set('Authorization', 'Bearer segredo-scrape').expect(200);
    await request(app).get('/metrics').set('X-Metrics-Token', 'segredo-scrape').expect(200);
  });
});
