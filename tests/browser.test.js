'use strict';
// Optional UI regression test: Node.js + Playwright; set CHROMIUM_PATH or install Playwright Chromium.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const {pathToFileURL}=require('node:url');
const {demoFrame}=require('../engine');
const root=path.resolve(__dirname,'..');
const url=pathToFileURL(path.join(root,'index.html')).href;

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
  try {
    const page=await browser.newPage({acceptDownloads:true,viewport:{width:1280,height:900}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    // Exercise the real app's port code against a simulated byte stream.
    await page.addInitScript(()=>{
      let streamController;
      const port={
        async open(){this.readable=new ReadableStream({start(c){streamController=c;}});},
        async close(){}
      };
      Object.defineProperty(navigator,'serial',{value:{requestPort:async()=>port}});
      window.sendCaptureChunk=s=>streamController.enqueue(new TextEncoder().encode(s));
    });
    await page.goto(url);
    await page.getByRole('button',{name:'Run demo'}).click();
    await page.waitForFunction(()=>+document.getElementById('flagCount').textContent>=2);
    await page.getByRole('button',{name:'Stop',exact:true}).click();
    assert.match(await page.locator('#status').innerText(),/Demo stopped/);
    assert.ok((await page.locator('#rows').innerText()).includes('Incomplete byte'));
    assert.ok((await page.locator('#rows').innerText()).includes('A5 3C'));
    await page.locator('#flagsOnly').check();
    await page.waitForFunction(()=>document.querySelectorAll('#rows tr').length>=2 &&
      [...document.querySelectorAll('#rows tr')].every(r=>!r.innerText.endsWith('OK')));
    await page.locator('#flagsOnly').uncheck();
    await page.locator('#rows button[data-id="1"]').click();
    await page.waitForFunction(()=>document.getElementById('waveDetail').textContent.includes('Frame #1'));
    assert.equal(await page.locator('#follow').getAttribute('aria-pressed'),'false');
    const pixels=await page.locator('#plot').evaluate(c=>Array.from(c.getContext('2d').getImageData(0,0,c.width,c.height).data).some((v,i)=>i%4===3&&v>0));
    assert.ok(pixels,'waveform canvas drawn');
    console.log('PASS demo, waveform selection, flag filter');

    await page.locator('#pulse').fill('80');
    await page.locator('#file').setInputFiles(path.join(root,'samples/mode0-demo.csv'));
    await page.waitForFunction(()=>document.getElementById('badge').textContent==='CSV REPLAY');
    assert.equal(await page.locator('#frameCount').innerText(),'4');
    assert.equal(await page.locator('#flagCount').innerText(),'2');
    assert.match(await page.locator('#rows').innerText(),/Clock pulse below threshold/);
    const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export report CSV'}).click()]);
    assert.equal(download.suggestedFilename(),'spi-transaction-report.csv');
    const csv=await fs.readFile(await download.path(),'utf8');
    assert.match(csv,/"A5 3C","5A C3"/);
    assert.equal(csv.trim().split(/\r?\n/).length,5);
    await page.locator('#file').setInputFiles({name:'bad.csv',mimeType:'text/csv',buffer:Buffer.from('broken')});
    await page.waitForFunction(()=>document.getElementById('status').textContent.includes('Expected CSV header'));
    assert.equal(await page.locator('#frameCount').innerText(),'4');
    console.log('PASS CSV import, invalid-file handling, report export');

    await page.getByRole('button',{name:'Connect Arduino'}).click();
    await page.waitForFunction(()=>document.getElementById('badge').textContent==='SERIAL · WAITING');
    const wire=demoFrame(0,[0xA5],[0x12],{period:10e6}).map(r=>[r.t/1e3,r.cs,r.sck,r.mosi,r.miso].join(',')).join('\n');
    await page.evaluate(s=>{window.sendCaptureChunk('!spi-sc');window.sendCaptureChunk('ope,1\n'+s+'\n!gap,5\n');},wire);
    await page.waitForFunction(()=>document.getElementById('frameCount').textContent==='1'&&document.getElementById('loss').textContent==='5');
    assert.match(await page.locator('#rows').innerText(),/A5\s+12/);
    assert.equal(await page.locator('#badge').innerText(),'SERIAL · LIVE');
    await page.getByRole('button',{name:'Stop',exact:true}).click();
    await page.waitForFunction(()=>document.getElementById('badge').textContent==='SERIAL · STOPPED');
    assert.equal(await page.locator('#status').innerText(),'Serial capture stopped.');
    await page.setViewportSize({width:390,height:800});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'mobile layout should fit');
    assert.deepEqual(errors,[]);
    console.log('PASS mocked serial stream, loss detection, disconnect, mobile layout');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
