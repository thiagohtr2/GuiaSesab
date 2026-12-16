-- A guia gerada (ainda sem assinatura) passa a poder ficar guardada no portal,
-- para a administração ver quem já fez a sua e poder imprimi-la para assinatura.
-- O anexo assinado continua sendo outro arquivo, com outro estágio.
alter table public.gs_uploads add column kind text not null default 'assinada'
 check(kind in ('gerada','assinada'));
alter table public.gs_guides add column generated_upload_id uuid references public.gs_uploads(id);

drop function public.gs_reserve_upload(uuid,text,integer,text,integer);
create function public.gs_reserve_upload(p_guide uuid,p_sha256 text,p_total_pages integer,p_original_name text,p_byte_size integer,p_kind text default 'assinada') returns jsonb
language plpgsql security definer set search_path='' as $$
declare g public.gs_guides; u public.gs_uploads; v_id uuid:=gen_random_uuid(); v_kind text:=coalesce(nullif(p_kind,''),'assinada');
begin
 if v_kind not in ('gerada','assinada') then raise exception 'Tipo de arquivo inválido.'; end if;
 select * into g from public.gs_guides where id=p_guide and user_id=public.gs_actor() for update;
 if not found or not public.gs_is_member(g.unit_id) then raise exception 'Guia indisponível para sua conta/unidade.'; end if;
 if g.sent_at is not null then raise exception 'Guia já enviada. Solicite reabertura à administração.'; end if;
 perform 1 from public.gs_profiles where id=public.gs_actor() for update;
 if (select count(*) from public.gs_uploads where user_id=public.gs_actor() and created_at>now()-interval '10 minutes')>=20 then raise exception 'Limite de tentativas de anexo atingido. Aguarde dez minutos.'; end if;
 if p_total_pages<>g.total_pages then raise exception 'O anexo deve conter todas as páginas da guia gerada, incluindo relatórios.'; end if;
 insert into public.gs_uploads(id,guide_id,revision,user_id,unit_id,path,sha256,total_pages,guide_pages,original_name,byte_size,kind)
 values(v_id,g.id,g.revision,public.gs_actor(),g.unit_id,g.unit_id||'/'||public.gs_actor()||'/'||v_id||'.pdf',p_sha256,p_total_pages,g.guide_pages,p_original_name,p_byte_size,v_kind) returning * into u;
 return to_jsonb(u);
end $$;

-- Guardar a guia gerada não reinicia impressão nem envio: ela não é o anexo
-- assinado, é a via que a administração pode imprimir para a pessoa assinar.
create or replace function public.gs_finalize_upload(p_upload uuid) returns void language plpgsql security definer set search_path='' as $$
declare u public.gs_uploads; g public.gs_guides;
begin
 select * into u from public.gs_uploads where id=p_upload and user_id=public.gs_actor() for update;
 if not found or u.finalized_at is not null then raise exception 'Anexo indisponível.'; end if;
 select * into g from public.gs_guides where id=u.guide_id for update;
 if g.revision<>u.revision or g.sent_at is not null or not public.gs_is_member(g.unit_id) then raise exception 'A guia mudou. Gere e assine a versão atual.'; end if;
 if u.stored_at is null then raise exception 'Upload incompleto. Tente novamente.'; end if;
 update public.gs_uploads set finalized_at=now() where id=p_upload;
 if u.kind='gerada' then
  update public.gs_guides set generated_upload_id=u.id where id=g.id;
  insert into public.gs_events(actor,unit_id,guide_id,action,details) values(public.gs_actor(),g.unit_id,g.id,'generated_file_received',jsonb_build_object('upload_id',u.id));
 else
  update public.gs_guides set current_upload_id=u.id,uploaded_at=now(),printed_at=null,printed_by=null,sent_at=null,sent_by=null where id=g.id;
  insert into public.gs_events(actor,unit_id,guide_id,action,details) values(public.gs_actor(),g.unit_id,g.id,'signed_file_received',jsonb_build_object('upload_id',u.id));
 end if;
end $$;

-- Gerar de novo invalida também a via guardada: ela passa a ser de outra revisão.
create or replace function public.gs_register_generation(p_unit uuid,p_reference date,p_guide_pages integer,p_total_pages integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_id uuid; existing public.gs_guides;
begin
 if not public.gs_is_member(p_unit) then raise exception 'Sua conta precisa estar vinculada à unidade.'; end if;
 select * into existing from public.gs_guides where user_id=public.gs_actor() and unit_id=p_unit and reference=p_reference for update;
 if existing.sent_at is not null then raise exception 'Guia já enviada. Solicite reabertura à administração.'; end if;
 if p_total_pages<p_guide_pages then raise exception 'Quantidade de páginas inválida.'; end if;
 insert into public.gs_guides(user_id,unit_id,reference,guide_pages,total_pages) values(public.gs_actor(),p_unit,p_reference,p_guide_pages,p_total_pages)
 on conflict(user_id,unit_id,reference) do update set revision=gen_random_uuid(),guide_pages=excluded.guide_pages,total_pages=excluded.total_pages,generated_at=now(),current_upload_id=null,generated_upload_id=null,uploaded_at=null,printed_at=null,printed_by=null,sent_at=null,sent_by=null returning id into v_id;
 insert into public.gs_events(actor,unit_id,guide_id,action) values(public.gs_actor(),p_unit,v_id,'generated');
 return v_id;
end $$;

-- O painel passa a dizer se a via gerada está guardada no portal.
drop function public.gs_dashboard(date);
create function public.gs_dashboard(p_reference date) returns table(
 user_id uuid,name text,crm text,rqe text,unit_id uuid,unit_name text,unit_role text,guide_id uuid,guide_pages integer,total_pages integer,
 generated_at timestamptz,uploaded_at timestamptz,printed_at timestamptz,sent_at timestamptz,deadline date,deadline_custom boolean,
 current_upload_id uuid,generated_upload_id uuid,member_since timestamptz
) language sql stable security definer set search_path='' as $$
 select p.id,p.name,p.crm,p.rqe,u.id,u.name,ms.role,g.id,g.guide_pages,g.total_pages,
        g.generated_at,g.uploaded_at,g.printed_at,g.sent_at,
        coalesce(m.deadline,(p_reference+interval '1 month'-interval '1 day')::date),m.deadline is not null,
        g.current_upload_id,g.generated_upload_id,ms.created_at
 from public.gs_memberships ms
 join public.gs_profiles p on p.id=ms.user_id
 join public.gs_units u on u.id=ms.unit_id
 left join public.gs_guides g on g.user_id=ms.user_id and g.unit_id=ms.unit_id and g.reference=p_reference
 left join public.gs_months m on m.unit_id=ms.unit_id and m.reference=p_reference
 where public.gs_is_master() or public.gs_is_member(ms.unit_id)
 order by u.name,p.name
$$;
revoke all on function public.gs_dashboard(date) from public;
do $$ declare f record; begin
 for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'gs\_%' escape '\' loop
 execute format('revoke all on function %s from public',f.sig);
 end loop;
end $$;
