
'use strict';
const {createHash}=require('node:crypto');
const rules={
 welcome:['Welcome','Hi {{1}}, your {{2}} membership at {{3}} is confirmed through {{4}}. Thank you for joining us.'],
 receipt:['Payment receipt','Hi {{1}}, {{2}} received your payment of INR {{3}}. Your receipt number is {{4}}. Thank you.'],
 renewal:['Renewal','Hi {{1}}, your membership at {{2}} is valid through {{3}}. Contact reception for renewal details.'],
 balance:['Pending balance','Hi {{1}}, our records at {{2}} show INR {{3}} outstanding on your gym account. Please contact us if already paid.'],
 trial:['Trial follow-up','Hi {{1}}, you asked about a trial at {{2}}. Reply with your preferred visiting time or reply STOP to opt out.'],
 inactive:['Missed visits','Hi {{1}}, we miss seeing you at {{2}}. Would you like help planning your next visit? Reply STOP to opt out.']
};
const names=Object.keys(rules);
const defaults=()=>({provider:'Interakt',sender:'',key:'',enabled:false,since:0,hour:10,language:'en',
 types:Object.fromEntries(names.map(n=>[n,{on:!['trial','inactive'].includes(n),name:'gympilot_'+n}]))});
const ist=t=>new Date(t+19800000).toISOString(), day=t=>ist(t).slice(0,10);
const shift=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const date=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const hash=s=>createHash('sha256').update(s).digest('hex');
const clean=s=>String(s).replace(/\s+/g,' ').trim().slice(0,100);
function jobs(state,now=Date.now(),preview=false){
 let {config:c,snapshot:s,history:h}=state,a=[],today=day(now),hour=+ist(now).slice(11,13);
 if(!s||(!preview&&(!c.enabled||!c.key)))return [];
 const open=hour>=c.hour&&hour<20;
 function enqueue(m,type,ref,values,instant=false){
  if(!c.types[type].on||m.sample||!m.opt||!(/^[6-9]\d{9}$/.test(m.phone)))return;
  if(!instant&&(!preview&&!open||s.done?.[({renewal:'Renewals',balance:'Dues',inactive:'Inactive',trial:'Trials'})[type]+m.id]===today))return;
  let id=hash(JSON.stringify([m.id,type,ref]));
  if(h[id])return;
  a.push({type,id,phone:m.phone,values:values.map(clean),instant});
 }
 for(let m of s.members){
  if(!m.opt||m.sample||m.archived)continue;
  if(m.created && m.created>=c.since && now>=m.created&&now-m.created<3*86400000 && m.end>=today)
   enqueue(m,'welcome','first',[m.name,m.plan,s.gym,date(m.end)],true);
  for(let p of m.receipts||[])if(p.at>=c.since&&now>=p.at&&now-p.at<3*86400000)
   enqueue(m,'receipt',p.id,[m.name,s.gym,p.amount,p.no],true);
  if(m.end>=today&&m.end<=shift(today,s.ahead))enqueue(m,'renewal',m.end,[m.name,s.gym,date(m.end)]);
  if(m.due>0&&m.dueFrom&&m.dueFrom<today){
   let week=Math.floor((Date.parse(today)-Date.parse(m.dueFrom)-86400000)/604800000);
   enqueue(m,'balance',[m.dueFrom,week],[m.name,s.gym,m.due]);
  }
  if(m.promos&&m.end>=today&&!(m.frozenUntil&&m.frozenUntil>=today)&&m.last<=shift(today,-s.inactive))enqueue(m,'inactive',m.last,[m.name,s.gym]);
 }
 for(let l of s.leads)if(l.promos&&l.next<=today&&!['Closed','Joined'].includes(l.stage))enqueue(l,'trial',l.next,[l.name,s.gym]);
 return a;
}
async function send(c,j,transport=fetch){
 let meta=c.provider==='Meta',name=c.types[j.type].name;
 const url=meta?'https://graph.facebook.com/v27.0/'+c.sender+'/messages':'https://api.interakt.ai/v1/public/message/';
 const payload=meta?{messaging_product:'whatsapp',recipient_type:'individual',to:'91'+j.phone,type:'template',template:{name,language:{code:c.language},components:[{type:'body',parameters:j.values.map(text=>({type:'text',text}))}]}}:
 {countryCode:'+91',phoneNumber:j.phone,type:'Template',template:{name,languageCode:c.language,bodyValues:j.values}};
 try{
  let res=await transport(url,{method:'POST',redirect:'error',headers:{Authorization:(meta?'Bearer ':'Basic ')+c.key,'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
  let body=await res.json().catch(()=>({}));
  let ref=meta?body.messages?.[0]?.id:body.result&&body.id;
  if(res.ok&&ref)return {status:'Accepted',reference:String(ref).slice(0,160)};
  let code=Number(body.error?.code)||res.status;
  let recipientOnly=[131026,131047,131049,131051].includes(code)||(!meta&&res.status===400&&/invalid.*(phone|number)|not.*whatsapp/i.test(String(body.message||'')));
  let reason=recipientOnly?'Recipient unavailable on WhatsApp ('+code+')':[401,403,190].includes(code)?'Check credentials and permissions':code===429?'Provider rate limit':('Check templates, account and number ('+code+')');
  return {status:res.status>=400&&res.status<500?'Rejected':'Unconfirmed',code,recipientOnly,authError:[401,403,190,429].includes(code),reason};
 }catch(error){
  if(['ENOTFOUND','EAI_AGAIN','ECONNREFUSED','ENETUNREACH','EHOSTUNREACH','UND_ERR_CONNECT_TIMEOUT'].includes(error.cause?.code))
   return {status:'Offline',offline:true,reason:'Unable to connect. Check the internet connection.'};
  return {status:'Unconfirmed',reason:'No confirmation. Check provider history before retrying.'}}
}
function sample(kind,gym){return ({welcome:['Test','Monthly',gym,'31 Dec 2030'],receipt:['Test',gym,'100','TEST-01'],balance:['Test',gym,'100'],renewal:['Test',gym,'31 Dec 2030'],trial:['Test',gym],inactive:['Test',gym]})[kind].map(clean)}
module.exports={rules,names,defaults,jobs,send,sample,day,hash};

