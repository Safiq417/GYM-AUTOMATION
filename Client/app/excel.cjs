
'use strict';
const {deflateRawSync,crc32}=require('node:zlib');
function zip(files){
 const parts=[],dir=[];let pos=0;
 for(let [key,value] of Object.entries(files)){
  const name=Buffer.from(key),src=Buffer.from(value),data=deflateRawSync(src,{level:4});
  let h=Buffer.alloc(30),c=Buffer.alloc(46);
  h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(8,8);h.writeUInt16LE(0x5c21,12);
  h.writeUInt32LE(crc32(src),14);h.writeUInt32LE(data.length,18);h.writeUInt32LE(src.length,22);h.writeUInt16LE(name.length,26);
  c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);h.copy(c,6,4,30);c.writeUInt32LE(pos,42);
  parts.push(h,name,data);dir.push(c,name);pos+=30+name.length+data.length;
 }
 const e=Buffer.alloc(22),d=Buffer.concat(dir);e.writeUInt32LE(0x06054b50);
 e.writeUInt16LE(dir.length/2,8);e.writeUInt16LE(dir.length/2,10);e.writeUInt32LE(d.length,12);e.writeUInt32LE(pos,16);
 return Buffer.concat([...parts,d,e])
}
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships',pkg='http://schemas.openxmlformats.org/package/2006/relationships';
const xml=s=>String(s).toWellFormed().replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const xf=(f,b,n=0)=>`<xf fontId="${f}" fillId="${b}" numFmtId="${n}" borderId="0" xfId="0" applyFill="1" applyFont="1" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>`;
const styles=`<styleSheet xmlns="${ns}"><numFmts count="3"><numFmt numFmtId="164" formatCode="dd mmm yyyy"/><numFmt numFmtId="165" formatCode="&quot;₹&quot;#,##0;[Red](&quot;₹&quot;#,##0);&quot;–&quot;"/><numFmt numFmtId="166" formatCode="mmm yyyy"/></numFmts>
<fonts count="4">${['192E27','FFFFFF','113B30','FFFFFF'].map((c,i)=>'<font>'+(i?'<b/>':'')+'<sz val="'+(i===1?16:11)+'"/><color rgb="FF'+c+'"/><name val="Calibri"/></font>').join('')}</fonts>
<fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${['102B25','DBF6E7','167857','FFFFFF','F0F7F4'].map(c=>'<fill><patternFill patternType="solid"><fgColor rgb="FF'+c+'"/><bgColor indexed="64"/></patternFill></fill>').join('')}</fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf fontId="0" fillId="0" numFmtId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="12">${xf(0,0)}${xf(1,2)}${xf(2,3)}${xf(3,4)}${[5,6].map(b=>[0,164,165,166].map(n=>xf(0,b,n)).join('')).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
const col=i=>String.fromCharCode(i+65),date=s=>s?{v:Date.parse(s+'T00:00:00Z')/86400000+25569,k:1}:null,money=(v,f)=>v==null?null:{v,k:2,f};
function cell(i,r,x,style){
 let v=x,f;
 if(x!=null&&typeof x==='object'){v=x.v;f=x.f;style+=x.k||0}
 const tag='<c r="'+col(i)+r+'" s="'+style+'"';
 if(v==null||v==='')return tag+'/>';
 if(Number.isFinite(v))return tag+'>'+(f?'<f>'+xml(f)+'</f>':'')+'<v>'+v+'</v></c>';
 return tag+' t="inlineStr"><is><t xml:space="preserve">'+xml(v).replace(/_x[0-9a-f]{4}_/gi,v=>'_x005F_'+v.slice(1))+'</t></is></c>';
}
function sheet(title,note,w,head,data){
 const last=col(w.length-1),n=data.length+3;
 if(n>1048576)throw Error('Worksheet full');
 function row(r,values,style,height){return '<row r="'+r+'" ht="'+height+'" customHeight="1">'+values.map((v,i)=>cell(i,r,v,style)).join('')+'</row>'}
 return `<worksheet xmlns="${ns}"><sheetPr><tabColor rgb="FF15875F"/></sheetPr><dimension ref="A1:${last}${n}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
 <cols>${w.map((a,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+a+'" customWidth="1"/>').join('')}</cols>
 <sheetData>${row(1,[title],1,36)}${row(2,[note],2,32)}${row(3,head,3,30)}${data.map((arr,i)=>row(i+4,arr,i%2?8:4,Math.max(24,...arr.map((x,j)=>typeof x==='string'?Math.ceil(x.length/(w[j]*0.85))*17:0)))).join('')}</sheetData>
 <autoFilter ref="A3:${last}${n}"/><mergeCells count="2"><mergeCell ref="A1:${last}1"/><mergeCell ref="A2:${last}2"/></mergeCells><pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup orientation="landscape"/></worksheet>`
}
function report(db,now=Date.now()){
 const stamp=new Date(now+19800000).toISOString(),today=stamp.slice(0,10),when=today+' '+stamp.slice(11,16)+' IST';
 const {members,visits,payments,leads,expenses=[]}=db,byId=new Map(members.map(m=>[m.id,m]));
 const member=id=>byId.get(id)||{},stats=new Map(),months=new Map();
 const month=d=>{const k=d.slice(0,7);if(!months.has(k))months.set(k,{income:0,cost:0,n:0,visits:0});return months.get(k)};
 month(today);
 for(const v of visits){let a=stats.get(v.mid)||{n:0,last:''};a.n++;if(v.day>a.last)a.last=v.day;stats.set(v.mid,a);month(v.day).visits++}
 for(const p of payments)if(!p.voided){let t=month(p.date);t.income+=p.amount;t.n++}
 for(const e of expenses)month(e.date).cost+=e.amount;
 const tabs=[];
 function add(name,note,widths,labels,data){tabs.push({name,xml:sheet(db.gym+'   /   '+name,when+'    •    '+note,widths,labels,data)})}
 function calc(name,letter,size,r,amount){
  const range=l=>name+'!$'+l+'$4:$'+l+'$'+Math.max(4,3+size);
  return (amount?'SUMIFS('+range(amount)+',':'COUNTIFS(')+range(letter)+',">="&A'+r+','+range(letter)+',"<"&DATE(YEAR(A'+r+'),MONTH(A'+r+')+1,1))';
 }
 add('Revenue','Cash profit = fees received minus recorded expenses. Unpaid fees are excluded.',[19,23,22,23,17,16],['Month','Fees received','Expenses','Cash profit','Payments','Check-ins'],[...months.entries()].sort(([a],[b])=>b.localeCompare(a)).map(([k,t],i)=>{
  const r=i+4;return [{...date(k+'-01'),k:3},money(t.income,calc('Payments','B',payments.length,r,'E')),money(t.cost,calc('Expenses','A',expenses.length,r,'C')),money(t.income-t.cost,'B'+r+'-C'+r),{v:t.n,f:calc('Payments','B',payments.length,r)},{v:t.visits,f:calc('Attendance','A',visits.length,r)}]}));
 add('Members','Update records in GymPilot. Changes made in Excel will be overwritten.',[28,18,19,18,17,18,40],['Name','Mobile','Joined','Last check-in','Visits','WhatsApp opt-in','Member ID'],members.map(m=>[m.name+(m.archived?' (Archived)':''),m.phone,date(m.joined),date(stats.get(m.id)?.last),stats.get(m.id)?.n||0,m.opt?'Yes':'No',m.id]));
 add('Membership','One row per term. Total dues appear on the latest term. Blank fees were not recorded in older versions.',[28,17,24,18,18,20,18,18,17],['Member','Mobile','Plan','Term start','Valid through','Term fee','Paid at start','Current dues','Status'],members.flatMap(m=>{
  const terms=m.terms?.length?m.terms:[{plan:m.plan,end:m.end}];
  return terms.map((t,i)=>{const latest=i===terms.length-1;const st=m.archived&&latest?'Archived':m.frozenUntil&&m.frozenUntil>=today&&latest?'Frozen':t.end<today?'Expired':t.start>today?'Upcoming':'Active';return [m.name,m.phone,t.plan,date(t.start),date(t.end),money(t.fee),money(t.paid),money(latest?m.due:null),st]})
 }));
 add('Attendance','One check-in per member per day. All times are in IST.',[20,17,30,20,40],['Date','Time (IST)','Member','Mobile','Member ID'],visits.map(v=>[date(v.day),new Date(v.t+19800000).toISOString().slice(11,16),member(v.mid).name,member(v.mid).phone,v.mid]));
 add('Payments','Each row is money received. Voided payments are kept for audit and excluded from totals.',[14,18,28,17,19,21,32,18],['Receipt','Date','Member','Mobile','Received','Method','Description','Due after'],payments.map(p=>p.voided?[p.no,null,member(p.mid).name,member(p.mid).phone,null,p.mode,'[VOIDED '+p.date+' · ₹'+Number(p.amount).toLocaleString('en-IN')+'] '+(p.voidReason||p.plan||''),money(p.balance)]:[p.no,date(p.date),member(p.mid).name,member(p.mid).phone,money(p.amount),p.mode,p.plan,money(p.balance)]));
 add('Expenses','Spending grouped by payment date. Correct expenses in GymPilot.',[18,24,21,22,47],['Date','Category','Amount','Method','Description'],[...expenses].sort((a,b)=>b.date.localeCompare(a.date)).map(e=>[date(e.date),e.category,money(e.amount),e.mode,e.note]));
 add('Leads','Follow-up dates apply to open enquiries. Only message contacts who opted in.',[28,18,23,19,20,20,20],['Name','Mobile','Source','Stage','Follow-up','WhatsApp opt-in','Trial opt-in'],leads.map(l=>[l.name,l.phone,l.source,l.stage,date(l.next),l.opt?'Yes':'No',l.opt&&l.promos?'Yes':'No']));
 const mime='application/vnd.openxmlformats-officedocument.spreadsheetml.';
 const files={'[Content_Types].xml':`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${mime}sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${mime}styles+xml"/>${tabs.map((_,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="'+mime+'worksheet+xml"/>').join('')}</Types>`,
 '_rels/.rels':`<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
 'xl/workbook.xml':`<workbook xmlns="${ns}" xmlns:r="${rel}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${tabs.map((s,i)=>`<sheet name="${s.name}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
 'xl/_rels/workbook.xml.rels':`<Relationships xmlns="${pkg}">${tabs.map((_,i)=>`<Relationship Id="rId${i+1}" Type="${rel}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="st" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
 'xl/styles.xml':styles};
 tabs.forEach((t,i)=>files['xl/worksheets/sheet'+(i+1)+'.xml']=t.xml);
 return zip(files)
}
module.exports={report};

