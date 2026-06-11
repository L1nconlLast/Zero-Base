# Security Report — Zero Base (2026-06-11)

> Fase 7 (Hardening) da missão de Produção. Auditoria **read-only** do código.
> Validação efetiva de RLS no banco requer credenciais (não executada).

## Resumo

A base de segurança do servidor é sólida: JWT verificado com `jose` (issuer +
audience), CORS por allowlist, `helmet`, rate limiting por usuário, body limit 1mb,
e RLS owner-scoped recém-adicionada (Fase 2). Foram encontrados **1 achado HIGH**,
**1 MEDIUM** e alguns LOW. Nenhum corrigido automaticamente: a correção do HIGH
altera lógica de autorização de admin (risco de trancar admins legítimos) — requer
decisão do usuário antes de aplicar.

---

## ✅ RESOLVIDO (2026-06-11) — HIGH: Escalonamento de privilégio via `user_metadata.role`

**Correção aplicada** em ambos os pontos (`server/src/middlewares/adminAuth.middleware.ts`
e `api/_lib/notifications.ts`): removida a confiança em `user_metadata.role`; admin agora
só por `app_metadata.role` (service_role), top-level `role` ou allowlist de e-mail.
Testes de regressão: `server/src/tests/adminAuth.privilegeEscalation.test.ts` (2) +
caso adicionado em `vercelNotificationsHelpers.test.ts`. Validado: test:server 230 ✓,
typecheck 0, lint 0, build OK. **Pendente:** commit (regra do projeto) + confirmar no
painel Supabase que nenhum admin legítimo dependia de `user_metadata.role` antes do deploy.

<details><summary>Descrição original do achado</summary>

**Arquivo:** `server/src/middlewares/adminAuth.middleware.ts:40,44`

```ts
const userRole = getClaimString(userMetadata?.role)?.toLowerCase();
const isAdminRole = role === 'admin' || appRole === 'admin' || userRole === 'admin';
```

`user_metadata` no Supabase é, por padrão, **gravável pelo próprio usuário** (via
`supabase.auth.updateUser({ data: { role: 'admin' } })`). Aceitar `user_metadata.role`
como sinal de admin permite que qualquer usuário se promova a admin.

**Confirmação:** o claim de admin deveria vir apenas de fontes server-controlled:
`app_metadata.role`, o top-level `role` (definido pelo Supabase), ou a allowlist de e-mails.

**Correção recomendada (NÃO aplicada — risco de quebra):** remover `userRole` da
condição `isAdminRole`. Antes de aplicar, confirmar que nenhum admin legítimo foi
provisionado via `user_metadata` (checar no painel Supabase). Adicionar teste em
`server/src/tests/authorization.cross-tenant.test.ts`.

</details>

---

## ✅ RESOLVIDO (2026-06-11) — MEDIUM: `/metrics` público

**Correção aplicada:** `server/src/middlewares/metricsAuth.middleware.ts` protege
`/metrics` — liberado em dev/test; em produção exige `METRICS_TOKEN`
(`Authorization: Bearer` ou `X-Metrics-Token`), fail-closed (503) se o token não for
configurado. Testes: `server/src/tests/metricsAuth.test.ts` (4). Configurar a env
`METRICS_TOKEN` no deploy (ver runbook).

`/health/ready` **mantido público** por decisão consciente: o CI faz `curl --fail`
nele no smoke de deploy (`deploy-staging-prod.yml:85,143`). Exposição é LOW (flags de
db/redis/ai), aceita como readiness probe.

---

## 🟡 LOW / INFO

1. **CORS sem `Origin`** (`app.ts:35-38`): requisições sem header `Origin`
   (curl/server-to-server) são liberadas. Padrão comum, mas documentar a intenção.
2. **Fallback CORS wildcard em dev** (`app.ts:40-43`): allowlist vazia + ambiente dev
   libera tudo. OK desde que `getCorsAllowlist()` seja obrigatório em produção.
3. **Sem rate limiter global** (`rateLimit.middleware.ts`): limites existem só por rota
   (mentor/ai/planner/ranking). Considerar um limiter base em todas as rotas `/api`.
4. **CSP via `helmet()` default**: adequado para API JSON. A CSP do frontend é
   responsabilidade do Vite/Vercel (`vercel.json`) — validar headers de produção lá.
5. **Guest bypass** (`auth.middleware.ts:58-59`): só ativo em dev/test + flag explícita
   `MENTOR_ALLOW_GUEST`. Correto. Garantir que `NODE_ENV=production` em prod.

---

## ✅ Pontos fortes confirmados

- JWT: `jwtVerify` com `issuer` + `audience: 'authenticated'`, suporta HS256 (secret)
  e RS256 (JWKS remoto cacheado). `auth.middleware.ts`.
- Rate limit keyed por `userId` (não só IP) — mitiga abuso autenticado.
- RLS owner-scoped para `avatars` e `group-message-attachments` (Fase 2, migration
  `20260611000001`) fecha delete/update cross-user.
- Body size limit (`express.json({ limit: '1mb' })`).

---

## Pendente (requer credenciais — fora desta missão)

- Validar RLS efetivo executando queries como usuários diferentes no banco real.
- Validar CSP/headers de produção servidos pela Vercel.
- Auditar MFA (configuração no painel Supabase Auth).
