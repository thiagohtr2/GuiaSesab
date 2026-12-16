-- DADOS DE TESTE — remover antes do uso real.
-- Cria doze cadastros fictícios na primeira unidade do portal, em estágios
-- diferentes do mês corrente, para a administração ver o painel cheio.
-- Todos os registros usam UUID começando em 00000000-0000-4000-9000-, o que
-- permite apagá-los de uma vez (ver docs/REMOVER-DADOS-DE-TESTE.sql).
-- Estas contas não existem no Netlify Identity: servem para olhar o painel,
-- não para entrar no sistema.
do $$
declare
 v_admin uuid; v_unit uuid; v_ref date:=date_trunc('month',current_date)::date;
 v_guide uuid; v_upload uuid; p record; i integer:=0;
begin
 -- A conta mais antiga é a de quem montou o portal.
 select id into v_admin from public.gs_accounts order by created_at,id limit 1;
 if v_admin is null then
  raise notice 'GuiaSesab: nenhuma conta ainda; dados de teste não criados.';
  return;
 end if;

 -- Se o cadastro profissional ainda não foi preenchido, cria um provisório
 -- para que o vínculo de administrador possa existir.
 insert into public.gs_profiles(id,name,crm,rqe,specialty)
 select v_admin,left(coalesce(nullif(split_part(a.email,'@',1),''),'Administrador'),120),'','','ANESTESIOLOGIA'
 from public.gs_accounts a where a.id=v_admin
 on conflict(id) do nothing;

 -- Usa a unidade que já existe; se não houver nenhuma, cria uma.
 select id into v_unit from public.gs_units order by created_at,id limit 1;
 if v_unit is null then
  insert into public.gs_units(name,company,created_by)
  values('Hospital Geral Roberto Santos','CEDAB',v_admin) returning id into v_unit;
 end if;
 insert into public.gs_unit_invites(unit_id,created_by) values(v_unit,v_admin) on conflict(unit_id) do nothing;

 -- Quem pediu o teste administra a unidade.
 insert into public.gs_memberships(user_id,unit_id,role,created_by)
 values(v_admin,v_unit,'admin',v_admin)
 on conflict(user_id,unit_id) do update set role='admin';

 -- Prazo do mês corrente, para o aviso de prazo aparecer.
 insert into public.gs_months(unit_id,reference,deadline,updated_by)
 values(v_unit,v_ref,(v_ref+interval '1 month'-interval '1 day')::date,v_admin)
 on conflict(unit_id,reference) do nothing;

 -- situacao: 0 sem guia · 1 só gerada · 2 anexo recebido · 3 impressa · 4 enviada
 for p in
  select * from (values
   ('01','Ana Beatriz Nascimento Rocha','51.772','26.318','48291736537',4),
   ('02','Bruno Teixeira Coelho','44.019','21.904','31520487690',4),
   ('03','Camila Andrade Figueiredo','58.330','29.551','72643150880',3),
   ('04','Daniel Moreira Santana','39.845','18.277','19463802703',3),
   ('05','Eduarda Prado Cavalcanti','61.208','31.460','85372019441',2),
   ('06','Felipe Carvalho Dourado','47.613','24.088','64018593260',2),
   ('07','Gabriela Lins Pessoa','55.471','27.735','27194658364',1),
   ('08','Henrique Barros Albuquerque','42.906','20.113','50837241979',1),
   ('09','Isabela Queiroz Menezes','60.154','30.822','93751426809',1),
   ('10','João Vitor Macedo Ribeiro','49.337','23.670','16482975364',0),
   ('11','Larissa Fontes Guimarães','53.028','25.419','32960714822',0),
   ('12','Marcos Vinícius Sampaio Leite','46.782','22.345','78541309223',0)
  ) as t(n,nome,crm,rqe,cpf,situacao)
 loop
  i:=i+1;
  declare v_id uuid:=('00000000-0000-4000-9000-0000000000'||p.n)::uuid;
  begin
   insert into public.gs_accounts(id,email,created_at)
   values(v_id,'teste'||p.n||'@guiasesab.invalid',v_ref-interval '45 days')
   on conflict(id) do nothing;

   insert into public.gs_profiles(id,name,crm,rqe,specialty,cpf,created_at)
   values(v_id,p.nome,p.crm,p.rqe,'ANESTESIOLOGIA',p.cpf,v_ref-interval '45 days')
   on conflict(id) do nothing;

   insert into public.gs_memberships(user_id,unit_id,role,created_at,created_by)
   values(v_id,v_unit,'medico',v_ref-interval '40 days',v_admin)
   on conflict(user_id,unit_id) do nothing;

   continue when p.situacao=0;

   -- Guia gerada: as horas e o número de folhas variam para o painel não
   -- ficar com tudo igual.
   insert into public.gs_guides(id,user_id,unit_id,reference,guide_pages,total_pages,generated_at)
   values(('00000000-0000-4000-9001-0000000000'||p.n)::uuid,v_id,v_unit,v_ref,
          1+(i%4),2+(i%5),v_ref+make_interval(days=>2+i,hours=>8+(i%9)))
   on conflict(user_id,unit_id,reference) do nothing
   returning id into v_guide;
   if v_guide is null then continue; end if;

   insert into public.gs_events(actor,unit_id,guide_id,action,created_at)
   values(v_id,v_unit,v_guide,'generated',v_ref+make_interval(days=>2+i,hours=>8+(i%9)));

   continue when p.situacao=1;

   -- Anexo assinado recebido. O arquivo em si não existe no armazenamento:
   -- o botão "Original assinado" não abre nada nestes cadastros de teste.
   v_upload:=('00000000-0000-4000-9002-0000000000'||p.n)::uuid;
   insert into public.gs_uploads(id,guide_id,revision,user_id,unit_id,path,sha256,total_pages,guide_pages,original_name,byte_size,stored_at,created_at,finalized_at)
   select v_upload,g.id,g.revision,v_id,v_unit,v_unit||'/'||v_id||'/'||v_upload||'.pdf',
          md5(v_upload::text)||md5(p.cpf),g.total_pages,g.guide_pages,
          'guia-assinada-teste-'||p.n||'.pdf',420000+i*1500,
          v_ref+make_interval(days=>5+i,hours=>10),v_ref+make_interval(days=>5+i,hours=>10),
          v_ref+make_interval(days=>5+i,hours=>10)
   from public.gs_guides g where g.id=v_guide;

   update public.gs_guides set current_upload_id=v_upload,uploaded_at=v_ref+make_interval(days=>5+i,hours=>10) where id=v_guide;
   insert into public.gs_events(actor,unit_id,guide_id,action,created_at)
   values(v_id,v_unit,v_guide,'signed_file_received',v_ref+make_interval(days=>5+i,hours=>10));

   continue when p.situacao=2;

   update public.gs_guides set printed_at=v_ref+make_interval(days=>9+i,hours=>14),printed_by=v_admin where id=v_guide;
   insert into public.gs_events(actor,unit_id,guide_id,action,created_at)
   values(v_admin,v_unit,v_guide,'print_confirmed',v_ref+make_interval(days=>9+i,hours=>14));

   continue when p.situacao=3;

   update public.gs_guides set sent_at=v_ref+make_interval(days=>11+i,hours=>16),sent_by=v_admin where id=v_guide;
   insert into public.gs_events(actor,unit_id,guide_id,action,created_at)
   values(v_admin,v_unit,v_guide,'sent_confirmed',v_ref+make_interval(days=>11+i,hours=>16));
  end;
  v_guide:=null;
 end loop;

 raise notice 'GuiaSesab: dados de teste criados na unidade %.',v_unit;
end $$;
