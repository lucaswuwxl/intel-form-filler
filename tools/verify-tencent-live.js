// Temporary live check against the real Tencent WJ page reported by the user.
'use strict';
const { chromium } = require('playwright-core');
const http = require('http');
const os = require('os');
const path = require('path');
const fs = require('fs');

const EXT_PATH = process.env.EXT_PATH || path.resolve(__dirname, '..');
const CHROME = process.env.CHROME_PATH || 'C:/Users/lucas/AppData/Local/ms-playwright/chromium-1091/chrome-win/chrome.exe';
const TARGET = 'https://wj.qq.com/s2/27540829/h63p/';
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/mock')) {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          const userMsg = (parsed.messages || []).map(m => m.content || '').join('\n');
          const result = {};
          const block = String(userMsg || '').split('Survey/Exam Questions:\n')[1] || '';
          const questions = [];
          let cur = null;
          block.split('\n').forEach(line => {
            const m = /^Question (\d+): "([^"]*)"/.exec(line.trim());
            if (m) { cur = { idx: parseInt(m[1], 10), type: '', options: [] }; questions.push(cur); return; }
            if (!cur) return;
            const tm = /^type: (\S+)/.exec(line.trim());
            if (tm) { cur.type = tm[1]; return; }
            const om = /^options: \[([^\]]*)\]/.exec(line.trim());
            if (om) {
              cur.options = om[1].split(',').map(s => {
                const p = s.indexOf(':');
                return p >= 0 ? s.slice(0, p).trim() : s.trim();
              }).filter(Boolean);
            }
          });
          questions.forEach(q => {
            const opts = q.options;
            if (q.type === 'multiple-choice') result[String(q.idx)] = opts.slice(0, 2).join(',');
            else if (q.type === 'single-choice' || q.type === 'dropdown') result[String(q.idx)] = opts[1] || opts[0] || '选项A';
            else result[String(q.idx)] = opts[0] || '测试答案内容';
          });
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
  const mockEndpoint = 'http://127.0.0.1:' + server.address().port + '/mock';
  const userDataDir = path.join(os.tmpdir(), 'aff-live-' + Date.now());
  let ctx = null;
  try {
    ctx = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      viewport: { width: 1280, height: 900 },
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
    console.log('extension loaded:', extId || 'none');
    if (!extId) { process.exitCode = 1; return; }
    const page = ctx.pages()[0] || await ctx.newPage();
    page.on('pageerror', e => console.log('PAGEERROR:', String(e.message || e)));
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(async (mockEndpoint) => {
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true, previewMode: true, aiRecommend: false, learningMode: false,
          licenseActive: true, licenseKey: '', apiProvider: 'deepseek',
          apiEndpoint: mockEndpoint, apiModel: 'deepseek-v4-flash',
          aiTotalUsage: 0,
        }, () => {
          chrome.storage.local.set({ profile: {}, apiKey: 'sk-verify-mock' }, resolve);
        });
      });
    }, mockEndpoint);
    console.log('navigating to', TARGET);
    await page.goto(TARGET, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('input[type="radio"]', { timeout: 60000 });
    const radioCount = await page.locator('input[type="radio"]').count();
    console.log('radio count on live page:', radioCount);
    await page.locator('input[type="radio"]').first().focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 15000 });
    console.log('button text:', (await page.locator('.aff-btn').textContent()).trim());
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 20000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 15000 });
    const preview = await page.evaluate(() => ({
      count: document.querySelectorAll('.aff-preview-item').length,
      labels: Array.from(document.querySelectorAll('.aff-preview-label')).map(x => x.textContent.slice(0, 40)),
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent.slice(0, 40)),
    }));
    console.log('preview:', JSON.stringify(preview, null, 2));
    const labelText = (preview.labels || []).join(' ');
    const titleOk = /就餐|频率|居住|城市|支出|学历|性别/.test(labelText);
    const countOk = preview.count >= 10;
    console.log('LIVE titleOk=' + titleOk + ' countOk=' + countOk);
    if (!titleOk || !countOk) process.exitCode = 1;
    await page.click('#aff-confirm');
    await wait(500);
    const filled = await page.evaluate(() => ({
      checkedRadios: document.querySelectorAll('input[type="radio"]:checked').length,
      checkedBoxes: document.querySelectorAll('input[type="checkbox"]:checked').length,
      filledTextareas: Array.from(document.querySelectorAll('textarea')).filter(t => (t.value || '').trim().length > 0).length,
      filledInputs: Array.from(document.querySelectorAll('input:not([type="radio"]):not([type="checkbox"]):not([type="hidden"])')).filter(i => (i.value || '').trim().length > 0).length,
    }));
    console.log('filled:', JSON.stringify(filled));
    console.log('LIVE fillOk=' + (filled.checkedRadios > 0) + ' checkboxesOk=' + (filled.checkedBoxes > 0));
    if (filled.checkedRadios <= 0 || filled.checkedBoxes <= 0) process.exitCode = 1;
  } catch (e) {
    console.log('LIVE_CHECK_CRASH:', e && e.stack || e);
    process.exitCode = 2;
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    server.close();
    await wait(300);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) {}
  }
})();
