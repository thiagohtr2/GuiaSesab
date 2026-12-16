-- CPF no perfil: identifica o profissional e serve de login alternativo ao e-mail.
-- Guardamos só os 11 dígitos; a formatação fica na interface.
alter table public.gs_profiles add column cpf text not null default '' check(cpf='' or cpf ~ '^[0-9]{11}$');
create unique index gs_profiles_cpf_key on public.gs_profiles(cpf) where cpf<>'';

-- Perfis antigos não têm CPF; por isso o parâmetro tem padrão e aceita vazio.
drop function public.gs_save_profile(text,text,text,text);
create function public.gs_save_profile(p_name text,p_crm text,p_rqe text,p_specialty text,p_cpf text default '') returns void
language plpgsql security definer set search_path='' as $$
declare v_cpf text:=coalesce(nullif(regexp_replace(coalesce(p_cpf,''),'[^0-9]','','g'),''),'');
begin
 if public.gs_actor() is null then raise exception 'Entre na sua conta.'; end if;
 if v_cpf<>'' and v_cpf !~ '^[0-9]{11}$' then raise exception 'CPF inválido.'; end if;
 if v_cpf<>'' and exists(select 1 from public.gs_profiles where cpf=v_cpf and id<>public.gs_actor()) then
  raise exception 'Este CPF já está cadastrado em outra conta.';
 end if;
 insert into public.gs_profiles(id,name,crm,rqe,specialty,cpf)
 values(public.gs_actor(),trim(p_name),trim(p_crm),trim(p_rqe),trim(p_specialty),v_cpf)
 on conflict(id) do update set name=excluded.name,crm=excluded.crm,rqe=excluded.rqe,specialty=excluded.specialty,
  -- CPF em branco não apaga o que já estava salvo.
  cpf=case when excluded.cpf='' then public.gs_profiles.cpf else excluded.cpf end;
 if public.gs_actor()::text=nullif(current_setting('app.bootstrap_master_id',true),'') and not exists(select 1 from public.gs_profiles where role='master') then
  update public.gs_profiles set role='master' where id=public.gs_actor();
  insert into public.gs_events(actor,action) values(public.gs_actor(),'master_bootstrapped');
 end if;
end $$;

-- Login por CPF: a função roda antes de qualquer autenticação, então devolve
-- apenas o e-mail correspondente. Quem erra o CPF e quem erra a senha recebem
-- a mesma mensagem na API, para não revelar quais CPFs existem.
create function public.gs_email_for_cpf(p_cpf text) returns text
language sql stable security definer set search_path='' as $$
 select a.email::text from public.gs_profiles p join public.gs_accounts a on a.id=p.id
 where p.cpf=regexp_replace(coalesce(p_cpf,''),'[^0-9]','','g') and p.cpf<>''
$$;
