/* SPI Scope decoder. Time is in nanoseconds; values are complete logic states. */
(function (root) {
'use strict';
const labels = {
  partial:'Incomplete byte', empty:'No sampled bits', polarity:'Clock not idle at CS assertion',
  overlap:'CS and SCK changed together', unstable:'Data changed on sample edge (check sample resolution)',
  short:'Clock pulse below threshold', gap:'Capture lost events', open:'CS still active at end of capture',
  truncated:'Capture starts with CS active; ignored until released'
};
function median(a) {
  const s = a.slice().sort((x,y)=>x-y), j = Math.floor(s.length/2);
  return s.length % 2 ? s[j] : (s[j-1]+s[j])/2;
}
class Decoder {
  constructor({mode=0, lsb=false, active=0, minPulse=0, onFrame=()=>{}, onNotice=()=>{}}={}) {
    if (![0,1,2,3].includes(mode) || ![0,1].includes(active) || !Number.isFinite(minPulse) || minPulse<0)
      throw new Error('Invalid SPI settings.');
    Object.assign(this,{mode,lsb,active,minPulse,onFrame,onNotice});
    this.idle=mode>>1; this.rising=mode===0||mode===3;
    this.prev=null; this.frame=null; this.id=0; this.idleEdges=0; this.count=0;
  }
  push(r) {
    const p=this.prev, selected=r.cs===this.active;
    if (!Number.isFinite(r.t) || r.t<0 || (p && r.t<p.t) ||
        ![r.cs,r.sck,r.mosi,r.miso].every(x=>x===0||x===1)) throw new Error('Invalid signal row or time order.');
    this.prev=r; this.count++;
    if (!p) {
      if (selected) this.onNotice(labels.truncated);
      return;
    }
    const clock=r.sck!==p.sck, boundary=r.cs!==p.cs;
    if (boundary && selected) {
      this.frame={id:++this.id,start:r.t,end:r.t,bits:0,mosi:[],miso:[],flags:new Set(),
        wave:[r],waveClipped:false,bytesClipped:false,periods:[],lastSample:null,lastClock:null,tx:0,rx:0};
      if (clock) this.frame.flags.add('overlap');
      if (r.sck!==this.idle || p.sck!==this.idle) this.frame.flags.add('polarity');
      return;
    }
    const f=this.frame;
    if (!f) {
      if (!selected && !boundary && clock) this.idleEdges++;
      return;
    }
    if (f.wave.length<4096) f.wave.push(r); else f.waveClipped=true;
    if (boundary) {
      if (clock) f.flags.add('overlap');
      this.close(r.t);
      return;
    }
    if (!clock) return;
    if (f.lastClock!==null && r.t-f.lastClock<this.minPulse) f.flags.add('short');
    f.lastClock=r.t;
    if (Boolean(r.sck)!==this.rising) return;
    if (r.mosi!==p.mosi || r.miso!==p.miso) f.flags.add('unstable');
    if (f.lastSample!==null && r.t>f.lastSample && f.periods.length<2048) f.periods.push(r.t-f.lastSample);
    f.lastSample=r.t;
    const pos=f.bits%8;
    f.tx=this.lsb?(f.tx|(r.mosi<<pos)):((f.tx<<1)|r.mosi);
    f.rx=this.lsb?(f.rx|(r.miso<<pos)):((f.rx<<1)|r.miso);
    if (++f.bits%8===0) {
      if(f.mosi.length<4096){ f.mosi.push(f.tx); f.miso.push(f.rx); } else f.bytesClipped=true;
      f.tx=f.rx=0;
    }
  }
  close(t, flag) {
    const f=this.frame;
    if (!f) return;
    this.frame=null; f.end=t;
    if(flag) f.flags.add(flag);
    if(!f.bits) f.flags.add('empty');
    else if(f.bits%8) f.flags.add('partial');
    const {id,start,end,bits,mosi,miso,wave,waveClipped,bytesClipped,flags,periods}=f;
    this.onFrame({id,start,end,bits,mosi,miso,wave,waveClipped,bytesClipped,flags:[...flags],
      hz:periods.length&&flag!=='gap'?1e9/median(periods):null});
  }
  gap() { this.close(this.prev?.t??0,'gap'); this.prev=null; }
  finish() { this.close(this.prev?.t??0,'open'); this.prev=null; }
}
function parseCSV(raw) {
  const lines=raw.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  const head=lines.shift()?.toLowerCase().split(',').map(x=>x.trim());
  if (head?.join(',')!=='time_ns,cs,sck,mosi,miso') throw new Error('Expected CSV header: time_ns,cs,sck,mosi,miso');
  const rows=[]; let prev=-1;
  for(let i=0;i<lines.length;i++) {
    if(!lines[i].trim()) continue;
    const c=lines[i].split(',').map(x=>x.trim()), t=Number(c[0]);
    if(c.length!==5 || !/^\d+(?:\.\d+)?$/.test(c[0]) || !Number.isFinite(t) ||
      t<prev || !c.slice(1).every(x=>x==='0'||x==='1')) throw new Error('Invalid or out-of-order data at CSV line '+(i+2)+'.');
    prev=t; rows.push({t,cs:+c[1],sck:+c[2],mosi:+c[3],miso:+c[4]});
    if(rows.length>250000) throw new Error('This version supports up to 250,000 CSV rows.');
  }
  if(!rows.length) throw new Error('CSV has no signal rows.');
  return rows;
}
class SerialRecords {
  constructor() { this.buffer=''; this.last=null; this.wrap=0; this.ready=false; }
  feed(chunk, signal, notice) {
    this.buffer+=chunk;
    let e;
    while((e=this.buffer.indexOf('\n'))>=0) {
      const line=this.buffer.slice(0,e).trim(); this.buffer=this.buffer.slice(e+1);
      if(line==='!spi-scope,1') { this.ready=true; this.last=null; this.wrap=0; notice('sync',0); continue; }
      if(!this.ready) continue;
      const loss=/^!gap,(\d+)$/.exec(line);
      if(loss) { notice('gap',Number(loss[1])); continue; }
      const m=/^(\d{1,10}),([01]),([01]),([01]),([01])$/.exec(line);
      if(!m || +m[1]>0xffffffff) { this.ready=false; notice('invalid',0); continue; }
      const [u,cs,sck,mosi,miso]=m.slice(1).map(Number);
      if(this.last!==null && u<this.last) {
        if(this.last-u>0x80000000) this.wrap+=0x100000000;
        else { this.ready=false; notice('invalid',0); continue; }
      }
      this.last=u; signal({t:(u+this.wrap)*1000,cs,sck,mosi,miso});
    }
    if(this.buffer.length>256) { this.buffer=''; this.ready=false; notice('invalid',0); }
  }
}
function demoFrame(start, tx, rx, {mode=0,lsb=false,active=0,period=1000,limit=Infinity,glitch=false}={}) {
  const idle=mode>>1, phase=mode&1;
  let t=start, cs=1-active,sck=idle,mosi=0,miso=0; const rows=[];
  const add=()=>rows.push({t,cs,sck,mosi,miso});
  add(); t+=period; cs=active; add();
  for(let i=0;i<Math.min(tx.length*8,limit);i++){
    const shift=lsb?(i%8):7-(i%8);
    const data=()=>{mosi=(tx[i>>3]>>shift)&1;miso=(rx[i>>3]>>shift)&1;};
    t+=period*.2;
    if(!phase) {data(); add();}
    t+=period*.2; sck=1-idle; add();
    if(phase){t+=period*.1;data();add();t+=period*.4;}
    else t+=glitch&&i===2?period*.01:period*.5;
    sck=idle; add(); t+=period*.1;
    if(glitch && i===2 && !phase) t+=period*.49;
  }
  t+=period; cs=1-active; add();
  return rows;
}
const api={Decoder,SerialRecords,parseCSV,demoFrame,labels};
if(typeof module!=='undefined' && module.exports) module.exports=api; else root.SPIScope=api;
})(globalThis);
