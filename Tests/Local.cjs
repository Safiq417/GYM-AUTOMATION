
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{once}=require('node:events');
const {disk,create,server}=require('../Client/app/server.cjs');
const {atomic,unpack,keyFor}=require('../Client/app/local.cjs');
const {jobs,defaults}=require('../Client/app/messages.cjs');
const {inflateRawSync,crc32}=require('node:zlib');
function parts(buf){
 const out={};let pos=0;
 while(buf.readUInt32LE(pos)===0x04034b50){
  const size=buf.readUInt32LE(pos+18),len=buf.readUInt16LE(pos+26),begin=pos+30+len;
  const name=buf.toString('utf8',pos+30,begin),xml=inflateRawSync(buf.subarray(begin,begin+size));
  assert.equal(crc32(xml),buf.readUInt32LE(pos+14));out[name]=xml.toString('utf8');pos=begin+size
 }
 return out
}
const pw=crypto.randomUUID(),salt=crypto.randomBytes(16).toString('base64'),key=crypto.pbkdf2Sync(pw,Buffer.from(salt,'base64'),600000,32,'sha256');
function seal(d){
 const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);
 return JSON.stringify({format:'GymPilot-1',salt,iv:iv.toString('base64'),data:Buffer.concat([c.update(JSON.stringify(d)),c.final(),c.getAuthTag()]).toString('base64')})
}
async function main(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gym-local-'));
 let now=Date.parse('2026-12-30T11:30:00+05:30'),locked=false,store=disk(dir),calls=0,offline=true;
 const options={clock:()=>now,writer(file,data){if(locked&&file.endsWith('.xlsx'))throw Object.assign(Error(),{code:'EBUSY'});atomic(file,data)},
  transport:async()=>{calls++;if(offline)throw Object.assign(Error(),{cause:{code:'ENETUNREACH'}});return {ok:true,json:async()=>({result:true,id:'simulated'})}}};
 let app=create({store,...options});
 const net=require('node:net'),probe=net.createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(r=>probe.close(r));
 const srv=server(app,port),base='http://127.0.0.1:'+port;
 srv.listen(port,'127.0.0.1');await once(srv,'listening');
 let token='',rev=0;
 async function api(route,b={}){
  const res=await fetch(base+'/api/'+route,{method:'POST',headers:{Origin:base,'Content-Type':'application/json','X-Session':token},body:JSON.stringify({rev,...b})});
  const result=await res.json();assert.equal(res.status,200,result.error||'HTTP '+route);
  token=result.token||token;rev=result.rev||rev;return result
 }
 const data={version:1,gym:'Sample Gym',owner:'Owner',members:[],payments:[],visits:[],plans:[{name:'Monthly',months:1,fee:1500}],expenses:[],leads:[],done:{},ahead:7,inactive:14,seq:0};
 function body(){return {raw:seal(data),snapshot:{gym:data.gym,members:data.members.filter(x=>x.opt&&!x.archived),leads:[],ahead:7,inactive:14,done:{}}}}
 try{
  const r=await fetch(base);assert.equal(r.status,200);assert((await r.text()).includes('Excel & daily backup'));
  assert.equal((await api('info')).exists,false);
  const {files:f}=await api('create',{...body(),password:pw});
  const today=path.join(f.backups,'GymPilot-2026-12-30.json');assert(fs.existsSync(f.excel)&&fs.existsSync(today));
  const before=fs.readFileSync(f.excel);locked=true;
  const config=defaults();config.key=crypto.randomUUID();config.enabled=true;await api('config',{config});
  let m={id:'m1',name:'Sample Member',phone:'9000000000',joined:'2026-12-30',end:'2027-01-29',plan:'Monthly',opt:true,created:now+1,due:300,dueFrom:'2026-12-30',terms:[{start:'2026-12-30',end:'2027-01-29',fee:1500,paid:1200,plan:'Monthly'}]};
  data.members.push(m);data.payments.push({id:'p1',no:1,mid:'m1',amount:1200,date:'2026-12-30',plan:'Monthly',mode:'UPI',balance:300});
  data.visits.push({mid:'m1',t:now,day:'2026-12-30'});
  data.expenses.push({id:'e1',date:'2026-12-30',amount:200,category:'Supplies',mode:'Cash',note:'=1+1 & cleaning <supplies>'});
  data.leads.push({id:'l1',name:'Sample Lead',phone:'9000000001',source:'Walk-in',next:'2026-12-31',stage:'Trial'});
  const saved=await api('save',body());assert(saved.files.excelError);assert.deepEqual(before,fs.readFileSync(f.excel));
  const raw=fs.readFileSync(today,'utf8');assert.deepEqual(unpack(raw,keyFor(raw,pw)),data);
  assert(!raw.includes(m.name));assert.equal(store.read().raw,raw);
  locked=false;now+=16000;await app.run();assert.equal(calls,1);assert.equal(store.read().config.enabled,true);
  assert.equal((await api('files')).excelError,'');
  const book=fs.readFileSync(f.excel),sheets=parts(book);
  assert.equal(Object.keys(sheets).length,12);
  assert.match(sheets['xl/worksheets/sheet1.xml'],/<f>B4-C4<\/f><v>1000<\/v>/);
  assert.match(sheets['xl/worksheets/sheet3.xml'],/<c r="H4"[^>]+><v>300<\/v>/);
  assert(!sheets['xl/worksheets/sheet6.xml'].includes('<f>'));
  assert(!Object.values(sheets).join('').includes(config.key));
  if(process.argv.includes('--fixture'))fs.writeFileSync('Fixture.xlsx',book,{flag:'wx'});
  assert.deepEqual(Buffer.from((await api('excel')).content,'base64'),book);
  console.log('PASS: HTTP server, real SQLite, Excel lock and retry, totals, all 7 tabs, backup decryption, literal cell text');
  await api('logout');
  store.close();store=disk(dir);app=create({store,...options});offline=false;
  now+=36*3600000;await app.run();assert.equal(calls,2);await app.run();assert.equal(calls,2);
  assert(fs.existsSync(path.join(f.backups,'GymPilot-2026-12-31.json')));
  const a=await app.handle('login',{password:pw});assert.equal(a.raw,raw);
  m.due=0;data.payments.push({id:'p2',no:2,mid:'m1',amount:300,date:'2026-12-31',plan:'Balance payment',mode:'Cash',balance:0});
  data.payments.push({id:'p3',no:3,mid:'m1',amount:999,date:'2026-12-31',plan:'Wrong entry',mode:'Cash',balance:0,voided:true,voidReason:'Duplicate'});
  data.expenses.push({id:'e2',date:'2026-12-31',amount:50,category:'Other',mode:'Cash',note:'Newer expense'});
  data.members.push({id:'m2',name:'Frozen Member',phone:'9000000002',joined:'2026-12-01',end:'2027-02-01',plan:'Monthly',due:0,frozenUntil:'2027-01-10',terms:[{start:'2026-12-01',end:'2027-02-01',fee:1500,paid:1500,plan:'Monthly'}]});
  data.members.push({id:'m3',name:'Old Member',phone:'9000000003',joined:'2026-10-01',end:'2026-11-01',plan:'Monthly',due:0,archived:true,terms:[{start:'2026-10-01',end:'2026-11-01',fee:1500,paid:1500,plan:'Monthly'}]});
  await app.handle('save',{rev:a.rev,...body()},a.token);
  const updatedSheets=parts(fs.readFileSync(f.excel));
  assert.match(updatedSheets['xl/worksheets/sheet1.xml'],/<f>B4-C4<\/f><v>1250<\/v>/);
  assert(updatedSheets['xl/worksheets/sheet5.xml'].includes('[VOIDED 2026-12-31'));
  assert(updatedSheets['xl/worksheets/sheet3.xml'].includes('Frozen'));
  assert(updatedSheets['xl/worksheets/sheet3.xml'].includes('Archived'));
  assert(updatedSheets['xl/worksheets/sheet6.xml'].indexOf('Newer expense')<updatedSheets['xl/worksheets/sheet6.xml'].indexOf('cleaning'));
  // Test password change keeps data intact and rejects old password
  const pw2=crypto.randomUUID(),salt2=crypto.randomBytes(16).toString('base64'),key2=crypto.pbkdf2Sync(pw2,Buffer.from(salt2,'base64'),600000,32,'sha256');
  const iv2=crypto.randomBytes(12),c2=crypto.createCipheriv('aes-256-gcm',key2,iv2);
  const raw2=JSON.stringify({format:'GymPilot-1',salt:salt2,iv:iv2.toString('base64'),data:Buffer.concat([c2.update(JSON.stringify(data)),c2.final(),c2.getAuthTag()]).toString('base64')});
  const chg=await app.handle('password',{rev:a.rev+1,currentPassword:pw,password:pw2,raw:raw2,snapshot:body().snapshot},a.token);
  assert(chg.token);
  await assert.rejects(()=>app.handle('login',{password:pw}));
  assert((await app.handle('login',{password:pw2})).token);
  now=Date.parse('2027-01-01T11:00:00+05:30');await app.run();assert.equal(calls,2);
  assert(fs.existsSync(path.join(f.backups,'GymPilot-2027-01-01.json')));assert.equal(fs.readFileSync(today,'utf8'),raw);
  console.log('PASS: offline connection, restart catch-up, no duplicate welcome, paid balance suppression, voided payments, frozen/archived Excel, expenses sort, password change, daily rollover');
 }finally{
  await new Promise(r=>srv.close(r));store.close();
  for(const sub of ['Reports','Backups']){
   let p=path.join(dir,sub);if(!fs.existsSync(p))continue;
   for(const file of fs.readdirSync(p))fs.unlinkSync(path.join(p,file));fs.rmdirSync(p)
  }
  for(const file of ['local.key','desk.sqlite'])fs.unlinkSync(path.join(dir,file));fs.rmdirSync(dir);
 }
}
main().catch(e=>{console.error(e);process.exitCode=1})

