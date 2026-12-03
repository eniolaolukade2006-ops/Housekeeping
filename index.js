const TASKS=[
 {id:'office',label:'Office cleaning',fields:[{k:'area',t:'text',l:'Area cleaned'},{k:'time',t:'time',l:'Time completed'}]},
 {id:'toilet',label:'Toilet cleaning',fields:[{k:'time',t:'time',l:'Time cleaned'},{k:'cond',t:'select',l:'Condition',o:['Clean','Fair','Needs repair']}]},
 {id:'waste',label:'Waste disposal',fields:[{k:'removed',t:'select',l:'Was waste removed?',o:['Yes','Partly','No']}]},
 {id:'dust',label:'Dusting',fields:[{k:'areas',t:'text',l:'Offices, furniture and surfaces'}]},
 {id:'mop',label:'Mopping',fields:[{k:'areas',t:'text',l:'Floors and corridors'}]},
 {id:'stock',label:'Restocking',fields:[{k:'items',t:'text',l:'Soap, tissue and other supplies'}]}
];
const W=(id,label,l)=>({id,label,fields:[{k:'areas',t:'text',l}]});
const WEEKLY=[
 {id:'ac',label:'Air conditioner cleaning',fields:[{k:'areas',t:'text',l:'Offices or units cleaned'},{k:'part',t:'select',l:'Work done',o:['Filters and vents','Full wipe-down','Needs servicing']}]},
 W('sweep','Sweeping outside','Compound, entrance and walkways'),
 {id:'disp',label:'Water dispenser cleaning',fields:[{k:'areas',t:'text',l:'Dispensers cleaned'},{k:'cond',t:'select',l:'Condition',o:['Clean','Needs repair']}]},
 W('window','Window frames','Windows and frames cleaned'),
 W('glass','Glass doors and partitions','Doors and partitions cleaned'),
 W('fans','Ceiling fans and vents','Fans and vents cleaned'),
 W('curtain','Curtains and blinds','Rooms covered'),
 W('fridge','Fridge and kitchenette','Items cleaned'),
 W('bins','Washing waste bins','Bins washed'),
 W('stairs','Stairs and railings','Stairs and railings cleaned'),
 W('other','Other weekly job','What was done')
];
const MONTHLY=[
 W('carpet','Carpets, rugs and upholstery','Items deep cleaned'),
 W('floor','Floor scrubbing and polishing','Floors and corridors covered'),
 W('walls','Walls and ceilings','Areas dusted or wiped, cobwebs removed'),
 W('lights','Light fittings','Fittings cleaned'),
 W('toilet','Toilet deep clean and descaling','Toilets covered'),
 W('drains','Drains and gutters','Drains and gutters cleared'),
 W('pest','Pest control check','Findings'),
 W('stock','Supplies and equipment stock-take','Items running low'),
 W('other','Other monthly job','What was done')
];
const SETS={daily:TASKS,weekly:WEEKLY,monthly:MONTHLY};
// Supervisor contacts for alerts. WhatsApp: international format, e.g. '2349123456789'.
const NOTIFY={whatsapp:'2347052340663',email:'abimbola@pertinencegroup.com'};
function msgFor(r){
 const k=r.kind||'daily',L=SETS[k];
 const type={daily:'Daily log',weekly:'Weekly jobs',monthly:'Monthly deep cleaning'}[k];
 const when=k==='weekly'?'Week starting: '+r.date:k==='daily'?'Date: '+r.date+' ('+r.shift+' shift)':'Date: '+r.date;
 const jobs=L.filter(t=>r.tasks[t.id]).map(t=>{
  const d=r.tasks[t.id],parts=t.fields.map(f=>d[f.k]?f.l+': '+d[f.k]:'').filter(Boolean);
  return '- '+t.label+(parts.length?' ('+parts.join('; ')+')':'');
 });
 return (r.resub?'Corrected housekeeping record':'New housekeeping record')+' waiting for approval\nType: '+type+'\nStaff: '+r.staff+'\n'+when+'\n\nJobs done:\n'+(jobs.join('\n')||'- none')+(r.challenges?'\n\nChallenges: '+r.challenges:'');
}
function notifyHTML(r){
 const m=msgFor(r),n=NOTIFY.whatsapp.replace(/\D/g,'');
 return `<div class="notify"><div class="meta">Send a quick alert so your supervisor knows to check it.</div><div class="acts"><a class="btn" target="_blank" rel="noopener" href="https://wa.me/${n}?text=${encodeURIComponent(m)}">Send on WhatsApp</a><a class="btn alt" target="_blank" rel="noopener" href="mailto:${esc(NOTIFY.email)}?subject=${encodeURIComponent((r.resub?'Corrected housekeeping':'Housekeeping')+' record waiting for approval')}&amp;body=${encodeURIComponent(m)}">Send by email</a></div></div>`;
}
const KEY='housekeeping-log-v1';
let recs=[],role='staff',kind='daily',filter='pending',lastRec=null,editId=null,note={t:'',c:''};
const NAMEKEY='housekeeping-name-v1';
const getName=()=>{try{return localStorage.getItem(NAMEKEY)||''}catch(e){return ''}};
const saveName=n=>{try{localStorage.setItem(NAMEKEY,n)}catch(e){}};
try{recs=JSON.parse(localStorage.getItem(KEY))||[]}catch(e){recs=[]}
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(recs))}catch(e){}};
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today=()=>new Date().toLocaleDateString('en-CA');
const monday=()=>{const d=new Date();d.setDate(d.getDate()-((d.getDay()+6)%7));return d.toLocaleDateString('en-CA')};
const $=(s,r=document)=>r.querySelector(s);
const app=$('#app');

function fieldHTML(t,f,v){
 const n=t.id+'.'+f.k;
 const inp=f.t==='select'?`<select name="${n}"><option value="">Choose</option>${f.o.map(o=>`<option${o===v?' selected':''}>${o}</option>`).join('')}</select>`:`<input type="${f.t}" name="${n}"${v?` value="${esc(v)}"`:''}>`;
 return `<label class="f"><span>${f.l}</span>${inp}</label>`;
}
function staffView(){
 const er=editId?recs.find(x=>x.id===editId):null;
 if(er)kind=er.kind||'daily';
 const mine=recs.slice().reverse(),wk=kind==='weekly',mo=kind==='monthly';
 return `<div class="chips"><button type="button" data-kind="daily" aria-pressed="${!wk&&!mo}">Daily log</button><button type="button" data-kind="weekly" aria-pressed="${wk}">Weekly jobs</button><button type="button" data-kind="monthly" aria-pressed="${mo}">Monthly deep cleaning</button></div>
 <section class="panel"><h2>${er?'Correct and resubmit your record':wk?'Record this week’s jobs':mo?'Record this month’s deep cleaning':'Record today’s work'}</h2>
 ${er&&er.remarks?`<div class="note"><strong>Supervisor’s remarks:</strong> ${esc(er.remarks)}</div>`:''}
 <p class="sub">${wk?'Tick each weekly job you finished and add the details.':mo?'Tick each deep-cleaning job you finished and add the details.':'Tick each job you did and add the details.'} Your supervisor will check it.</p>
 <form id="f" novalidate>
  <div class="row">
   <label class="f"><span>Your name</span><input type="text" name="staff" autocomplete="name" value="${esc(er?er.staff:getName())}"></label>
   <label class="f"><span>${wk?'Week starting (Monday)':mo?'Date completed':'Date'}</span><input type="date" name="date" value="${er?esc(er.date):wk?monday():today()}"></label>
   ${wk||mo?'':`<label class="f"><span>Shift</span><select name="shift">${['Morning','Afternoon','Night'].map(o=>`<option${er&&er.shift===o?' selected':''}>${o}</option>`).join('')}</select></label>`}
  </div>
  ${SETS[kind].map(t=>{const d=er&&er.tasks[t.id];return `<div class="task${d?' on':''}" data-id="${t.id}"><label class="tick"><input type="checkbox" name="done-${t.id}"${d?' checked':''}><span>${t.label}</span></label><div class="fields"${d?'':' hidden'}>${t.fields.map(f=>fieldHTML(t,f,d?d[f.k]:'')).join('')}</div></div>`}).join('')}
  <label class="f" style="margin-top:14px"><span>${wk?'Challenges this week':mo?'Challenges this month':'Challenges during the shift'}</span><textarea name="challenges" placeholder="For example: no water in the second-floor toilet">${er?esc(er.challenges):''}</textarea></label>
  <div class="acts"><button class="btn" type="submit">${er?'Resubmit for approval':'Submit for approval'}</button>${er?'<button class="btn alt" type="button" data-cancel="1">Cancel</button>':''}</div>
  <p class="msg ${note.c}" role="status">${esc(note.t)}</p>
  ${note.c==='good'&&lastRec?notifyHTML(lastRec):''}
 </form></section>
 <section><h2 style="margin:22px 0 12px">Submitted records</h2>${mine.length?mine.map(r=>recHTML(r,false)).join(''):'<div class="panel empty">Nothing submitted yet. Your records appear here with their approval status.</div>'}</section>`;
}
function recHTML(r,sup){
 const done=SETS[r.kind||'daily'].filter(t=>r.tasks[t.id]);
 const line=t=>{const d=r.tasks[t.id];const parts=t.fields.map(f=>d[f.k]?`${f.l}: ${esc(d[f.k])}`:'').filter(Boolean);return `<dt>${t.label}</dt><dd>${parts.join('; ')||'Done'}</dd>`};
 return `<article class="panel rec" data-rid="${r.id}">
  <div class="top"><div><h3>${esc(r.staff)}</h3><div class="meta">${r.kind==='weekly'?'Weekly jobs · week of '+esc(r.date):r.kind==='monthly'?'Monthly deep cleaning · '+esc(r.date):esc(r.date)+' · '+esc(r.shift)+' shift'}</div></div><span class="badge b-${r.status}">${{pending:'Waiting for approval',approved:'Approved',returned:'Returned'}[r.status]}</span></div>
  <dl>${done.map(line).join('')||'<dt>Jobs</dt><dd>None ticked</dd>'}${r.challenges?`<dt>Challenges</dt><dd>${esc(r.challenges)}</dd>`:''}</dl>
  ${r.remarks?`<div class="note"><strong>Supervisor’s remarks:</strong> ${esc(r.remarks)}</div>`:''}
  ${r.earlier?`<div class="note"><strong>Earlier remarks:</strong> ${esc(r.earlier)}</div>`:''}
  ${!sup&&r.status==='returned'?`<div class="acts"><button class="btn" data-edit="${r.id}">Edit and resubmit</button></div>`:''}
  ${sup&&r.status==='pending'?`<label class="f"><span>Inspection remarks</span><textarea data-rem placeholder="Add remarks from your inspection"></textarea></label><div class="acts"><button class="btn" data-act="approved">Approve record</button><button class="btn alt" data-act="returned">Return for correction</button></div>`:''}
 </article>`;
}
function supView(){
 const cnt=s=>recs.filter(r=>r.status===s).length;
 const list=recs.filter(r=>r.status===filter).reverse();
 const chip=(s,l)=>`<button type="button" data-filter="${s}" aria-pressed="${filter===s}">${l} (${cnt(s)})</button>`;
 return `<section><h2 style="margin-bottom:4px">Records to check</h2><p class="sub">Review each record, add your inspection remarks, then approve it or send it back.</p>
 <div class="chips">${chip('pending','Waiting')}${chip('approved','Approved')}${chip('returned','Returned')}</div>
 ${list.length?list.map(r=>recHTML(r,true)).join(''):`<div class="panel empty">${filter==='pending'?'No records waiting. New submissions from staff show up here.':'No records in this list yet.'}</div>`}</section>`;
}
function render(){
 document.querySelectorAll('[data-role]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.role===role));
 app.innerHTML=role==='staff'?staffView():supView();
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.dataset.role){role=b.dataset.role;editId=null;note={t:'',c:''};render();}
 else if(b.dataset.kind){kind=b.dataset.kind;editId=null;note={t:'',c:''};render();}
 else if(b.dataset.edit){editId=b.dataset.edit;note={t:'',c:''};render();window.scrollTo(0,0);}
 else if(b.dataset.cancel){editId=null;note={t:'',c:''};render();}
 else if(b.dataset.filter){filter=b.dataset.filter;render();}
 else if(b.dataset.act){
  const card=b.closest('[data-rid]');const r=recs.find(x=>x.id===card.dataset.rid);
  r.status=b.dataset.act;r.remarks=$('[data-rem]',card).value.trim();save();render();
 }
});
document.addEventListener('input',e=>{
 if(e.target.name==='staff')saveName(e.target.value.trim());
});
document.addEventListener('change',e=>{
 if(e.target.type==='checkbox'&&e.target.name.startsWith('done-')){
  const task=e.target.closest('.task');task.classList.toggle('on',e.target.checked);
  $('.fields',task).hidden=!e.target.checked;
 }
});
// Show a form error without re-rendering, so nothing the staff member entered is lost
function showErr(form,text,focusName){
 note={t:'',c:''};
 const m=$('.msg',form);m.className='msg err';m.textContent=text;
 const n=$('.notify',form);if(n)n.remove();
 if(focusName){const el=form.elements[focusName];if(el)el.focus();}
}
document.addEventListener('submit',e=>{
 e.preventDefault();
 const fd=new FormData(e.target),tasks={};
 SETS[kind].forEach(t=>{if(fd.get('done-'+t.id)){tasks[t.id]={};t.fields.forEach(f=>tasks[t.id][f.k]=fd.get(t.id+'.'+f.k)||'')}});
 const staff=(fd.get('staff')||'').trim(),ch=(fd.get('challenges')||'').trim();
 if(!staff){showErr(e.target,'Enter your name before you submit.','staff');return;}
 if(!Object.keys(tasks).length&&!ch){showErr(e.target,'Tick at least one job or describe a challenge.');return;}
 saveName(staff);
 const er=editId?recs.find(x=>x.id===editId):null;
 const shift=fd.get('shift')||(kind==='weekly'?'Weekly':'Monthly');
 if(er){
  if(er.remarks)er.earlier=er.remarks;
  Object.assign(er,{staff,date:fd.get('date')||today(),shift,tasks,challenges:ch,status:'pending',remarks:'',resub:true});
  editId=null;lastRec=er;note={t:'Corrected record resubmitted. Now alert your supervisor so they can check it.',c:'good'};
 }else{
  recs.push({id:Date.now().toString(36),staff,date:fd.get('date')||today(),kind,shift,tasks,challenges:ch,status:'pending',remarks:''});
  lastRec=recs[recs.length-1];note={t:'Submitted. Now alert your supervisor so they can check it.',c:'good'};
 }
 save();render();
});
render();
