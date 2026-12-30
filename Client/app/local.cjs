
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {report}=require('./excel.cjs');
const {day}=require('./messages.cjs');
function atomic(file,data){
 const dir=path.dirname(file);
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const temp=file+'.'+crypto.randomUUID()+'.tmp';
 try{
  fs.writeFileSync(temp,data,{flag:'wx',mode:0o600,flush:true});
  fs.renameSync(temp,file)
 }finally{try{fs.unlinkSync(temp)}catch{}}
}
function keyFor(raw,password){
 return crypto.pbkdf2Sync(password,Buffer.from(JSON.parse(raw).salt,'base64'),600000,32,'sha256')
}
function unpack(raw,key){
 const x=JSON.parse(raw),data=Buffer.from(x.data,'base64'),decipher=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(x.iv,'base64'));
 decipher.setAuthTag(data.subarray(-16));
 const parsed=JSON.parse(Buffer.concat([decipher.update(data.subarray(0,-16)),decipher.final()]).toString('utf8'));
 if(parsed.version!==1||!['members','leads','payments','visits','plans'].every(p=>Array.isArray(parsed[p])))throw Error('Invalid data');
 return parsed
}
function files(dir,clock,writer=atomic){
 const excel=path.join(dir,'Reports','GymPilot.xlsx'),backups=path.join(dir,'Backups');
 let lastBackup='',lastReport='',retryAt=0,key=null,pending=null;
 const info={excel,backups,excelTime:null,backupTime:null,excelError:'',backupError:''};
 function protect(raw,force=false){
  const now=clock(),date=day(now);
  if(!force&&lastBackup===date&&!info.backupError)return;
  try{
   writer(path.join(backups,'GymPilot-'+date+'.json'),raw);
   info.backupTime=now;info.backupError='';lastBackup=date
  }catch{info.backupError='Backup pending. Check available storage and folder permissions.'}
 }
 function prior(raw){writer(path.join(backups,'Before-restore-'+clock()+'-'+crypto.randomUUID().slice(0,8)+'.json'),raw)}
 function refresh(raw,force=false){
  const now=clock(),date=day(now);
  if(!force&&(!key&&!pending||now<retryAt||lastReport===date&&!info.excelError&&fs.existsSync(excel)))return;
  try{
   if(key&&(!pending||force||date!==pending.day)){
    pending=null;
    pending={day:date,data:report(unpack(raw,key),now)};
   }
   if(!pending)return;
   writer(excel,pending.data);lastReport=pending.day;pending=null;info.excelTime=now;info.excelError='';retryAt=0;
  }catch(e){
   info.excelError=['EPERM','EBUSY','EACCES'].includes(e.code)?'Excel update pending. Close the workbook and check folder access.':'Excel update pending. Check storage and permissions.';
   retryAt=now+15000;
  }
 }
 function lock(){if(key)key.fill(0);key=null}
 function login(raw,k){lock();key=k;pending=null;refresh(raw,true)}
 function saved(raw){protect(raw,true);refresh(raw,true)}
 function tick(raw){protect(raw);refresh(raw)}
 function download(raw){return report(unpack(raw,key),clock())}
 return {login,saved,tick,protect,prior,lock,download,status:()=>({...info})}
}
module.exports={files,keyFor,unpack,atomic};

