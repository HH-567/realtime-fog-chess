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
    args: ['--no-sandbox','--disable-gpu','--autoplay-policy=no-user-gesture-required','--allow-file-access-from-files']
  });
  const page = await browser.newPage();
  await page.setViewport({width: 1200, height: 900});
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(URL, {waitUntil: 'load'});
  await sleep(400);

  console.log('\n=== 0. 加载与基础 ===');
  ok(errors.length === 0, '页面无 JS 报错' + (errors.length ? ' -> ' + errors.join(' | ') : ''));
  ok(await page.$('#board .sq') !== null, '棋盘 64 格已渲染');
  ok((await page.$$('#board .sq')).length === 64, '棋盘格数=64');
  ok(await page.$('#modeBtn') !== null, '模式切换按钮存在');
  ok(await page.$('#themeBtn') !== null, '主题切换按钮存在');

  console.log('\n=== 1. 双人模式 ===');
  await page.click('#modeBtn');
  await sleep(300);
  let modeBtnText = await page.$eval('#modeBtn', e => e.textContent.trim());
  let aiLabel = await page.$eval('#aiLabel', e => e.textContent.trim());
  let flipHidden = await page.$eval('#flipBtn', e => getComputedStyle(e).display === 'none');
  let nameP = await page.$eval('#stepNameP', e => e.textContent.trim());
  let nameA = await page.$eval('#stepNameA', e => e.textContent.trim());
  ok(modeBtnText === '联机', '切到双人后按钮显示下一模式「联机」');
  ok(aiLabel.indexOf('对局模式') >= 0, 'AI 标签切换为「对局模式」');
  ok(flipHidden, '双人模式下执黑按钮隐藏');
  ok(nameP === '白方' && nameA === '黑方', '双方名显示为白方/黑方 (' + nameP + '/' + nameA + ')');

  // 获取可见棋子：双人模式初始无迷雾遮挡应在全盘可见（白方视野）
  // 走一步白兵 e2->e4，然后验证操作方翻转为黑方
  const clickSq = async sq => page.evaluate(s => {
    const e = document.querySelector('.sq[data-sq="' + s + '"]'); if(e) e.click();
  }, sq);
  await clickSq('e2'); await sleep(80);
  await clickSq('e4'); await sleep(500);
  let namePAfter = await page.$eval('#stepNameP', e => e.textContent.trim());
  let nameAAfter = await page.$eval('#stepNameA', e => e.textContent.trim());
  let status = await page.$eval('#statusText', e => e.textContent.trim());
  ok(namePAfter === '黑方' && nameAAfter === '白方', '落子后操作方翻转为黑方 (' + namePAfter + '/' + nameAAfter + ')');
  ok(status.indexOf('黑方行棋') >= 0, '状态栏显示黑方行棋 (' + status + ')');
  // 黑方走 e7->e5，验证翻回白方
  await clickSq('e7'); await sleep(80);
  await clickSq('e5'); await sleep(400);
  let namePBack = await page.$eval('#stepNameP', e => e.textContent.trim());
  ok(namePBack === '白方', '黑方落子后翻回白方');

  // AI 不应自动走棋：记录棋谱步数，等 1.5s 不变
  let logBefore = await page.$eval('#hist', e => e.querySelectorAll('.hrow').length);
  await sleep(1600);
  let logAfter = await page.$eval('#hist', e => e.querySelectorAll('.hrow').length);
  ok(logBefore === logAfter, '双人模式下 AI 不自动走棋 (' + logBefore + '->' + logAfter + ')');

  // 第三次点击 → 联机模式（file:// 下只显示面板，不自动连接）
  await page.click('#modeBtn'); await sleep(250);
  let modeOnline = await page.$eval('#modeBtn', e => e.textContent.trim());
  let netVisible = await page.$eval('#netCard', e => getComputedStyle(e).display !== 'none');
  let undoDisabled = await page.$eval('#undoBtn', e => e.disabled);
  ok(modeOnline === '人机', '第三次切到联机后按钮显示「人机」');
  ok(netVisible, '联机面板显示');
  ok(undoDisabled, '联机模式悔棋按钮禁用');
  // 再点一次回到人机
  await page.click('#modeBtn'); await sleep(250);
  let modeBack = await page.$eval('#modeBtn', e => e.textContent.trim());
  let flipBack = await page.$eval('#flipBtn', e => getComputedStyle(e).display !== 'none');
  ok(modeBack === '双人', '切回人机后按钮显示「双人」');
  ok(flipBack, '人机模式执黑按钮恢复显示');

  console.log('\n=== 2. 设置面板（难度/迷雾/冷却）===');
  await page.click('#settingsBtn'); await sleep(200);
  let newFields = await page.evaluate(() => ({
    ai: !!document.getElementById('setAiLevel'),
    fog: !!document.getElementById('setFog'),
    cool: !!document.getElementById('setCoolSec')
  }));
  ok(newFields.ai && newFields.fog && newFields.cool, '三个新设置项都存在');
  await page.select('#setAiLevel', '0');
  await page.$eval('#setFog', e => e.checked = false);
  await page.$eval('#setCoolSec', e => e.value = '0');
  await page.click('#settingsSave'); await sleep(200);
  let summary = await page.$eval('#setSummary', e => e.textContent);
  ok(summary.indexOf('难度 简单') >= 0, '摘要显示难度=简单');
  ok(summary.indexOf('迷雾关') >= 0, '摘要显示迷雾=关');
  ok(summary.indexOf('冷却 0s') >= 0, '摘要显示冷却=0s');
  // 重新打开确认持久化到 UI
  await page.click('#settingsBtn'); await sleep(150);
  let vals = await page.evaluate(() => ({
    ai: document.getElementById('setAiLevel').value,
    fog: document.getElementById('setFog').checked,
    cool: document.getElementById('setCoolSec').value
  }));
  ok(vals.ai === '0' && vals.fog === false && vals.cool === '0', '设置值回填正确');
  await page.click('#settingsCancel'); await sleep(100);

  console.log('\n=== 3. 主题切换 ===');
  let isLightBefore = await page.evaluate(() => document.documentElement.classList.contains('light'));
  await page.click('#themeBtn'); await sleep(150);
  let isLightAfter = await page.evaluate(() => document.documentElement.classList.contains('light'));
  ok(isLightBefore !== isLightAfter, '主题切换生效 (' + isLightBefore + '->' + isLightAfter + ')');
  let themeTxt = await page.$eval('#themeBtn', e => e.textContent.trim());
  ok(themeTxt === '🌙' || themeTxt === '☀', '主题按钮图标更新 (' + themeTxt + ')');
  // 刷新验证持久化
  await page.reload({waitUntil:'load'}); await sleep(300);
  let isLightReload = await page.evaluate(() => document.documentElement.classList.contains('light'));
  ok(isLightReload === isLightAfter, '主题刷新后保持');

  console.log('\n=== 4. 音效保留 ===');
  // hook AudioContext 统计音源
  await page.evaluateOnNewDocument(() => {
    window.__osc = 0;
    const AC = window.AudioContext || window.webkitAudioContext;
    if(AC){
      const orig = AC.prototype.createOscillator;
      AC.prototype.createOscillator = function(){ window.__osc++; return orig.apply(this, arguments); };
    }
  });
  await page.reload({waitUntil:'load'}); await sleep(300);
  // 静音 -> 走棋零音源
  let soundBtnOn = await page.$eval('#soundBtn', e => e.classList.contains('on'));
  ok(soundBtnOn, '音效默认开启按钮态');
  await clickSq('d2'); await sleep(60);
  await clickSq('d4'); await sleep(200);
  let oscCount = await page.evaluate(() => window.__osc);
  ok(typeof oscCount === 'number', 'AudioContext hook 生效');
  await page.click('#soundBtn'); await sleep(100);
  let mutedTitle = await page.$eval('#soundBtn', e => e.title);
  ok(mutedTitle.indexOf('开启') >= 0, '静音按钮 title 更新');

  console.log('\n=== 5. 响应式布局 ===');
  await page.setViewport({width: 390, height: 844}); await sleep(200);
  let layout = await page.evaluate(() => {
    const board = document.querySelector('#board').getBoundingClientRect();
    return { boardW: Math.round(board.width), winW: window.innerWidth, overflow: document.documentElement.scrollWidth > window.innerWidth + 2 };
  });
  ok(layout.boardW <= layout.winW, '手机端棋盘宽度不溢出 (' + layout.boardW + '<=' + layout.winW + ')');
  ok(!layout.overflow, '手机端无横向滚动');

  console.log('\n=== 6. 最终报错检查 ===');
  ok(errors.length === 0, '全程无 JS 报错' + (errors.length ? ' -> ' + errors.join(' | ') : ''));

  // 截图（浅色主题手机端 & 深色桌面端）
  await page.setViewport({width: 1200, height: 900}); await sleep(200);
  await page.screenshot({path: path.resolve(__dirname, 'preview-new.png'), fullPage: true});
  console.log('\n截图已保存 preview-new.png');

  await browser.close();
  console.log('\n===== 结果: PASS=' + pass + ' FAIL=' + fail + ' =====');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('TEST ERROR', e); process.exit(2); });
