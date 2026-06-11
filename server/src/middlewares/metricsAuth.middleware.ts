import type { NextFunction, Request, Response } from 'express';
import { sendError, sendUnauthorized } from '../utils/apiResponse';

// ============================================================
// Protege /metrics (divulgação de informação operacional: rotas, latências,
// contadores de IA/jobs). O README documenta /metrics como endpoint Admin.
//
// Política:
//   - dev/test: liberado (facilita debug local; comportamento atual).
//   - produção: exige token via `Authorization: Bearer <METRICS_TOKEN>` ou
//     header `X-Metrics-Token`. Sem METRICS_TOKEN configurado → 503 (fail-closed,
//     padrão seguro: não expõe métricas por engano em produção).
//
// /health e /health/ready continuam públicos (probes; o CI faz curl --fail neles).
// ============================================================

const getProvidedToken = (req: Request): string | null => {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice('Bearer '.length).trim();
    if (token) return token;
  }
  const custom = req.headers['x-metrics-token'];
  if (typeof custom === 'string' && custom.trim()) return custom.trim();
  return null;
};

export const metricsAuthMiddleware = (req: Request, res: Response, next: NextFunction) => {
  const isProduction = process.env.NODE_ENV === 'production';
  if (!isProduction) {
    next();
    return;
  }

  const expected = process.env.METRICS_TOKEN?.trim();
  if (!expected) {
    sendError(req, res, 503, 'METRICS_DISABLED', 'Metrics indisponivel: configure METRICS_TOKEN.');
    return;
  }

  const provided = getProvidedToken(req);
  if (!provided || provided !== expected) {
    sendUnauthorized(req, res, 'Token de metrics ausente ou invalido.');
    return;
  }

  next();
};
