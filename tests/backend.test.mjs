import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';import {applySchema} from './schema.mjs';
test('PostgreSQL: lifecycle, role boundaries, unit isolation, immutable originals and stale batches', async()=>{
 const db=new PGlite();
 try {
 await applySchema(db);
 await db.exec(`create role gs_visitor; create role gs_restricted;grant usage on schema public to gs_restricted,gs_visitor;
 grant select on public.gs_memberships,public.gs_unit_invites,public.gs_units,public.gs_profiles,public.gs_requests,public.gs_months,public.gs_guides,public.gs_uploads,public.gs_batches,public.gs_events to gs_restricted;
 grant execute on all functions in schema public to gs_restricted;`);
 const ids=Array.from({length:5},(_,i)=>`00000000-0000-4000-8000-00000000000${i+1}`);
 for(const [i,id] of ids.entries())await db.query('insert into public.gs_accounts values($1,$2)',[id,`test${i}@example.invalid`]);
 const actor=async i=>{await db.exec('reset role');await db.query("select set_config('app.user_id',$1,false)",[ids[i]]);await db.exec('set role gs_restricted');};
 const call=async(sql,args=[])=>{const r=await db.query(sql,args);return Object.values(r.rows[0]||{})[0];};
 for(let i=0;i<5;i++){await actor(i);await call('select public.gs_save_profile($1,$2,$3,$4)',[`Médico de teste ${i+1}`,`${100+i}`,'','ANESTESIOLOGIA']);}
 await db.exec(`reset role;update public.gs_profiles set role='master' where id='${ids[0]}'`);
 await actor(0);const a=await call("select public.gs_create_unit('Unidade de teste A','Empresa A')"),b=await call("select public.gs_create_unit('Unidade de teste B','Empresa B')");
 for(const [i,unit] of [[1,a],[2,a],[3,b],[4,b]])await call('select public.gs_assign_unit($1,$2)',[ids[i],unit]);
 for(const [i,unit] of [[1,a],[4,b]])await call("select public.gs_set_member_role($1,$2,'admin')",[ids[i],unit]);
 await actor(2);
 await assert.rejects(call("select public.gs_set_role($1,'admin')",[ids[2]]),/Permissão/);
 await assert.rejects(db.exec("update public.gs_profiles set role='master'"),/permission denied/);
 // Quem é apenas médico não mexe na equipe de nenhuma unidade.
 await assert.rejects(call("select public.gs_assign_unit($1,$2)",[ids[2],b]),/administração da unidade/);
 await assert.rejects(call("select public.gs_set_member_role($1,$2,'admin')",[ids[2],a]),/Permissão/);
 await assert.rejects(call('select public.gs_invite_code($1)',[a]),/administração/);
 await assert.rejects(call("select public.gs_register_generation($1,'2026-11-01',2,3)",[b]),/vinculada/);
 const guide=await call("select public.gs_register_generation($1,'2026-11-01',2,3)",[a]);
 const reserve=async()=>call("select public.gs_reserve_upload($1,$2,3,'original.pdf',1024)",[guide,'a'.repeat(64)]);
 let u=await reserve();
 await assert.rejects(call('select public.gs_finalize_upload($1)',[u.id]),/incompleto/);
 await db.exec('reset role');await db.query('update public.gs_uploads set stored_at=now() where id=$1',[u.id]);await actor(2);
 await call('select public.gs_finalize_upload($1)',[u.id]);
 await assert.rejects(db.query('update public.gs_uploads set stored_at=now()'),/permission denied/);
 assert.equal((await db.query('select * from public.gs_uploads')).rows.length,1);
 await assert.rejects(db.query('delete from public.gs_uploads returning *'),/permission denied/);
 await actor(3);assert.equal((await db.query('select * from public.gs_uploads')).rows.length,0);assert.equal((await db.query('select * from public.gs_uploads')).rows.length,0);
 {// Uma linha por vínculo, e só das unidades de que o ator participa.
  const outra=(await db.query("select * from public.gs_dashboard('2026-11-01')")).rows;
  assert.ok(outra.every(r=>r.unit_id===b),'médico da unidade B só vê a unidade B');
  assert.ok(!outra.some(r=>r.current_upload_id===u.id),'o anexo da unidade A não aparece para quem não é de lá');
  await actor(2);
  const board=(await db.query("select * from public.gs_dashboard('2026-11-01')")).rows;
  assert.ok(board.every(r=>r.unit_id===a),'médico da unidade A só vê a unidade A');
  const signed=board.find(r=>r.current_upload_id===u.id);assert.equal(signed.guide_pages,2);assert.equal(signed.total_pages,3);assert.equal(typeof signed.crm,'string');assert.ok(signed.member_since,'dashboard exposes registration date to skip months before it');
  const fallback=board.find(r=>!r.deadline_custom);if(fallback)assert.equal(new Date(fallback.deadline).toISOString().slice(0,10),'2026-11-30','default deadline is the last day of the reference month');
  await actor(3);}
 await assert.rejects(call('select public.gs_finalize_upload($1)',[u.id]),/indisponível/);
 await actor(4);assert.equal((await db.query('select * from public.gs_guides')).rows.length,0);assert.equal((await db.query('select * from public.gs_uploads')).rows.length,0);
 await assert.rejects(call("select public.gs_set_deadline($1,'2026-11-01','2026-12-03')",[a]),/administração/);
 await actor(1);await call("select public.gs_set_deadline($1,'2026-11-01','2026-12-03')",[a]);
 assert.equal((await db.query('select * from public.gs_uploads')).rows.length,1);
 const batch=await call("select public.gs_create_batch($1,'2026-11-01',$2::uuid[])",[a,[u.id]]);
 await call('select public.gs_confirm_print($1)',[batch]);
 await call('select public.gs_mark_sent($1,$2)',[guide,u.id]);
 await actor(2);await assert.rejects(call("select public.gs_register_generation($1,'2026-11-01',2,3)",[a]),/já enviada/);
 await assert.rejects(reserve(),/já enviada/);
 await actor(1);await call('select public.gs_reopen($1)',[guide]);
 const stale=await call("select public.gs_create_batch($1,'2026-11-01',$2::uuid[])",[a,[u.id]]);
 await actor(2);u=await reserve();await db.exec('reset role');await db.query('update public.gs_uploads set stored_at=now() where id=$1',[u.id]);await actor(2);await call('select public.gs_finalize_upload($1)',[u.id]);
 assert.equal((await db.query('select * from public.gs_uploads')).rows.length,2,'all originals preserved');
 await actor(1);await assert.rejects(call('select public.gs_confirm_print($1)',[stale]),/substituída/);
 await assert.rejects(call('select public.gs_mark_sent($1,$2)',[guide,u.id]),/impressão/);
 const final=await call("select public.gs_create_batch($1,'2026-11-01',$2::uuid[])",[a,[u.id]]);await call('select public.gs_confirm_print($1)',[final]);await call('select public.gs_mark_sent($1,$2)',[guide,u.id]);
 const g=(await db.query('select * from public.gs_guides where id=$1',[guide])).rows[0];assert.ok(g.generated_at&&g.uploaded_at&&g.printed_at&&g.sent_at);
 await actor(3);await call('select public.gs_request_unit($1)',[a]);const r=(await db.query("select * from public.gs_requests where status='pending'")).rows[0];
 // O admin da unidade aprova sozinho: o vínculo soma, não substitui o anterior.
 await actor(1);await call('select public.gs_decide_request($1,true)',[r.id]);
 await db.exec('reset role');
 const vinculos=(await db.query('select unit_id from public.gs_memberships where user_id=$1 order by created_at',[ids[3]])).rows.map(v=>v.unit_id);
 assert.deepEqual(vinculos.slice().sort(),[a,b].sort(),'a pessoa fica nas duas unidades');
 await actor(1);

 // Convite: o link entra direto, sem aprovação, e trocar o link invalida o anterior.
 const convite=await call('select public.gs_invite_code($1)',[a]);
 assert.match(convite,/^[a-f0-9]{32}$/);
 await actor(2);
 await assert.rejects(call('select public.gs_join_by_invite($1)',['0'.repeat(32)]),/Convite inválido/);
 await actor(4);await call('select public.gs_join_by_invite($1)',[convite]);
 await db.exec('reset role');
 assert.equal((await db.query('select count(*) as n from public.gs_memberships where user_id=$1 and unit_id=$2',[ids[4],a])).rows[0].n,1);
 await actor(1);const novo=await call('select public.gs_reset_invite($1)',[a]);
 assert.notEqual(novo,convite);
 await actor(3);await assert.rejects(call('select public.gs_join_by_invite($1)',[convite]),/Convite inválido/);

 // Quem cria a unidade fica como seu administrador, e ela nunca fica sem um.
 await actor(1);
 const c=await call("select public.gs_create_unit('Unidade de teste C','Empresa C')");
 assert.equal((await db.query("select role from public.gs_memberships where user_id=$1 and unit_id=$2",[ids[1],c])).rows[0].role,'admin');
 await assert.rejects(call("select public.gs_set_member_role($1,$2,'medico')",[ids[1],c]),/pelo menos um administrador/);
 await assert.rejects(call('select public.gs_remove_member($1,$2)',[ids[1],c]),/não pode se remover/);
 await call('select public.gs_remove_member($1,$2)',[ids[4],a]);
 await db.exec('reset role');
 assert.equal((await db.query('select count(*) as n from public.gs_memberships where user_id=$1 and unit_id=$2',[ids[4],a])).rows[0].n,0);
 await actor(1);
 assert.equal((await db.query('select * from public.gs_events')).rows.length>10,true);
 await db.exec("reset role;set role gs_visitor;");await assert.rejects(call("select public.gs_dashboard('2026-11-01')"),/permission denied/);
 } finally {await db.close();}
});
