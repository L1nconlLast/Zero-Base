# Runbook — Storage Seguro (FASE 2) · Deploy & Rollback

> Migração de buckets públicos → signed URLs com **zero perda de dados**.
> Projeto Supabase: `vcsgapomoeucqpsbcuvj` (Zero Base).
> ⚠️ Os passos marcados **[CRED]** exigem credenciais/janela e NÃO podem ser
> executados sem autorização explícita. O **flip** é o único passo destrutivo-reversível.

## Pré-condições (evidência real — 2026-06-11)
- `avatars`: público, **0 objetos**, 0 URLs persistidas → flip é trivial.
- `group-message-attachments`: público, **36 objetos**, 36 `messages.attachment_url` públicas → re-assinadas no read.
- Código resolve-on-read + persist-path: pronto e testado (19 testes verdes em storageUrls).

## Ordem de execução (NÃO inverter)

### Passo 1 — Deploy do CÓDIGO (baixo risco, reversível)
- Conteúdo: `storageUrls.ts` (client+server), `profile.service.ts`, `socialGroups.service.ts`.
- Funciona com buckets **ainda públicos** (fallback `getPublicUrl`). Sem quebra.
- Validar: `npm run typecheck && npm run lint && npm test` verdes.
- **Rollback:** `git revert` do commit. Fallback público mantém exibição.

### Passo 2 — Migration owner-scoped **[CRED]**
- Arquivo: `supabase/migrations/20260611000001_storage_owner_scoped_policies.sql` (aditiva).
- Fecha o **delete cross-user** (HIGH) em avatars e group-message-attachments.
- Aplicar: `supabase db push` (ou via painel/MCP autorizado).
- **Rollback:** bloco ROLLBACK no próprio arquivo.

### Passo 3 — Migration read-policy por membro **[CRED]**
- Arquivo: `supabase/migrations/20260611000002_storage_attachments_member_read.sql`.
- No-op enquanto bucket público; vale após o flip. Remove leitura pública anônima.
- **Rollback:** bloco ROLLBACK no arquivo (recria `group_attachments_public_read`).

### Passo 4 — FLIP dos buckets para privado **[CRED] [REVERSÍVEL] — passo manual gated**
> Executar SOMENTE após Passos 1–3 confirmados em produção. NÃO está em migration
> de propósito (evita aplicação prematura por `db push`).
```sql
update storage.buckets set public = false
where id in ('avatars', 'group-message-attachments');
```
- A partir daqui, leitura só via signed URL. As 36 URLs legadas resolvem por extração de path.
- **Validação imediata (smoke):** abrir 1 anexo legado + 1 novo no app; checar métrica de fallback.
- **Rollback (segundos, sem perda):**
```sql
update storage.buckets set public = true
where id in ('avatars', 'group-message-attachments');
```

### Passo 5 — Backfill opcional (baixa prioridade)
- Converter as 36 `messages.attachment_url` públicas → path. **Não obrigatório** (resolve já
  extrai o path da URL pública). Fazer só por limpeza, com `update` idempotente e backup antes.

## Hardening adicional recomendado (junto do Passo 2/3)
- Aplicar `file_size_limit` + `allowed_mime_types` ao bucket `avatars` (hoje sem limites).

## Critérios de sucesso pós-deploy
- [ ] Anexo legado (1 dos 36) exibe via signed URL.
- [ ] Upload novo persiste **path** (não URL pública) em `messages.attachment_url`.
- [ ] Acesso direto à URL pública antiga retorna 403 (bucket privado).
- [ ] Métrica de fallback público = 0 (nenhum path não resolvido).
- [ ] Delete de anexo por não-dono falha (policy owner-scoped).

## RPO/RTO
- Flip é toggle booleano → **RTO de rollback ≈ segundos**, **RPO = 0** (arquivos nunca são apagados).
