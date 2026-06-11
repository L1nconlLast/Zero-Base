-- ============================================================
-- Fase 2 (Storage Seguro) — Policies de storage com escopo de DONO
-- ============================================================
-- ATENCAO: NAO flipa os buckets para privado (isso quebra URLs publicas
-- ja persistidas e exige deploy coordenado + backfill). Esta migration
-- apenas FECHA o gap de RBAC das policies de escrita/remocao, que hoje
-- so checam bucket_id (qualquer authenticated podia deletar anexo de
-- qualquer um). Aditiva e reversivel.
--
-- Convencao de path (ja usada pelo codigo):
--   avatars:                    <userId>/<arquivo>
--   group-message-attachments:  <groupId>/<userId>/<arquivo>
--
-- (split_part(name,'/',1) = 1o segmento do path.)
--
-- ROLLBACK: ver bloco no fim do arquivo.
-- ============================================================

-- ---------- avatars: dono escreve/atualiza/deleta o proprio prefixo ----------
drop policy if exists "avatars_owner_insert" on storage.objects;
create policy "avatars_owner_insert"
on storage.objects for insert to authenticated
with check (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);

drop policy if exists "avatars_owner_update" on storage.objects;
create policy "avatars_owner_update"
on storage.objects for update to authenticated
using (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text)
with check (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);

drop policy if exists "avatars_owner_delete" on storage.objects;
create policy "avatars_owner_delete"
on storage.objects for delete to authenticated
using (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);

-- ---------- group-message-attachments: autor (2o segmento = userId) ----------
-- Mantem INSERT amplo p/ membros autenticados (o path ja embute userId),
-- mas UPDATE/DELETE so do proprio autor — fecha o delete cross-user.
drop policy if exists "group_attachments_auth_update" on storage.objects;
create policy "group_attachments_owner_update"
on storage.objects for update to authenticated
using (bucket_id = 'group-message-attachments' and split_part(name, '/', 2) = auth.uid()::text)
with check (bucket_id = 'group-message-attachments' and split_part(name, '/', 2) = auth.uid()::text);

drop policy if exists "group_attachments_auth_delete" on storage.objects;
create policy "group_attachments_owner_delete"
on storage.objects for delete to authenticated
using (bucket_id = 'group-message-attachments' and split_part(name, '/', 2) = auth.uid()::text);

-- INSERT amplo (path embute o userId; escrita restrita ao proprio segmento):
drop policy if exists "group_attachments_auth_insert" on storage.objects;
create policy "group_attachments_owner_insert"
on storage.objects for insert to authenticated
with check (bucket_id = 'group-message-attachments' and split_part(name, '/', 2) = auth.uid()::text);

-- ============================================================
-- ROLLBACK (volta ao estado amplo anterior):
--   drop policy if exists "avatars_owner_insert" on storage.objects;
--   drop policy if exists "avatars_owner_update" on storage.objects;
--   drop policy if exists "avatars_owner_delete" on storage.objects;
--   drop policy if exists "group_attachments_owner_insert" on storage.objects;
--   drop policy if exists "group_attachments_owner_update" on storage.objects;
--   drop policy if exists "group_attachments_owner_delete" on storage.objects;
--   -- e recriar as policies group_attachments_auth_* de 20260303000015.
-- ============================================================
