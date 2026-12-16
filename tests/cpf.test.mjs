import test from 'node:test';import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';import {applySchema} from './schema.mjs';
import {createHandler,cpfValido,cpfDigits} from '../server/portal-service.mjs';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
// CPFs de teste com verificadores corretos; nenhum pertence a pessoa real conhecida.
const CPF_A='39053344705',CPF_B='11144477735',CPF_LIVRE='52842173813';

test('CPF: verificadores, login por e-mail ou CPF e proteção contra enumeração',async()=>{
 assert.ok(cpfValido(CPF_A)&&cpfValido('390.533.447-05'),'aceita formatado e sem máscara');
 assert.ok(!cpfValido('12345678900')&&!cpfValido('11111111111')&&!cpfValido('3905334470'),'rejeita dígito errado, repetido e incompleto');
 assert.equal(cpfDigits('390.533.447-05'),CPF_A);

 const db=new PGlite();
 try{
  await applySchema(db);
  let active=null;const tentativas=[];
  const identities=[{id:uid(1),email:'a@example.invalid'},{id:uid(2),email:'b@example.invalid'}];
  const transaction=async(user,task)=>{
   await db.exec('begin');try{
    await db.query("select set_config('app.user_id',$1,true),set_config('app.bootstrap_master_id',$2,true)",[user.id,'']);
    await db.query('insert into public.gs_accounts(id,email) values($1,$2) on conflict(id) do update set email=excluded.email',[user.id,user.email]);
    const result=await task(db);await db.exec('commit');return result;
   }catch(e){await db.exec('rollback');throw e;}
  };
  const lookupCpf=async digits=>(await db.query('select public.gs_email_for_cpf($1) as email',[digits])).rows[0]?.email||'';
  const identity={
   getUser:async()=>active,
   verifyRequestOrigin(){},
   login:async(email,password)=>{tentativas.push(email);const found=identities.find(i=>i.email===email);if(!found||password!=='senha-correta'){const e=new Error('Credenciais inválidas.');e.status=401;throw e;}active=found;return found;},
   signup:async()=>identities[1],logout:async()=>{active=null;},requestPasswordRecovery:async()=>{},
   confirmEmail:async()=>identities[0],recoverPassword:async()=>identities[0],updateUser:async()=>active
  };
  const handler=createHandler({identity,transaction,lookupCpf,getStore:()=>{throw Error('sem storage');}});
  const call=(path,body)=>handler(new Request('https://site.example/api/'+path,{method:'POST',headers:{origin:'https://site.example','content-type':'application/json'},body:JSON.stringify(body)}));
  const rpc=async(name,body)=>{const r=await call('rpc/'+name,body);return{status:r.status,payload:await r.json()};};

  active=identities[0];await handler(new Request('https://site.example/api/auth/me',{headers:{origin:'https://site.example'}}));
  assert.equal((await rpc('gs_save_profile',{p_name:'Médica Teste',p_crm:'1',p_rqe:'',p_specialty:'ANESTESIOLOGIA',p_cpf:'390.533.447-05'})).status,200);
  assert.equal((await db.query('select cpf from public.gs_profiles where id=$1',[uid(1)])).rows[0].cpf,CPF_A,'guarda só os dígitos');
  assert.equal((await rpc('gs_save_profile',{p_name:'Médica Teste',p_crm:'1',p_rqe:'',p_specialty:'ANESTESIOLOGIA',p_cpf:'123.456.789-00'})).status,400,'CPF inválido é recusado');
  assert.equal((await rpc('gs_save_profile',{p_name:'Médica Teste',p_crm:'9',p_rqe:'',p_specialty:'ANESTESIOLOGIA'})).status,200,'perfil antigo salva sem CPF');
  assert.equal((await db.query('select cpf from public.gs_profiles where id=$1',[uid(1)])).rows[0].cpf,CPF_A,'salvar sem CPF não apaga o que já havia');

  // Dois perfis não podem compartilhar o mesmo CPF.
  active=identities[1];await handler(new Request('https://site.example/api/auth/me',{headers:{origin:'https://site.example'}}));
  assert.equal((await rpc('gs_save_profile',{p_name:'Outro Médico',p_crm:'2',p_rqe:'',p_specialty:'ANESTESIOLOGIA',p_cpf:CPF_A})).status,400,'CPF duplicado é recusado');
  assert.equal((await rpc('gs_save_profile',{p_name:'Outro Médico',p_crm:'2',p_rqe:'',p_specialty:'ANESTESIOLOGIA',p_cpf:CPF_B})).status,200);
  assert.equal(await lookupCpf(CPF_A),'a@example.invalid','CPF resolve o e-mail da conta');
  assert.equal(await lookupCpf(CPF_LIVRE),'','CPF sem conta não resolve nada');

  // Login: e-mail, CPF com e sem máscara, e as mensagens genéricas.
  active=null;
  assert.equal((await call('auth/login',{email:'a@example.invalid',password:'senha-correta'})).status,200);
  active=null;
  assert.equal((await call('auth/login',{email:CPF_A,password:'senha-correta'})).status,200,'login por CPF');
  active=null;
  assert.equal((await call('auth/login',{email:'390.533.447-05',password:'senha-correta'})).status,200,'login por CPF formatado');
  assert.ok(tentativas.every(e=>e.includes('@')),'o CPF vira e-mail antes de autenticar');

  active=null;
  const semConta=await call('auth/login',{email:CPF_LIVRE,password:'senha-correta'});
  const senhaErrada=await call('auth/login',{email:CPF_A,password:'senha-errada'});
  assert.equal(semConta.status,401);assert.equal(senhaErrada.status,401);
  assert.equal((await semConta.json()).message,(await senhaErrada.json()).message,'CPF inexistente e senha errada respondem igual');

  const malformado=await call('auth/login',{email:'12345678900',password:'senha-correta'});
  assert.equal(malformado.status,400,'número que não é CPF nem e-mail para antes da consulta');

  // Cadastro exige CPF válido e inédito.
  assert.equal((await call('auth/signup',{email:'c@example.invalid',password:'senha-longa-1',name:'Nova Médica',crm:'3',rqe:'',specialty:'ANESTESIOLOGIA',cpf:''})).status,400);
  assert.equal((await call('auth/signup',{email:'c@example.invalid',password:'senha-longa-1',name:'Nova Médica',crm:'3',rqe:'',specialty:'ANESTESIOLOGIA',cpf:'123.456.789-00'})).status,400);
  assert.equal((await call('auth/signup',{email:'c@example.invalid',password:'senha-longa-1',name:'Nova Médica',crm:'3',rqe:'',specialty:'ANESTESIOLOGIA',cpf:CPF_A})).status,409,'CPF já cadastrado');
  assert.equal((await call('auth/signup',{email:'c@example.invalid',password:'senha-longa-1',name:'Nova Médica',crm:'3',rqe:'',specialty:'ANESTESIOLOGIA',cpf:CPF_LIVRE})).status,200);
 }finally{await db.close();}
});
