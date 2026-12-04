(() => {
'use strict';
const {Decoder,SerialRecords,parseCSV,demoFrame,labels}=window.SPIScope;
const el=id=>document.getElementById(id);
const text=(id,value)=>{el(id).textContent=value;};
const inputs=['mode','order','cs','pulse'];
const retain=200; let frames=[], current=null, follow=true, decoder, source='IDLE', session=null;
let total=0, flagged=0, losses=0, hz=null, changed=false, lastNotice='', renderHandle=0;
const fmt=(n,unit)=>n.toLocaleString(undefined,{maximumFractionDigits:2})+' '+unit;
const time=(n)=>n>=1e9?fmt(n/1e9,'s'):n>=1e6?fmt(n/1e6,'ms'):n>=1e3?fmt(n/1e3,'µs'):fmt(n,'ns');
const freq=(n)=>n==null?'—':n>=1e6?fmt(n/1e6,'MHz'):n>=1e3?fmt(n/1e3,'kHz'):fmt(n,'Hz');
const hex=(a)=>a.map(v=>v.toString(16).toUpperCase().padStart(2,'0')).join(' ');
const diagnostics=f=>f.flags.map(k=>labels[k]).join('; ');
function status(message,warning=false){text('status',message);el('status').classList.toggle('warning',warning);}
function redraw(){ if (!renderHandle) renderHandle=requestAnimationFrame(()=>{renderHandle=0;render();}); }
function settings(){return { mode:+el('mode').value,lsb:el('order').value==='lsb',
  active:+el('cs').value,minPulse:Number(el('pulse').value||0) };}
function lock(on){
  for(const id of ['demo','serial','import','clear','file',...inputs]) el(id).disabled=on;
  el('stop').disabled=!on;
}
function reset(next){
  const config=settings();
  if(!el('pulse').checkValidity() || !Number.isFinite(config.minPulse)) throw new Error('Minimum pulse must be a non-negative number.');
  decoder=new Decoder({...config,onFrame:f=>{
    total++; flagged+=Number(Boolean(f.flags.length)); if(f.hz!=null) hz=f.hz;
    frames.push(f);
    if(frames.length>retain) {
      const removed=frames.shift();
      if(current===removed) { current=null; follow=true; }
    }
    if(follow) current=f; changed=true; redraw();
  },onNotice:m=>{ lastNotice=m; }});
  source=next; frames=[]; current=null; follow=true; total=flagged=losses=0; hz=null; lastNotice=''; changed=true; redraw();
}
function visibility(f){
  const q=el('search').value.trim().toLowerCase();
  return (!el('flagsOnly').checked||f.flags.length) && (!q||
    (hex(f.mosi)+' '+hex(f.miso)+' '+diagnostics(f)).toLowerCase().includes(q));
}
function render(){
  text('badge',source);
  text('frameCount',total.toLocaleString()); text('flagCount',flagged.toLocaleString());text('clock',freq(hz));text('loss',losses.toLocaleString());
  text('follow',follow?'Following latest':'Follow latest');el('follow').setAttribute('aria-pressed',follow);
  if (changed) {
    const focused=document.activeElement?.dataset.id;
    const rows=document.createDocumentFragment();
    const show=frames.filter(visibility).reverse();
    for(const f of show){
      const tr=document.createElement('tr');
      tr.setAttribute('aria-selected',f===current?'true':'false');
      const a=document.createElement('td'), b=document.createElement('button'); b.textContent='#'+f.id; b.dataset.id=f.id; a.append(b); tr.append(a);
      for(const [i,s] of [time(f.start),String(f.bits),hex(f.mosi.slice(0,40))+(f.mosi.length>40?' …':'') || '—',
        hex(f.miso.slice(0,40))+(f.miso.length>40?' …':'') || '—',diagnostics(f)||'OK'].entries()){
        const td=document.createElement('td');td.textContent=s;
        if(i===4) td.className=f.flags.length?'warning':'good';tr.append(td);
      }
      rows.append(tr);
    }
    if(!show.length){
      const tr=document.createElement('tr'), td=document.createElement('td');td.colSpan=6;td.className='muted';
      td.textContent=frames.length?'No transactions match the filters.':'No captured transactions yet.';tr.append(td);rows.append(tr);
    }
    el('rows').replaceChildren(rows);
    if(focused) el('rows').querySelector('button[data-id="'+focused+'"]')?.focus({preventScroll:true});
    changed=false;
    text('retention',show.length+' shown · '+frames.length+' retained (latest '+retain+' max) · '+(decoder?.idleEdges??0)+' SCK edges while CS inactive');
  }
  el('export').disabled=!frames.length; draw(current);
}
function draw(f){
  const canvas=el('plot'), w=canvas.clientWidth, h=218, dpr=Math.min(window.devicePixelRatio||1,2);
  if(!w)return;
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
  const ctx=canvas.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  if(!f){ctx.font='14px system-ui';ctx.fillStyle='#a6b9d0';ctx.fillText('Pick a transaction to inspect its signals.',18,37);text('waveDetail','No frame selected.');return;}
  const left=63,right=w-22,end=f.waveClipped?f.wave.at(-1).t:f.end,span=Math.max(end-f.start,1);
  const x=t=>left+(Math.max(0,t-f.start)/span)*(right-left);
  ctx.font='11px Consolas, monospace';ctx.lineWidth=1;ctx.textAlign='center';
  const div=w<450?3:6;
  for(let i=0;i<=div;i++){
    const a=left+(right-left)*i/div;ctx.strokeStyle='#26384d';ctx.beginPath();ctx.moveTo(a,9);ctx.lineTo(a,186);ctx.stroke();
    ctx.fillStyle='#aec3dc';ctx.fillText(time(span*i/div),Math.min(a,w-28),204);
  }
  ctx.textAlign='left';
  [['CS','cs','#ffb97d'],['SCK','sck','#70b9ff'],['MOSI','mosi','#70e8c5'],['MISO','miso','#cfadff']].forEach(([name,key,color],i)=>{
    const top=19+i*44,y=b=>top+(b?0:22);
    ctx.fillStyle=color;ctx.fillText(name,12,top+14);ctx.strokeStyle=color;ctx.lineWidth=1.7;
    ctx.beginPath();let prev=f.wave[0][key];ctx.moveTo(left,y(prev));
    for(const r of f.wave.slice(1)){const a=x(r.t);ctx.lineTo(a,y(prev));ctx.lineTo(a,y(r[key]));prev=r[key];}
    ctx.lineTo(right,y(prev));ctx.stroke();
  });
  text('waveDetail','Frame #'+f.id+' · '+time(f.end-f.start)+' long · '+freq(f.hz)+' estimated'+
    (f.waveClipped?' · waveform shows first 4,096 rows':'')+(f.bytesClipped?' · bytes capped at 4,096 per line':'')+' · time relative to CS assertion');
}
function end(s, message, warning=false){
  if(session!==s)return;
  decoder.finish();session=null;if(!s.port)lock(false);
  source=s.kind+' · STOPPED';
  status(message+(lastNotice?' '+lastNotice+'.':''),warning||Boolean(lastNotice));changed=true;redraw();
}
el('demo').onclick=()=>{
  try{
    reset('SIMULATION');const s={kind:'SIM',timer:0};session=s;lock(true);
    const cfg=settings();let i=0,t=0;
    function tick(){
      const index=i++%6, partial=index===3, bad=index===5;
      const tx=index%2?[0x9F,0x00,0x00,0x00]:[0xA5,0x3C], rx=index%2?[0x00,0xEF,0x40,0x18]:[0x5A,0xC3];
      const wave=demoFrame(t,tx,rx,{...cfg,limit:partial?11:Infinity});
      if(bad){const r=wave.findIndex((v,j)=>j>1 && (v.sck!==wave[j-1].sck) && (Boolean(v.sck)===(cfg.mode===0||cfg.mode===3)));
        wave[r].mosi=1-wave[r-1].mosi;}
      for(const r of wave)decoder.push(r);
      t=Math.ceil(wave.at(-1).t)+9000; redraw();
    }
    tick(); s.timer=setInterval(tick,460);
    status('Running synthetic traffic, including a short frame and a data transition on a sampling edge.');
  }catch(e){ status(e.message,true); }
};
el('import').onclick=()=>el('file').click();
el('file').onchange=async()=>{
  const file=el('file').files[0]; el('file').value=''; if(!file)return;
  lock(true);el('stop').disabled=true;
  try{
    if(file.size>16*1024*1024) throw new Error('CSV exceeds the 16 MiB import limit.');
    const rows=parseCSV(await file.text()); reset('CSV REPLAY');
    for(const r of rows) decoder.push(r);
    decoder.finish(); changed=true; redraw();
    status('Imported '+rows.length.toLocaleString()+' signal rows from '+file.name+'.'+(lastNotice?' '+lastNotice+'.':''),Boolean(lastNotice));
  }catch(e){status(e.message,true);}finally{lock(false);}
};
el('serial').onclick=async()=>{
  if(!navigator.serial){status('Web Serial unavailable. Open the dashboard in Chrome or Edge on localhost; see README.',true);return;}
  lock(true);el('stop').disabled=true;
  let port,reader,s;
  try{
    port=await navigator.serial.requestPort();
    await port.open({baudRate:115200});
    reset('SERIAL · WAITING');
    s={kind:'SERIAL',port,reader:null,stopping:false};session=s;el('stop').disabled=false;
    status('Connected at 115200 baud. Waiting for the capture sketch. If it doesn’t sync, press RESET on the capture Arduino.');
    const parse=new SerialRecords(), utf=new TextDecoder();
    reader=port.readable.getReader();s.reader=reader;
    while(!s.stopping){
      const {done,value}=await reader.read();if(done)break;
      parse.feed(utf.decode(value,{stream:true}),r=>{decoder.push(r);},(type,n)=>{
        decoder.gap();
        if(type==='sync') {source='SERIAL · LIVE'; status('Receiving signal rows from Arduino.');}
        else if(type==='gap'){losses+=n; status('Arduino reported '+n+' dropped events. Frame discarded for timing analysis; lower the SPI clock.',true);}
        else {source='SERIAL · WAITING';status('Serial stream lost sync. Press RESET on the capture Arduino.',true);}
        changed=true;redraw();
      });
      changed=true;redraw();
    }
    end(s,s.stopping?'Serial capture stopped.':'Serial connection ended.');
  }catch(e){
    const message=e.name==='NotFoundError'?'No serial port selected.':(e.message||'Could not open the serial port.');
    if(s)end(s,message,true);else status(message,e.name!=='NotFoundError');
  }finally{
    if(reader){try{reader.releaseLock();}catch{}}
    if(port){try{await port.close();}catch{}}
    if(!session)lock(false);
  }
};
el('stop').onclick=()=>{
  const s=session;if(!s)return;
  if(s.timer){clearInterval(s.timer);end(s,'Demo stopped.');}
  else if(s.reader){s.stopping=true;el('stop').disabled=true;s.reader.cancel().catch(()=>{});}
};
el('clear').onclick=()=>{try{reset('IDLE');status('Capture cleared.');}catch(e){status(e.message,true);}};
el('rows').onclick=e=>{
  const id=Number(e.target.closest('button[data-id]')?.dataset.id);
  const f=frames.find(x=>x.id===id);
  if(f){current=f;follow=false;changed=true;redraw();}
};
el('follow').onclick=()=>{follow=!follow;if(follow) current=frames.at(-1)??null;changed=true;redraw();};
for(const id of ['search','flagsOnly']) el(id).oninput=()=>{changed=true;redraw();};
el('export').onclick=()=>{
  const csv=[['frame','start_ns','duration_ns','bits','sck_hz','mosi_hex','miso_hex','diagnostics','bytes_clipped'],
    ...frames.map(f=>[f.id,f.start,f.end-f.start,f.bits,f.hz?.toFixed(2)??'',hex(f.mosi),hex(f.miso),diagnostics(f),f.bytesClipped])]
    .map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='spi-transaction-report.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
window.addEventListener('resize',redraw);
reset('IDLE');
})();
