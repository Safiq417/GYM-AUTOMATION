
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {server,create,disk}=require('../Client/app/server.cjs');
const {defaults,send,jobs,rules}=require('../Client/app/messages.cjs');
const source=fs.readFileSync(path.join(__dirname,'../Client/app/desk.html'),'utf8').split('<script>')[1].split('</script>')[0];
const nodes={},memory={},events={};
const document={addEventListener(k,fn){events[k]=fn},querySelector(s){return nodes[s]??={querySelector(){return null},classList:{remove(){},toggle(){},add(){}},contains(){return false},append(){},close(){}}},body:{append(){}}};
function frontend(){
 const test=async()=>{
 info={exists:false};boot();for(page of pages){draw();assert(main.innerHTML.length>200)}
 assert.equal(validThrough('2026-12-30',{months:1}),'2027-01-29');
 assert.equal(validThrough('2027-01-31',{months:1}),'2027-02-28');
 assert.equal(validThrough('2028-01-31',{months:1}),'2028-02-29');
 assert.equal(validThrough('2026-12-01',{months:3}),'2027-02-28');
 assert.equal(validThrough('2027-07-15',{months:3}),'2027-10-14');
 assert.equal(validThrough('2027-07-15',{days:90}),'2027-10-12');
 db=initial();page='Overview';let v;modal=(t,html,send)=>{v=send};say=()=>{};
 D.querySelector=()=>({elements:{duration:{validity:{valid:true},value:'3'},unit:{value:'Months'},plan:{value:'Monthly'},fee:{},paid:{}}});
 plan();v({name:'Gold',duration:'3',unit:'Months',fee:'3200'});
 assert.equal(db.plans.at(-1).fee,3200);assert.equal(db.plans.at(-1).months,3);
 enroll();v({name:'Sample',phone:'9000000001',start:today,plan:'Monthly',fee:'1500',paid:'1200',mode:'UPI',opt:'on'});
 let m=db.members[0];assert.equal(m.due,300);assert.equal(tasks()[0].i,1);
 let click=a=>events.click({target:{closest:()=>({dataset:{a}})}});
 await click('visit:'+m.id);await click('visit:'+m.id);assert.equal(db.visits.length,1);
 collect(m);v({amount:'300',mode:'Cash'});assert.equal(uid(m.id).due,0);assert.equal(sum(db.payments),1500);
 enroll(uid(m.id));v({plan:'Gold',paid:'3200',fee:'3200',mode:'UPI'});assert.equal(uid(m.id).end,validThrough(shift(m.end,1),{months:3}));
 let prior=uid(m.id).end;plan('4');v({name:'New plan',duration:'7',unit:'Days',fee:'500',archived:'on'});assert.equal(uid(m.id).end,prior);
 contact(null,true);v({name:'Lead',phone:'9100000000',next:today,stage:'New'});assert.equal(snapshot(db).leads.length,0);
 enroll(null,db.leads[0]);v({name:'Lead',phone:'9100000000',plan:'Quarterly',start:today,paid:'0',fee:'3900',mode:'Cash'});assert.equal(db.leads[0].stage,'Joined');
 assert.equal(snapshot(db).members.length,1);assert.equal(snapshot(db).members[0].receipts.length,3);
 let s=b64(rand(16)),k=await derive(pass,s),raw=await seal(db,k,s);assert.deepEqual((await openClub(raw,pass))[0],db);
 await assert.rejects(openClub(raw,'no'));return raw;
 };
 return new Function('document','localStorage','innerWidth','window','events','assert','setInterval','pass',source.split('async function start(){')[0]+';return ('+test.toString()+')()')(document,{getItem:k=>memory[k]??null,setItem:(k,v)=>memory[k]=v},1300,{scrollTo(){}},events,assert,()=>{},pw)
}
const pw=crypto.randomUUID();
async function main(){
 const raw=await frontend();console.log('PASS: plans, calendar edges, renewals, lead conversion, attendance, payments, backup');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gympilot-qa-'));
 let store=disk(dir),now=Date.parse('2027-04-20T06:00:00Z'),calls=[],reject=false;
 const transport=async(url,o)=>{
  const p=JSON.parse(o.body);calls.push({url,p,auth:o.headers.Authorization});
  return {ok:!reject,status:reject?400:200,json:async()=>reject?{error:{code:132000}}:url.includes('interakt')?{result:true,id:'ok'}:{messages:[{id:'accepted'}]}};
 };
 let app=create({store,transport,clock:()=>now});
 const srv=server(app,4391);
 async function request(route,body,token='',origin='http://127.0.0.1:4391'){
  const req={method:route?'POST':'GET',url:route?'/api/'+route:'/',headers:{host:'127.0.0.1:4391',origin,'content-type':'application/json','x-session':token},async *[Symbol.asyncIterator](){yield Buffer.from(JSON.stringify(body||{}))}};
  const res={statusCode:200,headers:{},setHeader(h,v){this.headers[h]=v},end(v){this.data=route?JSON.parse(v):v}};
  await srv.listeners('request')[0](req,res);return res;
 }
 const root=await request('');assert(root.data.includes('GymPilot Pro'));assert(root.headers['Content-Security-Policy'].includes(crypto.createHash('sha256').update(source.replace(/\r\n/g,'\n')).digest('base64')));
 assert.equal((await request('info',{},'','http://elsewhere.invalid')).statusCode,403);
 const m={id:'a',name:'Test',phone:'9876543210',opt:true,promos:true,end:'2027-04-23',last:'2027-03-20',due:500,dueFrom:'2027-04-19',created:now,plan:'Gold',receipts:[{amount:1500,no:17,id:'abc',at:now}]};
 const s={members:[m],leads:[{...m,id:'lead',next:'2027-04-20',stage:'New'}],done:{},ahead:7,inactive:14,gym:'Test Gym'};
 let data={password:pw,raw,snapshot:s},created=(await request('create',data)).data,t=created.token;
 assert(t);assert.equal((await request('panel')).statusCode,401);assert.equal((await request('login',{password:'incorrect'})).statusCode,403);
 const config=defaults();config.key=crypto.randomUUID();config.enabled=true;config.types.trial.on=config.types.inactive.on=true;
 let panel=(await request('config',{rev:1,config},t)).data;assert.equal(panel.rev,2);
 assert(!JSON.stringify(panel).includes(config.key));assert.equal((await request('save',{...data,rev:1},t)).statusCode,409);
 let state=store.read();assert.equal(jobs(state,now).length,6);
 assert.equal(jobs(state,now-5*3600000).filter(j=>!j.instant).length,0);
 assert.equal(jobs({...state,snapshot:{...s,members:[{...m,opt:false}],leads:[]}},now).length,0);
 assert.equal(jobs({...state,snapshot:{...s,members:[{...m,promos:false}],leads:[]}},now).length,4);
 assert.equal(jobs({...state,snapshot:{...s,members:[{...m,sample:true}],leads:[]}},now).length,0);
 assert.equal(jobs({...state,snapshot:{...s,members:[{...m,archived:true}],leads:[]}},now).length,0);
 assert.equal(jobs({...state,snapshot:{...s,members:[{...m,frozenUntil:'2027-04-25'}],leads:[]}},now).length,4);
 for(let i=0;i<9;i++)await app.run();
 assert.equal(calls.length,6);assert(calls.every(x=>x.auth==='Basic '+config.key&&x.p.countryCode==='+91'));
 assert.deepEqual(calls[1].p.template.bodyValues,['Test','Test Gym','1500','17']);
 store.close();store=disk(dir);app=create({store,transport,clock:()=>now});await app.run();assert.equal(calls.length,6);
 assert(!fs.readFileSync(path.join(dir,'desk.sqlite')).includes(config.key));
 t=(await app.handle('login',{password:pw})).token;
 const meta={...config,provider:'Meta',sender:'1234567890',key:crypto.randomUUID()};
 await app.handle('config',{config:meta,rev:2},t);
 await app.handle('test',{rev:3,kind:'receipt',phone:m.phone,consent:true},t);
 assert(calls.at(-1).url.endsWith('/1234567890/messages'));assert(calls.at(-1).auth==='Bearer '+meta.key);
 assert.equal(calls.at(-1).p.template.components[0].parameters.length,4);
 await app.handle('save',{...data,rev:3,snapshot:{...s,members:[{...m,id:'other'}]}},t);
 let bad={...data,password:pw};
 let resLocalhost={statusCode:200,headers:{},setHeader(h,v){this.headers[h]=v},end(v){this.data=v}};
 await srv.listeners('request')[0]({method:'GET',url:'/',headers:{host:'localhost:4391'}},resLocalhost);
 assert.equal(resLocalhost.statusCode,302);assert.equal(resLocalhost.headers.Location,'http://127.0.0.1:4391/');
 let resFav={statusCode:200,headers:{},setHeader(h,v){this.headers[h]=v},end(v){this.data=v}};
 await srv.listeners('request')[0]({method:'GET',url:'/favicon.ico',headers:{host:'127.0.0.1:4391'}},resFav);
 assert.equal(resFav.statusCode,204);
 const recErr=await send(meta,{type:'welcome',phone:m.phone,values:['fake']},async()=>({ok:false,status:400,json:async()=>({error:{code:131026}})}));
 assert.equal(recErr.recipientOnly,true);assert.equal(recErr.authError,false);
 const authErr=await send(meta,{type:'welcome',phone:m.phone,values:['fake']},async()=>({ok:false,status:401,json:async()=>({error:{code:190}})}));
 assert.equal(authErr.authError,true);
 reject=true;await app.run();assert.equal(store.read().config.enabled,false);assert.equal(calls.length,8);assert(store.read().pausedReason);
 await app.run();assert.equal(calls.length,8);
 assert.equal((await send(meta,{type:'welcome',phone:m.phone,values:['fake']},async()=>{throw Error()})).status,'Unconfirmed');
 const verOk=await app.handle('verify',{password:pw},t);assert.equal(verOk.ok,true);
 await assert.rejects(()=>app.handle('verify',{password:'wrong-pass'},t));
 await app.handle('restore',{...data,rev:4},t);assert.equal(store.read().config.key,'');
 store.close();
 assert(fs.existsSync(path.join(dir,'Reports','GymPilot.xlsx')));
 for(const sub of ['Reports','Backups']){
  const folder=path.join(dir,sub);
  for(const file of fs.readdirSync(folder))fs.unlinkSync(path.join(folder,file));
  fs.rmdirSync(folder);
 }
 for(let file of ['desk.sqlite','local.key'])fs.unlinkSync(path.join(dir,file));fs.rmdirSync(dir);
 console.log('PASS: HTTP handlers, auth, revision checks, SQLite restart, 6 triggers, time window, opt-ins, deduplication, both simulated providers, rejected requests, restore. No traffic to providers.');
}
main().catch(e=>{console.error(e);process.exitCode=1});

