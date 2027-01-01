
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),crypto=require('node:crypto');
const {files,keyFor,unpack}=require('./local.cjs');
const {qrSvg}=require('./qr.cjs');
const {DatabaseSync}=require('node:sqlite');
const {names,defaults,rules,jobs,send,sample,hash,day}=require('./messages.cjs');
function requireOk(v,msg,status=400){if(!v)throw Object.assign(new Error(msg),{status})}
const secret=()=>crypto.randomBytes(32).toString('hex');
const password=(p,s)=>crypto.scryptSync(p,s,32,{N:32768,r:8,p:1,maxmem:67108864});
const ALPHA='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomCode(len){const b=crypto.randomBytes(len);let s='';for(let i=0;i<len;i++)s+=ALPHA[b[i]%ALPHA.length];return s}
function makeRecoveryCode(){const c=randomCode(20);return c.match(/.{4}/g).join('-')}
const normCode=s=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
function lanIp(){
 try{
  const nets=os.networkInterfaces();
  for(const list of Object.values(nets))for(const n of list||[])if(n.family==='IPv4'&&!n.internal&&/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address))return n.address;
 }catch{}
 return '';
}
function safeEqStr(a,b){const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));return x.length===y.length&&crypto.timingSafeEqual(x,y)}
function wrapKey(keyBuf,code){
 const wrapSalt=secret(),wk=password(normCode(code),wrapSalt),iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',wk,iv);
 const data=Buffer.concat([c.update(keyBuf),c.final(),c.getAuthTag()]);
 return {wrapSalt,wrappedKey:Buffer.concat([iv,data]).toString('base64')};
}
function unwrapKey(rec,code){
 const wk=password(normCode(code),rec.wrapSalt),buf=Buffer.from(rec.wrappedKey,'base64');
 const d=crypto.createDecipheriv('aes-256-gcm',wk,buf.subarray(0,12));
 d.setAuthTag(buf.subarray(-16));
 return Buffer.concat([d.update(buf.subarray(12,-16)),d.final()]);
}
function sealWithNewPassword(obj,newPass){
 const salt=crypto.randomBytes(16).toString('base64');
 const key=crypto.pbkdf2Sync(newPass,Buffer.from(salt,'base64'),600000,32,'sha256');
 const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);
 const raw=JSON.stringify({format:'GymPilot-1',salt,iv:iv.toString('base64'),data:Buffer.concat([c.update(JSON.stringify(obj)),c.final(),c.getAuthTag()]).toString('base64')});
 return {raw,key};
}
function cleanPlans(list){
 if(!Array.isArray(list))return [];
 return list.filter(p=>p&&!p.archived&&typeof p.name==='string'&&Number.isFinite(p.fee)&&p.fee>=0).map(p=>({name:p.name.slice(0,60),...(p.months?{months:Number(p.months)}:{days:Number(p.days||30)}),fee:Number(p.fee)}));
}
function disk(dir){
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const keyPath=path.join(dir,'local.key'),file=path.join(dir,'desk.sqlite');
 if(!fs.existsSync(keyPath)&&fs.existsSync(file))throw Error('Missing local.key in '+dir+'. Restore both local.key and desk.sqlite together.');
 if(!fs.existsSync(keyPath)&&!fs.existsSync(file))fs.writeFileSync(keyPath,crypto.randomBytes(32),{mode:0o600,flag:'wx'});
 const key=fs.readFileSync(keyPath);
 const db=new DatabaseSync(file);
 db.exec('PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS vault(id INTEGER PRIMARY KEY, value BLOB NOT NULL);');
 function read(){
  const bytes=db.prepare('SELECT value FROM vault WHERE id=1').get()?.value;
  if(!bytes)return null;
  const decipher=crypto.createDecipheriv('aes-256-gcm',key,bytes.slice(0,12));
  decipher.setAuthTag(bytes.slice(12,28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.slice(28)),decipher.final()]).toString('utf8'))
 }
 function write(obj){
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  const data=Buffer.concat([cipher.update(JSON.stringify(obj)),cipher.final()]);
  db.prepare('INSERT OR REPLACE INTO vault VALUES (1,?)').run(Buffer.concat([iv,cipher.getAuthTag(),data]));
 }
 return {dir,read,write,close:()=>db.close()};
}
function config(input,old,now){
 let {provider,sender,language,hour,enabled,types}=input;
 requireOk(['Interakt','Meta'].includes(provider),'Select provider');
 const key=(input.key||'').trim()||(old.provider===provider?old.key:'');
 requireOk(/^[!-~]{6,4096}$/.test(key),'Enter the API key without spaces or a Basic/Bearer prefix');
 requireOk(provider!=='Meta'||/^\d{5,25}$/.test(sender),'Enter a numeric Phone Number ID');
 requireOk(/^[a-z]{2,3}(_[A-Z]{2})?$/.test(language),'Check template language');
 requireOk(Number.isInteger(hour)&&hour>=8&&hour<=19,'Choose a valid time');
 let out=defaults();
 for(let n of names){
  let v=types[n];
  requireOk(typeof v?.name==='string'&&/^[a-z0-9_]{1,150}$/.test(v.name),'Check template names');
  out.types[n]={name:v.name,on:v.on===true};
 }
 requireOk(!enabled||names.some(n=>out.types[n].on),'Select at least one automation');
 return {...out,provider,key,sender:provider==='Meta'?sender:'',language,hour,enabled:enabled===true,since:enabled&&!old.enabled?now:old.since};
}
function checkData(body){
 requireOk(typeof body.raw==='string'&&JSON.parse(body.raw).format==='GymPilot-1','Invalid records');
 const s=body.snapshot;
 requireOk(typeof s?.gym==='string'&&Array.isArray(s.members)&&Array.isArray(s.leads)&&Number.isInteger(s.ahead)&&s.ahead>=1&&s.ahead<=60&&Number.isInteger(s.inactive)&&s.inactive>=1,'Invalid scheduling data');
 for(let m of [...s.members,...s.leads]){
  requireOk(m.opt===true&&!m.sample&&typeof m.name==='string'&&typeof m.id==='string'&&/^[6-9]\d{9}$/.test(m.phone),'Invalid opted-in contact');
 }
}
function create({store,transport=fetch,clock=Date.now,writer,allowRemoteSetup=false,port=4387,external='',lanEnabled=false,noDemo=false}){
 const localFiles=files(store.dir,clock,writer);
 let retryAfter=0,state=store.read(),sessions=new Map(),attempts=[],joinAttempts=[],sending=false,lastTest=0,blocked=false;
 if(state){localFiles.protect(state.raw);let stopped=false;for(let entry of Object.values(state.history))if(entry.status==='Sending'){stopped=true;state.config.enabled=false;entry.status='Unconfirmed';entry.reason='Previous process stopped. Check provider log.'}if(stopped)state.pausedReason='Previous process stopped during a send. Check provider history before re-enabling.'}
 function ensureJoinCode(){if(state&&!state.joinCode)commit({...state,joinCode:randomCode(6),pendingJoins:state.pendingJoins||[]})}
 function joinUrlFor(){
  if(!state)return '';
  const code=state.joinCode||randomCode(6);
  if(external)return external+'/join?code='+code;
  const ip=lanEnabled?lanIp():'';
  return (ip?'http://'+ip+':'+port:'http://127.0.0.1:'+port)+'/join?code='+code;
 }
 function waStatus(){return state?{enabled:!!state.config.enabled,hasKey:!!state.config.key,blocked,pausedReason:state.pausedReason||'',autoPaused:!!state.pausedReason&&!state.config.enabled,hasRecovery:!!state.recovery,pendingCount:(state.pendingJoins||[]).length}:{enabled:false,hasKey:false,blocked,pausedReason:'',autoPaused:false,hasRecovery:false,pendingCount:0}}
 function commit(next){store.write(next);state=next}
 function session(k){
  localFiles.login(state.raw,k);
  if(!state.publicPlans||!state.publicPlans.length){try{const parsed=unpack(state.raw,k);const cp=cleanPlans(parsed.plans);if(cp.length)commit({...state,publicPlans:cp})}catch{}}
  for(const [id,exp] of sessions)if(exp<=clock())sessions.delete(id);const token=secret();sessions.set(token,clock()+1800000);return {token,raw:state.raw,rev:state.rev,files:localFiles.status(),waStatus:waStatus()}
 }
 function validate(token,touch=true){
  requireOk(sessions.get(token)>clock(),'Session expired. Reload and unlock again.',401);
  if(touch)sessions.set(token,clock()+1800000)
 }
 function panel(){
  const {key,...safe}=state.config;
  const queue=jobs(state,clock(),true);
  return {config:safe,hasKey:!!key,rules,counts:Object.fromEntries(names.map(n=>[n,queue.filter(x=>x.type===n).length])),
   retryAfter,recent:Object.values(state.history).sort((a,b)=>b.at-a.at).slice(0,30),sending,rev:state.rev,blocked,pausedReason:state.pausedReason||''};
 }
 function createPassword(p){
  requireOk(typeof p==='string'&&p.length>=10&&p.length<=60,'Use a password with 10 to 60 characters');
  let salt=secret();return {salt,digest:password(p,salt).toString('hex')}
 }
 async function dispatch(j,test=false){
  if(sending||blocked)return;
  sending=true;
  let item={type:j.type,id:j.id,last:j.phone.slice(-4),at:clock(),status:'Sending',test};
  try{
   commit({...state,history:{...state.history,[j.id]:item}});
   let result=await send(state.config,j,transport);
   if(result.offline&&!test){
    const history={...state.history};delete history[j.id];
    retryAfter=clock()+60000;commit({...state,history});return result
   }
   let updated={...item,...result};
   let rejects=test?(state.consecutiveRejects||0):result.status==='Accepted'?0:result.status==='Rejected'?(state.consecutiveRejects||0)+1:0;
   let pause=!test&&result.status!=='Accepted'&&(!result.recipientOnly||result.authError||rejects>=3);
   let pausedReason=pause?(result.reason||'WhatsApp paused after an error. Check provider history.'):(!test&&result.status==='Accepted'?'':state.pausedReason||'');
   commit({...state,history:{...state.history,[j.id]:updated},consecutiveRejects:rejects,pausedReason,config:pause?{...state.config,enabled:false}:state.config});
   return updated;
  }catch(e){blocked=true;throw e}finally{sending=false}
 }
 async function run(){
  if(state){for(const [id,exp] of sessions)if(exp<=clock())sessions.delete(id);if(!sessions.size)localFiles.lock();localFiles.tick(state.raw)}
  if(!state||blocked||sending||!state.config.enabled||clock()<retryAfter)return;
  const j=jobs(state,clock())[0];
  if(j)return await dispatch(j);
 }
 async function handle(route,b={},token='',local=true){
  const now=clock();
  if(route==='info')return {exists:!!state,rules,config:defaults(),local,hasRecovery:!!(state&&state.recovery),noDemo:!!noDemo};
  if(route==='join-info'){
   requireOk(state,'Gym is not set up yet.',404);
   requireOk(state.joinCode&&safeEqStr(normCode(b.code),state.joinCode),'Invalid or expired join QR code.',403);
   return {gym:state.snapshot.gym,plans:state.publicPlans||[]};
  }
  if(route==='join'){
   requireOk(state,'Gym is not set up yet.',404);
   requireOk(state.joinCode&&safeEqStr(normCode(b.code),state.joinCode),'Invalid or expired join QR code.',403);
   joinAttempts=joinAttempts.filter(t=>t>now-600000);
   requireOk(joinAttempts.length<20,'Too many requests. Please try again in a few minutes.',429);
   joinAttempts.push(now);
   const list=state.pendingJoins||[];
   requireOk(list.length<50,'Pending queue is full. Please register at reception.',429);
   const name=String(b.name||'').trim(),phone=String(b.phone||'').trim(),plan=String(b.plan||'').trim(),mode=String(b.mode||'UPI'),start=String(b.start||day(now));
   requireOk(name.length>=1&&name.length<=60,'Enter your full name.');
   requireOk(/^[6-9]\d{9}$/.test(phone),'Enter a valid 10-digit Indian mobile number.');
   requireOk(/^\d{4}-\d{2}-\d{2}$/.test(start),'Choose a valid start date.');
   requireOk(['UPI','Cash','Card','Bank transfer'].includes(mode),'Select a valid payment method.');
   const plans=state.publicPlans||[];
   const chosen=plans.find(p=>p.name===plan);
   requireOk(!!chosen,'Select a valid membership plan.');
   const ref='JR-'+randomCode(4);
   const reqItem={id:crypto.randomUUID(),ref,name,phone,plan:chosen.name,fee:chosen.fee,start,mode,opt:b.opt===true,promos:b.opt===true&&b.promos===true,at:now};
   commit({...state,pendingJoins:[reqItem,...list]});
   return {ok:true,ref};
  }
  if(route==='create'){
   requireOk(!state&&(local||allowRemoteSetup),'Set up the gym locally first.',403);checkData(b);
   const k=keyFor(b.raw,b.password),parsed=unpack(b.raw,k);
   commit({...createPassword(b.password),raw:b.raw,snapshot:b.snapshot,publicPlans:cleanPlans(parsed.plans),joinCode:randomCode(6),pendingJoins:[],rev:1,config:defaults(),history:{}});localFiles.protect(state.raw,true);
   return session(k);
  }
  requireOk(state,'Set up the gym first');
  if(route==='recover'){
   requireOk(state.recovery,'No Recovery Key was set up for this gym.',400);
   attempts=attempts.filter(t=>t>now-300000);requireOk(attempts.length<8,'Too many attempts. Try again in five minutes.',429);
   attempts.push(now);
   const norm=normCode(b.code);
   requireOk(norm.length>=16&&crypto.timingSafeEqual(password(norm,state.recovery.salt),Buffer.from(state.recovery.digest,'hex')),'Invalid Recovery Key.',403);
   createPassword(b.password);
   const oldKey=unwrapKey(state.recovery,norm);
   const parsed=unpack(state.raw,oldKey);
   const {raw:newRaw,key:newKey}=sealWithNewPassword(parsed,b.password);
   attempts=[];localFiles.prior(state.raw);
   commit({...state,...createPassword(b.password),raw:newRaw,recovery:null,rev:state.rev+1});
   sessions.clear();localFiles.saved(state.raw);
   return session(newKey);
  }
  if(route==='login'){
   attempts=attempts.filter(t=>t>now-300000);requireOk(attempts.length<8,'Too many attempts. Try again in five minutes.',429);
   attempts.push(now);
   requireOk(typeof b.password==='string'&&b.password.length<=60&&crypto.timingSafeEqual(password(b.password,state.salt),Buffer.from(state.digest,'hex')),'Check your password.',403);
   attempts=[];return session(keyFor(state.raw,b.password));
  }
  validate(token,route!=='files');
  if(route==='verify'){
   attempts=attempts.filter(t=>t>now-300000);requireOk(attempts.length<8,'Too many attempts. Try again in five minutes.',429);
   attempts.push(now);
   requireOk(typeof b.password==='string'&&b.password.length<=60&&crypto.timingSafeEqual(password(b.password,state.salt),Buffer.from(state.digest,'hex')),'Check your password.',403);
   attempts=[];return {ok:true};
  }
  if(route==='logout'){sessions.delete(token);if(!sessions.size)localFiles.lock();return {}}
  if(route==='files'){localFiles.tick(state.raw);return {...localFiles.status(),waStatus:waStatus()}}
  if(route==='sync'){localFiles.saved(state.raw);return {...localFiles.status(),waStatus:waStatus()}}
  if(route==='excel'){return {content:localFiles.download(state.raw).toString('base64')}}
  if(route==='panel')return panel();
  if(route==='qr'){
   const text=String(b.text||'');
   requireOk(text.length>=1&&text.length<=150,'QR text invalid.');
   return {svg:qrSvg(text,220,4)};
  }
  if(route==='recovery-setup'){
   attempts=attempts.filter(t=>t>now-300000);requireOk(attempts.length<8,'Too many attempts. Try again in five minutes.',429);
   attempts.push(now);
   requireOk(typeof b.currentPassword==='string'&&b.currentPassword.length<=60&&crypto.timingSafeEqual(password(b.currentPassword,state.salt),Buffer.from(state.digest,'hex')),'Current password is incorrect.',403);
   attempts=[];
   const keyBuf=keyFor(state.raw,b.currentPassword);
   unpack(state.raw,keyBuf);
   const code=makeRecoveryCode(),salt=secret(),digest=password(normCode(code),salt).toString('hex');
   const wrapped=wrapKey(keyBuf,code);
   commit({...state,recovery:{salt,digest,...wrapped}});
   return {code,waStatus:waStatus()};
  }
  if(route==='join-panel'){
   ensureJoinCode();
   const url=joinUrlFor();
   return {code:state.joinCode,url,external:!!external,lanEnabled:!!lanEnabled,lanIp:lanIp(),pending:state.pendingJoins||[],svg:qrSvg(url,220,4)};
  }
  if(route==='join-rotate'){
   const nextCode=randomCode(6);
   commit({...state,joinCode:nextCode,pendingJoins:state.pendingJoins||[]});
   const url=joinUrlFor();
   return {code:nextCode,url,external:!!external,lanEnabled:!!lanEnabled,lanIp:lanIp(),pending:state.pendingJoins||[],svg:qrSvg(url,220,4)};
  }
  if(route==='join-dismiss'){
   const id=String(b.id||'');
   commit({...state,pendingJoins:(state.pendingJoins||[]).filter(x=>x.id!==id)});
   return {pending:state.pendingJoins,waStatus:waStatus()};
  }
  requireOk(b.rev===state.rev,'Data changed in another tab. Reload before editing.',409);
  if(route==='password'){
   requireOk(!sending,'Wait for the current send to finish.');
   attempts=attempts.filter(t=>t>now-300000);requireOk(attempts.length<8,'Too many attempts. Try again in five minutes.',429);
   attempts.push(now);
   requireOk(typeof b.currentPassword==='string'&&b.currentPassword.length<=60&&crypto.timingSafeEqual(password(b.currentPassword,state.salt),Buffer.from(state.digest,'hex')),'Current password is incorrect.',403);
   attempts=[];checkData(b);
   const k=keyFor(b.raw,b.password),parsed=unpack(b.raw,k);
   commit({...state,...createPassword(b.password),raw:b.raw,snapshot:b.snapshot,publicPlans:cleanPlans(parsed.plans),recovery:null,rev:state.rev+1});
   sessions.clear();localFiles.saved(state.raw);return session(k);
  }
  if(route==='save'||route==='restore'){
   checkData(b);
   const restore=route==='restore';
   if(restore)requireOk(!sending,'Wait for the current send to finish.');
   let k,plans=state.publicPlans||[];
   if(restore){k=keyFor(b.raw,b.password);plans=cleanPlans(unpack(b.raw,k).plans);localFiles.prior(state.raw)}
   else if(Array.isArray(b.plans))plans=cleanPlans(b.plans);
   const next={...state,rev:state.rev+1,raw:b.raw,snapshot:b.snapshot,publicPlans:plans,...(restore?{...createPassword(b.password),config:defaults(),history:{},pausedReason:'',consecutiveRejects:0,recovery:null}:{})};
   commit(next);
   if(restore){sessions.clear();localFiles.protect(state.raw,true);return session(k)}
   localFiles.saved(state.raw);return {rev:state.rev,files:localFiles.status(),waStatus:waStatus()};
  }
  if(route==='pause'){commit({...state,config:{...state.config,enabled:false},pausedReason:'',consecutiveRejects:0,rev:state.rev+1});return panel()}
  requireOk(!sending,'One message is being processed. Try again in a moment.');
  if(route==='config'||route==='clear'){
   commit({...state,config:route==='clear'?defaults():config(b.config,state.config,now),pausedReason:'',consecutiveRejects:0,rev:state.rev+1});return panel();
  }
  if(route==='test'){
   requireOk(!blocked&&state.config.key&&names.includes(b.kind)&&/^[6-9]\d{9}$/.test(b.phone)&&b.consent===true,'Check your test number and saved settings.');
   requireOk(now-lastTest>15000,'Wait 15 seconds before testing again.');
   lastTest=now;
   const j={id:secret(),type:b.kind,phone:b.phone,values:sample(b.kind,state.snapshot.gym)};
   const result=await dispatch(j,true);return {result};
  }
  if(route==='retry'){
   let log=state.history[b.id];
   requireOk(state.config.enabled&&log?.status==='Rejected'&&!log.test,'Enable automation first. Only rejected jobs can be retried.');
   const h={...state.history};delete h[b.id];
   requireOk(jobs({...state,history:h},now,true).some(j=>j.id===b.id),'This reminder is no longer due.');
   commit({...state,history:h});return panel();
  }
  requireOk(false,'Unknown action',404)
 }
 return {handle,run};
}
function server(app,port,external=''){
 const base='http://127.0.0.1:'+port;
 const html=fs.readFileSync(path.join(__dirname,'desk.html'),'utf8');
 const inline=html.split('<script>')[1].split('</script>')[0].replace(/\r\n/g,'\n');
 const policy="default-src 'none'; script-src 'sha256-"+crypto.createHash('sha256').update(inline).digest('base64')+"'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
 const joinHtml=fs.readFileSync(path.join(__dirname,'join.html'),'utf8');
 const joinInline=joinHtml.split('<script>')[1].split('</script>')[0].replace(/\r\n/g,'\n');
 const joinPolicy="default-src 'none'; script-src 'sha256-"+crypto.createHash('sha256').update(joinInline).digest('base64')+"'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
 return http.createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',policy);res.setHeader('Referrer-Policy','no-referrer');
  try{
   if((req.method==='GET'||req.method==='HEAD')&&req.url==='/healthz'){return res.end(req.method==='HEAD'?'':JSON.stringify({ok:true}))}
   if(req.method==='GET'&&req.url==='/favicon.ico'){res.statusCode=204;return res.end()}
   // Public self-registration routes (safe to expose on gym Wi-Fi or HTTPS)
   if(req.method==='GET'&&(req.url==='/join'||req.url.startsWith('/join?'))){
    res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Content-Security-Policy',joinPolicy);return res.end(joinHtml)
   }
   if(req.method==='POST'&&(req.url==='/api/join-info'||req.url==='/api/join')&&req.headers['content-type']==='application/json'){
    let data=[],size=0;for await(const part of req){size+=part.length;requireOk(size<=16384,'Request too large',413);data.push(part)}
    const result=await app.handle(req.url.slice(5),JSON.parse(Buffer.concat(data).toString('utf8')),'',false);
    return res.end(JSON.stringify(result));
   }
   if(req.method==='GET'&&req.headers.host==='localhost:'+port){res.statusCode=302;res.setHeader('Location',base+'/');return res.end()}
   let local=req.headers.host===new URL(base).host;
   requireOk(local||(external&&req.headers.host===new URL(external).host),'Invalid host',403);
   if(req.method==='GET'&&(req.url==='/'||req.url.startsWith('/?'))){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(html)}
   requireOk(req.method==='POST'&&/^\/api\/[a-z-]+$/.test(req.url)&&req.headers.origin===(local?base:external)&&req.headers['content-type']==='application/json','Invalid request',403);
   let data=[],size=0;
   for await(const part of req){size+=part.length;requireOk(size<=24*1024*1024,'Upload too large',413);data.push(part)}
   const result=await app.handle(req.url.slice(5),JSON.parse(Buffer.concat(data).toString('utf8')),req.headers['x-session'],local);
   res.end(JSON.stringify(result));
  }catch(e){res.statusCode=e.status||500;res.end(JSON.stringify({error:e.status?e.message:'Unable to complete request. Check storage and input.'}))}
 })
}
module.exports={create,server,disk};
if(require.main===module){
 const port=Number(process.env.PORT||process.env.GYMPILOT_PORT||4387);
 const lanEnabled=process.env.GYMPILOT_JOIN_LAN==='1';
 const host=process.env.GYMPILOT_HOST||(process.env.RENDER||lanEnabled?'0.0.0.0':'127.0.0.1');
 const dir=process.env.GYMPILOT_HOME||path.join(os.homedir(),'.gympilot-pro');
 const ext=process.env.GYMPILOT_ORIGIN||process.env.RENDER_EXTERNAL_URL||'';
 const allowRemoteSetup=process.env.GYMPILOT_ALLOW_REMOTE_SETUP==='1';
 const noDemo=process.env.GYMPILOT_NO_DEMO==='1';
 if(ext&&(!ext.startsWith('https://')||new URL(ext).origin!==ext))throw Error('Set an HTTPS origin without trailing slash.');
 let app=create({store:disk(dir),allowRemoteSetup,port,external:ext,lanEnabled,noDemo}),srv=server(app,port,ext);
 srv.on('error',e=>{console.error(e.code==='EADDRINUSE'?'Port in use. Check for another GymPilot window.':'Could not start the gym server.');process.exitCode=1});
 srv.listen(port,host,()=>{
  const url=ext||'http://127.0.0.1:'+port;
  const ip=lanEnabled?lanIp():'';
  console.log('GymPilot Pro   '+url+(ip?'\nWi-Fi QR Join:  http://'+ip+':'+port+'/join (admin stays locked to this PC)':'')+'\nKeep this window running for reminders. Press Ctrl+C to stop.');
  if(!ext&&process.argv.includes('--open')&&process.platform==='win32')require('node:child_process').spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{stdio:'ignore'}).unref();
  app.run().catch(()=>console.error('Check local storage and restart.'));
  setInterval(()=>app.run().catch(()=>console.error('Scheduler stopped. Check disk space and restart.')),5000);
 });
}

