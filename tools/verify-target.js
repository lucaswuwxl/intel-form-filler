// 快捷键目标判定验证：多表单页面上，"填哪张表"必须跟着光标，而不是页面顺序。
'use strict';
const { chromium } = require('playwright-core');
const http = require('http');
const os = require('os');
const path = require('path');

const EXT_PATH = process.env.EXT_PATH || path.resolve(__dirname, '..');
const CHROME = process.env.CHROME_PATH || 'C:/Users/lucas/AppData/Local/ms-playwright/chromium-1091/chrome-win/chrome.exe';
const wait = ms => new Promise(r => setTimeout(r, ms));

function multiPage() {
  return `<!doctype html><html><head><meta charset="utf-8"><title>多表单页</title>
<style>
body{margin:0;font:14px/1.4 sans-serif}
.wrap{padding:16px}
.search{margin-bottom:40px}
.section{margin:0 0 190px}
.section h2{font-size:13px;margin:0 0 6px;color:#666;font-weight:600}
.row{margin-bottom:10px}
label{display:block;font-size:12px;color:#444}
input{width:320px;height:34px;padding:0 8px;border:1px solid #ccc;border-radius:4px}
</style></head><body>
<div class="wrap">
  <div class="search"><input id="site-search" name="q" type="search" placeholder="搜索内容"></div>
  <div class="section" id="secA"><h2>收货信息</h2>
    <div class="row"><label for="a-name">姓名</label><input id="a-name" name="a-name"></div>
    <div class="row"><label for="a-email">邮箱</label><input id="a-email" name="a-email"></div>
  </div>
  <div class="section" id="secB"><h2>公司信息</h2>
    <div class="row"><label for="b-company">公司</label><input id="b-company" name="b-company"></div>
    <div class="row"><label for="b-position">职位</label><input id="b-position" name="b-position"></div>
  </div>
  <div class="section" id="secC"><h2>联系方式</h2>
    <div class="row"><label for="c-phone">电话</label><input id="c-phone" name="c-phone"></div>
    <div class="row"><label for="c-address">地址</label><input id="c-address" name="c-address"></div>
  </div>
  <iframe id="frm" src="/frame-form" style="width:520px;height:220px;border:1px solid #ddd"></iframe>
</div>
</body></html>`;
}

function framePage() {
  return `<!doctype html><html><head><meta charset="utf-8"></head>
<body style="margin:10px;font:13px sans-serif">
  <div id="fsec">
    <div><label for="f-name">姓名</label><input id="f-name" name="f-name" style="width:200px;height:30px"></div>
    <div><label for="f-email">邮箱</label><input id="f-email" name="f-email" style="width:200px;height:30px"></div>
  </div>
</body></html>`;
}

function loginPage() {
  return `<!doctype html><html><head><meta charset="utf-8"></head>
<body style="margin:16px;font:13px sans-serif">
  <div id="login-form"><h2 style="font-size:13px">登录</h2>
    <div><label for="acct">账号</label><input id="acct" name="acct" style="width:240px;height:32px"></div>
    <div><label for="pwd">密码</label><input id="pwd" name="pwd" type="password" style="width:240px;height:32px"></div>
  </div>
</body></html>`;
}

function blockedPage() {
  return `<!doctype html><html><head><meta charset="utf-8"></head>
<body style="margin:16px;font:13px sans-serif">
  <div><label for="only-pwd">密码</label><input id="only-pwd" name="only-pwd" type="password" style="width:240px;height:32px"></div>
</body></html>`;
}

function plainPage() {
  return `<!doctype html><html><head><meta charset="utf-8"></head>
<body style="margin:16px;font:14px/1.7 sans-serif">
  <h2>一篇没有输入框的页面</h2>
  <p id="p1">这段话用来验证"选中文字"仍然是随处问的入口。</p>
  <p id="p2">这里没有任何 input、textarea 或可填控件。</p>
</body></html>`;
}

function twoFormsPage() {
  return `<!doctype html><html><head><meta charset="utf-8"></head>
<body style="margin:16px;font:13px sans-serif">
  <div style="margin-bottom:220px">
    <h3 style="font-size:13px">表单 A</h3>
    <form id="formA">
      <div><label for="a1">姓名</label><input id="a1" name="a1" style="width:260px;height:32px"></div>
      <div><label for="a2">邮箱</label><input id="a2" name="a2" style="width:260px;height:32px"></div>
    </form>
  </div>
  <div id="fb">
    <h3 style="font-size:13px">表单 B</h3>
    <form id="formB">
      <div><label for="b1">公司</label><input id="b1" name="b1" style="width:260px;height:32px"></div>
      <div><label for="b2">职位</label><input id="b2" name="b2" style="width:260px;height:32px"></div>
    </form>
  </div>
</body></html>`;
}
// 没有 <form> 的 div 布局表单（SPA 常见）：两段互不相干的表单，
// 用来验证"鼠标停在某个输入框上"这件事本身就该是快捷键的目标
function divFormsPage() {
  return `<!doctype html><html><head><meta charset="utf-8"></head>
<body style="margin:16px;font:13px sans-serif">
<div id="d1" class="card" style="padding:12px;border:1px solid #eee;margin-bottom:220px">
  <h3 style="font-size:13px">收货信息</h3>
  <div class="row"><label for="d1-name">姓名</label><input id="d1-name" name="d1-name" style="width:260px;height:32px"></div>
  <div class="row"><label for="d1-email">邮箱</label><input id="d1-email" name="d1-email" style="width:260px;height:32px"></div>
</div>
<div id="d2" class="card" style="padding:12px;border:1px solid #eee">
  <h3 style="font-size:13px">公司信息</h3>
  <div class="row"><label for="d2-company">公司</label><input id="d2-company" name="d2-company" style="width:260px;height:32px"></div>
  <div class="row"><label for="d2-position">职位</label><input id="d2-position" name="d2-position" style="width:260px;height:32px"></div>
</div>
</body></html>`;
}

(async () => {
  let lastRequestFields = null;
  let requestCount = 0;

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'POST' && u.pathname === '/mock') {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        let parsed = {};
        try { parsed = JSON.parse(body); } catch (e) {}
        const text = (parsed.messages || []).map(m => String(m.content || '')).join('\n');
        const fields = [];
        text.split('\n').forEach(line => {
          if (line.indexOf('Field ') !== 0) return;
          const idxM = line.match(/^Field (\d+):/);
          const nameM = line.match(/name: "([^"]*)"/);
          fields.push({ index: idxM ? Number(idxM[1]) : fields.length, name: nameM ? nameM[1] : '' });
        });
        lastRequestFields = fields;
        requestCount += 1;
        const result = {};
        fields.forEach(f => { result[String(f.index)] = 'filled-' + f.name; });
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ choices: [{ message: { content: '{{JSON}}' + JSON.stringify(result) + '{{/JSON}}' } }] }));
      });
      return;
    }
    if (u.pathname === '/mock' && requestCount !== undefined) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (u.pathname === '/frame-form') return res.end(framePage());
    if (u.pathname === '/login') return res.end(loginPage());
    if (u.pathname === '/blocked') return res.end(blockedPage());
    if (u.pathname === '/plain') return res.end(plainPage());
    if (u.pathname === '/twoforms') return res.end(twoFormsPage());
    if (u.pathname === '/divforms') return res.end(divFormsPage());
    res.end(multiPage());
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = 'http://127.0.0.1:' + port;
  const mockEndpoint = base + '/mock';

  const userDataDir = path.join(os.tmpdir(), 'aff-verify-target-' + Date.now());
  let ctx = null;
  const results = [];
  const ok = (name, cond, detail) => {
    results.push({ name, ok: !!cond });
    console.log((cond ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : ''));
  };

  try {
    ctx = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      viewport: { width: 1100, height: 900 },
      executablePath: CHROME,
      args: ['--disable-extensions-except=' + EXT_PATH, '--load-extension=' + EXT_PATH],
    });

    let extId = null;
    for (let i = 0; i < 50 && !extId; i++) {
      for (const sw of ctx.serviceWorkers()) {
        const m = sw.url().match(/chrome-extension:\/\/([a-p]{32})\//);
        if (m) extId = m[1];
      }
      if (!extId) await wait(300);
    }
    ok('extension loaded', !!extId, extId || 'none');
    if (!extId) { process.exitCode = 1; return; }

    const page = ctx.pages()[0] || await ctx.newPage();
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 10000 });

    // 只配 mock 通道，previewMode 关闭，便于直接断言落值
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(async (endpoint) => {
      await new Promise(r => chrome.storage.sync.set({
        enabled: true,
        previewMode: false,
        aiRecommend: false,
        learningMode: false,
        licenseActive: true,
        licenseKey: 'TEST-PRO-KEY',
        inlineSuggest: false,
        apiProvider: 'custom',
        apiEndpoint: endpoint,
        apiModel: 'mock-model',
      }, r));
      await new Promise(r => chrome.storage.local.set({ apiKey: 'sk-test', profile: { name: '张三' } }, r));
    }, mockEndpoint);

    async function gotoMulti() {
      await page.goto(base + '/multi');
      await page.waitForSelector('#secC h2', { timeout: 5000 });
      await page.waitForSelector('#frm');
      await page.bringToFront();
      await wait(200);
    }

    async function dispatchShortcut() {
      const tabId = await sw.evaluate(async () => {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        return tabs[0] ? tabs[0].id : null;
      });
      await sw.evaluate(async (id) => { await dispatchSmartTrigger(id, 'shortcut'); }, tabId);
    }

    // --- 1. 光标在 B 表单：只填 B ---
    await gotoMulti();
    await page.locator('#b-company').focus();
    lastRequestFields = null;
    await dispatchShortcut();
    await page.waitForFunction(() => document.querySelector('#b-company').value.indexOf('filled-') === 0, null, { timeout: 10000 }).catch(() => {});
    const names1 = (lastRequestFields || []).map(f => f.name);
    ok('caret form only: request carried exactly B fields',
      names1.length === 2 && names1.indexOf('b-company') >= 0 && names1.indexOf('b-position') >= 0,
      JSON.stringify(names1));
    const vals1 = await page.evaluate(() => ({
      aName: document.querySelector('#a-name').value,
      aEmail: document.querySelector('#a-email').value,
      bCompany: document.querySelector('#b-company').value,
      bPosition: document.querySelector('#b-position').value,
      cPhone: document.querySelector('#c-phone').value,
    }));
    ok('caret form only: B filled, A/C untouched',
      vals1.bCompany === 'filled-b-company' && vals1.bPosition === 'filled-b-position' && !vals1.aName && !vals1.aEmail && !vals1.cPhone,
      JSON.stringify(vals1));

    // 撤销按钮把值回滚
    const hasUndo = await page.evaluate(() => !!document.querySelector('.aff-toast-action'));
    ok('toast exposes undo action', hasUndo);
    if (hasUndo) {
      await page.click('.aff-toast-action');
      await wait(300);
      const afterUndo = await page.evaluate(() => document.querySelector('#b-company').value);
      ok('undo restores previous value', afterUndo === '', 'value=' + JSON.stringify(afterUndo));
    }

    // --- 2. 无光标 + 多个表单：弹选择器，Enter 后只填一个 ---
    await gotoMulti();
    await page.click('#secA h2');
    lastRequestFields = null;
    await dispatchShortcut();
    await page.waitForSelector('.aff-form-picker', { timeout: 5000 }).catch(() => {});
    const picker = await page.evaluate(() => {
      const p = document.querySelector('.aff-form-picker');
      if (!p) return null;
      return { items: p.querySelectorAll('.aff-picker-item').length, head: p.querySelector('.aff-picker-head').textContent };
    });
    ok('ambiguous page shows form picker with 3 candidates', picker && picker.items === 3, JSON.stringify(picker));
    if (picker) {
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => {
        return Array.from(document.querySelectorAll('input')).filter(i => /\bfilled-/.test(i.value)).length > 0;
      }, null, { timeout: 10000 }).catch(() => {});
      const names2 = (lastRequestFields || []).map(f => f.name);
      const secsFilled = await page.evaluate(() => {
        const out = {};
        ['secA', 'secB', 'secC'].forEach(id => {
          const sec = document.querySelector('#' + id);
          out[id] = Array.from(sec.querySelectorAll('input')).filter(i => i.value.indexOf('filled-') === 0).length;
        });
        return out;
      });
      const oneSection = Object.values(secsFilled).filter(n => n > 0).length === 1;
      ok('picker Enter fills exactly one chosen form', names2.length === 2 && oneSection, JSON.stringify({ names2, secsFilled }));
      const pickerGone = await page.evaluate(() => !document.querySelector('.aff-form-picker'));
      ok('picker closes after picking', pickerGone);
    }

    // --- 3. 光标在搜索框：搜索框也是输入框，只填这一格，不往旁边聚簇 ---
    await gotoMulti();
    await page.locator('#site-search').focus();
    lastRequestFields = null;
    await dispatchShortcut();
    await page.waitForFunction(() => document.querySelector('#site-search').value.indexOf('filled-') === 0, null, { timeout: 10000 }).catch(() => {});
    const searchCase = await page.evaluate(() => {
      const t = document.querySelector('.aff-toast');
      return {
        toast: t ? t.textContent : '',
        search: document.querySelector('#site-search').value,
        others: ['#a-name', '#a-email', '#b-company'].map(s => document.querySelector(s).value),
      };
    });
    const searchNames = (lastRequestFields || []).map(f => f.name);
    ok('caret in a search box fills that single field only',
      searchCase.search.indexOf('filled-') === 0 &&
      searchNames.length === 1 && searchNames[0] === 'q' &&
      searchCase.others.every(v => v.indexOf('filled-') !== 0) &&
      !/搜索框/.test(searchCase.toast),
      JSON.stringify({ searchCase, searchNames }));

    // --- 4. 光标在密码框（登录页）：填同表单的普通字段，不弹随处问 ---
    await page.goto(base + '/login');
    await page.waitForSelector('#pwd', { timeout: 5000 });
    await page.locator('#pwd').focus();
    lastRequestFields = null;
    await dispatchShortcut();
    await page.waitForFunction(() => document.querySelector('#acct').value.indexOf('filled-') === 0, null, { timeout: 10000 }).catch(() => {});
    const loginCase = await page.evaluate(() => ({
      ask: !!document.querySelector('.aff-ask-overlay'),
      acct: document.querySelector('#acct').value,
      pwd: document.querySelector('#pwd').value,
    }));
    ok('password focus fills the login form and never opens ask-anywhere',
      !loginCase.ask && loginCase.acct === 'filled-acct' && loginCase.pwd === '',
      JSON.stringify(loginCase));

    // --- 5. 页面只有一个密码框：明确提示填不了，不弹随处问 ---
    await page.goto(base + '/blocked');
    await page.waitForSelector('#only-pwd', { timeout: 5000 });
    await page.locator('#only-pwd').focus();
    lastRequestFields = null;
    await dispatchShortcut();
    await wait(700);
    const blockedCase = await page.evaluate(() => {
      const toast = document.querySelector('.aff-toast');
      return {
        toast: toast ? toast.textContent : '',
        ask: !!document.querySelector('.aff-ask-overlay'),
        requests: 0,
      };
    });
    ok('unfillable-only page explains itself instead of opening ask-anywhere',
      !blockedCase.ask && /密码框/.test(blockedCase.toast) && (lastRequestFields || []).length === 0,
      JSON.stringify({ toast: blockedCase.toast, asked: blockedCase.ask }));

    // --- 6. 输入框自动全选（很多站点聚焦即全选）：仍然是填充，不是随处问 ---
    await gotoMulti();
    await page.evaluate(() => {
      const el = document.querySelector('#a-email');
      el.value = 'demo@example.com';
      el.focus();
      el.setSelectionRange(0, el.value.length);
    });
    lastRequestFields = null;
    await dispatchShortcut();
    await page.waitForFunction(() => document.querySelector('#a-email').value.indexOf('filled-') === 0, null, { timeout: 10000 }).catch(() => {});
    const selectedAllCase = await page.evaluate(() => ({
      ask: !!document.querySelector('.aff-ask-overlay'),
      aEmail: document.querySelector('#a-email').value,
    }));
    ok('fully-selected input value still fills instead of asking',
      !selectedAllCase.ask && selectedAllCase.aEmail === 'filled-a-email',
      JSON.stringify(selectedAllCase));

    // --- 7. 光标在 iframe 表单里：路由到那个框架 ---
    await gotoMulti();
    const frame = page.frameLocator('#frm');
    await frame.locator('#f-name').focus();
    lastRequestFields = null;
    await dispatchShortcut();
    await page.waitForFunction(() => {
      const f = document.querySelector('#frm');
      try {
        const inner = f.contentDocument;
        return !!(inner && /filled-/.test(inner.querySelector('#f-name').value));
      } catch (e) { return false; }
    }, null, { timeout: 10000 }).catch(() => {});
    const names4 = (lastRequestFields || []).map(f => f.name);
    ok('iframe focus routes fill to that frame',
      names4.length === 2 && names4.indexOf('f-name') >= 0 && names4.indexOf('f-email') >= 0,
      JSON.stringify(names4));
    const topUntouched = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('.wrap input')).every(i => i.value.indexOf('filled-') !== 0);
    });
    ok('iframe fill leaves top page untouched', topUntouched);

    // --- 8. 页面上什么都没有选中、也没有可填字段：只给提示，不开随处问 ---
    await page.goto(base + '/plain');
    await page.waitForSelector('#p1', { timeout: 5000 });
    await page.evaluate(() => {
      const sel = window.getSelection();
      if (sel) sel.removeAllRanges();
      document.body.focus();
    });
    lastRequestFields = null;
    await dispatchShortcut();
    await wait(700);
    const noTargetCase = await page.evaluate(() => {
      const t = document.querySelector('.aff-toast');
      return {
        toast: t ? t.textContent : '',
        ask: !!document.querySelector('.aff-ask-overlay'),
      };
    });
    ok('shortcut on a page with nothing selected and no fields only explains, never opens ask-anywhere',
      !noTargetCase.ask && /没找到可填写的表单/.test(noTargetCase.toast) && (lastRequestFields || []).length === 0,
      JSON.stringify(noTargetCase));

    // --- 9. 真的选中了文字：快捷键仍然进入随处问（这条入口不能被上面的改动误杀）---
    await page.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.getElementById('p1'));
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await dispatchShortcut();
    await page.waitForSelector('.aff-ask-overlay', { timeout: 5000 }).catch(() => {});
    const selectionCase = await page.evaluate(() => ({
      ask: !!document.querySelector('.aff-ask-overlay'),
      question: (function() {
        const el = document.querySelector('.aff-ask-question, .aff-ask-overlay textarea, .aff-ask-overlay input');
        return el ? String(el.value || el.textContent || '').slice(0, 40) : '';
      })(),
    }));
    ok('selected page text still opens ask-anywhere',
      selectionCase.ask === true, JSON.stringify(selectionCase));

    // --- 9. 鼠标停在某张表上（界面已高亮它）：按快捷键就填这张，不是页面第一张 ---
    await page.goto(base + '/twoforms');
    await page.waitForSelector('#formB');
    await wait(200);
    await page.locator('#formB').hover();
    await wait(400);
    lastRequestFields = null;
    await dispatchShortcut();
    await page.waitForFunction(() => document.querySelector('#b1').value.indexOf('filled-') === 0, null, { timeout: 10000 }).catch(() => {});
    const hoverCase = await page.evaluate(() => ({
      b1: document.querySelector('#b1').value,
      b2: document.querySelector('#b2').value,
      a1: document.querySelector('#a1').value,
      ask: !!document.querySelector('.aff-ask-overlay'),
      picker: !!document.querySelector('.aff-form-picker'),
    }));
    const hoverNames = (lastRequestFields || []).map(f => f.name);
    ok('shortcut fills the form the pointer is highlighting',
      hoverCase.b1 === 'filled-b1' &&
        !hoverCase.ask && !hoverCase.picker &&
        hoverCase.a1.indexOf('filled-') !== 0 &&
        hoverNames.indexOf('b1') >= 0,
      JSON.stringify({ hoverCase, hoverNames }));

    // --- 10. div 布局表单（没有 <form>）：鼠标停在输入框上就该认这张表，不用先点进去 ---
    await page.goto(base + '/divforms');
    await page.waitForSelector('#d1-name', { timeout: 5000 });
    await wait(300);
    await page.locator('#d2-company').hover();
    await wait(600);
    const divHoverUi = await page.evaluate(() => ({
      btn: !!document.querySelector('.aff-btn.aff-visible'),
      glow: !!document.querySelector('#d2 .aff-glow'),
    }));
    lastRequestFields = null;
    await dispatchShortcut();
    await page.waitForFunction(() => document.querySelector('#d2-company').value.indexOf('filled-') === 0, null, { timeout: 10000 }).catch(() => {});
    const divHover = await page.evaluate(() => ({
      d1Name: document.querySelector('#d1-name').value,
      d2Company: document.querySelector('#d2-company').value,
      d2Position: document.querySelector('#d2-position').value,
      picker: !!document.querySelector('.aff-form-picker'),
      toast: (document.querySelector('.aff-toast') || {}).textContent || '',
    }));
    ok('hovering an input in a div-based form shows the AI button on that form',
      divHoverUi.btn && divHoverUi.glow, JSON.stringify(divHoverUi));
    ok('hovering an input in a div-based form fills that form only (no picker, no "no form" toast)',
      divHover.d2Company === 'filled-d2-company' && divHover.d2Position === 'filled-d2-position' &&
        divHover.d1Name.indexOf('filled-') !== 0 && !divHover.picker && !/没找到可填写/.test(divHover.toast),
      JSON.stringify(divHover));

    // --- 11. iframe 里的输入框：鼠标停上去（没聚焦）也要把填充路由到那个框架 ---
    await gotoMulti();
    await page.frameLocator('#frm').locator('#f-email').hover();
    await wait(600);
    lastRequestFields = null;
    await dispatchShortcut();
    await page.waitForFunction(() => {
      const f = document.querySelector('#frm');
      try {
        const inner = f && f.contentDocument;
        return !!(inner && inner.querySelector('#f-email').value.indexOf('filled-') === 0);
      } catch (e) { return false; }
    }, null, { timeout: 10000 }).catch(() => {});
    const frameHover = await page.evaluate(() => {
      const f = document.querySelector('#frm');
      let inner = null;
      try { inner = f && f.contentDocument; } catch (e) {}
      return {
        frameEmail: inner ? inner.querySelector('#f-email').value : '',
        frameName: inner ? inner.querySelector('#f-name').value : '',
        topUntouched: Array.from(document.querySelectorAll('.wrap input')).every(i => i.value.indexOf('filled-') !== 0),
        picker: !!document.querySelector('.aff-form-picker'),
        toast: (document.querySelector('.aff-toast') || {}).textContent || '',
      };
    });
    const frameHoverNames = (lastRequestFields || []).map(f => f.name);
    ok('hovering an input inside an iframe routes the fill to that frame',
      frameHover.frameEmail === 'filled-f-email' && frameHover.topUntouched && !frameHover.picker &&
        frameHoverNames.indexOf('f-email') >= 0 && !/没找到可填写/.test(frameHover.toast),
      JSON.stringify({ frameHover, frameHoverNames }));

    // --- 12. 预览弹窗必须盖在页面最外层：页面上有 z-index 最高层的浮层时也不能被压住 ---
    await sw.evaluate(async () => {
      await new Promise(r => chrome.storage.sync.set({ previewMode: true }, r));
    });
    await page.goto(base + '/twoforms');
    await page.waitForSelector('#formA', { timeout: 5000 });
    await page.locator('#b1').focus();
    lastRequestFields = null;
    await dispatchShortcut();
    await page.waitForSelector('.aff-preview-overlay', { timeout: 12000 }).catch(() => {});
    await wait(200);
    // 预览已经打开后，页面自己再弹一个 z-index 顶格的浮层（可点击，不是 pointer-events:none），
    // 它必须压不住我们的预览：确认按钮仍然点得到
    await page.evaluate(() => {
      const cover = document.createElement('div');
      cover.id = 'pageCover';
      cover.style.cssText = 'position:fixed;left:25vw;top:35vh;width:50vw;height:30vh;z-index:2147483647;background:rgba(0,0,0,0.85)';
      document.body.appendChild(cover);
    });
    let coverClickThrew = '';
    try {
      await page.click('#aff-confirm', { timeout: 4000 });
    } catch (e) {
      coverClickThrew = String((e && e.message) || e).split('\n')[0].slice(0, 120);
    }
    const overlayOnTop = await page.evaluate(() => ({
      overlay: !!document.querySelector('.aff-preview-overlay'),
      cover: !!document.querySelector('#pageCover'),
      b1: document.querySelector('#b1').value,
      inTopLayer: !!(document.querySelector('.aff-preview-overlay') &&
        document.querySelector('.aff-preview-overlay').matches(':popover-open')),
    }));
    ok('preview overlay stays above a page element with the maximum z-index',
      overlayOnTop.b1.indexOf('filled-') === 0 && !coverClickThrew,
      JSON.stringify({ overlayOnTop, coverClickThrew }));
    await page.evaluate(() => { const c = document.querySelector('#pageCover'); if (c) c.remove(); });
    await wait(200);

    // --- 13. 表单在 iframe 里时，预览要渲染到顶层页面（否则会被 iframe 边框裁掉） ---
    await gotoMulti();
    await page.frameLocator('#frm').locator('#f-name').focus();
    lastRequestFields = null;
    await dispatchShortcut();
    await page.waitForSelector('.aff-preview-overlay', { timeout: 12000 }).catch(() => {});
    await wait(200);
    const framePreview = await page.evaluate(() => {
      const overlay = document.querySelector('.aff-preview-overlay');
      const f = document.querySelector('#frm');
      let inner = null;
      try { inner = f && f.contentDocument; } catch (e) {}
      const panel = overlay ? overlay.querySelector('.aff-preview') : null;
      const pr = panel ? panel.getBoundingClientRect() : null;
      return {
        overlayOnTopPage: !!overlay,
        overlayInsideFrame: !!(inner && inner.querySelector('.aff-preview-overlay')),
        width: overlay ? Math.round(overlay.getBoundingClientRect().width) : 0,
        panelCentered: !!(pr && Math.abs((pr.left + pr.width / 2) - window.innerWidth / 2) < 60),
      };
    });
    ok('iframe form preview renders on the top page instead of being clipped by the frame',
      framePreview.overlayOnTopPage && !framePreview.overlayInsideFrame &&
        framePreview.width >= 1000 && framePreview.panelCentered,
      JSON.stringify(framePreview));
    if (framePreview.overlayOnTopPage) {
      await page.click('#aff-confirm');
      await page.waitForFunction(() => {
        const f = document.querySelector('#frm');
        try {
          const inner = f && f.contentDocument;
          return !!(inner && inner.querySelector('#f-name').value.indexOf('filled-') === 0);
        } catch (e) { return false; }
      }, null, { timeout: 10000 }).catch(() => {});
      const afterFrameConfirm = await page.evaluate(() => {
        const f = document.querySelector('#frm');
        try { return f.contentDocument.querySelector('#f-name').value; } catch (e) { return ''; }
      });
      ok('confirming the top-page preview fills the iframe form', afterFrameConfirm === 'filled-f-name',
        'value=' + JSON.stringify(afterFrameConfirm));
    }
    await sw.evaluate(async () => {
      await new Promise(r => chrome.storage.sync.set({ previewMode: false }, r));
    });

    const failed = results.filter(r => !r.ok);
    console.log('\n' + (results.length - failed.length) + '/' + results.length + ' checks passed');
    if (failed.length) process.exitCode = 1;
  } catch (e) {
    console.error('ERROR', e);
    process.exitCode = 1;
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    server.close();
  }
})();
