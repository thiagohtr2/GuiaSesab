import test from 'node:test';import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';import {applySchema} from './schema.mjs';
import {createHandler} from '../server/portal-service.mjs';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');

test('Convite: link entra direto na unidade, a pessoa participa de várias e o link antigo morre',async()=>{
 const db=new PGlite();
 try{
  await applySchema(db);
  let active=null;
  const identities=Array.from({length:3},(_,i)=>({id:uid(i+1),email:`m${i}@example.invalid`}));
  const transaction=async(user,task)=>{
   await db.exec('begin');try{
    await db.query("select set_config('app.user_id',$1,true),set_config('app.bootstrap_master_id',$2,true)",[user.id,'']);
    await db.query('insert into public.gs_accounts(id,email) values($1,$2) on conflict(id) do update set email=excluded.email',[user.id,user.email]);
    const result=await task(db);await db.exec('commit');return result;
   }catch(e){await db.exec('rollback');throw e;}
  };
  const lookupInvite=async code=>(await db.query('select unit_id,unit_name from public.gs_unit_of_invite($1)',[code])).rows[0]||null;
  const identity={getUser:async()=>active,verifyRequestOrigin(){},signup:async()=>identities[0],login:async()=>identities[0],
   logout:async()=>{},requestPasswordRecovery:async()=>{},confirmEmail:async()=>identities[0],recoverPassword:async()=>identities[0],updateUser:async()=>active};
  const handler=createHandler({identity,transaction,lookupInvite,getStore:()=>{throw Error('sem storage');}});
  const req=(path,body)=>handler(new Request('https://site.example/api/'+path,
   body===undefined?{headers:{origin:'https://site.example'}}
   :{method:'POST',headers:{origin:'https://site.example','content-type':'application/json'},body:JSON.stringify(body)}));
  const rpc=async(name,body,status=200)=>{const r=await req('rpc/'+name,body);const payload=await r.json();assert.equal(r.status,status,JSON.stringify(payload));return payload;};
  const entrar=async i=>{active=identities[i];await req('auth/me');};

  // Admin cria duas unidades; criar já vincula como administrador.
  await entrar(0);
  await rpc('gs_save_profile',{p_name:'Coordenadora',p_crm:'1',p_rqe:'',p_specialty:'ANESTESIOLOGIA',p_cpf:''});
  const a=await rpc('gs_create_unit',{p_name:'Hospital A',p_company:'Empresa A'});
  const b=await rpc('gs_create_unit',{p_name:'Hospital B',p_company:'Empresa B'});
  const conviteA=await rpc('gs_invite_code',{p_unit:a}),conviteB=await rpc('gs_invite_code',{p_unit:b});
  assert.match(conviteA,/^[a-f0-9]{32}$/);assert.notEqual(conviteA,conviteB);

  // A tela de cadastro mostra a unidade do convite sem conta nenhuma.
  active=null;
  const previa=await (await req('auth/invite?code='+conviteA)).json();
  assert.equal(previa.unit.unit_name,'Hospital A');
  assert.equal((await (await req('auth/invite?code='+'f'.repeat(32))).json()).unit,null);
  assert.equal((await req('auth/invite?code=nao-e-codigo')).status,400);

  // Médico entra pelos dois links: os vínculos somam, não se substituem.
  await entrar(1);
  await rpc('gs_save_profile',{p_name:'Plantonista',p_crm:'2',p_rqe:'',p_specialty:'ANESTESIOLOGIA',p_cpf:''});
  await rpc('gs_join_by_invite',{p_code:conviteA});
  await rpc('gs_join_by_invite',{p_code:conviteB});
  await rpc('gs_join_by_invite',{p_code:conviteA});// repetir não duplica
  const minhas=await (await req('data/gs_memberships?select=*')).json();
  assert.equal(minhas.length,2);
  assert.deepEqual(minhas.map(m=>m.unit_id).sort(),[a,b].sort());
  assert.ok(minhas.every(m=>m.role==='medico'),'quem entra pelo convite entra como médico');

  // Com dois vínculos, as duas unidades aparecem no painel do mês.
  const painel=await rpc('gs_dashboard',{p_reference:'2026-12-01'});
  assert.deepEqual([...new Set(painel.map(r=>r.unit_id))].sort(),[a,b].sort());

  // E pode gerar guia em qualquer uma delas.
  await rpc('gs_register_generation',{p_unit:a,p_reference:'2026-12-01',p_guide_pages:1,p_total_pages:2});
  await rpc('gs_register_generation',{p_unit:b,p_reference:'2026-12-01',p_guide_pages:1,p_total_pages:2});

  // A via gerada fica guardada sem contar como anexo assinado.
  const guia=await rpc('gs_register_generation',{p_unit:a,p_reference:'2026-12-01',p_guide_pages:1,p_total_pages:2},200);
  await rpc('gs_reserve_upload',{p_guide:guia,p_sha256:'b'.repeat(64),p_total_pages:9,p_original_name:'x.pdf',p_byte_size:1000,p_kind:'gerada'},400);
  const via=await rpc('gs_reserve_upload',{p_guide:guia,p_sha256:'b'.repeat(64),p_total_pages:2,p_original_name:'12-2026_Guia.pdf',p_byte_size:1000,p_kind:'gerada'});
  assert.equal(via.kind,'gerada');
  await rpc('gs_reserve_upload',{p_guide:guia,p_sha256:'c'.repeat(64),p_total_pages:2,p_original_name:'x.pdf',p_byte_size:1000,p_kind:'rascunho'},400);

  // Quem não administra não vê nem troca o convite.
  await rpc('gs_invite_code',{p_unit:a},400);
  await rpc('gs_reset_invite',{p_unit:a},400);
  assert.equal((await req('data/gs_unit_invites?select=*')).status,404,'o código do convite não é uma tabela legível pelo navegador');

  // Trocar o link invalida o anterior; quem já entrou continua dentro.
  await entrar(0);
  const novo=await rpc('gs_reset_invite',{p_unit:a});
  assert.notEqual(novo,conviteA);
  await entrar(2);
  await rpc('gs_save_profile',{p_name:'Recem Chegado',p_crm:'3',p_rqe:'',p_specialty:'ANESTESIOLOGIA',p_cpf:''});
  await rpc('gs_join_by_invite',{p_code:conviteA},400);
  await rpc('gs_join_by_invite',{p_code:novo});
  await entrar(1);
  assert.equal((await (await req('data/gs_memberships?select=*')).json()).length,2,'quem entrou antes não é expulso');

  // O admin vê a equipe inteira da sua unidade; o médico, só o próprio vínculo.
  await entrar(0);
  const equipe=await (await req('data/gs_memberships?unit_id=eq.'+a+'&select=*')).json();
  assert.equal(equipe.length,3);
 }finally{await db.close();}
});
