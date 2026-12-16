import './onepage-wizard.js';
import './accessible-calendar.js';
import * as api from './api.js';
const status=document.querySelector('#portal-status');
let profile=null,unit=null,unidades=[];
function message(text,warning=false){status.replaceChildren();status.classList.toggle('warning',warning);const span=document.createElement('span');span.textContent=text+' ';const a=document.createElement('a');a.href='portal.html?view=mine';a.textContent='Acessar meu acompanhamento →';status.append(span,a);status.hidden=false;}
async function context(){
 if(!api.getSession())return;
 const user=await api.currentUser();profile=(await api.list('gs_profiles','id=eq.'+user.id+'&select=*'))[0];
 if(!profile){unidades=[];unit=null;return;}
 // Vínculo múltiplo: a guia é sempre de uma unidade, escolhida aqui.
 const vinculos=await api.list('gs_memberships','user_id=eq.'+user.id+'&select=*');
 const todas=vinculos.length?await api.list('gs_units','select=*&order=name.asc'):[];
 unidades=vinculos.map(v=>todas.find(u=>u.id===v.unit_id)).filter(Boolean);
 unit=unidades.find(u=>u.id===unit?.id)||unidades.find(u=>u.id===localStorage.getItem('gs:unidade'))||unidades[0]||null;
}
/* Com uma unidade só, o campo segue um texto travado; com várias, vira lista,
   e trocar a lista reescreve unidade e empresa na guia. */
function montarUnidades(){
 const pick=document.querySelector('#f-unidade-pick'),campo=document.querySelector('#f-unidade');
 if(unidades.length<2){pick.hidden=true;campo.hidden=false;return;}
 pick.hidden=false;campo.hidden=true;
 pick.innerHTML=unidades.map(u=>`<option value="${u.id}">${u.name.replace(/[<>&]/g,'')}</option>`).join('');
 pick.value=unit?.id||'';
 pick.onchange=()=>{
  unit=unidades.find(u=>u.id===pick.value)||null;
  try{localStorage.setItem('gs:unidade',pick.value);}catch{}
  preencher();
  message('Esta guia será registrada em '+(unit?.name||'—')+'.');
 };
}
function preencher(){
 const data={'#f-nome':profile?.name,'#f-crm':profile?.crm,'#f-rqe':profile?.rqe,'#f-esp':profile?.specialty,'#f-unidade':unit?.name,'#f-empresa':unit?.company};
 Object.entries(data).forEach(([selector,value])=>{
  if(!value)return;
  const el=document.querySelector(selector);if(!el)return;
  el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));
 });
}
/* Gerar guia agora exige conta: os dados do carimbo vêm do cadastro e a geração
   fica registrada no portal. Quem não está logado vê só a trava. */
function liberar(){document.body.classList.add('ready');document.querySelector('#gate').hidden=true;}
function travar({titulo,texto,acao,href,alternativa,alternativaHref}){
 const gate=document.querySelector('#gate');
 document.querySelector('#gate-title').textContent=titulo;
 document.querySelector('#gate-copy').textContent=texto;
 const principal=document.querySelector('#gate-primary');principal.textContent=acao;principal.href=href;
 const secundaria=document.querySelector('#gate-secondary');
 secundaria.hidden=!alternativa;
 if(alternativa){secundaria.textContent=alternativa;secundaria.href=alternativaHref;}
 gate.hidden=false;
}
async function init(){
 if(!api.getSession()){
  try{await api.currentUser();}catch{}
 }
 if(!api.getSession()){
  travar({titulo:'Entre para gerar sua guia',texto:'Nome, CPF, CREMEB e especialidade vêm do seu cadastro e já saem preenchidos na guia.',
   acao:'Criar minha conta',href:'portal.html?cadastro=1',alternativa:'Já tenho conta · Entrar',alternativaHref:'portal.html'});
  return;
 }
 try{
  await context();
  if(!profile){
   travar({titulo:'Complete seu cadastro',texto:'Falta o nome completo, o CPF e o CREMEB. Eles são impressos na guia.',
    acao:'Completar cadastro',href:'portal.html?view=account'});
   return;
  }
  liberar();
  preencher();montarUnidades();
  if(unit)document.querySelector('#f-unidade').readOnly=true;
  if(!unit){message('Seus dados foram preenchidos. Entre em uma unidade pelo link de convite da sua equipe para registrar o acompanhamento.',true);return;}
  message('Conectado como '+profile.name+'. Esta guia será registrada em '+unit.name+(unidades.length>1?' (você participa de '+unidades.length+' unidades).':'.'));
 }catch(e){
  // Sem conseguir confirmar a conta, não liberamos o gerador às cegas.
  travar({titulo:'Não foi possível confirmar sua conta',texto:e.message,acao:'Tentar pelo portal',href:'portal.html'});
 }
}
window.gsBeforeGenerate=async()=>{
 if(!profile){message('Entre na sua conta para gerar a guia.',true);return false;}
 if(!unit)return true;
 try{
  const reference=document.querySelector('#f-ano').value+'-'+String(Number(document.querySelector('#f-mes').value)+1).padStart(2,'0')+'-01';
  const guides=await api.list('gs_guides',`user_id=eq.${profile.id}&unit_id=eq.${unit.id}&reference=eq.${reference}&select=*`);
  if(guides[0]?.sent_at){message('Esta guia já foi enviada. Peça a reabertura à administração antes de gerar uma correção.',true);return false;}
  return !guides[0]?.current_upload_id||window.confirm('Esta referência já tem um anexo assinado. Gerar uma nova guia reinicia as etapas de anexo, impressão e envio. O original anterior será preservado. Continuar?');
 }catch(e){message('A guia poderá ser baixada, mas não foi possível verificar o acompanhamento: '+e.message,true);return true;}
};
/* Terceiro destino da guia, ao lado de salvar e baixar: guardá-la no portal.
   É a via ainda sem assinatura — serve para a equipe ver quem já fez a sua e
   para a administração imprimi-la para assinatura. */
let guiaRegistrada=null;
async function enviarAoPortal(botao){
 const guia=window.gsUltimaGuia;
 if(!guia?.bytes)throw new Error('Gere a guia antes de enviá-la.');
 if(!profile||!unit)throw new Error('Entre em uma unidade para enviar a guia ao portal.');
 if(!guiaRegistrada)throw new Error('A guia ainda não foi registrada no portal. Gere-a novamente.');
 const rotulo=botao.textContent;botao.disabled=true;botao.textContent='Enviando…';
 try{
  const bytes=guia.bytes;
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const hash=[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
  const upload=await api.rpc('gs_reserve_upload',{p_guide:guiaRegistrada,p_sha256:hash,p_total_pages:guia.paginas,
   p_original_name:guia.arquivo.slice(0,180),p_byte_size:bytes.byteLength,p_kind:'gerada'});
  await api.uploadFile(upload.path,new Blob([bytes],{type:'application/pdf'}));
  await api.rpc('gs_finalize_upload',{p_upload:upload.id});
  botao.textContent='Enviada ✓';
  message('Guia enviada ao portal. Abrindo o acompanhamento…');
  setTimeout(()=>{location.href='portal.html?view=dashboard';},900);
 }catch(e){
  botao.disabled=false;botao.textContent=rotulo;
  throw e;
 }
}
function botaoEnviar(){
 const acoes=document.querySelector('#res-body .row');
 if(!acoes||acoes.querySelector('#gs-send-portal'))return;
 // Enviar ao portal passa a ser a ação principal; salvar e baixar continuam
 // ali para quem quiser o arquivo no próprio aparelho.
 acoes.querySelector('.primary')?.classList.remove('primary');
 const botao=document.createElement('button');
 botao.id='gs-send-portal';botao.type='button';botao.className='primary';
 botao.textContent='Enviar ao portal';
 botao.addEventListener('click',()=>enviarAoPortal(botao).catch(e=>message(e.message,true)));
 acoes.append(botao);
 const nota=document.createElement('p');
 nota.className='gs-send-note';
 nota.textContent='Enviar ao portal: a guia fica no sistema para a equipe ver e a administração imprimir. Falta só a assinatura.';
 acoes.after(nota);
}
window.addEventListener('gs:generated',async e=>{
 const snapshot=e.detail;
 guiaRegistrada=null;
 if(!api.getSession()){message('PDF gerado. Entre no portal antes de gerar a guia para registrar seu acompanhamento.');return;}
 try{
  await context();
  if(!profile||!unit)throw new Error('Complete seu cadastro e vínculo com uma unidade.');
  if(snapshot.name.trim().toLocaleUpperCase('pt-BR')!==profile.name.trim().toLocaleUpperCase('pt-BR')||snapshot.unit!==unit.name)throw new Error('Os dados da guia diferem da conta conectada. Confira o nome e a unidade antes de registrar.');
  guiaRegistrada=await api.rpc('gs_register_generation',{p_unit:unit.id,p_reference:snapshot.reference,p_guide_pages:snapshot.guidePages,p_total_pages:snapshot.totalPages});
  botaoEnviar();
  message('Guia registrada no portal. Envie-a ao portal ou assine pelo gov.br e anexe o arquivo assinado.');
 }catch(e){message('O PDF foi gerado, mas o acompanhamento não foi registrado: '+e.message,true);}
});
init();
