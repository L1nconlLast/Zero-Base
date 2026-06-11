-- ============================================================
-- Fase 2 (Storage Seguro) — Leitura de anexos restrita a MEMBROS do grupo
-- ============================================================
-- Substitui a policy de SELECT publica do bucket group-message-attachments
-- por uma policy com escopo de membro do grupo.
--
-- SEGURANCA por design: enquanto o bucket estiver PUBLICO, URLs publicas
-- ignoram RLS, entao esta policy e efetivamente NO-OP (nao quebra nada).
-- Ela so passa a valer quando o bucket for privatizado (passo manual no
-- runbook de deploy — ver docs). Apos o flip, a leitura ocorre via signed URL
-- (valida pelo storage, independente de RLS) e/ou por membro autenticado.
--
-- Convencao de path (confirmada nos 36 objetos reais):
--   group-message-attachments: <groupId>/<userId>/<arquivo>
--   split_part(name,'/',1) = groupId
--
-- ATENCAO: muda o comportamento de grupos PUBLICOS — anexos deixam de ser
-- legiveis por nao-membros (intencional: privacidade de conversa de grupo).
--
-- ROLLBACK: ver bloco no fim do arquivo.
-- ============================================================

drop policy if exists "group_attachments_public_read" on storage.objects;

create policy "group_attachments_member_read"
on storage.objects for select to authenticated
using (
  bucket_id = 'group-message-attachments'
  and exists (
    select 1
    from public.group_members gm
    where gm.user_id = auth.uid()
      and gm.group_id::text = split_part(name, '/', 1)
  )
);

-- ============================================================
-- ROLLBACK (restaura leitura publica anterior):
--   drop policy if exists "group_attachments_member_read" on storage.objects;
--   create policy "group_attachments_public_read"
--   on storage.objects for select to public
--   using (bucket_id = 'group-message-attachments');
-- ============================================================
