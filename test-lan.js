const puppeteer = require('puppeteer-core');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = 'http://localhost:8099/?room=LAN567';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function ok(c, m){ if(c){ console.log('  PASS ' + m); pass++; } else { console.log('  FAIL ' + m); fail++; } }

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox','--disable-gpu','--autoplay-policy=no-user-gesture-required']
  });
  const errors = [];
  const ctxA = await browser.createBrowserContext();
  const ctxB = await browser.createBrowserContext();
  const A = await ctxA.newPage();
  let B = await ctxB.newPage();
  A.on('pageerror', e => errors.push('A: '+e));
  B.on('pageerror', e => errors.push('B: '+e));
  await A.setViewport({width:1200,height:900});
  await B.setViewport({width:1200,height:900});

  const clickSq = (p, sq) => p.evaluate(s => {
    const e = document.querySelector('.sq[data-sq="'+s+'"]'); if(e) e.click();
  }, sq);
  const status = p => p.$eval('#statusText', e => e.textContent.trim());
  const netst = p => p.$eval('#netStatus', e => e.textContent.trim());
  const hist = p => p.$eval('#hist', e => e.textContent.trim());

  console.log('\n=== 1. 两人连接同一房间 ===');
  await A.goto(BASE, {waitUntil:'load'});
  await sleep(400);
  await B.goto(BASE, {waitUntil:'load'});
  await sleep(900);
  const sa = await netst(A), sb = await netst(B);
  console.log('  A:', sa); console.log('  B:', sb);
  ok(sa.indexOf('LAN567')>=0 && sb.indexOf('LAN567')>=0, '双方都进入房间 LAN567');
  ok((sa.indexOf('执白')>=0 && sb.indexOf('执黑')>=0) || (sa.indexOf('执黑')>=0 && sb.indexOf('执白')>=0), '双方座位一白一黑');
  ok(sa.indexOf('你的回合')>=0 || sb.indexOf('你的回合')>=0, '白方先手已就位');
  ok(sa.indexOf('等待对手')<0 && sb.indexOf('等待对手')<0, '双方都已就绪');
  ok(await A.$eval('#modeBtn', e=>e.textContent.trim()) === '人机', '邀请链接自动进入联机模式');

  const white = sa.indexOf('执白')>=0 ? A : B;
  const black = white === A ? B : A;
  console.log('  白方=' + (white===A?'A':'B') + ' 黑方=' + (black===A?'A':'B'));

  console.log('\n=== 2. 走法同步与回合 ===');
  await clickSq(white, 'e2'); await sleep(80);
  await clickSq(white, 'e4'); await sleep(450);
  let h1 = await hist(black);
  ok(h1.indexOf('e4')>=0, '白方 e2-e4 同步到黑方棋谱 ('+h1.slice(0,40)+')');
  ok((await status(white)).indexOf('等待对手')>=0, '白方落子后进入等待状态');
  ok((await status(black)).indexOf('你的回合')>=0, '黑方轮到行棋');

  // 非回合方点击无效
  await clickSq(white, 'd2'); await sleep(120);
  ok((await white.$$('.sq.sel')).length === 0, '非回合方无法选中棋子');

  await clickSq(black, 'e7'); await sleep(80);
  await clickSq(black, 'e5'); await sleep(450);
  let h2 = await hist(white);
  ok(h2.indexOf('e5')>=0, '黑方 e7-e5 同步到白方棋谱');
  ok((await status(white)).indexOf('你的回合')>=0, '黑方落子后白方恢复回合');

  console.log('\n=== 3. 断线重连恢复棋局 ===');
  await black.close();
  await sleep(500);
  ok((await status(white)).indexOf('等待对手')>=0, '对手掉线后白方显示等待');
  B = await ctxB.newPage();
  B.on('pageerror', e => errors.push('B2: '+e));
  await B.setViewport({width:1200,height:900});
  await B.goto(BASE, {waitUntil:'load'});
  await sleep(1100);
  const sb2 = await netst(B);
  console.log('  重连后 B:', sb2);
  ok(sb2.indexOf('LAN567')>=0, '同身份重连回到原房间');
  const hb2 = await hist(B);
  ok(hb2.indexOf('e4')>=0 && hb2.indexOf('e5')>=0, '重连后棋局恢复 ('+hb2.slice(0,40)+')');

  console.log('\n=== 4. 新游戏同步 ===');
  await white.click('#newGame');
  await sleep(500);
  const hA = await hist(A), hB = await hist(B);
  ok(hA.indexOf('暂无走子')>=0 && hB.indexOf('暂无走子')>=0, '一方新游戏双方棋盘重置');
  ok((await status(white)).indexOf('你的回合')>=0, '新游戏后白方先手');

  console.log('\n=== 5. 无 JS 报错与截图 ===');
  ok(errors.length === 0, '全程无 JS 报错' + (errors.length ? ' -> '+errors.join(' | ') : ''));
  await A.screenshot({path: require('path').resolve(__dirname,'preview-lan-white.png'), fullPage:true});
  await B.screenshot({path: require('path').resolve(__dirname,'preview-lan-black.png'), fullPage:true});

  await browser.close();
  console.log('\n===== 联机测试: PASS='+pass+' FAIL='+fail+' =====');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('TEST ERROR', e); process.exit(2); });
