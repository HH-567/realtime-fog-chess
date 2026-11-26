const puppeteer = require('puppeteer-core');
const path = require('path');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'file:///' + path.resolve(__dirname, 'index.html').replace(/\\/g, '/');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function ok(c, m){ if(c){ console.log('  PASS ' + m); pass++; } else { console.log('  FAIL ' + m); fail++; } }

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox','--disable-gpu','--allow-file-access-from-files']
  });
  const page = await browser.newPage();
  await page.setViewport({width:1200,height:900});
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(URL, {waitUntil:'load'});
  await sleep(350);
  await page.click('#modeBtn');   // 切到本地双人，方便构造局面
  await sleep(200);
  const click = async sq => { await page.evaluate(s => {
    const e=document.querySelector('.sq[data-sq="'+s+'"]'); if(e) e.click();
  }, sq); await sleep(70); };
  const targets = () => page.evaluate(() => [...document.querySelectorAll('.sq.target,.sq.target-cap')]
    .map(e => ({sq:e.dataset.sq, danger:e.classList.contains('danger'), cap:e.classList.contains('target-cap'),
                bg:getComputedStyle(e).backgroundColor, shadow:getComputedStyle(e).boxShadow})));

  console.log('\n=== 1. 普通落点浅绿 ===');
  await click('e2');
  let t1 = await targets();
  console.log('  e2 落点:', JSON.stringify(t1.map(x=>({sq:x.sq,bg:x.bg,danger:x.danger}))));
  ok(t1.length===2 && t1.some(x=>x.sq==='e3') && t1.some(x=>x.sq==='e4'), 'e2 有 e3/e4 两个落点');
  ok(t1.every(x=>!x.danger), '开局 e2 落点均不危险');
  ok(t1.every(x=>x.bg.indexOf('48, 209, 88')>=0 && x.bg.indexOf('0.13')>=0), '浅绿背景 rgba(48,209,88,.13) 生效');

  console.log('\n=== 2. 危险落点标红（e4xd5 会被黑后吃掉）===');
  await click('e4');                            // 从已选中的 e2 走到 e4
  await click('d7'); await click('d5');        // 黑走 d7-d5（双人模式轮流）
  await click('e4');                            // 再选白兵 e4
  let t2 = await targets();
  console.log('  e4 落点:', JSON.stringify(t2.map(x=>({sq:x.sq,cap:x.cap,danger:x.danger,bg:x.bg}))));
  const d5 = t2.find(x=>x.sq==='d5');
  ok(!!d5, 'e4 可吃 d5');
  ok(d5 && d5.danger, 'd5 被识别为危险落点');
  ok(d5 && d5.bg.indexOf('255, 69, 58')>=0, 'd5 背景为红色 rgba(255,69,58,.30)');
  const safe = t2.filter(x=>!x.danger);
  ok(safe.length>0 && safe.every(x=>x.bg.indexOf('48, 209, 88')>=0), '其余安全落点仍为浅绿');

  console.log('\n=== 3. 截图与报错 ===');
  await page.screenshot({path:path.resolve(__dirname,'preview-targets.png'),fullPage:true});
  ok(errors.length===0, '无 JS 报错'+(errors.length?' -> '+errors.join(' | '):''));

  await browser.close();
  console.log('\n===== 落点测试: PASS='+pass+' FAIL='+fail+' =====');
  process.exit(fail?1:0);
})().catch(e=>{console.error('TEST ERROR',e);process.exit(2);});
