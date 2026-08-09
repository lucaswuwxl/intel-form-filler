// Local end-to-end verification: unnamed single-field form + AI named-key response.
// Mirrors the Tencent survey phone-login structure that previously produced an empty preview.
'use strict';
const { chromium } = require('playwright-core');
const http = require('http');
const os = require('os');
const path = require('path');
const fs = require('fs');

const EXT_PATH = 'C:/Users/lucas/Documents/创业idea/ai-form-filler';
const CHROME = 'C:/Users/lucas/AppData/Local/ms-playwright/chromium-1091/chrome-win/chrome.exe';
const wait = ms => new Promise(r => setTimeout(r, ms));

const PAGE_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>手机号绑定</title></head>
<body>
<div id="root">
  <div class="page-login">
    <div class="login-phone login-phone--pc">
      <section class="enterprise-input">
        <span class="title">为保证信息安全，请先绑定手机号</span>
        <div class="t-input__wrap">
          <div class="t-input">
            <span class="t-input__prefix"><span>+86</span></span>
            <input placeholder="请输入手机号码" type="text" class="t-input__inner" value="">
          </div>
        </div>
      </section>
      <div class="cloud-captcha"><button type="button">获取验证码</button></div>
    </div>
  </div>
</div>
</body></html>`;

const PAGE2_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Role Form</title></head>
<body>
<div class="app-form" role="form">
  <div class="form-group">
    <span id="phoneLabel">Phone</span>
    <input id="phone" aria-labelledby="phoneLabel" value="">
  </div>
  <div class="form-group">
    <span class="form-label">Work note</span>
    <textarea class="note"></textarea>
  </div>
</div>
</body></html>`;

const PAGE3_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Full Form</title></head>
<body>
<form id="fullForm">
  <label for="name">Full name</label>
  <input id="name" name="name" value="">
  <label for="bio">Bio</label>
  <textarea id="bio" name="bio"></textarea>
  <fieldset>
    <legend>Education</legend>
    <label><input type="radio" name="edu" value="bachelor">Bachelor</label>
    <label><input type="radio" name="edu" value="master">Master</label>
    <label><input type="radio" name="edu" value="phd">PhD</label>
  </fieldset>
  <fieldset>
    <legend>Skills</legend>
    <label><input type="checkbox" name="skills" value="python">Python</label>
    <label><input type="checkbox" name="skills" value="js">JavaScript</label>
    <label><input type="checkbox" name="skills" value="go">Go</label>
  </fieldset>
  <label for="city">City</label>
  <select id="city" name="city"><option value="beijing">Beijing</option><option value="chengdu">Chengdu</option></select>
  <label for="lang">Languages</label>
  <select id="lang" name="lang" multiple><option value="zh">Chinese</option><option value="en">English</option></select>
  <span id="noteLabel">Note</span>
  <div contenteditable="true" aria-labelledby="noteLabel" data-name="note"></div>
</form>
</body></html>`;

const PAGE4_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Dynamic Form</title></head>
<body>
<div id="app"></div>
<script>
setTimeout(function() {
  var f = document.createElement('form');
  f.id = 'dynForm';
  f.innerHTML = '<label for="q">Query</label><input id="q" name="q">';
  document.getElementById('app').appendChild(f);
}, 150);
</script>
</body></html>`;

const PAGE5_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Plain Single Field</title></head>
<body>
<div id="wrap">
  <input placeholder="Search keyword">
</div>
</body></html>`;

const PAGE6_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>满意度问卷</title></head>
<body>
<form id="surveyForm" class="survey-form">
  <div class="survey-header"><h1>产品满意度问卷</h1></div>
  <div class="survey-item">
    <div class="question-title">1. 您对整体产品是否满意？</div>
    <label><input type="radio" name="q1" value="very_satisfied">非常满意</label>
    <label><input type="radio" name="q1" value="satisfied">满意</label>
    <label><input type="radio" name="q1" value="neutral">一般</label>
  </div>
  <div class="survey-item">
    <div class="question-title">2. 您最常使用哪些功能？（多选）</div>
    <label><input type="checkbox" name="q2" value="fill">智能填充</label>
    <label><input type="checkbox" name="q2" value="profile">档案管理</label>
    <label><input type="checkbox" name="q2" value="shortcut">快捷键</label>
  </div>
  <div class="survey-item">
    <div class="question-title">3. 您希望新增什么功能？</div>
    <textarea name="q3"></textarea>
  </div>
  <div class="survey-item">
    <div class="question-title">4. 您的使用频率？</div>
    <select name="q4"><option value="daily">每天</option><option value="weekly">每周</option><option value="monthly">每月</option></select>
  </div>
</form>
</body></html>`;

const PAGE7_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>期中试卷</title></head>
<body>
<form id="examForm" class="exam-paper">
  <div class="exam-title">软件工程期中试卷</div>
  <div class="exam-question">
    <div class="question-title">1. 请选择 1+1 的结果？</div>
    <label><input type="radio" name="e1" value="a">2</label>
    <label><input type="radio" name="e1" value="b">3</label>
    <label><input type="radio" name="e1" value="c">4</label>
  </div>
  <div class="exam-question">
    <div class="question-title">2. 请简述 Rust 的主要优势</div>
    <textarea name="e2"></textarea>
  </div>
</form>
</body></html>`;

// Mirrors Tencent WJ survey DOM: no <form>, .question-list wrapper,
// section.question > .question-head > h2.question-title, options inside
// .question-body, and every radio/checkbox has a different name.
const PAGE8_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>消费市场调查问卷</title></head>
<body>
<div class="survey-page">
  <div class="survey-main">
    <div class="survey-header"><h1>消费市场调查问卷</h1></div>
    <div class="question-list">
      <section class="question question-type-radio" id="question_q-1-17e5">
        <div class="question-head">
          <div class="question-tags"></div>
          <h2 class="question-title">
            <span class="question-seq"><b>01</b></span>
            <span class="question-required"><i>*</i><i>必填</i></span>
            <div class="text"><div class="pe pe-view"><p class="pe-line">您外出就餐的频率?</p></div></div>
          </h2>
        </div>
        <div class="question-body">
          <div class="checkbox-option"><input class="checkbox-input" type="radio" name="772-q-1-17e5" id="q-1-17e5-o-101-8ed3" value="o-101-8ed3"><label class="cell checkbox-cell" for="q-1-17e5-o-101-8ed3"><p class="cell-m"><div class="pe pe-view"><p class="pe-line">每天</p></div></p></label></div>
          <div class="checkbox-option"><input class="checkbox-input" type="radio" name="985-q-1-17e5" id="q-1-17e5-o-102-e99c" value="o-102-e99c"><label class="cell checkbox-cell" for="q-1-17e5-o-102-e99c"><p class="cell-m"><div class="pe pe-view"><p class="pe-line">每周</p></div></p></label></div>
          <div class="checkbox-option"><input class="checkbox-input" type="radio" name="604-q-1-17e5" id="q-1-17e5-o-103-e223" value="o-103-e223"><label class="cell checkbox-cell" for="q-1-17e5-o-103-e223"><p class="cell-m"><div class="pe pe-view"><p class="pe-line">每月</p></div></p></label></div>
          <div class="checkbox-option"><input class="checkbox-input" type="radio" name="794-q-1-17e5" id="q-1-17e5-o-104-18db" value="o-104-18db"><label class="cell checkbox-cell" for="q-1-17e5-o-104-18db"><p class="cell-m"><div class="pe pe-view"><p class="pe-line">很少</p></div></p></label></div>
        </div>
      </section>
      <section class="question question-type-checkbox" id="question_q-2-91f0">
        <div class="question-head">
          <div class="question-tags"><span class="question-tag tag">多选</span></div>
          <h2 class="question-title">
            <span class="question-seq"><b>02</b></span>
            <span class="question-required"><i>*</i><i>必填</i></span>
            <div class="text"><div class="pe pe-view"><p class="pe-line">您通常选择哪些就餐渠道?</p></div></div>
          </h2>
        </div>
        <div class="question-body">
          <div class="checkbox-option"><input class="checkbox-input" type="checkbox" name="773-q-2-a2b3" id="q-2-a2b3-o-101-f59a" value="o-101-f59a"><label class="cell checkbox-cell" for="q-2-a2b3-o-101-f59a"><p class="cell-m"><div class="pe pe-view"><p class="pe-line">餐厅</p></div></p></label></div>
          <div class="checkbox-option"><input class="checkbox-input" type="checkbox" name="986-q-2-a2b3" id="q-2-a2b3-o-102-d300" value="o-102-d300"><label class="cell checkbox-cell" for="q-2-a2b3-o-102-d300"><p class="cell-m"><div class="pe pe-view"><p class="pe-line">外卖</p></div></p></label></div>
          <div class="checkbox-option"><input class="checkbox-input" type="checkbox" name="605-q-2-a2b3" id="q-2-a2b3-o-103-5013" value="o-103-5013"><label class="cell checkbox-cell" for="q-2-a2b3-o-103-5013"><p class="cell-m"><div class="pe pe-view"><p class="pe-line">在家做饭</p></div></p></label></div>
        </div>
      </section>
      <section class="question question-type-textarea" id="question_q-3-9ce3">
        <div class="question-head">
          <div class="question-tags"></div>
          <h2 class="question-title">
            <span class="question-seq"><b>03</b></span>
            <span class="question-required"><i>*</i><i>必填</i></span>
            <div class="text"><div class="pe pe-view"><p class="pe-line">请谈谈您对本地餐饮服务的建议</p></div></div>
          </h2>
        </div>
        <div class="question-body">
          <textarea class="question-input" name="q3"></textarea>
        </div>
      </section>
    </div>
  </div>
</div>
</body></html>`;

function parseFields(userMessage) {
  const block = String(userMessage || '').split('Form Fields:\n')[1] || '';
  const fields = [];
  block.split('\n').forEach(line => {
    const m = /^Field (\d+): (.*)$/.exec(line.trim());
    if (!m) return;
    const idx = parseInt(m[1], 10);
    const info = m[2];
    const g = (key) => {
      const mm = new RegExp(key + ': "([^"]*)"').exec(info);
      return mm ? mm[1] : '';
    };
    fields.push({ idx, label: g('label'), type: g('type'), name: g('name') });
  });
  return fields;
}

function parseSurveyQuestions(userMessage) {
  const block = String(userMessage || '').split('Survey/Exam Questions:\n')[1] || '';
  const questions = [];
  block.split('\n').forEach(line => {
    const m = /^Question (\d+): "([^"]*)"/.exec(line.trim());
    if (m) questions.push({ idx: parseInt(m[1], 10), text: m[2] });
  });
  return questions;
}

(async () => {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE_HTML);
      return;
    }
    if (u.pathname === '/two') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE2_HTML);
      return;
    }
    if (u.pathname === '/three') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE3_HTML);
      return;
    }
    if (u.pathname === '/dynamic') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE4_HTML);
      return;
    }
    if (u.pathname === '/plain') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE5_HTML);
      return;
    }
    if (u.pathname === '/survey') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE6_HTML);
      return;
    }
    if (u.pathname === '/exam') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE7_HTML);
      return;
    }
    if (u.pathname === '/tencent') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE8_HTML);
      return;
    }
    if (u.pathname === '/mock') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          const userMsg = (parsed.messages || []).map(m => m.content || '').join('\n');
          console.log('MOCK PROMPT KEYS:', /Field \d+:/.test(userMsg) ? 'has fields' : 'NO FIELDS');
          // Deliberately return a NAMED key for the single-field page (the previous failure mode).
          let result;
          if (userMsg.includes('Survey/Exam Questions')) {
            result = {};
            parseSurveyQuestions(userMsg).forEach(q => {
              if (q.text.indexOf('外出就餐') >= 0) result[String(q.idx)] = '每周';
              else if (q.text.indexOf('就餐渠道') >= 0) result[String(q.idx)] = '餐厅,外卖';
              else if (q.text.indexOf('本地餐饮服务的建议') >= 0) result[String(q.idx)] = '希望增加更多平价且健康的套餐。';
              else if (q.text.indexOf('1+1') >= 0) result[String(q.idx)] = '2';
              else if (q.text.indexOf('Rust') >= 0) result[String(q.idx)] = 'Rust 的优势是内存安全与高性能并发。';
              else if (q.text.indexOf('整体产品') >= 0) result[String(q.idx)] = '满意';
              else if (q.text.indexOf('多选') >= 0) result[String(q.idx)] = '智能填充,快捷键';
              else if (q.text.indexOf('新增什么功能') >= 0) result[String(q.idx)] = '希望增加团队协作与批量导出功能。';
              else if (q.text.indexOf('使用频率') >= 0) result[String(q.idx)] = '每周';
              else result[String(q.idx)] = '';
            });
          } else if (userMsg.includes('Work note')) {
            result = { '0': '13800138000', '1': 'test note' };
          } else if (userMsg.includes('Query')) {
            result = { '0': 'dynamic value' };
          } else if (userMsg.includes('Search keyword')) {
            result = { search: 'hello world' };
          } else if (userMsg.includes('Full name')) {
            result = {};
            parseFields(userMsg).forEach(f => {
              const label = f.label;
              if (label === 'Full name') result[String(f.idx)] = 'Lucas Wu';
              else if (label === 'Bio') result[String(f.idx)] = 'I like {rust} and {go}.';
              else if (label === 'Education') result[String(f.idx)] = 'master';
              else if (label === 'Skills') result[String(f.idx)] = 'python,go';
              else if (label === 'City') result[String(f.idx)] = 'Chengdu';
              else if (label === 'Languages') result[String(f.idx)] = 'zh,en';
              else if (label === 'Note') result[String(f.idx)] = 'plaintext {note} with } brace';
              else result[String(f.idx)] = '';
            });
          } else {
            result = { phone: '15087902089' };
          }
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ choices: [{ message: { content: '{{JSON}}' + JSON.stringify(result) + '{{/JSON}}' } }] }));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: String(e) }));
        }
      });
      return;
    }
    res.statusCode = 404;
    res.end('not found');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const mockEndpoint = 'http://127.0.0.1:' + port + '/mock';
  const userDataDir = path.join(os.tmpdir(), 'aff-verify-' + Date.now());
  let ctx = null;
  const results = [];
  const ok = (name, cond, detail) => { results.push({ name, ok: !!cond, detail }); console.log((cond ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); };

  try {
    ctx = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      viewport: { width: 1280, height: 800 },
      executablePath: CHROME,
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

    // Seed storage from a real extension page.
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(async (args) => {
      const { mockEndpoint } = args;
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true,
          previewMode: true,
          aiRecommend: false,
          learningMode: false,
          licenseActive: true,
          licenseKey: '',
          apiProvider: 'deepseek',
          apiEndpoint: mockEndpoint,
          apiKey: 'sk-verify-mock',
          apiModel: 'deepseek-v4-flash',
          aiTotalUsage: 0,
        }, () => {
          chrome.storage.local.set({ profile: { phone: '15087902089' } }, resolve);
        });
      });
    }, { mockEndpoint });

    await page.goto('http://127.0.0.1:' + port + '/');
    await page.waitForSelector('input.t-input__inner', { timeout: 5000 });
    // Focus the input so the extension shows its AI button on a form-less page.
    await page.locator('input.t-input__inner').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    ok('AI button shown on form-less page', true);

    await page.click('.aff-btn');
    await page.waitForFunction(() => {
      return !!document.querySelector('.aff-preview-overlay') || !!document.querySelector('.aff-toast');
    }, { timeout: 10000 });
    const toastText = await page.evaluate(() => {
      const t = document.querySelector('.aff-toast');
      return t ? t.textContent : '';
    }).catch(() => '');
    const overlay = await page.$('.aff-preview-overlay');
    ok('preview overlay opened', !!overlay, 'toast: ' + toastText);
    if (!overlay) {
      console.log('PAGE ERRORS:', errors.join(' | '));
      process.exitCode = 1;
      return;
    }
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const item = await page.evaluate(() => {
      const items = document.querySelectorAll('.aff-preview-item');
      const label = items[0] ? items[0].querySelector('.aff-preview-label').textContent : '';
      const value = items[0] ? items[0].querySelector('.aff-preview-value').textContent : '';
      return { count: items.length, label, value };
    });
    ok('preview has 1 item', item.count === 1, JSON.stringify(item));
    ok('preview shows phone value', item.value === '15087902089', JSON.stringify(item));

    await page.click('#aff-confirm');
    await wait(400);
    const filled = await page.evaluate(() => document.querySelector('input.t-input__inner').value);
    ok('input filled after confirm', filled === '15087902089', 'value=' + filled);

    await page.goto('http://127.0.0.1:' + port + '/two');
    await page.waitForSelector('input#phone', { timeout: 5000 });
    await page.locator('input#phone').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    ok('AI button shown on role=form page', true);
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const item2 = await page.evaluate(() => {
      const items = document.querySelectorAll('.aff-preview-item');
      return {
        count: items.length,
        labels: Array.from(items).map(x => x.querySelector('.aff-preview-label').textContent),
        values: Array.from(items).map(x => x.querySelector('.aff-preview-value').textContent),
      };
    });
    ok('role=form preview has 2 items', item2.count === 2, JSON.stringify(item2));
    ok('aria-labelledby label used', item2.labels[0] === 'Phone', JSON.stringify(item2.labels));
    ok('wrapper text label used', item2.labels[1] === 'Work note', JSON.stringify(item2.labels));
    await page.click('#aff-confirm');
    await wait(300);
    const filled2 = await page.evaluate(() => ({
      phone: document.querySelector('input#phone').value,
      note: document.querySelector('textarea.note').value,
    }));
    ok('role=form inputs filled', filled2.phone === '13800138000' && filled2.note === 'test note', JSON.stringify(filled2));

    await page.goto('http://127.0.0.1:' + port + '/three');
    await page.waitForSelector('#fullForm', { timeout: 5000 });
    await page.locator('#name').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    ok('AI button shown on standard form', true);
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const item3 = await page.evaluate(() => {
      const items = document.querySelectorAll('.aff-preview-item');
      return {
        count: items.length,
        labels: Array.from(items).map(x => x.querySelector('.aff-preview-label').textContent),
        values: Array.from(items).map(x => x.querySelector('.aff-preview-value').textContent),
      };
    });
    ok('standard form preview has 7 items', item3.count === 7, JSON.stringify(item3));
    ok('radio/checkbox group labels detected', item3.labels.includes('Education') && item3.labels.includes('Skills'), JSON.stringify(item3.labels));
    ok('long text with braces parsed', item3.values.includes('I like {rust} and {go}.'), JSON.stringify(item3.values));
    await page.click('#aff-confirm');
    await wait(400);
    const filled3 = await page.evaluate(() => ({
      name: document.querySelector('#name').value,
      bio: document.querySelector('#bio').value,
      edu: document.querySelector('input[name="edu"]:checked') ? document.querySelector('input[name="edu"]:checked').value : '',
      skills: Array.from(document.querySelectorAll('input[name="skills"]:checked')).map(x => x.value),
      city: document.querySelector('#city').value,
      lang: Array.from(document.querySelectorAll('#lang option:checked')).map(x => x.value),
      note: document.querySelector('[data-name="note"]').textContent,
    }));
    ok('standard form inputs filled',
      filled3.name === 'Lucas Wu' &&
      filled3.bio === 'I like {rust} and {go}.' &&
      filled3.edu === 'master' &&
      filled3.skills.join(',') === 'python,go' &&
      filled3.city === 'chengdu' &&
      filled3.lang.join(',') === 'zh,en' &&
      filled3.note === 'plaintext {note} with } brace',
      JSON.stringify(filled3));

    await page.goto('http://127.0.0.1:' + port + '/dynamic');
    await page.waitForSelector('#dynForm', { timeout: 5000 });
    await wait(300);
    await page.locator('#dynForm').hover();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    ok('AI button shown on dynamically added form', true);
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    await page.click('#aff-confirm');
    await wait(300);
    const dynFilled = await page.evaluate(() => document.querySelector('#q').value);
    ok('dynamic form input filled', dynFilled === 'dynamic value', 'value=' + dynFilled);

    await page.goto('http://127.0.0.1:' + port + '/plain');
    await page.waitForSelector('input[placeholder="Search keyword"]', { timeout: 5000 });
    await page.locator('input[placeholder="Search keyword"]').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    ok('AI button shown on plain single field', true);
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const plainItem = await page.evaluate(() => {
      const v = document.querySelector('.aff-preview-value');
      return v ? v.textContent : '';
    });
    ok('plain single field preview value shown', plainItem === 'hello world', 'value=' + plainItem);
    await page.click('#aff-confirm');
    await wait(300);
    const plainFilled = await page.evaluate(() => document.querySelector('input[placeholder="Search keyword"]').value);
    ok('plain single field input filled', plainFilled === 'hello world', 'value=' + plainFilled);

    await page.goto('http://127.0.0.1:' + port + '/survey');
    await page.waitForSelector('#surveyForm', { timeout: 5000 });
    await page.locator('#surveyForm').hover();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    const surveyBtnText = await page.locator('.aff-btn').textContent();
    ok('survey page shows questionnaire button', surveyBtnText.indexOf('问卷答题') >= 0, 'text=' + surveyBtnText.trim());
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const surveyPreview = await page.evaluate(() => {
      const items = document.querySelectorAll('.aff-preview-item');
      return {
        count: items.length,
        title: document.querySelector('.aff-preview h3').textContent,
        labels: Array.from(items).map(x => x.querySelector('.aff-preview-label').textContent),
        values: Array.from(items).map(x => x.querySelector('.aff-preview-value').textContent),
      };
    });
    ok('survey preview has 4 answers', surveyPreview.count === 4, JSON.stringify(surveyPreview));
    ok('survey preview uses question text', surveyPreview.labels[0].indexOf('整体产品') >= 0 && surveyPreview.labels[3].indexOf('使用频率') >= 0, JSON.stringify(surveyPreview.labels));
    ok('survey preview shows AI answers', surveyPreview.values.includes('满意') && surveyPreview.values.includes('智能填充,快捷键'), JSON.stringify(surveyPreview.values));
    await page.click('#aff-confirm');
    await wait(400);
    const surveyFilled = await page.evaluate(() => ({
      q1: document.querySelector('input[name="q1"]:checked') ? document.querySelector('input[name="q1"]:checked').value : '',
      q2: Array.from(document.querySelectorAll('input[name="q2"]:checked')).map(x => x.value),
      q3: document.querySelector('textarea[name="q3"]').value,
      q4: document.querySelector('select[name="q4"]').value,
    }));
    ok('survey answers filled',
      surveyFilled.q1 === 'satisfied' &&
      surveyFilled.q2.join(',') === 'fill,shortcut' &&
      surveyFilled.q3.indexOf('协作') >= 0 &&
      surveyFilled.q4 === 'weekly',
      JSON.stringify(surveyFilled));

    await page.goto('http://127.0.0.1:' + port + '/exam');
    await page.waitForSelector('#examForm', { timeout: 5000 });
    await page.locator('#examForm').hover();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const examPreview = await page.evaluate(() => ({
      count: document.querySelectorAll('.aff-preview-item').length,
      labels: Array.from(document.querySelectorAll('.aff-preview-label')).map(x => x.textContent),
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    ok('exam page preview has 2 answers', examPreview.count === 2, JSON.stringify(examPreview));
    ok('exam answers use question text', examPreview.labels[0].indexOf('1+1') >= 0 && examPreview.labels[1].indexOf('Rust') >= 0, JSON.stringify(examPreview.labels));
    await page.click('#aff-confirm');
    await wait(400);
    const examFilled = await page.evaluate(() => ({
      e1: document.querySelector('input[name="e1"]:checked') ? document.querySelector('input[name="e1"]:checked').value : '',
      e2: document.querySelector('textarea[name="e2"]').value,
    }));
    ok('exam answers filled', examFilled.e1 === 'a' && examFilled.e2.indexOf('内存安全') >= 0, JSON.stringify(examFilled));

    await page.goto('http://127.0.0.1:' + port + '/tencent');
    await page.waitForSelector('.question-list', { timeout: 5000 });
    await page.locator('input[type="radio"]').first().focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    const tencentBtnText = await page.locator('.aff-btn').textContent();
    ok('tencent survey shows questionnaire button', tencentBtnText.indexOf('问卷答题') >= 0, 'text=' + tencentBtnText.trim());
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const tencentPreview = await page.evaluate(() => ({
      count: document.querySelectorAll('.aff-preview-item').length,
      labels: Array.from(document.querySelectorAll('.aff-preview-label')).map(x => x.textContent),
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    ok('tencent survey preview has 3 answers', tencentPreview.count === 3, JSON.stringify(tencentPreview));
    ok('tencent preview strips seq/required and uses question text', tencentPreview.labels[0].indexOf('外出就餐') >= 0 && tencentPreview.labels[1].indexOf('就餐渠道') >= 0, JSON.stringify(tencentPreview.labels));
    ok('tencent preview shows AI answers', tencentPreview.values.includes('每周') && tencentPreview.values.includes('餐厅,外卖'), JSON.stringify(tencentPreview.values));
    await page.click('#aff-confirm');
    await wait(400);
    const tencentFilled = await page.evaluate(() => ({
      weekly: !!document.querySelector('input[name="985-q-1-17e5"]') && document.querySelector('input[name="985-q-1-17e5"]').checked,
      radioCount: document.querySelectorAll('input[type="radio"]:checked').length,
      checks: Array.from(document.querySelectorAll('input[type="checkbox"]:checked')).map(x => (x.labels && x.labels[0] ? x.labels[0].textContent.trim() : x.value)),
      q3: document.querySelector('textarea[name="q3"]').value,
    }));
    ok('tencent survey answers filled',
      tencentFilled.weekly && tencentFilled.radioCount === 1 &&
      tencentFilled.checks.join(',') === '餐厅,外卖' &&
      tencentFilled.q3.indexOf('健康') >= 0,
      JSON.stringify(tencentFilled));

    const uncaught = errors.filter(e => /Uncaught|TypeError|ReferenceError|SyntaxError/.test(e));
    ok('no uncaught page errors', uncaught.length === 0, uncaught.join(' | ') || errors.join(' | ') || 'none');
  } catch (e) {
    console.log('VERIFY_CRASH: ' + (e && e.stack || e));
    process.exitCode = 2;
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    server.close();
    await wait(400);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
  }
  const failed = results.filter(r => !r.ok);
  console.log('----');
  console.log('TOTAL: ' + results.length + ' PASS: ' + (results.length - failed.length) + ' FAIL: ' + failed.length);
  if (failed.length) process.exitCode = 1;
})();
