// ===== Store screenshot generator =====
// Loads the real extension in Chromium, seeds fictional storage data,
// mocks the AI endpoint locally, and captures real plugin UI screenshots.
'use strict';
const { chromium } = require('playwright-core');
const http = require('http');
const os = require('os');
const path = require('path');
const fs = require('fs');

const EXT_PATH = process.env.EXT_PATH || path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(EXT_PATH, 'store-assets');
const SCREENSHOT_DIR = path.join(ASSETS_DIR, 'screenshots');
const OUT = {
  s1: path.join(SCREENSHOT_DIR, 'screenshot-1-form-detection.png'),
  s2: path.join(SCREENSHOT_DIR, 'screenshot-2-preview.png'),
  s3: path.join(SCREENSHOT_DIR, 'screenshot-3-settings.png'),
  s4: path.join(SCREENSHOT_DIR, 'screenshot-4-popup.png'),
  s5: path.join(SCREENSHOT_DIR, 'screenshot-5-long-text.png'),
  tile: path.join(ASSETS_DIR, 'tile-440x280.png'),
  large: path.join(ASSETS_DIR, 'large-920x680.png'),
  marquee: path.join(ASSETS_DIR, 'marquee-1400x560.png'),
};
const POPUP_RAW = path.join(ASSETS_DIR, '.tmp-popup-raw.png');

const VALUE_BY_LABEL = {
  '姓名': '李想',
  '邮箱': 'xiang.li@example.com',
  '手机号': '13800138000',
  '公司': '星辰科技',
  '职位': '产品设计师',
  '学历': '硕士',
  '技能标签': 'Figma, 交互设计, 用户研究',
  '爱好': '摄影、手绘、城市漫步',
  '今日工作笔记': '今日完成了新版客户后台的信息架构评审，将 7 个功能模块收敛为 4 个一级入口，并重新梳理了权限配置流程。下午输出两版表单交互方案，分别覆盖高频录入与批量导入场景，计划下周进入可用性测试。晚间同步整理了需求文档中的验收标准，标注了三个需要后端确认的数据口径，整体进展符合排期。',
  '项目经历': '主导企业知识库 2.0 体验重构，负责信息架构、交互流程与视觉规范统一；通过梳理 120 余个用户反馈，将检索结果页重复率降低 35%，常用操作收敛到三步以内。与前后端团队共建组件库，覆盖表单、表格、树形选择等 40 余个高频场景，新页面开发效率提升约 30%，上线后周活增长 22%。',
};

function parseFields(userMessage) {
  const block = String(userMessage || '').split('Form Fields:\n')[1] || '';
  const fields = [];
  block.split('\n').forEach(line => {
    const m = /^Field (\d+): (.*)$/.exec(line.trim());
    if (!m) return;
    const idx = parseInt(m[1], 10);
    const info = m[2];
    const g = (key) => { const mm = new RegExp(key + ': \"([^\"]*)\"').exec(info); return mm ? mm[1] : ''; };
    fields.push({ idx, label: g('label'), type: g('type'), name: g('name') });
  });
  return fields;
}

function mockResult(userMessage) {
  const fields = parseFields(userMessage);
  const result = {};
  fields.forEach(f => {
    let v = VALUE_BY_LABEL[f.label];
    // 邮箱故意返回 3 条候选：截图里展示 v1.5.8 的「多候选项下拉」
    if (f.label.indexOf('邮箱') >= 0) {
      result[String(f.idx)] = ['xiang.li@example.com', 'xiang.li.work@example.com', 'li.xiang@studio.design'];
      return;
    }
    if (v === undefined) {
      if (f.type === 'password') v = 'Xiang@1994!Design';
      else if (f.type === 'url') v = 'https://xiangli.example.com';
      else if (f.type === 'date') v = '1994-03-16';
      else if (f.type === 'number') v = '29';
      else v = '示例内容';
    }
    result[String(f.idx)] = v;
  });
  return result;
}

function pngSize(buf) {
  if (!buf || buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(fs.readFileSync(path.join(ASSETS_DIR, 'demo-page.html')));
      return;
    }
    if (u.pathname === '/mock') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          const userMsg = (parsed.messages || []).map(m => m.content || '').join('\n');
          const result = mockResult(userMsg);
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ choices: [{ message: { content: '{{JSON}}' + JSON.stringify(result) + '{{/JSON}}' } }] }));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: String(e) }));
        }
      });
      return;
    }
    if (u.pathname === '/tmp/popup-raw.png' && fs.existsSync(POPUP_RAW)) {
      res.setHeader('Content-Type', 'image/png');
      res.end(fs.readFileSync(POPUP_RAW));
      return;
    }
    if (u.pathname === '/compose-popup') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><style>
        *{margin:0;padding:0;box-sizing:border-box}
        body{width:1280px;height:800px;background:linear-gradient(135deg,#0d0d18 0%,#191930 55%,#101020 100%);display:flex;align-items:center;justify-content:center;font-family:"Segoe UI","Microsoft YaHei",sans-serif}
        .frame{display:flex;flex-direction:column;align-items:center;gap:18px}
        .pop{width:350px;border-radius:16px;overflow:hidden;border:1px solid #2e2e50;box-shadow:0 28px 80px rgba(0,0,0,.6)}
        .pop img{display:block;width:100%}
        .cap{color:#aeb6d8;font-size:16px;font-weight:600;letter-spacing:0}
      </style></head><body>
        <div class="frame">
          <div class="pop"><img src="/tmp/popup-raw.png" alt="AI Form Filler popup"></div>
          <div class="cap">AI 填表助手 · 一键识别，AI 填充</div>
        </div>
      </body></html>`);
      return;
    }
    if (u.pathname === '/tile/large') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(fs.readFileSync(path.join(ASSETS_DIR, 'large-920x680.html')));
      return;
    }
    if (u.pathname === '/tile/small') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(fs.readFileSync(path.join(ASSETS_DIR, 'tile-440x280.html')));
      return;
    }
    if (u.pathname === '/tile/marquee') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(fs.readFileSync(path.join(ASSETS_DIR, 'marquee-1400x560.html')));
      return;
    }
    const m = /^\/assets\/(.+)$/.exec(u.pathname);
    if (m) {
      const rel = m[1];
      const file = path.join(ASSETS_DIR, rel);
      if (fs.existsSync(file) && file.startsWith(ASSETS_DIR)) {
        res.setHeader('Content-Type', rel.endsWith('.png') ? 'image/png' : 'text/plain; charset=utf-8');
        res.end(fs.readFileSync(file));
        return;
      }
    }
    res.statusCode = 404;
    res.end('not found');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const mockEndpoint = 'http://127.0.0.1:' + port + '/mock';
  const userDataDir = path.join(os.tmpdir(), 'aff-shots-' + Date.now());
  let ctx = null;
  const results = [];
  const ok = (name, cond, detail) => { results.push({ name, ok: !!cond, detail }); console.log((cond ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); };

  try {
    ctx = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      viewport: { width: 1280, height: 800 },
      executablePath: 'C:/Users/lucas/AppData/Local/ms-playwright/chromium-1091/chrome-win/chrome.exe',
      args: ['--disable-extensions-except=' + EXT_PATH, '--load-extension=' + EXT_PATH],
    });
    let extId = null;
    for (let i = 0; i < 50 && !extId; i++) {
      const sws = ctx.serviceWorkers();
      for (const sw of sws) {
        const m = sw.url().match(/chrome-extension:\/\/([a-p]{32})\//);
        if (m) extId = m[1];
      }
      if (!extId) await wait(300);
    }
    ok('extension loaded', !!extId, extId || 'none');
    if (!extId) { process.exitCode = 1; return; }

    const page = ctx.pages()[0] || await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e.message || e)));

    // Seed storage from a real extension page
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(async (args) => {
      const { mockEndpoint, profile } = args;
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true,
          previewMode: true,
          aiRecommend: true,
          learningMode: false,
          licenseActive: false,
          licenseKey: '',
          apiProvider: 'deepseek',
          apiEndpoint: mockEndpoint,
          apiModel: 'deepseek-v4-flash',
          totalCount: 12,
          aiTotalUsage: 3,
        }, resolve);
      });
      await new Promise((resolve) => {
        chrome.storage.local.set({ profile, apiKey: 'sk-demo-mock-key' }, resolve);
      });
    }, { mockEndpoint, profile: {"name":"李想","email":"xiang.li@example.com","phone":"13800138000","company":"星辰科技","position":"产品设计师","address":"上海市浦东新区张江高科园区","website":"https://xiangli.example.com","wechat":"xiangli_design","爱好":"摄影、手绘、城市漫步","自我介绍":"热爱设计的体验设计师，关注效率工具与智能化产品","常用语言":"中文","所在城市":"上海"} });

    // ---- Screenshot 3: options page ----
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.waitForFunction(() => {
      const el = document.getElementById('profileName');
      return el && el.value === '李想';
    }, { timeout: 8000 });
    await page.evaluate(() => window.scrollTo(0, 340));
    await wait(350);
    await page.screenshot({ path: OUT.s3 });
    ok('screenshot 3 settings saved', fs.existsSync(OUT.s3));

    // ---- Screenshot 4: popup page ----
    await page.setViewportSize({ width: 350, height: 640 });
    await page.goto('chrome-extension://' + extId + '/popup/popup.html');
    await page.waitForFunction(() => {
      const u = document.getElementById('usageText');
      const a = document.getElementById('aiQuotaText');
      return u && u.textContent.indexOf('12') >= 0 && a && a.textContent.indexOf('3') >= 0;
    }, { timeout: 8000 }).catch(() => {});
    await wait(600);
    await page.screenshot({ path: POPUP_RAW, fullPage: true });
    const popSize = pngSize(fs.readFileSync(POPUP_RAW));
    ok('screenshot 4 popup raw saved', !!popSize && fs.existsSync(POPUP_RAW), JSON.stringify(popSize));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('http://127.0.0.1:' + port + '/compose-popup');
    await page.waitForSelector('.pop img', { timeout: 5000 });
    await wait(600);
    await page.screenshot({ path: OUT.s4 });
    ok('screenshot 4 popup composed saved', fs.existsSync(OUT.s4));

    // Demo flow uses the direct AI endpoint (no license server)
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(() => {
      return new Promise((resolve) => {
        chrome.storage.sync.set({ aiRecommend: false, aiTotalUsage: 3 }, resolve);
      });
    });

    // ---- Demo page flow ----
    await page.goto('http://127.0.0.1:' + port + '/');
    await page.waitForSelector('#mainForm', { timeout: 8000 });
    await page.evaluate(() => { const s = window.scrollTo(0, 0); });

    // Screenshot 1: form detection + glow + AI button
    // screenshot 1: form detection + glow + AI button
    // content script 注入晚于首次 hover 时按钮不会出现，所以来回晃几次直到按钮出来
    let btnReady = false;
    const btnDeadline = Date.now() + 12000;
    while (!btnReady && Date.now() < btnDeadline) {
      await page.mouse.move(10, 10);
      await page.hover('#mainForm').catch(() => {});
      btnReady = !!(await page.$('.aff-btn.aff-visible'));
      if (!btnReady) await wait(400);
    }
    if (!btnReady) await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await wait(220);
    await page.screenshot({ path: OUT.s1 });
    ok('screenshot 1 form detection saved', fs.existsSync(OUT.s1));

    // Screenshot 2: real preview with badges
    await page.click('.aff-btn');
    await page.waitForFunction(() => {
      return !!document.querySelector('.aff-preview-overlay') || !!document.querySelector('.aff-toast');
    }, { timeout: 10000 });
    const toastText = await page.evaluate(() => {
      const t = document.querySelector('.aff-toast');
      return t ? t.textContent : '';
    }).catch(() => '');
    if (!(await page.$('.aff-preview-overlay'))) {
      throw new Error('Preview did not open. Toast: ' + toastText);
    }
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    await wait(500);
    const badges = await page.evaluate(() => {
      const ai = document.querySelectorAll('.aff-badge-ai').length;
      const pf = document.querySelectorAll('.aff-badge-profile').length;
      const items = document.querySelectorAll('.aff-preview-item').length;
      return { ai, pf, items };
    });
    ok('preview badges present', badges.ai >= 2 && badges.pf >= 4, JSON.stringify(badges));
    const candidateUi = await page.evaluate(() => {
      const sels = Array.from(document.querySelectorAll('.aff-preview-select'));
      return {
        selects: sels.length,
        options: sels.length ? Array.from(sels[0].options).map(o => o.value) : [],
        selected: sels.length ? sels[0].value : '',
      };
    });
    ok('preview shows multi-candidate dropdown for email',
      candidateUi.selects === 1 && candidateUi.options.length === 3 && candidateUi.selected === 'xiang.li@example.com',
      JSON.stringify(candidateUi));
    await page.screenshot({ path: OUT.s2 });
    ok('screenshot 2 preview saved', fs.existsSync(OUT.s2));

    // Screenshot 5: full text popup for AI-generated long text
    const clicked = await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('.aff-preview-item'));
      const target = items.find(it => it.textContent.indexOf('今日工作笔记') >= 0);
      if (!target) return false;
      const val = target.querySelector('.aff-preview-value');
      if (!val) return false;
      val.click();
      return true;
    });
    if (clicked) {
      await page.waitForSelector('.aff-text-popup', { timeout: 5000 });
      await wait(350);
      await page.screenshot({ path: OUT.s5 });
      ok('screenshot 5 long text saved', fs.existsSync(OUT.s5));
    } else {
      ok('screenshot 5 long text saved', false, 'worknote item not found');
    }

    // ---- Tiles ----
    await page.goto('http://127.0.0.1:' + port + '/tile/large');
    await page.setViewportSize({ width: 920, height: 680 });
    await page.waitForSelector('img.shot', { timeout: 5000 });
    await wait(700);
    await page.screenshot({ path: OUT.large });
    ok('large tile saved', fs.existsSync(OUT.large));

    await page.goto('http://127.0.0.1:' + port + '/tile/small');
    await page.setViewportSize({ width: 440, height: 280 });
    await page.waitForSelector('img.shot', { timeout: 5000 });
    await wait(700);
    await page.screenshot({ path: OUT.tile });
    ok('small tile saved', fs.existsSync(OUT.tile));

    await page.goto('http://127.0.0.1:' + port + '/tile/marquee');
    await page.setViewportSize({ width: 1400, height: 560 });
    await page.waitForSelector('img.shot', { timeout: 5000 });
    await wait(700);
    await page.screenshot({ path: OUT.marquee });
    ok('marquee tile saved', fs.existsSync(OUT.marquee));

    const uncaught = errors.filter(e => /Uncaught|TypeError|ReferenceError|SyntaxError/.test(e));
    ok('no uncaught page errors', uncaught.length === 0, uncaught.join(' | ') || errors.join(' | '));

    const finalSizes = {};
    Object.keys(OUT).forEach(k => {
      if (fs.existsSync(OUT[k])) finalSizes[k] = pngSize(fs.readFileSync(OUT[k]));
    });
    console.log('SIZES: ' + JSON.stringify(finalSizes, null, 0));
    const dimsOk = finalSizes.s1 && finalSizes.s1.width === 1280 && finalSizes.s1.height === 800 &&
      finalSizes.s2 && finalSizes.s2.width === 1280 && finalSizes.s2.height === 800 &&
      finalSizes.s3 && finalSizes.s3.width === 1280 && finalSizes.s3.height === 800 &&
      finalSizes.s4 && finalSizes.s4.width === 1280 && finalSizes.s4.height === 800 &&
      finalSizes.s5 && finalSizes.s5.width === 1280 && finalSizes.s5.height === 800 &&
      finalSizes.large && finalSizes.large.width === 920 && finalSizes.large.height === 680 &&
      finalSizes.tile && finalSizes.tile.width === 440 && finalSizes.tile.height === 280 &&
      finalSizes.marquee && finalSizes.marquee.width === 1400 && finalSizes.marquee.height === 560;
    ok('all dimensions correct', !!dimsOk, JSON.stringify(finalSizes));
  } catch (e) {
    console.log('SHOT_CRASH: ' + (e && e.stack || e));
    process.exitCode = 2;
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    server.close();
    await wait(400);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
    try { fs.rmSync(POPUP_RAW, { force: true }); } catch (e) {}
  }
  const failed = results.filter(r => !r.ok);
  console.log('----');
  console.log('TOTAL: ' + results.length + ' PASS: ' + (results.length - failed.length) + ' FAIL: ' + failed.length);
  if (failed.length) process.exitCode = 1;
})();
