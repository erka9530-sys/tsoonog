(()=>{
const {url:URL_,key:KEY}=window.TSOONOG;
const get=k=>{try{return JSON.parse(localStorage.getItem(k))}catch(e){return null}},put=(k,v)=>{v===null?localStorage.removeItem(k):localStorage.setItem(k,JSON.stringify(v))};
let auth=get('tsoonog-auth'),team=get('tsoonog-team'),busy=false,again=false,timer,status='';
const box=$('t6');

async function call(path,body,opt={}){
  const h={apikey:KEY,'Content-Type':'application/json',...opt.headers};
  if(!opt.anon){await fresh();h.Authorization='Bearer '+auth.access_token}
  const r=await fetch(URL_+path,{method:opt.method||(body?'POST':'GET'),headers:h,body:body&&JSON.stringify(body),cache:'no-store'});
  const t=await r.text();let j=null;try{j=t?JSON.parse(t):null}catch(e){}
  if(!r.ok){const e=new Error((j&&(j.error_code||j.msg||j.message||j.error_description))||r.status);e.status=r.status;throw e}
  return j}
function session(j,phone){auth={access_token:j.access_token,refresh_token:j.refresh_token,exp:Date.now()+j.expires_in*1000,uid:j.user.id,phone};put('tsoonog-auth',auth)}
let renewing=null;
async function fresh(){if(!auth)throw new Error('logged_out');if(Date.now()<auth.exp-60000)return;
  renewing=renewing||call('/auth/v1/token?grant_type=refresh_token',{refresh_token:auth.refresh_token},{anon:true})
   .then(j=>session(j,auth.phone)).catch(e=>{if(e.status===400||e.status===401){logout()}throw e}).finally(()=>renewing=null);
  await renewing}
function logout(){auth=team=null;put('tsoonog-auth',null);put('tsoonog-team',null);status='';render()}

const MSG={invalid_credentials:'Дугаар эсвэл нууц үг буруу байна',user_already_exists:'Энэ дугаар бүртгэлтэй байна. "Нэвтрэх" дарна уу',weak_password:'Нууц үг хэт энгийн байна',no_code:'Ийм кодтой баг алга',in_team:'Та аль хэдийн багт байна',owner:'Баг үүсгэсэн хүн гарах боломжгүй'};
const why=e=>e instanceof TypeError?'Интернэт холболтоо шалгана уу':MSG[e.message]||'Алдаа: '+e.message;

/* ---------- синк ---------- */
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const canon=v=>JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(n=>[n,x[n]])):x);
function localMap(){
  let added=false;const m={};
  db.holes.forEach(h=>m['h:'+h.key+'|'+h.no]=h);
  [['s',db.stops],['v',db.srv],['b',db.bits]].forEach(([p,l])=>l.forEach(x=>{if(x.id==null){x.id=uid();added=true}m[p+':'+x.id]=x}));
  Object.entries(db.info).forEach(([k,i])=>Object.entries(i).forEach(([f,v])=>{if(v!=='')m['i:'+f+':'+k]={v}}));
  if(added)rawKeep();
  return m}
function apply(id,data){
  const p=id[0],rest=id.slice(2);
  if(p==='i'){const n=rest.indexOf(':'),f=rest.slice(0,n),k=rest.slice(n+1);if(data)(db.info[k]=db.info[k]||{})[f]=data.v;else if(db.info[k])delete db.info[k][f];return}
  const list=p==='h'?db.holes:p==='s'?db.stops:p==='v'?db.srv:db.bits;
  const i=list.findIndex(x=>(p==='h'?x.key+'|'+x.no:String(x.id))===rest);
  if(!data){if(i>=0)list.splice(i,1)}else if(i>=0)list[i]=data;else list.push(data)}
async function pull(tid,since){
  const out=[];for(let off=0;;off+=1000){
    const q='/rest/v1/records?select=id,data,deleted,updated_at&team_id=eq.'+tid+(since?'&updated_at=gte.'+encodeURIComponent(since):'')+'&order=updated_at,id&limit=1000&offset='+off;
    const r=await call(q);out.push(...r);if(r.length<1000)return out}}
function take(st,rows){
  let changed=false;const m=localMap();
  for(const r of rows){const remote=r.deleted?undefined:canon(r.data),mine=m[r.id]?canon(m[r.id]):undefined,base=st.base[r.id];
    if(!st.since||Date.parse(r.updated_at)>Date.parse(st.since))st.since=r.updated_at;
    if(!st.init&&mine!==base)continue;
    if(mine!==remote){apply(r.id,r.deleted?null:r.data);changed=true}
    if(remote===undefined)delete st.base[r.id];else st.base[r.id]=remote}
  return changed}
async function sync(){
  if(!auth||!team||!team.approved)return;
  if(busy){again=true;return}busy=true;
  try{
    let st=get('tsoonog-sync'),changed=false;
    if(st&&st.team===team.id&&!Object.keys(localMap()).length&&Object.keys(st.base).length>5)st=null;
    if(!st||st.team!==team.id){
      const rows=await pull(team.id);st={team:team.id,base:{},init:true};changed=take(st,rows);delete st.init;
      const m=localMap(),only=Object.keys(m).filter(id=>!(id in st.base));
      if(only.length&&!confirm('Энэ утсан дээр багт ороогүй '+only.length+' бичлэг байна. Багтаа оруулах уу?'))only.forEach(id=>st.base[id]=canon(m[id]));
    }
    const m=localMap(),out=[],sent={};
    for(const id in m){const c=canon(m[id]);if(st.base[id]!==c){out.push({team_id:team.id,id,data:JSON.parse(c),deleted:false});sent[id]=c}}
    for(const id in st.base)if(!(id in m)){out.push({team_id:team.id,id,data:null,deleted:true});sent[id]=null}
    for(let i=0;i<out.length;i+=500){const part=out.slice(i,i+500);
      await call('/rest/v1/records?on_conflict=team_id,id',part,{headers:{Prefer:'resolution=merge-duplicates,return=minimal'}});
      part.forEach(r=>{if(sent[r.id]===null)delete st.base[r.id];else st.base[r.id]=sent[r.id]});put('tsoonog-sync',st)}
    const since=st.since&&new Date(Date.parse(st.since)-120000).toISOString();
    if(take(st,await pull(team.id,since)))changed=true;
    put('tsoonog-sync',st);
    if(changed){rawKeep();const a=document.activeElement,n=$('no').value;draw();if(a===$('no')||a===$('depth'))$('no').value=n}
    status='✔ Синк хийсэн: '+new Date().toTimeString().slice(0,5);
  }catch(e){status='⏳ Илгээгдээгүй, дараа дахин оролдоно ('+why(e)+')';if(e.status===401||e.status===403)loadTeam()}
  busy=false;const s=$('syncState');if(s)s.textContent=status;
  if(again){again=false;later()}}
const later=()=>{clearTimeout(timer);timer=setTimeout(sync,2000)};
const rawKeep=keep;keep=()=>{rawKeep();later()};

async function loadTeam(){
  if(!auth)return render();
  try{team=await call('/rest/v1/rpc/my_team',{});put('tsoonog-team',team)}catch(e){status=why(e)}
  if(team&&team.approved&&!$('rig').value){$('rig').value=team.rig;db.head.rig=team.rig;rawKeep();draw()}
  render();sync()}

/* ---------- дэлгэц ---------- */
function el(tag,text,attr){const e=document.createElement(tag);if(text)e.textContent=text;Object.assign(e,attr);return e}
function card(...n){const d=el('div','',{className:'card'});d.append(...n);return d}
function field(label,attr){const i=el('input','',attr),l=el('label',label);return [l,i]}
function button(text,fn,go){const b=el('button',text,{className:go?'go':''});b.style.marginTop='8px';b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){alert(why(e))}b.disabled=false};return b}
const rpc=(n,a)=>call('/rest/v1/rpc/'+n,a||{}).then(loadTeam);
let shown;
function render(){
  const sig=canon([auth&&auth.uid,team]);if(sig===shown)return;shown=sig;box.textContent='';
  if(!auth){
    const [l1,name]=field('Нэр (шинээр бүртгүүлэхэд)',{id:'uname'}),[l2,phone]=field('Утасны дугаар',{id:'uphone',type:'tel',inputMode:'tel',autocomplete:'username'}),[l3,pass]=field('Нууц үг (6-аас дээш тэмдэгт)',{id:'upass',type:'password',autocomplete:'current-password'});
    const go=async isNew=>{const p=phone.value.replace(/\D/g,'');if(p.length<8)return alert('Утасны дугаараа бүтэн оруулна уу');if(pass.value.length<6)return alert('Нууц үг 6-аас дээш тэмдэгттэй байна');
      if(isNew&&!name.value.trim())return alert('Нэрээ оруулна уу');
      const email='p'+p+'@erka9530-sys.github.io';
      const j=await call(isNew?'/auth/v1/signup':'/auth/v1/token?grant_type=password',{email,password:pass.value,...(isNew?{data:{name:name.value.trim()}}:{})},{anon:true});
      session(j,p);await loadTeam()};
    box.append(card(el('b','Багтайгаа холбогдох'),el('p','Бүртгэлгүйгээр ч апп ажиллана. Нэвтэрвэл нэг машины операторууд бүртгэлээ хамт харна.'),l2,phone,l3,pass,button('Нэвтрэх',()=>go(false),true),l1,name,button('Шинээр бүртгүүлэх',()=>go(true))));
    return}
  const out=button('Гарах',async()=>{if(confirm('Бүртгэлээс гарах уу?'))logout()});
  if(!team){
    const [l1,code]=field('Багийн код',{id:'tcode',autocapitalize:'characters'}),[l2,rig]=field('Өрмийн №',{id:'trig',value:$('rig').value});
    box.append(card(el('b','Багт нэгдэх'),el('p','Багаа үүсгэсэн хүнээс кодыг аваарай.'),l1,code,button('Нэгдэх хүсэлт илгээх',()=>rpc('join_team',{p_code:code.value}),true)),
      card(el('b','Шинэ баг үүсгэх'),el('p','Нэг машинд нэг л баг үүсгэнэ.'),l2,rig,button('Баг үүсгэх',async()=>{if(!rig.value.trim())return alert('Өрмийн дугаараа оруулна уу');await rpc('create_team',{p_rig:rig.value})})),out);
    return}
  if(!team.approved){box.append(card(el('b','Хүсэлт илгээгдсэн'),el('p','"'+team.rig+'" багийн админ зөвшөөрөхийг хүлээж байна.'),button('Дахин шалгах',loadTeam,true),button('Хүсэлт цуцлах',()=>rpc('leave_team'))),out);return}
  const head=card(el('b','Өрөм: '+team.rig),el('p',status,{id:'syncState'}),button('Одоо синк хийх',loadTeam));
  if(team.owner)head.append(el('p','Багийн код (зөвхөн багийнхандаа өгнө):'),el('div',team.code,{className:'sum'}));
  const ul=el('ul');
  (team.members||[]).forEach(m=>{const li=el('li'),t=el('span',m.name+' · '+m.phone+(m.owner?' · админ':m.approved?'':' · хүлээж байна'));li.append(t);
    if(team.owner&&!m.owner){if(!m.approved)li.append(button('Зөвшөөрөх',()=>rpc('set_member',{p_user:m.id,p_ok:true})));
      li.append(button('✕',async()=>{if(confirm(m.name+'-г багаас хасах уу?'))await rpc('set_member',{p_user:m.id,p_ok:false})}))}
    ul.append(li)});
  box.append(head,card(el('b','Гишүүд'),ul),...(team.owner?[]:[button('Багаас гарах',async()=>{if(confirm('Багаас гарах уу?'))await rpc('leave_team')})]),out)}

$('restore').addEventListener('change',()=>put('tsoonog-sync',null),true);
addEventListener('online',loadTeam);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)loadTeam()});
setInterval(()=>{if(!document.hidden)sync()},30000);
$('nav').addEventListener('click',e=>{if(e.target.dataset.t==='t6')loadTeam()});
render();loadTeam();
})();
