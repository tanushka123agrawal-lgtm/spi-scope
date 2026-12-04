'use strict';
const assert=require('node:assert/strict');
const {Decoder,SerialRecords,parseCSV,demoFrame}=require('../engine');
let cases=0;
function test(name,fn){fn();cases++;console.log('PASS '+name);}
function decode(rows,cfg={}){const out=[],notices=[];const d=new Decoder({...cfg,onFrame:f=>out.push(f),onNotice:m=>notices.push(m)});rows.forEach(r=>d.push(r));d.finish();return {out,notices,d};}
for(const mode of [0,1,2,3])for(const lsb of [false,true])for(const active of [0,1]){
  test('mode '+mode+', '+(lsb?'LSB':'MSB')+', CS '+active,()=>{
    const cfg={mode,lsb,active};const {out}=decode(demoFrame(0,[0xA5,0x3C,0x7E,0x81],[0x12,0xFF,0,0xB4],cfg),cfg);
    assert.equal(out.length,1);assert.deepEqual(out[0].mosi,[0xA5,0x3C,0x7E,0x81]);assert.deepEqual(out[0].miso,[0x12,0xFF,0,0xB4]);
    assert.equal(out[0].bits,32);assert.deepEqual(out[0].flags,[]);assert.ok(Math.abs(out[0].hz-1e6)<.01);
  });
}
test('partial frame preserves complete bytes',()=>{const [f]=decode(demoFrame(0,[0x11,0x22],[0xAA,0xBB],{limit:11})).out;
  assert.equal(f.bits,11);assert.deepEqual(f.mosi,[0x11]);assert.deepEqual(f.flags,['partial']);});
test('pulse-width rule',()=>{const [f]=decode(demoFrame(0,[0x11],[0],{glitch:true}),{minPulse:80}).out;assert.ok(f.flags.includes('short'));});
test('simultaneous sampling change is advisory',()=>{const r=demoFrame(0,[0x11],[0]);r[3].mosi=1-r[2].mosi;
  const [f]=decode(r).out; assert.ok(f.flags.includes('unstable'));});
test('wrong idle polarity and overlap',()=>{const r=demoFrame(0,[0x11],[0]);r[1].sck=1;
  const [f]=decode(r).out; assert.ok(f.flags.includes('polarity'));assert.ok(f.flags.includes('overlap'));});
test('initially active transaction is ignored',()=>{const {out,notices}=decode(demoFrame(0,[0x11],[0]).slice(1));assert.equal(out.length,0);assert.equal(notices.length,1);});
test('open transaction at capture end',()=>{const r=demoFrame(0,[0x11],[0]);r.pop();assert.ok(decode(r).out[0].flags.includes('open'));});
test('invalid or decreasing timestamps rejected',()=>{assert.throws(()=>decode([{t:100,cs:1,sck:0,mosi:0,miso:0},{t:99,cs:0,sck:0,mosi:0,miso:0}]),/time order/);});
test('CSV accepts BOM and rejects bad values',()=>{
  assert.deepEqual(parseCSV('\ufefftime_ns,cs,sck,mosi,miso\r\n0,1,0,0,0\r\n'),[{t:0,cs:1,sck:0,mosi:0,miso:0}]);
  assert.throws(()=>parseCSV('time_ns,cs,sck,mosi,miso\n1,1,0,,0'),/line 2/);
  assert.throws(()=>parseCSV('time_ns,cs,sck,mosi,miso\n1,1,0,0,0\n0,1,0,0,0'),/line 3/);
  assert.throws(()=>parseCSV('time_ns,cs,sck,mosi,miso\n'),/no signal rows/);
});
test('serial chunking, clock rollover, gap and rejection',()=>{
  const p=new SerialRecords(), rows=[], notes=[], add=r=>rows.push(r), note=(...n)=>notes.push(n);
  p.feed('discard\n!spi-sco',add,note);p.feed('pe,1\r\n4294967295,1,0,0,0\n0,0,0,1,0\n!gap,3\n5,1,0,0,0\nabc\n6,1,0,0,0\n',add,note);
  assert.deepEqual(notes,[['sync',0],['gap',3],['invalid',0]]);assert.deepEqual(rows.map(r=>r.t),[4294967295000,4294967296000,4294967301000]);
});
test('gap clears active frame and waits for fresh CS assertion',()=>{
  const out=[],d=new Decoder({onFrame:f=>out.push(f)}), r=demoFrame(0,[0x11],[0]);
  r.slice(0,10).forEach(x=>d.push(x));d.gap();r.slice(10).forEach(x=>d.push(x));assert.equal(out.length,1);assert.equal(out[0].hz,null);assert.ok(out[0].flags.includes('gap'));
  demoFrame(20000,[0x55],[0xAA]).forEach(x=>d.push(x));assert.deepEqual(out[1].mosi,[0x55]);
});
test('zero-bit transactions are explicitly flagged',()=>{assert.deepEqual(decode(demoFrame(0,[],[])).out[0].flags,['empty']);});
console.log(cases+' tests passed.');
