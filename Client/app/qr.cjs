'use strict';
// Zero-dependency ISO/IEC 18004 QR Code SVG generator (Versions 1-8, Byte mode, ECC Level M)
const SPEC=[
 null,
 {size:21,data:16,ecc:10,blocks:[16],align:[]},
 {size:25,data:28,ecc:16,blocks:[28],align:[6,18]},
 {size:29,data:44,ecc:26,blocks:[44],align:[6,22]},
 {size:33,data:64,ecc:18,blocks:[32,32],align:[6,26]},
 {size:37,data:86,ecc:24,blocks:[43,43],align:[6,30]},
 {size:41,data:108,ecc:16,blocks:[27,27,27,27],align:[6,34]},
 {size:45,data:124,ecc:18,blocks:[31,31,31,31],align:[6,22,38]},
 {size:49,data:154,ecc:22,blocks:[38,38,39,39],align:[6,24,42]}
];
const EXP=new Uint8Array(512),LOG=new Uint8Array(256);
for(let i=0,x=1;i<255;i++){EXP[i]=x;EXP[i+255]=x;LOG[x]=i;x<<=1;if(x&256)x^=0x11d}
const gfMul=(a,b)=>a&&b?EXP[LOG[a]+LOG[b]]:0;
function rsPoly(deg){
 let p=[1];
 for(let i=0;i<deg;i++){
  const q=new Array(p.length+1).fill(0);
  for(let j=0;j<p.length;j++){q[j]^=p[j];q[j+1]^=gfMul(p[j],EXP[i])}
  p=q;
 }
 return p;
}
function rsEncode(data,eccLen){
 const g=rsPoly(eccLen),rem=new Uint8Array(eccLen);
 for(const b of data){
  const f=b^rem[0];
  for(let i=0;i<eccLen-1;i++)rem[i]=rem[i+1]^gfMul(g[i+1],f);
  rem[eccLen-1]=gfMul(g[eccLen],f);
 }
 return rem;
}
function bchFormat(mask){
 // ECC Level M = 00
 const d=mask<<10;let r=d;
 for(let i=14;i>=10;i--)if((r>>>i)&1)r^=0x537<<(i-10);
 return ((d|r)^0x5412)&0x7fff;
}
function bchVersion(ver){
 const d=ver<<12;let r=d;
 for(let i=17;i>=12;i--)if((r>>>i)&1)r^=0x1f25<<(i-12);
 return (d|r)&0x3ffff;
}
function encodeBytes(text){
 const bytes=Buffer.from(String(text),'utf8');
 let ver=1;
 while(ver<SPEC.length&&bytes.length+2>SPEC[ver].data)ver++;
 if(ver>=SPEC.length)throw Error('QR data too long (max 152 bytes)');
 const sp=SPEC[ver];
 const bits=[];
 const push=(val,len)=>{for(let i=len-1;i>=0;i--)bits.push((val>>>i)&1)};
 push(0b0100,4);
 push(bytes.length,8);
 for(const b of bytes)push(b,8);
 const maxBits=sp.data*8;
 for(let i=0;i<4&&bits.length<maxBits;i++)bits.push(0);
 while(bits.length%8)bits.push(0);
 const cw=[];
 for(let i=0;i<bits.length;i+=8){let v=0;for(let j=0;j<8;j++)v=(v<<1)|bits[i+j];cw.push(v)}
 let padIdx=0;
 while(cw.length<sp.data)cw.push(padIdx++%2?0x11:0xec);
 const dataBlocks=[],eccBlocks=[];
 let off=0;
 for(const len of sp.blocks){
  const blk=cw.slice(off,off+len);off+=len;
  dataBlocks.push(blk);eccBlocks.push(Array.from(rsEncode(blk,sp.ecc)));
 }
 const out=[];
 const maxD=Math.max(...sp.blocks);
 for(let i=0;i<maxD;i++)for(const b of dataBlocks)if(i<b.length)out.push(b[i]);
 for(let i=0;i<sp.ecc;i++)for(const b of eccBlocks)out.push(b[i]);
 return {ver,sp,codewords:out};
}
const MASKS=[
 (r,c)=>(r+c)%2===0,
 (r)=>r%2===0,
 (r,c)=>c%3===0,
 (r,c)=>(r+c)%3===0,
 (r,c)=>(Math.floor(r/2)+Math.floor(c/3))%2===0,
 (r,c)=>((r*c)%2+(r*c)%3)===0,
 (r,c)=>(((r*c)%2+(r*c)%3)%2)===0,
 (r,c)=>(((r+c)%2+(r*c)%3)%2)===0
];
function buildBase(ver,sp){
 const n=sp.size,m=Array.from({length:n},()=>new Int8Array(n)),fn=Array.from({length:n},()=>new Uint8Array(n));
 const setFn=(r,c,v)=>{if(r>=0&&r<n&&c>=0&&c<n){m[r][c]=v?1:0;fn[r][c]=1}};
 const finder=(r0,c0)=>{
  for(let r=-1;r<=7;r++)for(let c=-1;c<=7;c++){
   const inside=r>=0&&r<=6&&c>=0&&c<=6;
   const dark=inside&&(r===0||r===6||c===0||c===6||(r>=2&&r<=4&&c>=2&&c<=4));
   setFn(r0+r,c0+c,dark);
  }
 };
 finder(0,0);finder(0,n-7);finder(n-7,0);
 for(let i=8;i<n-8;i++){setFn(6,i,i%2===0);setFn(i,6,i%2===0)}
 const a=sp.align;
 for(const r0 of a)for(const c0 of a){
  if((r0===6&&c0===6)||(r0===6&&c0===n-7)||(r0===n-7&&c0===6))continue;
  for(let r=-2;r<=2;r++)for(let c=-2;c<=2;c++)setFn(r0+r,c0+c,Math.max(Math.abs(r),Math.abs(c))!==1);
 }
 setFn(n-8,8,true);
 // Reserve format areas
 for(let i=0;i<9;i++){if(!fn[8][i])setFn(8,i,false);if(!fn[i][8])setFn(i,8,false)}
 for(let i=0;i<8;i++){setFn(8,n-1-i,false);setFn(n-1-i,8,false)}
 if(ver>=7){
  const v=bchVersion(ver);
  for(let i=0;i<18;i++){
   const bit=(v>>>i)&1,r=Math.floor(i/3),c=n-11+(i%3);
   setFn(r,c,bit);setFn(c,r,bit);
  }
 }
 return {m,fn,n};
}
function applyFormat(m,n,mask){
 const f=bchFormat(mask);
 for(let i=0;i<=5;i++)m[8][i]=(f>>>(14-i))&1;
 m[8][7]=(f>>>8)&1;m[8][8]=(f>>>7)&1;m[7][8]=(f>>>6)&1;
 for(let i=9;i<15;i++)m[14-i][8]=(f>>>(14-i))&1;
 for(let i=0;i<8;i++)m[8][n-1-i]=(f>>>i)&1;
 for(let i=8;i<15;i++)m[n-15+i][8]=(f>>>i)&1;
 m[n-8][8]=1;
}
function penalty(m,n){
 let p=0;
 for(let r=0;r<n;r++){
  let run=1;
  for(let c=1;c<n;c++){if(m[r][c]===m[r][c-1])run++;else{if(run>=5)p+=run-2;run=1}}
  if(run>=5)p+=run-2;
 }
 for(let c=0;c<n;c++){
  let run=1;
  for(let r=1;r<n;r++){if(m[r][c]===m[r-1][c])run++;else{if(run>=5)p+=run-2;run=1}}
  if(run>=5)p+=run-2;
 }
 for(let r=0;r<n-1;r++)for(let c=0;c<n-1;c++){
  const v=m[r][c];if(v===m[r][c+1]&&v===m[r+1][c]&&v===m[r+1][c+1])p+=3;
 }
 return p;
}
function matrix(text){
 const {ver,sp,codewords}=encodeBytes(text);
 const {m:base,fn,n}=buildBase(ver,sp);
 const bits=[];
 for(const cw of codewords)for(let i=7;i>=0;i--)bits.push((cw>>>i)&1);
 let idx=0,up=true;
 for(let col=n-1;col>0;col-=2){
  if(col===6)col=5;
  for(let k=0;k<n;k++){
   const r=up?n-1-k:k;
   for(let d=0;d<2;d++){
    const c=col-d;
    if(!fn[r][c]){base[r][c]=idx<bits.length?bits[idx++]:0}
   }
  }
  up=!up;
 }
 let best=null,bestScore=Infinity;
 for(let mask=0;mask<8;mask++){
  const cand=base.map(row=>Int8Array.from(row));
  for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(!fn[r][c]&&MASKS[mask](r,c))cand[r][c]^=1;
  applyFormat(cand,n,mask);
  const s=penalty(cand,n);
  if(s<bestScore){bestScore=s;best=cand}
 }
 return {size:n,modules:best};
}
function qrSvg(text,px=220,margin=4){
 const {size,modules}=matrix(text),total=size+margin*2;
 let d='';
 for(let r=0;r<size;r++)for(let c=0;c<size;c++)if(modules[r][c])d+=`M${c+margin},${r+margin}h1v1h-1z`;
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${px}" height="${px}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path d="${d}" fill="#102b25"/></svg>`;
}
module.exports={qrSvg,matrix};
