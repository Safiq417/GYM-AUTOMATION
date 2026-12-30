
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),crypto=require('node:crypto');
const {files,keyFor,unpack}=require('./local.cjs');
const {DatabaseSync}=require('node:sqlite');
const {names,defaults,rules,jobs,send,sample,hash}=require('./messages.cjs');
function requireOk(v,msg,status=400){if(!v)throw Object.assign(new Error(msg),{status})}
const secret=()=>crypto.randomBytes(32).toString('hex');
const password=(p,s)=>crypto.scryptSync(p,s,32,{N:32768,r:8,p:1,maxmem:67108864});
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
function create({store,transport=fetch,clock=Date.now,writer,allowRemoteSetup=false}){
 const localFiles=files(store.dir,clock,writer);
 let retryAfter=0,state=store.read(),sessions=new Map(),attempts=[],sending=false,lastTest=0,blocked=false;
 if(state){localFiles.protect(state.raw);let stopped=false;for(let entry of Object.values(state.history))if(entry.status==='Sending'){stopped=true;state.config.enabled=false;entry.status='Unconfirmed';entry.reason='Previous process stopped. Check provider log.'}if(stopped)state.pausedReason='Previous process stopped during a send. Check provider history before re-enabling.'}
 function waStatus(){return state?{enabled:!!state.config.enabled,hasKey:!!state.config.key,blocked,pausedReason:state.pausedReason||'',autoPaused:!!state.pausedReason&&!state.config.enabled}:{enabled:false,hasKey:false,blocked,pausedReason:'',autoPaused:false}}
 function commit(next){store.write(next);state=next}
 function session(k){
  localFiles.login(state.raw,k);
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
  if(route==='info')return {exists:!!state,rules,config:defaults(),local};
  if(route==='create'){
   requireOk(!state&&(local||allowRemoteSetup),'Set up the gym locally first.',403);checkData(b);
   const k=keyFor(b.raw,b.password);unpack(b.raw,k);
   commit({...createPassword(b.password),raw:b.raw,snapshot:b.snapshot,rev:1,config:defaults(),history:{}});localFiles.protect(state.raw,true);
   return session(k);
  }
  requireOk(state,'Set up the gym first');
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
  requireOk(b.rev===state.rev,'Data changed in another tab. Reload before editing.',409);
  if(route==='password'){
   requireOk(!sending,'Wait for the current send to finish.');
   attempts=attempts.filter(t=>t>now-300000);requireOk(attempts.length<8,'Too many attempts. Try again in five minutes.',429);
   attempts.push(now);
   requireOk(typeof b.currentPassword==='string'&&b.currentPassword.length<=60&&crypto.timingSafeEqual(password(b.currentPassword,state.salt),Buffer.from(state.digest,'hex')),'Current password is incorrect.',403);
   attempts=[];checkData(b);
   const k=keyFor(b.raw,b.password);unpack(b.raw,k);
   commit({...state,...createPassword(b.password),raw:b.raw,snapshot:b.snapshot,rev:state.rev+1});
   sessions.clear();localFiles.saved(state.raw);return session(k);
  }
  if(route==='save'||route==='restore'){
   checkData(b);
   const restore=route==='restore';
   if(restore)requireOk(!sending,'Wait for the current send to finish.');
   let k;
   if(restore){k=keyFor(b.raw,b.password);unpack(b.raw,k);localFiles.prior(state.raw)}
   const next={...state,rev:state.rev+1,raw:b.raw,snapshot:b.snapshot,...(restore?{...createPassword(b.password),config:defaults(),history:{},pausedReason:'',consecutiveRejects:0}:{})};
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
 return http.createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',policy);res.setHeader('Referrer-Policy','no-referrer');
  try{
   if((req.method==='GET'||req.method==='HEAD')&&req.url==='/healthz'){return res.end(req.method==='HEAD'?'':JSON.stringify({ok:true}))}
   if(req.method==='GET'&&req.url==='/favicon.ico'){res.statusCode=204;return res.end()}
   if(req.method==='GET'&&req.headers.host==='localhost:'+port){res.statusCode=302;res.setHeader('Location',base+'/');return res.end()}
   let local=req.headers.host===new URL(base).host;
   requireOk(local||(external&&req.headers.host===new URL(external).host),'Invalid host',403);
   if(req.method==='GET'&&(req.url==='/'||req.url.startsWith('/?'))){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(html)}
   requireOk(req.method==='POST'&&/^\/api\/[a-z]+$/.test(req.url)&&req.headers.origin===(local?base:external)&&req.headers['content-type']==='application/json','Invalid request',403);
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
 const host=process.env.GYMPILOT_HOST||(process.env.RENDER?'0.0.0.0':'127.0.0.1');
 const dir=process.env.GYMPILOT_HOME||path.join(os.homedir(),'.gympilot-pro');
 const ext=process.env.GYMPILOT_ORIGIN||process.env.RENDER_EXTERNAL_URL||'';
 const allowRemoteSetup=process.env.GYMPILOT_ALLOW_REMOTE_SETUP==='1';
 if(ext&&(!ext.startsWith('https://')||new URL(ext).origin!==ext))throw Error('Set an HTTPS origin without trailing slash.');
 let app=create({store:disk(dir),allowRemoteSetup}),srv=server(app,port,ext);
 srv.on('error',e=>{console.error(e.code==='EADDRINUSE'?'Port in use. Check for another GymPilot window.':'Could not start the gym server.');process.exitCode=1});
 srv.listen(port,host,()=>{
  const url=ext||'http://127.0.0.1:'+port;
  console.log('GymPilot Pro   '+url+'\nKeep this window running for reminders. Press Ctrl+C to stop.');
  if(host==='127.0.0.1'&&process.argv.includes('--open')&&process.platform==='win32')require('node:child_process').spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{stdio:'ignore'}).unref();
  app.run().catch(()=>console.error('Check local storage and restart.'));
  setInterval(()=>app.run().catch(()=>console.error('Scheduler stopped. Check disk space and restart.')),5000);
 });
}

