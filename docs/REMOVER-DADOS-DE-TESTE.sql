-- Remove os cadastros fictícios criados pela migração 202612160005.
-- Todos eles usam UUID começando em 00000000-0000-4000-900, o que mantém a
-- limpeza exata: nenhum registro real tem esse prefixo.
--
-- Como aplicar: peça para o Claude criar uma migração nova com este conteúdo
-- (o Netlify aplica no próximo deploy) ou rode-o em um console SQL com acesso
-- ao banco do portal. Não apague a migração 202612160005 do repositório: ela
-- já foi aplicada e sumir com o arquivo não desfaz nada.
--
-- A ordem importa: guia e anexo se referenciam, então o vínculo do anexo atual
-- é desfeito antes de qualquer exclusão.
begin;
delete from public.gs_events
 where actor::text like '00000000-0000-4000-900%'
    or guide_id::text like '00000000-0000-4000-9001%';
update public.gs_guides set current_upload_id=null
 where user_id::text like '00000000-0000-4000-9000%';
delete from public.gs_uploads where user_id::text like '00000000-0000-4000-9000%';
delete from public.gs_guides where user_id::text like '00000000-0000-4000-9000%';
delete from public.gs_memberships where user_id::text like '00000000-0000-4000-9000%';
delete from public.gs_requests where user_id::text like '00000000-0000-4000-9000%';
delete from public.gs_profiles where id::text like '00000000-0000-4000-9000%';
delete from public.gs_accounts where id::text like '00000000-0000-4000-9000%';
commit;
