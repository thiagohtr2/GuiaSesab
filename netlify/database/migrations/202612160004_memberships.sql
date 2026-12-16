-- Vínculo múltiplo: uma pessoa pode gerar guias para mais de uma unidade, e
-- cada unidade tem quem a administre. Substitui gs_profiles.unit_id.
create table public.gs_memberships (
 user_id uuid not null references public.gs_profiles(id) on delete cascade,
 unit_id uuid not null references public.gs_units(id) on delete cascade,
 role text not null default 'medico' check(role in ('medico','admin')),
 created_at timestamptz not null default now(), created_by uuid references public.gs_accounts(id),
 primary key(user_id,unit_id)
);
create index on public.gs_memberships(unit_id);

-- Preserva os vínculos atuais: quem era admin continua admin da sua unidade.
insert into public.gs_memberships(user_id,unit_id,role,created_at)
 select p.id,p.unit_id,case when p.role='admin' then 'admin' else 'medico' end,p.created_at
 from public.gs_profiles p where p.unit_id is not null;

-- Link de convite: fica fora de gs_units porque qualquer conta autenticada lê
-- a lista de unidades, e o código não pode vazar para quem não administra.
create table public.gs_unit_invites (
 unit_id uuid primary key references public.gs_units(id) on delete cascade,
 code text not null unique default replace(gen_random_uuid()::text,'-',''),
 created_at timestamptz not null default now(), created_by uuid references public.gs_accounts(id)
);
insert into public.gs_unit_invites(unit_id,created_by) select id,created_by from public.gs_units;

-- gs_profiles.role guarda só o alcance global (master). O papel de admin passa
-- a ser por unidade, em gs_memberships.
create function public.gs_is_member(p_unit uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.gs_memberships where user_id=public.gs_actor() and unit_id=p_unit)
$$;
create or replace function public.gs_can_manage(p_unit uuid) returns boolean language sql stable security definer set search_path='' as $$
 select public.gs_is_master() or exists(
  select 1 from public.gs_memberships where user_id=public.gs_actor() and unit_id=p_unit and role='admin'
 )
$$;

-- Criar unidade torna quem criou o administrador dela; o convite nasce junto.
create or replace function public.gs_create_unit(p_name text,p_company text) returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if not exists(select 1 from public.gs_profiles where id=public.gs_actor()) then raise exception 'Complete seu cadastro antes de criar uma unidade.'; end if;
 insert into public.gs_units(name,company,created_by) values(trim(p_name),trim(p_company),public.gs_actor()) returning id into v_id;
 insert into public.gs_memberships(user_id,unit_id,role,created_by) values(public.gs_actor(),v_id,'admin',public.gs_actor());
 insert into public.gs_unit_invites(unit_id,created_by) values(v_id,public.gs_actor());
 insert into public.gs_events(actor,unit_id,action) values(public.gs_actor(),v_id,'unit_created');
 return v_id;
end $$;

-- Convite: quem administra lê o código; quem recebe o link entra direto.
create function public.gs_invite_code(p_unit uuid) returns text language plpgsql security definer set search_path='' as $$
declare v_code text;
begin
 if not public.gs_can_manage(p_unit) then raise exception 'Apenas a administração da unidade vê o convite.'; end if;
 insert into public.gs_unit_invites(unit_id,created_by) values(p_unit,public.gs_actor()) on conflict(unit_id) do nothing;
 select code into v_code from public.gs_unit_invites where unit_id=p_unit;
 return v_code;
end $$;
create function public.gs_reset_invite(p_unit uuid) returns text language plpgsql security definer set search_path='' as $$
declare v_code text;
begin
 if not public.gs_can_manage(p_unit) then raise exception 'Apenas a administração da unidade altera o convite.'; end if;
 update public.gs_unit_invites set code=replace(gen_random_uuid()::text,'-',''),created_at=now(),created_by=public.gs_actor()
 where unit_id=p_unit returning code into v_code;
 if v_code is null then raise exception 'Unidade não encontrada.'; end if;
 insert into public.gs_events(actor,unit_id,action) values(public.gs_actor(),p_unit,'invite_reset');
 return v_code;
end $$;
-- Mostra o nome da unidade na tela de cadastro, sem exigir conta: o código tem
-- 32 caracteres aleatórios, então não é adivinhável.
create function public.gs_unit_of_invite(p_code text) returns table(unit_id uuid,unit_name text)
language sql stable security definer set search_path='' as $$
 select u.id,u.name from public.gs_unit_invites i join public.gs_units u on u.id=i.unit_id where i.code=p_code
$$;
create function public.gs_join_by_invite(p_code text) returns uuid language plpgsql security definer set search_path='' as $$
declare v_unit uuid;
begin
 if not exists(select 1 from public.gs_profiles where id=public.gs_actor()) then raise exception 'Complete seu cadastro antes de entrar na unidade.'; end if;
 select unit_id into v_unit from public.gs_unit_invites where code=p_code;
 if v_unit is null then raise exception 'Convite inválido ou expirado. Peça um link novo à administração.'; end if;
 insert into public.gs_memberships(user_id,unit_id,created_by) values(public.gs_actor(),v_unit,public.gs_actor()) on conflict do nothing;
 insert into public.gs_events(actor,unit_id,action) values(public.gs_actor(),v_unit,'joined_by_invite');
 return v_unit;
end $$;

-- Equipe: quem administra a unidade entra, tira e promove gente nela.
create or replace function public.gs_assign_unit(p_user uuid,p_unit uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if p_unit is null then raise exception 'Informe a unidade.'; end if;
 if not public.gs_can_manage(p_unit) then raise exception 'Apenas a administração da unidade altera a equipe.'; end if;
 if not exists(select 1 from public.gs_profiles where id=p_user) then raise exception 'Conta não encontrada.'; end if;
 insert into public.gs_memberships(user_id,unit_id,created_by) values(p_user,p_unit,public.gs_actor()) on conflict do nothing;
 update public.gs_requests set status='approved',decided_at=now(),decided_by=public.gs_actor() where user_id=p_user and unit_id=p_unit and status='pending';
 insert into public.gs_events(actor,unit_id,action,details) values(public.gs_actor(),p_unit,'member_added',jsonb_build_object('user_id',p_user));
end $$;
create function public.gs_remove_member(p_user uuid,p_unit uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.gs_can_manage(p_unit) then raise exception 'Apenas a administração da unidade altera a equipe.'; end if;
 if p_user=public.gs_actor() then raise exception 'Você não pode se remover da unidade que administra.'; end if;
 delete from public.gs_memberships where user_id=p_user and unit_id=p_unit;
 if not found then raise exception 'Vínculo não encontrado.'; end if;
 insert into public.gs_events(actor,unit_id,action,details) values(public.gs_actor(),p_unit,'member_removed',jsonb_build_object('user_id',p_user));
end $$;
create function public.gs_set_member_role(p_user uuid,p_unit uuid,p_role text) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.gs_can_manage(p_unit) or p_role not in ('medico','admin') then raise exception 'Permissão insuficiente.'; end if;
 update public.gs_memberships set role=p_role where user_id=p_user and unit_id=p_unit;
 if not found then raise exception 'Vínculo não encontrado.'; end if;
 -- Uma unidade sem administrador ficaria sem quem cobre as guias.
 if p_role='medico' and not exists(select 1 from public.gs_memberships where unit_id=p_unit and role='admin') then
  raise exception 'A unidade precisa de pelo menos um administrador.';
 end if;
 insert into public.gs_events(actor,unit_id,action,details) values(public.gs_actor(),p_unit,'member_role_changed',jsonb_build_object('user_id',p_user,'role',p_role));
end $$;

create or replace function public.gs_request_unit(p_unit uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.gs_profiles where id=public.gs_actor()) then raise exception 'Complete seu cadastro.'; end if;
 if public.gs_is_member(p_unit) then raise exception 'Você já faz parte desta unidade.'; end if;
 insert into public.gs_requests(user_id,unit_id) values(public.gs_actor(),p_unit) on conflict(user_id,unit_id) where status='pending' do nothing;
end $$;
create or replace function public.gs_decide_request(p_id uuid,p_approve boolean) returns void language plpgsql security definer set search_path='' as $$
declare r public.gs_requests;
begin
 select * into r from public.gs_requests where id=p_id and status='pending' for update;
 if not found or not public.gs_can_manage(r.unit_id) then raise exception 'Solicitação indisponível.'; end if;
 if p_approve then insert into public.gs_memberships(user_id,unit_id,created_by) values(r.user_id,r.unit_id,public.gs_actor()) on conflict do nothing; end if;
 update public.gs_requests set status=case when p_approve then 'approved' else 'rejected' end,decided_at=now(),decided_by=public.gs_actor() where id=p_id;
 insert into public.gs_events(actor,unit_id,action,details) values(public.gs_actor(),r.unit_id,'request_decided',jsonb_build_object('request_id',p_id,'approved',p_approve));
end $$;

create or replace function public.gs_register_generation(p_unit uuid,p_reference date,p_guide_pages integer,p_total_pages integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_id uuid; existing public.gs_guides;
begin
 if not public.gs_is_member(p_unit) then raise exception 'Sua conta precisa estar vinculada à unidade.'; end if;
 select * into existing from public.gs_guides where user_id=public.gs_actor() and unit_id=p_unit and reference=p_reference for update;
 if existing.sent_at is not null then raise exception 'Guia já enviada. Solicite reabertura à administração.'; end if;
 if p_total_pages<p_guide_pages then raise exception 'Quantidade de páginas inválida.'; end if;
 insert into public.gs_guides(user_id,unit_id,reference,guide_pages,total_pages) values(public.gs_actor(),p_unit,p_reference,p_guide_pages,p_total_pages)
 on conflict(user_id,unit_id,reference) do update set revision=gen_random_uuid(),guide_pages=excluded.guide_pages,total_pages=excluded.total_pages,generated_at=now(),current_upload_id=null,uploaded_at=null,printed_at=null,printed_by=null,sent_at=null,sent_by=null returning id into v_id;
 insert into public.gs_events(actor,unit_id,guide_id,action) values(public.gs_actor(),p_unit,v_id,'generated');
 return v_id;
end $$;
create or replace function public.gs_reserve_upload(p_guide uuid,p_sha256 text,p_total_pages integer,p_original_name text,p_byte_size integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare g public.gs_guides; u public.gs_uploads; v_id uuid:=gen_random_uuid();
begin
 select * into g from public.gs_guides where id=p_guide and user_id=public.gs_actor() for update;
 if not found or not public.gs_is_member(g.unit_id) then raise exception 'Guia indisponível para sua conta/unidade.'; end if;
 if g.sent_at is not null then raise exception 'Guia já enviada. Solicite reabertura à administração.'; end if;
 perform 1 from public.gs_profiles where id=public.gs_actor() for update;
 if (select count(*) from public.gs_uploads where user_id=public.gs_actor() and created_at>now()-interval '10 minutes')>=20 then raise exception 'Limite de tentativas de anexo atingido. Aguarde dez minutos.'; end if;
 if p_total_pages<>g.total_pages then raise exception 'O anexo deve conter todas as páginas da guia gerada, incluindo relatórios.'; end if;
 insert into public.gs_uploads(id,guide_id,revision,user_id,unit_id,path,sha256,total_pages,guide_pages,original_name,byte_size)
 values(v_id,g.id,g.revision,public.gs_actor(),g.unit_id,g.unit_id||'/'||public.gs_actor()||'/'||v_id||'.pdf',p_sha256,p_total_pages,g.guide_pages,p_original_name,p_byte_size) returning * into u;
 return to_jsonb(u);
end $$;

create or replace function public.gs_finalize_upload(p_upload uuid) returns void language plpgsql security definer set search_path='' as $$
declare u public.gs_uploads; g public.gs_guides;
begin
 select * into u from public.gs_uploads where id=p_upload and user_id=public.gs_actor() for update;
 if not found or u.finalized_at is not null then raise exception 'Anexo indisponível.'; end if;
 select * into g from public.gs_guides where id=u.guide_id for update;
 if g.revision<>u.revision or g.sent_at is not null or not public.gs_is_member(g.unit_id) then raise exception 'A guia mudou. Gere e assine a versão atual.'; end if;
 if u.stored_at is null then raise exception 'Upload incompleto. Tente novamente.'; end if;
 update public.gs_uploads set finalized_at=now() where id=p_upload;
 update public.gs_guides set current_upload_id=u.id,uploaded_at=now(),printed_at=null,printed_by=null,sent_at=null,sent_by=null where id=g.id;
 insert into public.gs_events(actor,unit_id,guide_id,action,details) values(public.gs_actor(),g.unit_id,g.id,'signed_file_received',jsonb_build_object('upload_id',u.id));
end $$;

-- Uma linha por vínculo: a mesma pessoa aparece em cada unidade de que participa.
-- Só são devolvidas as unidades em que o ator entra ou que administra.
drop function public.gs_dashboard(date);
create function public.gs_dashboard(p_reference date) returns table(
 user_id uuid,name text,crm text,rqe text,unit_id uuid,unit_name text,unit_role text,guide_id uuid,guide_pages integer,total_pages integer,
 generated_at timestamptz,uploaded_at timestamptz,printed_at timestamptz,sent_at timestamptz,deadline date,deadline_custom boolean,current_upload_id uuid,member_since timestamptz
) language sql stable security definer set search_path='' as $$
 select p.id,p.name,p.crm,p.rqe,u.id,u.name,ms.role,g.id,g.guide_pages,g.total_pages,
        g.generated_at,g.uploaded_at,g.printed_at,g.sent_at,
        coalesce(m.deadline,(p_reference+interval '1 month'-interval '1 day')::date),m.deadline is not null,g.current_upload_id,ms.created_at
 from public.gs_memberships ms
 join public.gs_profiles p on p.id=ms.user_id
 join public.gs_units u on u.id=ms.unit_id
 left join public.gs_guides g on g.user_id=ms.user_id and g.unit_id=ms.unit_id and g.reference=p_reference
 left join public.gs_months m on m.unit_id=ms.unit_id and m.reference=p_reference
 where public.gs_is_master() or public.gs_is_member(ms.unit_id)
 order by u.name,p.name
$$;
revoke all on function public.gs_dashboard(date) from public;

drop function public.gs_users();
create function public.gs_users() returns table(id uuid,name text,email text,role text,crm text,created_at timestamptz,units jsonb)
language sql stable security definer set search_path='' as $$
 select p.id,p.name,a.email::text,p.role,p.crm,p.created_at,
  coalesce((select jsonb_agg(jsonb_build_object('unit_id',ms.unit_id,'role',ms.role) order by ms.created_at)
            from public.gs_memberships ms where ms.user_id=p.id),'[]'::jsonb)
 from public.gs_profiles p join public.gs_accounts a on a.id=p.id where public.gs_is_master() order by p.name
$$;

-- gs_profiles.unit_id sai de cena: deixar a coluna convidaria a autorizar por
-- ela de novo, agora que o vínculo verdadeiro está em gs_memberships.
drop policy gs_profiles_read on public.gs_profiles;
alter table public.gs_profiles drop column unit_id;
create policy gs_profiles_read on public.gs_profiles for select using(
 id=public.gs_actor() or exists(select 1 from public.gs_memberships ms where ms.user_id=public.gs_profiles.id and public.gs_can_manage(ms.unit_id))
);
alter table public.gs_memberships enable row level security;
alter table public.gs_unit_invites enable row level security;
create policy gs_memberships_read on public.gs_memberships for select using(user_id=public.gs_actor() or public.gs_can_manage(unit_id));
create policy gs_unit_invites_read on public.gs_unit_invites for select using(public.gs_can_manage(unit_id));
revoke all on public.gs_memberships,public.gs_unit_invites from public;
do $$ declare f record; begin
 for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'gs\_%' escape '\' loop
 execute format('revoke all on function %s from public',f.sig);
 end loop;
end $$;
