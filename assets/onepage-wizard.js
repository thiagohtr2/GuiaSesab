// One-page stepper: presentation only. Existing calendar state and PDF generation remain untouched.
const data=document.querySelector('.generator-data');
const calendar=document.querySelector('#cal')?.closest('section');
const results=document.querySelector('#sec-res');
const columns=document.querySelector('.generator-columns');
if(data&&calendar&&results&&columns){
 document.body.classList.add('gs-wizard');
 const header=document.createElement('div');header.className='gs-wizard-header';
 header.innerHTML='<div class="gs-wizard-brand">GUIASESAB <span>· Guia de plantões</span></div><div class="gs-progress" aria-label="Progresso"><span>1 Dados</span><span>2 Plantões</span><span>3 Guia</span><span>4 Finalizar</span></div>';
 columns.before(header);
 const portal=document.querySelector('#portal-status');if(portal){portal.classList.add('gs-compact-status');header.append(portal);}
 const portalLink=document.createElement('a');portalLink.className='gs-header-account';portalLink.href='portal.html';portalLink.textContent='Minha conta ↗';header.querySelector('.gs-wizard-brand').append(portalLink);
 const footer=document.createElement('nav');footer.className='gs-wizard-footer';footer.setAttribute('aria-label','Navegação das etapas');
 const back=document.createElement('button');back.type='button';back.className='gs-back';back.textContent='‹ Voltar';
 const next=document.createElement('button');next.type='button';next.className='gs-next';next.textContent='Continuar ›';
 footer.append(back,next);columns.after(footer);
 const final=document.createElement('section');final.className='gs-final';final.innerHTML='<div class="sec-head"><h2>Como assinar</h2></div><div class="sec-body"><div class="gs-final-options"><button type="button" id="gs-sign-option">Assinar pelo gov.br <small>Entrego a guia e abro o assinador.</small></button><button type="button" id="gs-print-option">Imprimir e assinar à mão <small>Imprima o PDF e entregue à administração.</small></button></div><div id="gs-sign-steps" hidden></div><a class="gs-finish-link" href="portal.html?view=mine">Acompanhar minha guia →</a></div>';
 columns.append(final);
 final.querySelector('#gs-print-option').addEventListener('click',()=>{setStep(2);results.scrollIntoView({block:'nearest'});});
 /* Nenhum site consegue colocar um arquivo no campo de outro site — o
    navegador proíbe. O mais perto disso é entregar a guia no mesmo toque e
    só então abrir o assinador: ela passa a ser o arquivo mais recente, que
    o gov.br lista primeiro em "Escolher Arquivo". */
 const assinar=final.querySelector('#gs-sign-option'),passos=final.querySelector('#gs-sign-steps');
 assinar.addEventListener('click',async()=>{
  const guia=window.gsUltimaGuia;
  let entregue=false;
  if(guia){
   assinar.disabled=true;
   try{entregue=(await guia.entregar())!=='cancelado';}catch{}
   assinar.disabled=false;
  }
  passos.hidden=false;
  passos.innerHTML='';
  const titulo=document.createElement('p');
  titulo.className='gs-sign-file';
  titulo.textContent=guia&&entregue?'Guia entregue: '+guia.arquivo
   :guia?'Guia não foi salva. Toque de novo em "Assinar pelo gov.br" para salvá-la.'
   :'Gere a guia antes de assinar.';
  const lista=document.createElement('ol');
  lista.className='gs-sign-list';
  ['Abra o assinador e entre com sua conta gov.br.','Em "Escolher Arquivo", a guia é a primeira dos recentes.','Assine e volte aqui para anexar o arquivo assinado.']
   .forEach(t=>{const li=document.createElement('li');li.textContent=t;lista.append(li);});
  const link=document.createElement('a');
  link.className='gs-sign-open';link.href='https://assinador.iti.br/';link.target='_blank';link.rel='noopener';
  link.textContent='Abrir o assinador gov.br ↗';
  passos.append(titulo,lista,link);
  link.focus({preventScroll:true});
  passos.scrollIntoView({block:'nearest'});
 });
 let step=0;
 const steps=[data,calendar,results,final];
 function setStep(n){
  step=Math.max(0,Math.min(3,n));
  steps.forEach((el,i)=>{el.classList.toggle('gs-step-current',i===step);el.hidden=i!==step;if(el===results)el.style.display=i===step?'block':'none';});
  header.querySelectorAll('.gs-progress span').forEach((el,i)=>{el.classList.toggle('active',i===step);el.classList.toggle('done',i<step);});
  back.hidden=step===0;next.hidden=step>=2;next.textContent=step===0?'Selecionar plantões ›':'Gerar minha guia ›';
  document.querySelector('.bar')?.classList.remove('gs-bar-visible');
  window.scrollTo(0,0);
 }
 back.addEventListener('click',()=>setStep(step-1));
 next.addEventListener('click',()=>{
  if(step===0){setStep(1);return;}
  if(step===1)document.querySelector('#btn-gerar')?.click();
 });
 window.addEventListener('gs:generated',()=>setStep(2));
 const finish=document.createElement('button');finish.type='button';finish.className='gs-next gs-finish-button';finish.textContent='Escolher assinatura e entrega ›';results.append(finish);finish.addEventListener('click',()=>setStep(3));
 setStep(0);
}
