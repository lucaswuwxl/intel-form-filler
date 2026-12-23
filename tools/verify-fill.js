// Local end-to-end verification: unnamed single-field form + AI named-key response.
// Mirrors the Tencent survey phone-login structure that previously produced an empty preview.
'use strict';
const { chromium } = require('playwright-core');
const http = require('http');
const os = require('os');
const path = require('path');
const fs = require('fs');

const EXT_PATH = process.env.EXT_PATH || path.resolve(__dirname, '..');
const CHROME = process.env.CHROME_PATH || 'C:/Users/lucas/AppData/Local/ms-playwright/chromium-1091/chrome-win/chrome.exe';
const wait = ms => new Promise(r => setTimeout(r, ms));

// Run the real preserveConfigOnUpdate migration from background.js against a
// mock chrome.storage so the config-inheritance behavior can be asserted
// without depending on extension reload timing.
async function verifyPreserveConfigOnUpdate() {
  const src = fs.readFileSync(path.join(EXT_PATH, 'background.js'), 'utf8');
  const start = src.indexOf('const PROVIDER_DEFAULTS = {');
  const endMarker = 'function preserveConfigOnUpdate()';
  const end = src.indexOf(endMarker);
  if (start < 0 || end < 0) throw new Error('preserveConfigOnUpdate not found in background.js');
  const fnEnd = src.indexOf('\n}\n', end);
  if (fnEnd < 0) throw new Error('preserveConfigOnUpdate body not found in background.js');
  const slice = src.slice(start, fnEnd + 3);

  function makeArea(state) {
    return {
      get(keys, cb) {
        const out = {};
        const list = Array.isArray(keys) ? keys : [keys];
        list.forEach(k => { if (k in state) out[k] = state[k]; });
        setTimeout(() => cb(out), 0);
      },
      set(value, cb) { Object.assign(state, value); setTimeout(() => cb(), 0); },
      remove(keys, cb) {
        const list = Array.isArray(keys) ? keys : [keys];
        list.forEach(k => { delete state[k]; });
        setTimeout(() => cb(), 0);
      },
    };
  }

  const syncState = {
    apiProvider: 'custom',
    apiEndpoint: 'https://relay.example.com/v1/chat/completions',
    apiModel: 'relay-updated-model',
    apiKey: 'sk-legacy-sync',
    licenseActive: true,
    licenseKey: 'TEST-PRO-KEY',
    aiTotalUsage: 3,
  };
  const localState = {};
  const chromeMock = {
    storage: {
      sync: makeArea(syncState),
      local: makeArea(localState),
    },
  };

  const fn = new Function('chrome', 'console', slice + '\nreturn preserveConfigOnUpdate;');
  const preserve = fn(chromeMock, { warn: () => {} });
  await preserve();
  return {
    custom: localState.apiProviderConfigs && localState.apiProviderConfigs.custom,
    localApiKey: localState.apiKey,
    syncApiKey: syncState.apiKey || '',
    licenseActive: syncState.licenseActive,
    licenseKey: syncState.licenseKey,
    aiTotalUsage: syncState.aiTotalUsage,
  };
}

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
  <label><input type="checkbox" name="skills" value="js" checked>JavaScript</label>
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

const PAGE_ASK_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Ask Anywhere</title></head>
<body>
<article>
  <p id="askText">Explain why input validation matters for user registration forms.</p>
</article>
</body></html>`;

const PAGE_ASK_FRAME_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>Ask In Frame</title></head>
<body>
<article><p>外层页面只有说明文字，没有表单。</p></article>
<iframe id="askFrame" src="/ask-inner" style="width:100%;height:160px;border:1px solid #ccc"></iframe>
</body></html>`;

const PAGE_ASK_INNER_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Inner</title></head>
<body><p id="frameText">Explain why input validation matters for user registration forms.</p></body></html>`;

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

// Generic BEM-style survey engine: same-name options per question and no <form>.
const PAGE9_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>网购习惯调查</title></head>
<body>
<div class="survey-container">
  <h1>网购习惯调查</h1>
  <section class="survey-question">
    <h3 class="survey-question__title">您每月网购的次数是?</h3>
    <div class="survey-question__body">
      <label><input type="radio" name="n1" value="1-2">1-2次</label>
      <label><input type="radio" name="n1" value="3-5">3-5次</label>
      <label><input type="radio" name="n1" value="6+">6次以上</label>
    </div>
  </section>
  <section class="survey-question">
    <h3 class="survey-question__title">您常购买哪些品类？（多选）</h3>
    <div class="survey-question__body">
      <label><input type="checkbox" name="cat" value="digital">数码产品</label>
      <label><input type="checkbox" name="cat" value="clothes">服饰鞋包</label>
      <label><input type="checkbox" name="cat" value="food">食品生鲜</label>
    </div>
  </section>
  <section class="survey-question">
    <h3 class="survey-question__title">请留下您的建议</h3>
    <div class="survey-question__body">
      <textarea name="suggest"></textarea>
    </div>
  </section>
</div>
</body></html>`;

// Classic <form> + <fieldset> + <legend> quiz structure.
const PAGE10_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>小测验</title></head>
<body>
<form id="quizForm" class="mini-quiz">
  <fieldset>
    <legend>2+2=?</legend>
    <label><input type="radio" name="math" value="3">3</label>
    <label><input type="radio" name="math" value="4">4</label>
    <label><input type="radio" name="math" value="5">5</label>
  </fieldset>
  <fieldset>
    <legend>请选择您熟悉的语言（多选）</legend>
    <label><input type="checkbox" name="lang" value="python">Python</label>
    <label><input type="checkbox" name="lang" value="js">JavaScript</label>
    <label><input type="checkbox" name="lang" value="go">Go</label>
  </fieldset>
  <fieldset>
    <legend>您的学号</legend>
    <input name="sid" type="text">
  </fieldset>
</form>
</body></html>`;

// Google-Forms-like: role=heading titles inside question-item containers.
const PAGE11_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>服务满意度</title></head>
<body>
<div id="roleForm" role="form">
  <div class="question-item" role="listitem">
    <div role="heading" aria-level="2">您对本次服务是否满意?</div>
    <div role="radiogroup">
      <label><input type="radio" name="r1" value="good">满意</label>
      <label><input type="radio" name="r1" value="ok">一般</label>
      <label><input type="radio" name="r1" value="bad">不满意</label>
    </div>
  </div>
  <div class="question-item" role="listitem">
    <div role="heading" aria-level="2">您会推荐给朋友吗？</div>
    <div role="radiogroup">
      <label><input type="radio" name="r2" value="yes">会</label>
      <label><input type="radio" name="r2" value="no">不会</label>
    </div>
  </div>
  <div class="question-item" role="listitem">
    <div role="heading" aria-level="2">其他建议</div>
    <div role="textbox">
      <textarea name="advice"></textarea>
    </div>
  </div>
</div>
</body></html>`;

const PAGE12_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Sensitive Fields</title></head>
<body>
<form id="sensitiveForm">
  <label for="user">Username</label>
  <input id="user" name="username" autocomplete="username">
  <label for="pass">Password</label>
  <input id="pass" name="password" type="password" autocomplete="current-password">
  <label for="apiToken">API Token</label>
  <input id="apiToken" name="apiToken" autocomplete="off">
  <label for="otp">Verification code</label>
  <input id="otp" name="otp" autocomplete="one-time-code">
</form>
</body></html>`;

const PAGE13_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>JSJ Form Field</title></head>
<body>
<form id="jsjForm" class="ClassicForm-module__VzW0pa__content">
  <div class="ClassicForm-module__VzW0pa__fields">
    <div class="FormField-module__SUWzNG__root j-field-field_29">
      <div class="FieldLabel-module__CmWV_W__label FieldLabel-module__CmWV_W__required FormField-module__SUWzNG__label">\u4f60\u6700\u64c5\u957f\u7684 Web \u540e\u7aef\u8bed\u8a00\u548c\u6846\u67b6\u662f\u4ec0\u4e48\uff1f\u8bf7\u5217\u51fa 1-2 \u4e2a\u53c2\u4e0e\u8fc7\u7684\u6700\u590d\u6742\u7684\u9879\u76ee\u3002</div>
      <div class="FormField-module__SUWzNG__inputs">
        <div class="InputWrapper-module__LC-OAW__wrapper InputWrapper-module__LC-OAW__outlined InputWrapper-module__LC-OAW__focusable">
          <div class="InputWrapper-module__LC-OAW__inner">
            <div class="InputWrapper-module__LC-OAW__inputOuter"><textarea class="TextArea-module__ce01rW__input" name="field_29" rows="3"></textarea></div>
          </div>
        </div>
      </div>
    </div>
  </div>
  <textarea name="hiddenTextarea" style="width:582px;height:0;position:absolute;top:0"></textarea>
</form>
</body></html>`;

const PAGE14_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>Generic Field Layout</title></head>
<body>
<form id="genericLongForm">
  <section class="x-card-abc">
    <p>\u8bf7\u8be6\u7ec6\u63cf\u8ff0\u4e00\u6b21\u4f60\u4e3b\u5bfc\u7684\u6570\u636e\u5e93\u8fc1\u79fb\u7b56\u7565\u3001\u98ce\u9669\u63a7\u5236\u3001\u56de\u6eda\u65b9\u6848\u4ee5\u53ca\u4e0a\u7ebf\u540e\u89c2\u5bdf\u6307\u6807\u3002</p>
    <div class="y-shell-xyz"><textarea name="migration_case" rows="3"></textarea></div>
  </section>
  <textarea name="hiddenTextarea" style="width:582px;height:0;position:absolute;top:0"></textarea>
</form>
</body></html>`;

const PAGE15_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>Agentic Tools</title></head>
<body>
<form id="agenticToolsForm">
  <div class="FormField-module__root j-field-field_42">
    <div class="FieldLabel-module__label">\u4f60\u4f7f\u7528\u8fc7\u4ee5\u4e0b\u54ea\u4e9b agentic coding \u5de5\u5177?(可多选)</div>
    <div class="FormField-module__inputs">
      <div class="CheckboxOption-module__option"><input id="toolClaude" type="checkbox" name="agent_tool_1" value="1Tb5"><span class="formsathi-input-wrapper">ⓘ</span><span class="CheckboxOption-module__text">Claude Code</span></div>
      <div class="CheckboxOption-module__option"><input id="toolCodex" type="checkbox" name="agent_tool_2" value="xpHs"><span class="formsathi-input-wrapper">ⓘ</span><span class="CheckboxOption-module__text">Codex</span></div>
      <div class="CheckboxOption-module__option"><input id="toolCursor" type="checkbox" name="agent_tool_3" value="vPDp"><span class="formsathi-input-wrapper">ⓘ</span><span class="CheckboxOption-module__text">Cursor（Agent 模式）</span></div>
    </div>
  </div>
</form>
</body></html>`;

const PAGE16_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>Encoded Selects</title></head>
<body>
<form id="encodedSelectForm">
  <label for="favoriteIde">\u4f60\u6700\u5e38\u7528\u7684 IDE \u662f\u4ec0\u4e48\uff1f</label>
  <select id="favoriteIde" name="favorite_ide">
    <option value="">请选择</option>
    <option value="c1">Claude Code</option>
    <option value="c2">Cursor</option>
    <option value="c3">Codex</option>
  </select>
  <label for="devEnvs">\u4f60\u5e38\u7528\u7684\u5f00\u53d1\u73af\u5883\u6709\u54ea\u4e9b\uff1f</label>
  <select id="devEnvs" name="dev_envs" multiple>
    <option value="m1">macOS</option>
    <option value="w2">Windows</option>
    <option value="l3">Linux</option>
  </select>
</form>
</body></html>`;

const PAGE17_HTML = '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Many Fields</title></head>' +
  '<body><form id="manyFieldsForm">' +
  Array.from({ length: 18 }, (_, i) => '<label for="bulk' + i + '">Bulk Field ' + i + '</label><input id="bulk' + i + '" name="bulk_' + i + '" value="">').join('') +
  '</form></body></html>';

const PAGE18_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Native Suggestions</title></head>
<body>
<form id="nativeSuggestForm">
  <label for="nativeSearch">Search keyword</label>
  <input id="nativeSearch" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="nativeList" value="">
  <div id="nativeList" role="listbox" style="display:block;border:1px solid #ccc;padding:4px;width:180px">
    <div role="option">existing suggestion</div>
  </div>
</form>
</body></html>`;

const PAGE19_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Location Context</title></head>
<body>
<form id="locationContextForm">
  <label for="deliveryCity">Delivery city</label>
  <input id="deliveryCity" name="delivery_city" value="">
  <label for="deliveryAddress">Recommended local address</label>
  <input id="deliveryAddress" name="delivery_address" value="">
</form>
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
  let bulkMockCalls = 0;
  let bulkMockActive = 0;
  let bulkMockMaxActive = 0;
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
    if (u.pathname === '/ask') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE_ASK_HTML);
      return;
    }
    if (u.pathname === '/ask-frame') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE_ASK_FRAME_HTML);
      return;
    }
    if (u.pathname === '/ask-inner') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE_ASK_INNER_HTML);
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
    if (u.pathname === '/bem-survey') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE9_HTML);
      return;
    }
    if (u.pathname === '/fieldset-quiz') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE10_HTML);
      return;
    }
    if (u.pathname === '/role-survey') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE11_HTML);
      return;
    }
    if (u.pathname === '/sensitive') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE12_HTML);
      return;
    }
    if (u.pathname === '/jsjform') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE13_HTML);
      return;
    }
    if (u.pathname === '/generic-long-field') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE14_HTML);
      return;
    }
    if (u.pathname === '/agentic-tools') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE15_HTML);
      return;
    }
    if (u.pathname === '/encoded-selects') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE16_HTML);
      return;
    }
    if (u.pathname === '/many-fields') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE17_HTML);
      return;
    }
    if (u.pathname === '/native-suggestions') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE18_HTML);
      return;
    }
    if (u.pathname === '/location-context') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(PAGE19_HTML);
      return;
    }
    if (u.pathname === '/localpage') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>本地模型表单</title></head><body>' +
        '<form id="localForm">' +
        '<label for="lname">姓名</label><input id="lname" name="name" value="">' +
        '<label for="lemail">Email address</label><input id="lemail" name="email" type="email" value="">' +
        '<label for="laddr">详细地址</label><input id="laddr" name="address" value="">' +
        '<label for="lcity">所在城市</label><select id="lcity" name="city">' +
        '<option value="">请选择</option><option value="cd">成都</option><option value="bj">北京</option>' +
        '</select>' +
        '</form></body></html>');
      return;
    }
    if (u.pathname === '/localmock/v1/models') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'local-test-model' }, { id: 'local-test-model-2' }] }));
      return;
    }
    if (u.pathname === '/api/tags') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ models: [{ name: 'ollama-tag-model:latest' }] }));
      return;
    }
    if (u.pathname === '/localmock/v1/chat/completions') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          const userMsg = (parsed.messages || []).map(m => m.content || '').join('\n');
          const result = {};
          parseFields(userMsg).forEach(f => {
            if (f.label.indexOf('姓名') >= 0) result[String(f.idx)] = 'local-model-name';
            else if (f.label.indexOf('Email') >= 0) result[String(f.idx)] = 'local-model@example.com';
            else if (f.label.indexOf('详细地址') >= 0) result[String(f.idx)] = 'local model street 1';
            else if (f.label.indexOf('所在城市') >= 0) result[String(f.idx)] = '成都';
            else result[String(f.idx)] = 'local-model-value';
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
    if (u.pathname === '/localmockmulti/v1/chat/completions') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          const userMsg = (parsed.messages || []).map(m => m.content || '').join('\n');
          const result = {};
          parseFields(userMsg).forEach(f => {
            if (f.label.indexOf('Email') >= 0) result[String(f.idx)] = ['multi-one@example.com', 'multi-two@example.com'];
            else if (f.label.indexOf('姓名') >= 0) result[String(f.idx)] = 'multi-name';
            else if (f.label.indexOf('详细地址') >= 0) result[String(f.idx)] = 'multi street 1';
            else result[String(f.idx)] = 'multi-value';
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
    if (u.pathname === '/compat/v1/chat/completions') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          if (Object.prototype.hasOwnProperty.call(parsed, 'thinking')) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: { message: 'Unsupported parameter: thinking' } }));
            return;
          }
          if (Object.prototype.hasOwnProperty.call(parsed, 'temperature')) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: { message: 'Unsupported parameter: temperature' } }));
            return;
          }
          const userMsg = (parsed.messages || []).map(m => m.content || '').join('\n');
          const result = userMsg.includes('Work note')
            ? { '0': '19900001111', '1': 'compat relay note' }
            : { '0': 'compat ok' };
          const responseDelay = result.phone === '15087902089' ? 500 : 0;
          res.setHeader('Content-Type', 'application/json');
          setTimeout(() => {
            res.end(JSON.stringify({ choices: [{ message: { content: '{{JSON}}' + JSON.stringify(result) + '{{/JSON}}' } }] }));
          }, responseDelay);
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: String(e) }));
        }
      });
      return;
    }
    if (u.pathname === '/mock') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body);
          const userMsg = (parsed.messages || []).map(m => m.content || '').join('\n');
          if (userMsg.includes('S3cret!42')) {
            throw new Error('password leaked to AI prompt');
          }
          if (userMsg.includes('aff_admin_')) {
            throw new Error('admin token leaked to AI prompt');
          }
          if (userMsg.includes('tok_local_9f3a')) {
            throw new Error('sensitive token leaked to AI prompt');
          }
          console.log('MOCK PROMPT KEYS:', /Field \d+:/.test(userMsg) ? 'has fields' : 'NO FIELDS');
          if (userMsg.includes('Selected text:')) {
            const askAnswer = userMsg.includes('Give two concise tips')
              ? [
                  'Two concise tips:',
                  '',
                  '- Validate on both client and server.',
                  '- Show clear field-level error messages.',
                ].join('\n')
              : [
                  'Input validation prevents bad data, improves security, and gives users clear feedback before registration is submitted.',
                  '',
                  '| Area | Benefit |',
                  '| --- | --- |',
                  '| Security | Blocks malformed input |',
                  '| UX | Shows clear errors |',
                  '',
                  '```js',
                  'function validateEmail(value) {',
                  '  return /@/.test(value);',
                  '}',
                  '```',
                ].join('\n');
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ choices: [{ message: { content: askAnswer } }] }));
            return;
          }
          // Deliberately return a NAMED key for the single-field page (the previous failure mode).
          let result;
          if (userMsg.includes('Survey/Exam Questions')) {
            result = {};
            parseSurveyQuestions(userMsg).forEach(q => {
              if (q.text.indexOf('网购') >= 0) result[String(q.idx)] = '3-5次';
              else if (q.text.indexOf('品类') >= 0) result[String(q.idx)] = '数码产品,服饰鞋包';
              else if (q.text.indexOf('请留下您的建议') >= 0) result[String(q.idx)] = '希望物流更快一些。';
              else if (q.text.indexOf('2+2') >= 0) result[String(q.idx)] = '4';
              else if (q.text.indexOf('熟悉的语言') >= 0) result[String(q.idx)] = 'Python,JavaScript';
              else if (q.text.indexOf('学号') >= 0) result[String(q.idx)] = '2026001';
              else if (q.text.indexOf('本次服务是否满意') >= 0) result[String(q.idx)] = '满意';
              else if (q.text.indexOf('推荐给朋友') >= 0) result[String(q.idx)] = '会';
              else if (q.text.indexOf('其他建议') >= 0) result[String(q.idx)] = '整体不错。';
              else if (q.text.indexOf('外出就餐') >= 0) result[String(q.idx)] = '每周';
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
          } else if (userMsg.includes('Web \u540e\u7aef\u8bed\u8a00')) {
            result = {};
            parseFields(userMsg).forEach(f => {
              if (f.label.indexOf('Web \u540e\u7aef\u8bed\u8a00') >= 0) result[String(f.idx)] = 'Node.js/NestJS and Ruby on Rails; complex projects include a multi-tenant workflow platform and an async job orchestration service.';
              else result[String(f.idx)] = 'unexpected hidden field';
            });
          } else if (userMsg.includes('\u6570\u636e\u5e93\u8fc1\u79fb\u7b56\u7565')) {
            result = {};
            parseFields(userMsg).forEach(f => {
              if (f.label.indexOf('\u6570\u636e\u5e93\u8fc1\u79fb\u7b56\u7565') >= 0) result[String(f.idx)] = 'I planned a PostgreSQL migration with shadow tables, dual-write validation, rollback scripts, and post-launch latency/error dashboards.';
              else result[String(f.idx)] = 'unexpected hidden field';
            });
          } else if (userMsg.includes('agentic coding')) {
            result = {};
            parseFields(userMsg).forEach(f => {
              if (f.label.indexOf('agentic coding') >= 0) result[String(f.idx)] = userMsg.includes('Claude Code,Cursor') ? 'Claude Code,Cursor' : '1Tb5,xpHs';
              else result[String(f.idx)] = '';
            });
          } else if (userMsg.includes('\u6700\u5e38\u7528\u7684 IDE')) {
            result = {};
            parseFields(userMsg).forEach(f => {
              if (f.label.indexOf('IDE') >= 0) result[String(f.idx)] = 'Cursor';
              else if (f.label.indexOf('\u5f00\u53d1\u73af\u5883') >= 0) result[String(f.idx)] = 'macOS,Linux';
              else result[String(f.idx)] = '';
            });
          } else if (userMsg.includes('Bulk Field')) {
            bulkMockCalls++;
            bulkMockActive++;
            bulkMockMaxActive = Math.max(bulkMockMaxActive, bulkMockActive);
            try {
              await wait(250);
              result = {};
              parseFields(userMsg).forEach(f => {
                const m = /Bulk Field (\d+)/.exec(f.label);
                result[String(f.idx)] = m ? 'bulk-' + m[1] : 'bulk';
              });
            } finally {
              bulkMockActive--;
            }
          } else if (userMsg.includes('Delivery city') || userMsg.includes('Recommended local address')) {
            result = {};
            parseFields(userMsg).forEach(f => {
              if (f.label === 'Delivery city') result[String(f.idx)] = (userMsg.includes('Chengdu') || userMsg.includes('成都')) ? 'Chengdu' : 'Beijing';
              else if (f.label === 'Recommended local address') result[String(f.idx)] = (userMsg.includes('Sichuan') || userMsg.includes('成都')) ? 'Chengdu, Sichuan' : 'Beijing';
              else result[String(f.idx)] = '';
            });
          } else if (userMsg.includes('Username')) {
            result = {};
            parseFields(userMsg).forEach(f => {
              if (f.label === 'Username') result[String(f.idx)] = 'lucas';
              else if (f.label === 'Password') result[String(f.idx)] = 'AI-generated-password';
              else if (f.label === 'API Token') result[String(f.idx)] = 'AI-generated-token';
              else if (f.label === 'Verification code') result[String(f.idx)] = '123456';
              else result[String(f.idx)] = '';
            });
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
    const serviceWorker = ctx.serviceWorkers()[0];
    await serviceWorker.evaluate(() => {
      const realFetch = globalThis.fetch.bind(globalThis);
      globalThis.__affCloudRecommendCalls = 0;
      globalThis.__affDirectUsageCalls = 0;
      globalThis.__affDirectUsageConsumes = 0;
      function surveyAnswer(field) {
        const text = String(field.questionText || field.question || field.label || '');
        if (text.indexOf('网购') >= 0) return '3-5次';
        if (text.indexOf('品类') >= 0) return '数码产品,服饰鞋包';
        if (text.indexOf('请留下您的建议') >= 0) return '希望物流更快一些。';
        if (text.indexOf('2+2') >= 0) return '4';
        if (text.indexOf('熟悉的语言') >= 0) return 'Python,JavaScript';
        if (text.indexOf('学号') >= 0) return '2026001';
        if (text.indexOf('本次服务是否满意') >= 0) return '满意';
        if (text.indexOf('推荐给朋友') >= 0) return '会';
        if (text.indexOf('其他建议') >= 0) return '整体不错。';
        if (text.indexOf('外出就餐') >= 0) return '每周';
        if (text.indexOf('就餐渠道') >= 0) return '餐厅,外卖';
        if (text.indexOf('本地餐饮服务的建议') >= 0) return '希望增加更多平价且健康的套餐。';
        if (text.indexOf('1+1') >= 0) return '2';
        if (text.indexOf('Rust') >= 0) return 'Rust 的优势是内存安全与高性能并发。';
        if (text.indexOf('整体产品') >= 0) return '满意';
        if (text.indexOf('多选') >= 0) return '智能填充,快捷键';
        if (text.indexOf('新增什么功能') >= 0) return '希望增加团队协作与批量导出功能。';
        if (text.indexOf('使用频率') >= 0) return '每周';
        return '';
      }
      globalThis.fetch = async (url, opts) => {
        const u = String(url || '');
        if (u.indexOf('ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/api/ai/recommend') >= 0) {
          globalThis.__affCloudRecommendCalls = (globalThis.__affCloudRecommendCalls || 0) + 1;
          const body = JSON.parse((opts && opts.body) || '{}');
          const result = {};
          (body.fields || []).forEach((field, idx) => {
            const label = String(field.label || field.questionText || field.question || '');
            if (body.surveyMode) result[String(idx)] = surveyAnswer(field);
            else if (label.indexOf('Web 后端语言') >= 0) result[String(idx)] = 'Node.js/NestJS and Ruby on Rails; complex projects include a multi-tenant workflow platform and an async job orchestration service.';
            else if (label.indexOf('数据库迁移策略') >= 0) result[String(idx)] = 'I planned a PostgreSQL migration with shadow tables, dual-write validation, rollback scripts, and post-launch latency/error dashboards.';
            else result[String(idx)] = idx === 0 ? '13800138000' : 'test note';
          });
          return new Response(JSON.stringify({ ok: true, result, usage: body.license_key ? undefined : 1, pro: !!body.license_key }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (u.indexOf('ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/api/ai/status') >= 0) {
          const body = JSON.parse((opts && opts.body) || '{}');
          return new Response(JSON.stringify({ ok: true, pro: body.license_key === 'TEST-PRO-KEY', usage: 1 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (u.indexOf('ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/api/ai/direct-usage') >= 0) {
          const body = JSON.parse((opts && opts.body) || '{}');
          globalThis.__affDirectUsageCalls = (globalThis.__affDirectUsageCalls || 0) + 1;
          if (body.consume === true) {
            globalThis.__affDirectUsageConsumes = (globalThis.__affDirectUsageConsumes || 0) + 1;
          }
          if (body.license_key === 'TEST-PRO-KEY') {
            return new Response(JSON.stringify({ ok: true, pro: true, usage: 0, limit: 10, remaining: -1 }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(JSON.stringify({ ok: false, error: 'pro_required', pro: false, usage: 0, limit: 10, remaining: 10 }), {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return realFetch(url, opts);
      };
    });

    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(async () => {
      await new Promise((resolve) => {
        chrome.storage.local.remove(['apiProviderConfigs', 'apiKey'], () => {
          chrome.storage.sync.remove(['apiKey'], () => {
            chrome.storage.sync.set({
              apiProvider: 'deepseek',
              apiEndpoint: 'https://api.deepseek.com/chat/completions',
              apiModel: 'deepseek-v4-flash',
              aiRecommend: false,
              learningMode: false,
              previewMode: true,
              licenseActive: true,
              licenseKey: '',
            }, resolve);
          });
        });
      });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.selectOption('#apiProvider', 'custom');
    await page.fill('#apiEndpoint', 'https://relay.example.com/v1');
    await page.fill('#apiModel', 'relay-model');
    await page.fill('#apiKey', 'sk-custom-local');
    await page.selectOption('#apiProvider', 'openai');
    await page.fill('#apiModel', 'gpt-4.1-mini');
    await page.fill('#apiKey', 'sk-openai-local');
    await page.selectOption('#apiProvider', 'custom');
    const restoredCustomConfig = await page.evaluate(() => ({
      provider: document.querySelector('#apiProvider').value,
      endpoint: document.querySelector('#apiEndpoint').value,
      model: document.querySelector('#apiModel').value,
      key: document.querySelector('#apiKey').value,
    }));
    ok('api config restores custom provider draft after switching', restoredCustomConfig.provider === 'custom' && restoredCustomConfig.endpoint === 'https://relay.example.com/v1' && restoredCustomConfig.model === 'relay-model' && restoredCustomConfig.key === 'sk-custom-local', JSON.stringify(restoredCustomConfig));
    await page.selectOption('#apiProvider', 'openai');
    const restoredOpenAiConfig = await page.evaluate(() => ({
      provider: document.querySelector('#apiProvider').value,
      model: document.querySelector('#apiModel').value,
      key: document.querySelector('#apiKey').value,
    }));
    ok('api config restores built-in provider draft after switching', restoredOpenAiConfig.provider === 'openai' && restoredOpenAiConfig.model === 'gpt-4.1-mini' && restoredOpenAiConfig.key === 'sk-openai-local', JSON.stringify(restoredOpenAiConfig));
    await page.selectOption('#apiProvider', 'deepseek');
    const restoredDeepseekConfig = await page.evaluate(() => ({
      provider: document.querySelector('#apiProvider').value,
      endpoint: document.querySelector('#apiEndpoint').value,
      model: document.querySelector('#apiModel').value,
      placeholder: document.querySelector('#apiModel').getAttribute('placeholder'),
    }));
    ok('api config restores DeepSeek default model after switching', restoredDeepseekConfig.provider === 'deepseek' && restoredDeepseekConfig.endpoint === 'https://api.deepseek.com/chat/completions' && restoredDeepseekConfig.model === 'deepseek-v4-flash' && restoredDeepseekConfig.placeholder === 'deepseek-v4-flash', JSON.stringify(restoredDeepseekConfig));
    await page.selectOption('#apiProvider', 'custom');
    await page.click('#saveBtn');
    await wait(300);
    const savedApiConfigs = await page.evaluate(async () => new Promise((resolve) => chrome.storage.local.get(['apiProviderConfigs', 'apiKey'], resolve)));
    ok('api config saves provider settings locally', savedApiConfigs.apiKey === 'sk-custom-local' && savedApiConfigs.apiProviderConfigs && savedApiConfigs.apiProviderConfigs.custom && savedApiConfigs.apiProviderConfigs.custom.apiEndpoint === 'https://relay.example.com/v1/chat/completions' && savedApiConfigs.apiProviderConfigs.custom.apiModel === 'relay-model' && savedApiConfigs.apiProviderConfigs.custom.apiKey === 'sk-custom-local', JSON.stringify(savedApiConfigs));
    await page.evaluate(async () => {
      await new Promise((resolve) => {
        chrome.storage.local.set({
          apiProviderConfigs: {
            deepseek: {
              apiEndpoint: 'https://api.openai.com/v1/chat/completions',
              apiModel: 'gpt-4o-mini',
              apiKey: 'sk-stale-provider-key',
            },
            openai: {
              apiEndpoint: 'https://api.openai.com/v1/chat/completions',
              apiModel: 'gpt-4o-mini',
              apiKey: 'sk-openai-local',
            },
          },
        }, () => {
          chrome.storage.sync.set({
            apiProvider: 'openai',
            apiEndpoint: 'https://api.openai.com/v1/chat/completions',
            apiModel: 'gpt-4o-mini',
          }, resolve);
        });
      });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.selectOption('#apiProvider', 'deepseek');
    const repairedDeepseekConfig = await page.evaluate(() => ({
      endpoint: document.querySelector('#apiEndpoint').value,
      model: document.querySelector('#apiModel').value,
    }));
    ok('api config repairs stale DeepSeek model copied from OpenAI', repairedDeepseekConfig.endpoint === 'https://api.deepseek.com/chat/completions' && repairedDeepseekConfig.model === 'deepseek-v4-flash', JSON.stringify(repairedDeepseekConfig));

    // Simulate an extension update: legacy sync keys + active license must survive.
    const inheritedConfig = await verifyPreserveConfigOnUpdate();
    ok('extension update inherits provider config and license state',
      inheritedConfig.custom && inheritedConfig.custom.apiEndpoint === 'https://relay.example.com/v1/chat/completions' && inheritedConfig.custom.apiModel === 'relay-updated-model' && inheritedConfig.custom.apiKey === 'sk-legacy-sync' && inheritedConfig.localApiKey === 'sk-legacy-sync' && inheritedConfig.syncApiKey === '' && inheritedConfig.licenseActive === true && inheritedConfig.licenseKey === 'TEST-PRO-KEY' && inheritedConfig.aiTotalUsage === 3,
      JSON.stringify(inheritedConfig));

    await serviceWorker.evaluate(async () => {
      const profile = {};
      for (let i = 0; i < 105; i++) profile['custom_' + i] = 'value_' + i;
      await new Promise((resolve) => {
        chrome.storage.local.set({ profile: profile, apiKey: 'sk-verify-mock' }, () => {
          chrome.storage.sync.set({
            licenseActive: true,
            licenseKey: 'TEST-PRO-KEY',
            apiProvider: 'deepseek',
            apiEndpoint: 'https://api.deepseek.com/chat/completions',
            apiModel: 'deepseek-v4-flash',
          }, resolve);
        });
      });
    });
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    const customProfileUi = await page.evaluate(() => {
      const list = document.querySelector('#customFields');
      const style = window.getComputedStyle(list);
      return {
        rows: document.querySelectorAll('#customFields .custom-row').length,
        quota: document.querySelector('#customQuotaText') ? document.querySelector('#customQuotaText').textContent : '',
        addDisabled: document.querySelector('#addCustomBtn') ? document.querySelector('#addCustomBtn').disabled : false,
        overflowY: style.overflowY,
        maxHeight: style.maxHeight,
        scrollable: list.scrollHeight > list.clientHeight,
      };
    });
    ok(
      'options custom profile caps pro fields at 100 and uses internal scroll',
      customProfileUi.rows === 100 &&
        /100 \/ 100/.test(customProfileUi.quota) &&
        customProfileUi.addDisabled === true &&
        customProfileUi.overflowY === 'auto' &&
        customProfileUi.maxHeight !== 'none' &&
        customProfileUi.scrollable === true,
      JSON.stringify(customProfileUi)
    );
    await page.click('#saveBtn');
    await wait(500);
    const savedCustomProfileCap = await serviceWorker.evaluate(async () => new Promise((resolve) => chrome.storage.local.get(['profile'], resolve)));
    const savedCustomCount = Object.keys(savedCustomProfileCap.profile || {}).filter((k) => k.indexOf('custom_') === 0).length;
    ok('options save trims custom profile fields to 100', savedCustomCount === 100, JSON.stringify({ savedCustomCount }));

    await serviceWorker.evaluate(async () => {
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          licenseActive: false,
          licenseKey: '',
          inlineSuggest: true,
        }, resolve);
      });
    });
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#inlineSuggest', { timeout: 8000 });
    const freeInlineUi = await page.evaluate(() => ({
      checked: document.querySelector('#inlineSuggest').checked,
      disabled: document.querySelector('#inlineSuggest').disabled,
      lockText: document.querySelector('#proLocked') ? document.querySelector('#proLocked').textContent : '',
    }));
    ok('options disables inline ai suggest for free users', freeInlineUi.disabled === true && freeInlineUi.checked === false && freeInlineUi.lockText.indexOf('输入框 AI 联想') >= 0, JSON.stringify(freeInlineUi));
    await page.click('#saveBtn');
    await wait(300);
    const savedFreeInline = await serviceWorker.evaluate(async () => new Promise((resolve) => chrome.storage.sync.get(['inlineSuggest'], resolve)));
    ok('options saves inline ai suggest as off for free users', savedFreeInline.inlineSuggest === false, JSON.stringify(savedFreeInline));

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
          apiModel: 'deepseek-v4-flash',
          aiTotalUsage: 0,
        }, () => {
          chrome.storage.local.set({ profile: { phone: '15087902089', loginPassword: 'S3cret!42', admin_token: 'aff_admin_should_not_leak' }, apiKey: 'sk-verify-mock' }, resolve);
        });
      });
    }, { mockEndpoint });

    await page.goto('http://127.0.0.1:' + port + '/ask');
    await page.waitForSelector('#askText', { timeout: 5000 });
    const selectedAskText = await page.evaluate(() => {
      const el = document.querySelector('#askText');
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return sel.toString();
    });
    ok('ask anywhere text selected', selectedAskText.indexOf('input validation') >= 0, selectedAskText);
    const askTriggerResp = await serviceWorker.evaluate(() => new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        chrome.tabs.sendMessage(tabs[0].id, { type: 'triggerFill', source: 'shortcut' }, (resp) => resolve(resp || null));
      });
    }));
    ok('smart trigger routes selected text to ask anywhere', askTriggerResp && askTriggerResp.ok === true && askTriggerResp.mode === 'ask', JSON.stringify(askTriggerResp));
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-ask-answer', { timeout: 8000 });
    const askPreview = await page.evaluate(() => ({
      title: document.querySelector('.aff-preview h3') ? document.querySelector('.aff-preview h3').textContent : '',
      source: document.querySelector('.aff-ask-question') ? document.querySelector('.aff-ask-question').value : '',
      answer: document.querySelector('.aff-ask-answer') ? document.querySelector('.aff-ask-answer').textContent : '',
      hasTable: !!document.querySelector('.aff-ask-answer table'),
      hasCodeBlock: !!document.querySelector('.aff-ask-answer pre code'),
      codeText: document.querySelector('.aff-ask-answer pre code') ? document.querySelector('.aff-ask-answer pre code').textContent : '',
    }));
    ok('ask anywhere preview shows selected text', askPreview.source.indexOf('input validation') >= 0, JSON.stringify(askPreview));
    ok('ask anywhere preview shows AI answer', askPreview.answer.indexOf('prevents bad data') >= 0, JSON.stringify(askPreview));
    ok('ask anywhere renders markdown table', askPreview.hasTable && askPreview.answer.indexOf('Security') >= 0, JSON.stringify(askPreview));
    ok('ask anywhere renders markdown code block', askPreview.hasCodeBlock && askPreview.codeText.indexOf('validateEmail') >= 0, JSON.stringify(askPreview));
    await page.click('.aff-ask-answer');
    await page.waitForSelector('.aff-text-popup-markdown', { timeout: 5000 });
    const askDetail = await page.evaluate(() => ({
      title: document.querySelector('.aff-text-popup-header') ? document.querySelector('.aff-text-popup-header').textContent : '',
      hasTable: !!document.querySelector('.aff-text-popup-markdown table'),
      hasCodeBlock: !!document.querySelector('.aff-text-popup-markdown pre code'),
      codeText: document.querySelector('.aff-text-popup-markdown pre code') ? document.querySelector('.aff-text-popup-markdown pre code').textContent : '',
    }));
    ok('ask anywhere detail renders markdown table', askDetail.hasTable, JSON.stringify(askDetail));
    ok('ask anywhere detail renders markdown code block', askDetail.hasCodeBlock && askDetail.codeText.indexOf('validateEmail') >= 0, JSON.stringify(askDetail));
    await page.click('.aff-text-popup-close');
    await wait(100);
    await page.fill('.aff-ask-question', 'Give two concise tips for validating registration forms.');
    await page.click('#aff-reanswer');
    await page.waitForFunction(() => {
      const answer = document.querySelector('.aff-ask-answer');
      return answer && answer.textContent.indexOf('Two concise tips') >= 0;
    }, { timeout: 10000 });
    const askReanswer = await page.evaluate(() => ({
      question: document.querySelector('.aff-ask-question') ? document.querySelector('.aff-ask-question').value : '',
      answer: document.querySelector('.aff-ask-answer') ? document.querySelector('.aff-ask-answer').textContent : '',
      hasList: !!document.querySelector('.aff-ask-answer .aff-md-list'),
    }));
    ok('ask anywhere can edit question and re-answer', askReanswer.question.indexOf('two concise tips') >= 0 && askReanswer.answer.indexOf('field-level error') >= 0 && askReanswer.hasList, JSON.stringify(askReanswer));
    await page.click('#aff-confirm');
    await wait(100);
    ok('ask anywhere copy keeps preview open', await page.evaluate(() => !!document.querySelector('.aff-preview-overlay') && !!document.querySelector('.aff-ask-answer')), 'preview still open');
    await page.click('.aff-preview-minimize');
    await wait(100);
    const askMinimized = await page.evaluate(() => {
      const overlay = document.querySelector('.aff-preview-overlay');
      const text = document.querySelector('#askText');
      const r = text.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + 8, r.top + 8);
      return {
        minimized: overlay && overlay.classList.contains('aff-preview-minimized'),
        hasMinibar: !!document.querySelector('.aff-preview-minibar:not([hidden])'),
        pageReceivesPointer: !!(hit && !hit.closest('.aff-preview-overlay')),
      };
    });
    ok('ask anywhere minimized preview does not block page', askMinimized.minimized && askMinimized.hasMinibar && askMinimized.pageReceivesPointer, JSON.stringify(askMinimized));
    await page.click('.aff-preview-restore');
    await wait(100);
    await page.click('#aff-cancel');
    await wait(200);

    // 随处问 + 本地模型（无 API Key）也要能作答，不能被"配置 API Key"挡住
    await serviceWorker.evaluate(async (args) => {
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          apiProvider: 'ollama',
          apiEndpoint: args.endpoint,
          apiModel: 'local-test-model',
          licenseActive: true,
          aiTotalUsage: 0,
        }, () => {
          chrome.storage.local.set({ apiKey: '' }, resolve);
        });
      });
    }, { endpoint: mockEndpoint });
    await page.goto('http://127.0.0.1:' + port + '/ask');
    await page.waitForSelector('#askText', { timeout: 5000 });
    await page.evaluate(() => {
      const el = document.querySelector('#askText');
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    const localAskTrigger = await serviceWorker.evaluate(() => new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        chrome.tabs.sendMessage(tabs[0].id, { type: 'triggerFill', source: 'shortcut' }, (resp) => resolve(resp || null));
      });
    }));
    await page.waitForSelector('.aff-ask-answer', { timeout: 10000 });
    const localAskAnswer = await page.evaluate(() => ({
      mode: null,
      answer: document.querySelector('.aff-ask-answer') ? document.querySelector('.aff-ask-answer').textContent : '',
      errorToast: !!document.querySelector('.aff-toast'),
      toastText: document.querySelector('.aff-toast') ? document.querySelector('.aff-toast').textContent : '',
    }));
    ok('ask anywhere works with local model and no api key',
      localAskTrigger && localAskTrigger.mode === 'ask' &&
        localAskAnswer.answer.indexOf('prevents bad data') >= 0 &&
        !localAskAnswer.errorToast,
      JSON.stringify({ trigger: localAskTrigger, ...localAskAnswer }));
    await page.click('#aff-cancel');
    await wait(200);

    // 没有表单、也没有选中文字时：快捷键只给提示，不能落到随处问（随处问只认"真的选中了文字"）
    await page.goto('http://127.0.0.1:' + port + '/ask');
    await page.waitForSelector('#askText', { timeout: 5000 });
    await page.evaluate(() => {
      window.getSelection().removeAllRanges();
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    });
    const noTargetTrigger = await serviceWorker.evaluate(() => new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        chrome.tabs.sendMessage(tabs[0].id, { type: 'triggerFill', source: 'shortcut' }, (resp) => resolve(resp || null));
      });
    }));
    await wait(700);
    const noTargetState = await page.evaluate(() => ({
      ask: !!document.querySelector('.aff-ask-overlay'),
      toasts: Array.from(document.querySelectorAll('.aff-toast')).map((t) => t.textContent),
    }));
    ok('page without form and without selection explains instead of opening ask composer',
      noTargetTrigger && noTargetTrigger.mode === 'no-target' &&
        noTargetState.ask === false &&
        noTargetState.toasts.some((t) => t.indexOf('没找到可填写的表单') >= 0),
      JSON.stringify({ trigger: noTargetTrigger, ...noTargetState }));
    await wait(200);

    // 选中文字在 iframe 里：后台把文字交给顶层页面展示，不能误报“未检测到表单”
    await page.goto('http://127.0.0.1:' + port + '/ask-frame');
    await page.waitForSelector('#askFrame', { timeout: 5000 });
    await wait(500);
    const frameSelected = await page.evaluate(() => {
      const doc = document.querySelector('#askFrame').contentDocument;
      const el = doc.querySelector('#frameText');
      const range = doc.createRange();
      range.selectNodeContents(el);
      const sel = doc.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return sel.toString();
    });
    ok('iframe text selected', frameSelected.indexOf('input validation') >= 0, frameSelected);
    await serviceWorker.evaluate(async () => {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      await dispatchSmartTrigger(tabs[0].id, 'shortcut');
    });
    await page.waitForSelector('.aff-ask-answer', { timeout: 15000 });
    const frameAskState = await page.evaluate(() => ({
      question: document.querySelector('.aff-ask-question') ? document.querySelector('.aff-ask-question').value : '',
      answer: document.querySelector('.aff-ask-answer') ? document.querySelector('.aff-ask-answer').textContent : '',
      toasts: Array.from(document.querySelectorAll('.aff-toast')).map((t) => t.textContent),
      overlayInIframe: !!document.querySelector('#askFrame').contentDocument.querySelector('.aff-preview-overlay'),
    }));
    ok('selection inside iframe is asked on the top page',
      frameAskState.question.indexOf('input validation') >= 0 &&
        frameAskState.answer.indexOf('prevents bad data') >= 0 &&
        !frameAskState.overlayInIframe &&
        !frameAskState.toasts.some((t) => t.indexOf('未检测到表单') >= 0),
      JSON.stringify(frameAskState));
    await page.click('#aff-cancel');
    await wait(200);

    await serviceWorker.evaluate(async () => {
      await new Promise((resolve) => {
        chrome.storage.sync.set({ apiProvider: 'deepseek', aiTotalUsage: 0 }, () => {
          chrome.storage.local.set({ apiKey: 'sk-verify-mock' }, resolve);
        });
      });
    });


    await page.goto('http://127.0.0.1:' + port + '/');
    await page.waitForSelector('input.t-input__inner', { timeout: 5000 });
    // Focus the input so the extension shows its AI button on a form-less page.
    await page.locator('input.t-input__inner').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    ok('AI button shown on form-less page', true);

    await page.click('.aff-btn');
    await page.waitForSelector('.aff-fill-loading-overlay', { timeout: 3000 });
    ok('AI generation loading indicator shown while waiting', true);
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
    const loadingHiddenAfterPreview = await page.evaluate(() => !document.querySelector('.aff-fill-loading-overlay'));
    ok('AI generation loading indicator hidden after preview opens', loadingHiddenAfterPreview);
    const item = await page.evaluate(() => {
      const items = document.querySelectorAll('.aff-preview-item');
      const label = items[0] ? items[0].querySelector('.aff-preview-label').textContent : '';
      const value = items[0] ? items[0].querySelector('.aff-preview-value').textContent : '';
      return { count: items.length, label, value };
    });
    ok('preview has 1 item', item.count === 1, JSON.stringify(item));
    await page.click('.aff-preview-minimize');
    await wait(100);
    await page.locator('input.t-input__inner').focus();
    const fillMinimized = await page.evaluate(() => ({
      minimized: !!document.querySelector('.aff-preview-overlay.aff-preview-minimized'),
      hasMinibar: !!document.querySelector('.aff-preview-minibar:not([hidden])'),
      inputFocused: document.activeElement === document.querySelector('input.t-input__inner'),
    }));
    ok('fill preview minimized allows page interaction', fillMinimized.minimized && fillMinimized.hasMinibar && fillMinimized.inputFocused, JSON.stringify(fillMinimized));
    await page.click('.aff-preview-restore');
    await wait(100);
    // Preview panel can be dragged by its title bar.
    const dragBefore = await page.evaluate(() => {
      const p = document.querySelector(".aff-preview");
      const r = p.getBoundingClientRect();
      return { left: r.left, top: r.top };
    });
    const hBox = await page.locator(".aff-preview h3").boundingBox();
    await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(hBox.x + hBox.width / 2 + 80, hBox.y + hBox.height / 2 + 50, { steps: 5 });
    await page.mouse.up();
    await wait(150);
    const dragAfter = await page.evaluate(() => {
      const p = document.querySelector(".aff-preview");
      const r = p.getBoundingClientRect();
      return { left: r.left, top: r.top, styleLeft: p.style.left, transform: p.style.transform };
    });
    ok("preview panel draggable", dragAfter.styleLeft && dragAfter.transform === "none" && Math.abs(dragAfter.left - dragBefore.left) > 20, JSON.stringify({ before: dragBefore, after: dragAfter }));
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

    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(async (args) => {
      const { compatBase } = args;
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true,
          previewMode: true,
          aiRecommend: false,
          learningMode: false,
          licenseActive: true,
          licenseKey: 'TEST-PRO-KEY',
          apiProvider: 'custom',
          apiEndpoint: compatBase,
          apiModel: 'compat-model',
          aiTotalUsage: 0,
        }, () => {
          chrome.storage.local.set({ profile: { phone: '15087902089', loginPassword: 'S3cret!42', admin_token: 'aff_admin_should_not_leak' }, apiKey: 'sk-verify-mock' }, resolve);
        });
      });
    }, { compatBase: 'http://127.0.0.1:' + port + '/compat/v1' });
    await page.goto('http://127.0.0.1:' + port + '/two');
    await page.waitForSelector('input#phone', { timeout: 5000 });
    await page.locator('input#phone').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const compatPreview = await page.evaluate(() => ({
      labels: Array.from(document.querySelectorAll('.aff-preview-label')).map(x => x.textContent),
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    ok('custom relay base url normalized and unsupported params retried', compatPreview.values.join(',') === '19900001111,compat relay note', JSON.stringify(compatPreview));
    await page.click('#aff-confirm');
    await wait(300);
    const compatFilled = await page.evaluate(() => ({
      phone: document.querySelector('input#phone').value,
      note: document.querySelector('textarea.note').value,
    }));
    ok('custom relay compatibility fill applied', compatFilled.phone === '19900001111' && compatFilled.note === 'compat relay note', JSON.stringify(compatFilled));
    const cloudCallsBeforeCustomRecommend = await serviceWorker.evaluate(() => globalThis.__affCloudRecommendCalls || 0);
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(async (args) => {
      const { compatBase } = args;
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true,
          previewMode: true,
          inlineSuggest: false,
          aiRecommend: true,
          learningMode: false,
          licenseActive: false,
          licenseKey: 'TEST-PRO-KEY',
          apiProvider: 'custom',
          apiEndpoint: compatBase,
          apiModel: 'compat-model',
          aiTotalUsage: 20,
        }, () => {
          chrome.storage.local.set({ profile: { phone: '15087902089', loginPassword: 'S3cret!42', admin_token: 'aff_admin_should_not_leak' }, apiKey: 'sk-verify-mock' }, resolve);
        });
      });
    }, { compatBase: 'http://127.0.0.1:' + port + '/compat/v1' });
    await page.goto('http://127.0.0.1:' + port + '/two');
    await page.waitForSelector('input#phone', { timeout: 5000 });
    await page.locator('input#phone').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const customRecommendPreview = await page.evaluate(() => ({
      labels: Array.from(document.querySelectorAll('.aff-preview-label')).map(x => x.textContent),
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    const cloudCallsAfterCustomRecommend = await serviceWorker.evaluate(() => globalThis.__affCloudRecommendCalls || 0);
    const directUsageStats = await serviceWorker.evaluate(() => ({
      calls: globalThis.__affDirectUsageCalls || 0,
      consumes: globalThis.__affDirectUsageConsumes || 0,
    }));
    ok('custom api ai recommend uses browser direct endpoint', customRecommendPreview.values.join(',') === '19900001111,compat relay note', JSON.stringify(customRecommendPreview));
    ok('custom api ai recommend bypasses CloudBase proxy', cloudCallsAfterCustomRecommend === cloudCallsBeforeCustomRecommend, JSON.stringify({ before: cloudCallsBeforeCustomRecommend, after: cloudCallsAfterCustomRecommend }));
    ok('custom api ai recommend uses cached CloudBase pro entitlement', directUsageStats.calls <= 1 && directUsageStats.consumes === 0, JSON.stringify(directUsageStats));
    const directUsageCallsAfterFirstCustomRecommend = directUsageStats.calls;
    await page.goto('http://127.0.0.1:' + port + '/two?cached=1');
    await page.waitForSelector('input#phone', { timeout: 5000 });
    await page.locator('input#phone').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const cachedCustomRecommendPreview = await page.evaluate(() => ({
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    const directUsageStatsAfterSecondCustomRecommend = await serviceWorker.evaluate(() => ({
      calls: globalThis.__affDirectUsageCalls || 0,
      consumes: globalThis.__affDirectUsageConsumes || 0,
    }));
    ok('custom api pro entitlement cache avoids repeated direct-usage calls', cachedCustomRecommendPreview.values.join(',') === '19900001111,compat relay note' && directUsageStatsAfterSecondCustomRecommend.calls === directUsageCallsAfterFirstCustomRecommend && directUsageStatsAfterSecondCustomRecommend.consumes === 0, JSON.stringify({ first: directUsageStats, second: directUsageStatsAfterSecondCustomRecommend, preview: cachedCustomRecommendPreview }));

    await serviceWorker.evaluate(() => {
      const prevFetch = globalThis.fetch.bind(globalThis);
      globalThis.__affIpGeoCalls = 0;
      globalThis.__affWeatherCalls = 0;
      globalThis.fetch = async (url, opts) => {
        const u = String(url || '');
        if (u.indexOf('https://ipwho.is/') === 0) {
          globalThis.__affIpGeoCalls++;
          return new Response(JSON.stringify({
            success: true,
            city: 'Chengdu',
            region: 'Sichuan',
            country: 'China',
            latitude: 30.5728,
            longitude: 104.0668,
            timezone: { id: 'Asia/Shanghai' },
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (u.indexOf('https://api.open-meteo.com/v1/forecast') === 0) {
          globalThis.__affWeatherCalls++;
          return new Response(JSON.stringify({ current_weather: { temperature: 23.5, windspeed: 8.2, weathercode: 61 } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return prevFetch(url, opts);
      };
    });
    await serviceWorker.evaluate(async (mockEndpoint) => {
      await new Promise((resolve) => {
        chrome.storage.local.remove(['locationWeatherContextCache'], () => {
          chrome.storage.local.set({ profile: {}, apiKey: 'sk-verify-mock' }, () => {
            chrome.storage.sync.set({
              enabled: true,
              previewMode: true,
              aiRecommend: true,
              locationContext: true,
              learningMode: false,
              licenseActive: true,
              licenseKey: 'TEST-PRO-KEY',
              apiProvider: 'custom',
              apiEndpoint: mockEndpoint,
              apiModel: 'location-model',
              aiTotalUsage: 0,
            }, resolve);
          });
        });
      });
    }, mockEndpoint);
    await page.goto('http://127.0.0.1:' + port + '/location-context');
    await page.waitForSelector('#deliveryCity', { timeout: 5000 });
    await page.locator('#deliveryCity').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const locationPreview = await page.evaluate(() => ({
      labels: Array.from(document.querySelectorAll('.aff-preview-label')).map(x => x.textContent),
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    const locationFetchStats = await serviceWorker.evaluate(() => ({
      geo: globalThis.__affIpGeoCalls || 0,
      weather: globalThis.__affWeatherCalls || 0,
    }));
    ok('location weather context improves address recommendation', locationPreview.values.join(',') === 'Chengdu,Chengdu, Sichuan' && locationFetchStats.geo === 1 && locationFetchStats.weather === 1, JSON.stringify({ preview: locationPreview, fetch: locationFetchStats }));

    await serviceWorker.evaluate(() => {
      const prevFetch = globalThis.fetch.bind(globalThis);
      globalThis.__affIpGeoConflictCalls = 0;
      globalThis.fetch = async (url, opts) => {
        const u = String(url || '');
        if (u.indexOf('https://ipwho.is/') === 0) {
          globalThis.__affIpGeoConflictCalls++;
          return new Response(JSON.stringify({
            success: true,
            city: 'Beijing',
            region: 'Beijing',
            country: 'China',
            latitude: 39.9042,
            longitude: 116.4074,
            timezone: { id: 'Asia/Shanghai' },
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (u.indexOf('https://api.open-meteo.com/v1/forecast') === 0) {
          return new Response(JSON.stringify({ current_weather: { temperature: 8, windspeed: 5, weathercode: 0 } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return prevFetch(url, opts);
      };
    });
    await serviceWorker.evaluate(async (mockEndpoint) => {
      await new Promise((resolve) => {
        chrome.storage.local.remove(['locationWeatherContextCache'], () => {
          chrome.storage.local.set({ profile: { address: '四川省成都市高新区' }, apiKey: 'sk-verify-mock' }, () => {
            chrome.storage.sync.set({
              enabled: true,
              previewMode: true,
              aiRecommend: true,
              locationContext: true,
              learningMode: false,
              licenseActive: true,
              licenseKey: 'TEST-PRO-KEY',
              apiProvider: 'custom',
              apiEndpoint: mockEndpoint,
              apiModel: 'location-model',
              aiTotalUsage: 0,
            }, resolve);
          });
        });
      });
    }, mockEndpoint);
    await page.goto('http://127.0.0.1:' + port + '/location-context?profile-wins=1');
    await page.waitForSelector('#deliveryCity', { timeout: 5000 });
    await page.locator('#deliveryCity').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const profileLocationWins = await page.evaluate(() => ({
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    const profileLocationFetchStats = await serviceWorker.evaluate(() => ({
      geo: globalThis.__affIpGeoConflictCalls || 0,
    }));
    ok('profile address overrides conflicting ip location', profileLocationWins.values.join(',') === 'Chengdu,Chengdu, Sichuan' && profileLocationFetchStats.geo === 1, JSON.stringify({ preview: profileLocationWins, fetch: profileLocationFetchStats }));

    bulkMockCalls = 0;
    bulkMockActive = 0;
    bulkMockMaxActive = 0;
    await serviceWorker.evaluate(async (mockEndpoint) => {
      await new Promise((resolve) => {
        chrome.storage.local.set({ profile: {}, apiKey: 'sk-verify-mock' }, () => {
          chrome.storage.sync.set({
            enabled: true,
            previewMode: true,
            aiRecommend: true,
            learningMode: false,
            licenseActive: true,
            licenseKey: 'TEST-PRO-KEY',
            apiProvider: 'custom',
            apiEndpoint: mockEndpoint,
            apiModel: 'bulk-model',
            aiTotalUsage: 0,
          }, resolve);
        });
      });
    }, mockEndpoint);
    await page.goto('http://127.0.0.1:' + port + '/many-fields');
    await page.waitForSelector('#manyFieldsForm #bulk0', { timeout: 5000 });
    await page.locator('#bulk0').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForFunction(() => document.querySelectorAll('.aff-preview-item').length === 18, { timeout: 10000 });
    const manyFieldPreview = await page.evaluate(() => ({
      count: document.querySelectorAll('.aff-preview-item').length,
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    ok(
      'large ai recommend form is split into merged preview values',
      manyFieldPreview.count === 18 &&
        manyFieldPreview.values[0] === 'bulk-0' &&
        manyFieldPreview.values[8] === 'bulk-8' &&
        manyFieldPreview.values[17] === 'bulk-17',
      JSON.stringify(manyFieldPreview)
    );
    await page.click('#aff-confirm');
    await wait(400);
    const manyFieldFilled = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#manyFieldsForm input')).map((input) => input.value)
    );
    ok(
      'large ai recommend merged chunks fill original fields in order',
      manyFieldFilled.length === 18 && manyFieldFilled.every((value, idx) => value === 'bulk-' + idx),
      JSON.stringify(manyFieldFilled)
    );
    ok(
      'large ai recommend uses concurrent chunks',
      bulkMockCalls === 3 && bulkMockMaxActive > 1,
      JSON.stringify({ calls: bulkMockCalls, maxActive: bulkMockMaxActive })
    );

    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(async (args) => {
      const { compatBase } = args;
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true,
          previewMode: true,
          inlineSuggest: false,
          aiRecommend: true,
          learningMode: false,
          licenseActive: false,
          licenseKey: '',
          apiProvider: 'custom',
          apiEndpoint: compatBase,
          apiModel: 'compat-model',
          aiTotalUsage: 10,
        }, () => {
          chrome.storage.local.set({ profile: { phone: '19900001111', loginPassword: 'S3cret!42', admin_token: 'aff_admin_should_not_leak', apiToken: 'tok_local_9f3a' }, apiKey: 'sk-verify-mock' }, resolve);
        });
      });
    }, { compatBase: 'http://127.0.0.1:' + port + '/compat/v1' });
    await page.goto('http://127.0.0.1:' + port + '/two');
    await page.waitForSelector('input#phone', { timeout: 5000 });
    await page.locator('input#phone').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const customQuotaFallback = await page.evaluate(() => ({
      toast: Array.from(document.querySelectorAll('.aff-toast')).map(x => x.textContent).join('|'),
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    ok('custom api without pro falls back to profile matching', /Pro|pro_required/.test(customQuotaFallback.toast) && customQuotaFallback.values.join(',') === '19900001111', JSON.stringify(customQuotaFallback));
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await serviceWorker.evaluate(async (mockEndpoint) => {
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
          apiModel: 'deepseek-v4-flash',
          aiTotalUsage: 0,
        }, resolve);
      });
    }, mockEndpoint);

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

    await page.goto('http://127.0.0.1:' + port + '/jsjform');
    await page.waitForSelector('#jsjForm textarea[name="field_29"]', { timeout: 5000 });
    await page.locator('#jsjForm textarea[name="field_29"]').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const jsjPreview = await page.evaluate(() => ({
      count: document.querySelectorAll('.aff-preview-item').length,
      labels: Array.from(document.querySelectorAll('.aff-preview-label')).map(x => x.textContent),
      labelTitles: Array.from(document.querySelectorAll('.aff-preview-label')).map(x => x.getAttribute('title') || ''),
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    ok(
      'jsj long textarea label summarized and hidden textarea ignored',
      jsjPreview.count === 1 &&
        jsjPreview.labels[0].indexOf('Web \u540e\u7aef\u8bed\u8a00') >= 0 &&
        jsjPreview.labels[0].length < jsjPreview.labelTitles[0].length &&
        jsjPreview.labelTitles[0].indexOf('1-2 \u4e2a') >= 0 &&
        jsjPreview.values[0].indexOf('Node.js/NestJS') >= 0,
      JSON.stringify(jsjPreview)
    );
    await page.click('#aff-confirm');
    await wait(300);
    const jsjFilled = await page.evaluate(() => ({
      answer: document.querySelector('#jsjForm textarea[name="field_29"]').value,
      hidden: document.querySelector('textarea[name="hiddenTextarea"]').value,
    }));
    ok(
      'jsj long textarea filled without touching hidden textarea',
      jsjFilled.answer.indexOf('multi-tenant workflow') >= 0 && jsjFilled.hidden === '',
      JSON.stringify(jsjFilled)
    );

    await page.goto('http://127.0.0.1:' + port + '/generic-long-field');
    await page.waitForSelector('#genericLongForm textarea[name="migration_case"]', { timeout: 5000 });
    await page.locator('#genericLongForm textarea[name="migration_case"]').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const genericLongPreview = await page.evaluate(() => ({
      count: document.querySelectorAll('.aff-preview-item').length,
      labels: Array.from(document.querySelectorAll('.aff-preview-label')).map(x => x.textContent),
      labelTitles: Array.from(document.querySelectorAll('.aff-preview-label')).map(x => x.getAttribute('title') || ''),
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    ok(
      'generic preceding long label summarized without platform classes',
      genericLongPreview.count === 1 &&
        genericLongPreview.labels[0].indexOf('\u6570\u636e\u5e93\u8fc1\u79fb\u7b56\u7565') >= 0 &&
        genericLongPreview.labels[0].length < genericLongPreview.labelTitles[0].length &&
        genericLongPreview.values[0].indexOf('PostgreSQL migration') >= 0,
      JSON.stringify(genericLongPreview)
    );
    await page.click('#aff-confirm');
    await wait(300);
    const genericLongFilled = await page.evaluate(() => ({
      answer: document.querySelector('#genericLongForm textarea[name="migration_case"]').value,
      hidden: document.querySelector('#genericLongForm textarea[name="hiddenTextarea"]').value,
    }));
    ok(
      'generic preceding long label field filled without touching hidden textarea',
      genericLongFilled.answer.indexOf('dual-write validation') >= 0 && genericLongFilled.hidden === '',
      JSON.stringify(genericLongFilled)
    );

    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(async (mockEndpoint) => {
      await new Promise((resolve) => {
        chrome.storage.local.set({
          profile: { '\u6700\u64c5\u957f\u7684 Web \u540e\u7aef\u8bed\u8a00\u548c\u6846\u67b6\u3001\u9879\u76ee\u7ecf\u5386': 'old learned answer' },
          apiKey: 'sk-verify-mock',
        }, () => {
          chrome.storage.sync.set({
            enabled: true,
            previewMode: true,
            aiRecommend: true,
            learningMode: true,
            licenseActive: true,
            licenseKey: 'TEST-PRO-KEY',
            apiProvider: 'deepseek',
            apiEndpoint: mockEndpoint,
            apiModel: 'deepseek-v4-flash',
            aiTotalUsage: 0,
          }, resolve);
        });
      });
    }, mockEndpoint);
    await page.goto('http://127.0.0.1:' + port + '/jsjform');
    await page.waitForSelector('#jsjForm textarea[name="field_29"]', { timeout: 5000 });
    await page.locator('#jsjForm textarea[name="field_29"]').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.click('#aff-confirm');
    await wait(700);
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    const aiLearningUpdate = await page.evaluate(async () => new Promise((resolve) => chrome.storage.local.get(['profile'], resolve)));
    ok(
      'learning updates existing value after AI content changes',
      aiLearningUpdate.profile &&
        aiLearningUpdate.profile['\u6700\u64c5\u957f\u7684 Web \u540e\u7aef\u8bed\u8a00\u548c\u6846\u67b6\u3001\u9879\u76ee\u7ecf\u5386'] &&
        aiLearningUpdate.profile['\u6700\u64c5\u957f\u7684 Web \u540e\u7aef\u8bed\u8a00\u548c\u6846\u67b6\u3001\u9879\u76ee\u7ecf\u5386'].indexOf('multi-tenant workflow') >= 0,
      JSON.stringify(aiLearningUpdate)
    );

    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(async () => {
      await new Promise((resolve) => {
        chrome.storage.local.set({ profile: {} }, () => {
          chrome.storage.sync.set({
            enabled: true,
            previewMode: true,
            aiRecommend: false,
            learningMode: true,
            licenseActive: true,
            licenseKey: 'TEST-PRO-KEY',
            aiTotalUsage: 0,
          }, resolve);
        });
      });
    });
    const manualMigrationAnswer = 'Manual update: migrated customer tables with backfill batches, validation queries, rollback switches, and p95 latency monitoring.';
    await page.goto('http://127.0.0.1:' + port + '/generic-long-field');
    await page.waitForSelector('#genericLongForm textarea[name="migration_case"]', { timeout: 5000 });
    await page.locator('#genericLongForm textarea[name="migration_case"]').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.fill('#genericLongForm textarea[name="migration_case"]', manualMigrationAnswer);
    await wait(700);
    const manualLearningBeforeBlur = await serviceWorker.evaluate(async () => new Promise((resolve) => chrome.storage.local.get(['profile'], resolve)));
    ok(
      'learning does not update text field while it is still focused',
      !manualLearningBeforeBlur.profile ||
        manualLearningBeforeBlur.profile['\u4e00\u6b21\u4f60\u4e3b\u5bfc\u7684\u6570\u636e\u5e93\u8fc1\u79fb\u7b56\u7565'] === undefined,
      JSON.stringify(manualLearningBeforeBlur)
    );
    await page.evaluate(() => {
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    });
    await wait(300);
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    const manualLearningUpdate = await page.evaluate(async () => new Promise((resolve) => chrome.storage.local.get(['profile'], resolve)));
    ok(
      'learning updates text field after blur',
      manualLearningUpdate.profile &&
        manualLearningUpdate.profile['\u4e00\u6b21\u4f60\u4e3b\u5bfc\u7684\u6570\u636e\u5e93\u8fc1\u79fb\u7b56\u7565'] === manualMigrationAnswer,
      JSON.stringify(manualLearningUpdate)
    );

    const agenticToolsKey = '\u4f60\u4f7f\u7528\u8fc7\u4ee5\u4e0b\u54ea\u4e9b agentic coding \u5de5\u5177?(可多选)';
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(async (mockEndpoint) => {
      await new Promise((resolve) => {
        chrome.storage.local.set({ profile: {}, apiKey: 'sk-verify-mock' }, () => {
          chrome.storage.sync.set({
            enabled: true,
            previewMode: true,
            aiRecommend: false,
            learningMode: true,
            licenseActive: true,
            licenseKey: 'TEST-PRO-KEY',
            apiProvider: 'deepseek',
            apiEndpoint: mockEndpoint,
            apiModel: 'deepseek-v4-flash',
            aiTotalUsage: 0,
          }, resolve);
        });
      });
    }, mockEndpoint);
    await page.goto('http://127.0.0.1:' + port + '/agentic-tools');
    await page.waitForSelector('#agenticToolsForm #toolClaude', { timeout: 5000 });
    await page.locator('#toolClaude').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.check('#toolClaude');
    await page.check('#toolCursor');
    await wait(900);
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    const manualChoiceLearning = await page.evaluate(async () => new Promise((resolve) => chrome.storage.local.get(['profile'], resolve)));
    ok(
      'learning stores checkbox labels instead of coded values from input events',
      manualChoiceLearning.profile &&
        manualChoiceLearning.profile[agenticToolsKey] === 'Claude Code,Cursor（Agent 模式）' &&
        JSON.stringify(manualChoiceLearning.profile).indexOf('1Tb5') === -1 &&
        JSON.stringify(manualChoiceLearning.profile).indexOf('xpHs') === -1,
      JSON.stringify(manualChoiceLearning)
    );

    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(async (mockEndpoint) => {
      await new Promise((resolve) => {
        chrome.storage.local.set({ profile: {}, apiKey: 'sk-verify-mock' }, () => {
          chrome.storage.sync.set({
            enabled: true,
            previewMode: true,
            aiRecommend: false,
            learningMode: true,
            licenseActive: true,
            licenseKey: 'TEST-PRO-KEY',
            apiProvider: 'deepseek',
            apiEndpoint: mockEndpoint,
            apiModel: 'deepseek-v4-flash',
            aiTotalUsage: 0,
          }, resolve);
        });
      });
    }, mockEndpoint);
    await page.goto('http://127.0.0.1:' + port + '/agentic-tools');
    await page.waitForSelector('#agenticToolsForm #toolClaude', { timeout: 5000 });
    await page.locator('#toolClaude').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.click('#aff-confirm');
    await wait(700);
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    const aiChoiceLearning = await page.evaluate(async () => new Promise((resolve) => chrome.storage.local.get(['profile'], resolve)));
    ok(
      'learning maps AI checkbox coded values back to option labels',
      aiChoiceLearning.profile &&
        aiChoiceLearning.profile[agenticToolsKey] === 'Claude Code,Codex' &&
        JSON.stringify(aiChoiceLearning.profile).indexOf('1Tb5') === -1 &&
        JSON.stringify(aiChoiceLearning.profile).indexOf('xpHs') === -1,
      JSON.stringify(aiChoiceLearning)
    );

    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(async (args) => {
      const { mockEndpoint, agenticToolsKey } = args;
      await new Promise((resolve) => {
        chrome.storage.local.set({
          profile: { [agenticToolsKey]: 'Claude Code,Cursor' },
          apiKey: 'sk-verify-mock',
        }, () => {
          chrome.storage.sync.set({
            enabled: true,
            previewMode: true,
            aiRecommend: false,
            learningMode: false,
            licenseActive: true,
            licenseKey: 'TEST-PRO-KEY',
            apiProvider: 'deepseek',
            apiEndpoint: mockEndpoint,
            apiModel: 'deepseek-v4-flash',
            aiTotalUsage: 0,
          }, resolve);
        });
      });
    }, { mockEndpoint, agenticToolsKey });
    await page.goto('http://127.0.0.1:' + port + '/agentic-tools');
    await page.waitForSelector('#agenticToolsForm #toolClaude', { timeout: 5000 });
    await page.locator('#toolClaude').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.click('#aff-confirm');
    await wait(300);
    const existingChoiceProfileFilled = await page.evaluate(() => ({
      claude: document.querySelector('#toolClaude').checked,
      cursor: document.querySelector('#toolCursor').checked,
      codex: document.querySelector('#toolCodex').checked,
    }));
    ok(
      'existing checkbox profile labels are checked on encoded options',
      existingChoiceProfileFilled.claude === true &&
        existingChoiceProfileFilled.cursor === true &&
        existingChoiceProfileFilled.codex === false,
      JSON.stringify(existingChoiceProfileFilled)
    );

    const favoriteIdeKey = '\u4f60\u6700\u5e38\u7528\u7684 IDE \u662f\u4ec0\u4e48\uff1f';
    const devEnvsKey = '\u4f60\u5e38\u7528\u7684\u5f00\u53d1\u73af\u5883\u6709\u54ea\u4e9b\uff1f';
    await page.goto('chrome-extension://' + extId + '/options/options.html');
    await page.waitForSelector('#apiProvider', { timeout: 8000 });
    await page.evaluate(async (args) => {
      const { mockEndpoint, favoriteIdeKey, devEnvsKey } = args;
      await new Promise((resolve) => {
        chrome.storage.local.set({
          profile: {
            [favoriteIdeKey]: 'Cursor',
            [devEnvsKey]: 'macOS,Linux',
          },
          apiKey: 'sk-verify-mock',
        }, () => {
          chrome.storage.sync.set({
            enabled: true,
            previewMode: true,
            aiRecommend: false,
            learningMode: false,
            licenseActive: true,
            licenseKey: 'TEST-PRO-KEY',
            apiProvider: 'deepseek',
            apiEndpoint: mockEndpoint,
            apiModel: 'deepseek-v4-flash',
            aiTotalUsage: 0,
          }, resolve);
        });
      });
    }, { mockEndpoint, favoriteIdeKey, devEnvsKey });
    await page.goto('http://127.0.0.1:' + port + '/encoded-selects');
    await page.waitForSelector('#encodedSelectForm #favoriteIde', { timeout: 5000 });
    await page.locator('#favoriteIde').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.click('#aff-confirm');
    await wait(300);
    const existingSelectProfileFilled = await page.evaluate(() => ({
      favorite: document.querySelector('#favoriteIde').value,
      envs: Array.from(document.querySelector('#devEnvs').selectedOptions).map(o => o.value).join(','),
    }));
    ok(
      'existing select profile labels select encoded option values',
      existingSelectProfileFilled.favorite === 'c2' &&
        existingSelectProfileFilled.envs === 'm1,l3',
      JSON.stringify(existingSelectProfileFilled)
    );

    await serviceWorker.evaluate(async (mockEndpoint) => {
      await new Promise((resolve) => {
        chrome.storage.local.set({
          profile: {
            username: 'lucas',
            loginPassword: 'S3cret!42',
            apiToken: 'tok_local_9f3a',
            admin_token: 'aff_admin_should_not_leak',
          },
          apiKey: 'sk-verify-mock',
        }, () => {
          chrome.storage.sync.set({
            enabled: true,
            previewMode: true,
            aiRecommend: false,
            learningMode: false,
            licenseActive: true,
            licenseKey: 'TEST-PRO-KEY',
            apiProvider: 'deepseek',
            apiEndpoint: mockEndpoint,
            apiModel: 'deepseek-v4-flash',
            aiTotalUsage: 0,
          }, resolve);
        });
      });
    }, mockEndpoint);

    await page.goto('http://127.0.0.1:' + port + '/sensitive');
    await page.waitForSelector('#sensitiveForm', { timeout: 5000 });
    await page.locator('#user').focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const sensitivePreview = await page.evaluate(() => ({
      labels: Array.from(document.querySelectorAll('.aff-preview-label')).map(x => x.textContent),
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    ok(
      'password/token fields included but one-time codes excluded',
      sensitivePreview.labels.join(',') === 'Username,Password,API Token' && sensitivePreview.values.join(',') === 'lucas,********,********',
      JSON.stringify(sensitivePreview)
    );
    await page.click('.aff-reveal-btn');
    const passwordShown = await page.evaluate(() => ({
      value: Array.from(document.querySelectorAll('.aff-preview-item')).find(row => row.querySelector('.aff-preview-label') && row.querySelector('.aff-preview-label').textContent === 'Password')?.querySelector('.aff-preview-value')?.textContent || '',
      button: document.querySelector('.aff-reveal-btn') ? document.querySelector('.aff-reveal-btn').textContent : '',
      pressed: document.querySelector('.aff-reveal-btn') ? document.querySelector('.aff-reveal-btn').getAttribute('aria-pressed') : '',
    }));
    ok('password preview can reveal local plaintext on demand', passwordShown.value === 'S3cret!42' && passwordShown.button === '隐藏' && passwordShown.pressed === 'true', JSON.stringify(passwordShown));
    await page.click('.aff-reveal-btn');
    const passwordHidden = await page.evaluate(() => ({
      value: Array.from(document.querySelectorAll('.aff-preview-item')).find(row => row.querySelector('.aff-preview-label') && row.querySelector('.aff-preview-label').textContent === 'Password')?.querySelector('.aff-preview-value')?.textContent || '',
      button: document.querySelector('.aff-reveal-btn') ? document.querySelector('.aff-reveal-btn').textContent : '',
      pressed: document.querySelector('.aff-reveal-btn') ? document.querySelector('.aff-reveal-btn').getAttribute('aria-pressed') : '',
    }));
    ok('password preview can hide plaintext again', passwordHidden.value === '********' && passwordHidden.button === '显示' && passwordHidden.pressed === 'false', JSON.stringify(passwordHidden));
    await page.click('#aff-confirm');
    await wait(300);
    const sensitiveFilled = await page.evaluate(() => ({
      username: document.querySelector('#user').value,
      password: document.querySelector('#pass').value,
      apiToken: document.querySelector('#apiToken').value,
      otp: document.querySelector('#otp').value,
    }));
    ok('password/token fields filled locally while otp stays empty', sensitiveFilled.username === 'lucas' && sensitiveFilled.password === 'S3cret!42' && sensitiveFilled.apiToken === 'tok_local_9f3a' && sensitiveFilled.otp === '', JSON.stringify(sensitiveFilled));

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

    await page.goto('http://127.0.0.1:' + port + '/bem-survey');
    await page.waitForSelector('.survey-container', { timeout: 5000 });
    await page.locator('input[type="radio"]').first().focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    const bemBtnText = await page.locator('.aff-btn').textContent();
    ok('bem survey shows questionnaire button', bemBtnText.indexOf('问卷答题') >= 0, 'text=' + bemBtnText.trim());
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const bemPreview = await page.evaluate(() => ({
      count: document.querySelectorAll('.aff-preview-item').length,
      labels: Array.from(document.querySelectorAll('.aff-preview-label')).map(x => x.textContent),
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    ok('bem survey preview has 3 answers', bemPreview.count === 3, JSON.stringify(bemPreview));
    ok('bem survey uses title text', bemPreview.labels[0].indexOf('网购') >= 0 && bemPreview.labels[1].indexOf('品类') >= 0, JSON.stringify(bemPreview.labels));
    ok('bem survey shows AI answers', bemPreview.values.includes('3-5次') && bemPreview.values.includes('数码产品,服饰鞋包'), JSON.stringify(bemPreview.values));
    await page.click('#aff-confirm');
    await wait(400);
    const bemFilled = await page.evaluate(() => ({
      radio: document.querySelector('input[name="n1"]:checked') ? document.querySelector('input[name="n1"]:checked').value : '',
      checks: Array.from(document.querySelectorAll('input[name="cat"]:checked')).map(x => (x.labels && x.labels[0] ? x.labels[0].textContent.trim() : x.value)),
      text: document.querySelector('textarea[name="suggest"]').value,
    }));
    ok('bem survey answers filled', bemFilled.radio === '3-5' && bemFilled.checks.join(',') === '数码产品,服饰鞋包' && bemFilled.text.indexOf('物流') >= 0, JSON.stringify(bemFilled));

    await page.goto('http://127.0.0.1:' + port + '/fieldset-quiz');
    await page.waitForSelector('#quizForm', { timeout: 5000 });
    await page.locator('#quizForm').hover();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const quizPreview = await page.evaluate(() => ({
      count: document.querySelectorAll('.aff-preview-item').length,
      labels: Array.from(document.querySelectorAll('.aff-preview-label')).map(x => x.textContent),
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    ok('fieldset quiz preview has 3 answers', quizPreview.count === 3, JSON.stringify(quizPreview));
    ok('fieldset quiz uses legend text', quizPreview.labels[0].indexOf('2+2') >= 0 && quizPreview.labels[2].indexOf('学号') >= 0, JSON.stringify(quizPreview.labels));
    await page.click('#aff-confirm');
    await wait(400);
    const quizFilled = await page.evaluate(() => ({
      math: document.querySelector('input[name="math"]:checked') ? document.querySelector('input[name="math"]:checked').value : '',
      langs: Array.from(document.querySelectorAll('input[name="lang"]:checked')).map(x => (x.labels && x.labels[0] ? x.labels[0].textContent.trim() : x.value)),
      sid: document.querySelector('input[name="sid"]').value,
    }));
    ok('fieldset quiz answers filled', quizFilled.math === '4' && quizFilled.langs.join(',') === 'Python,JavaScript' && quizFilled.sid === '2026001', JSON.stringify(quizFilled));

    await page.goto('http://127.0.0.1:' + port + '/role-survey');
    await page.waitForSelector('#roleForm', { timeout: 5000 });
    await page.locator('input[type="radio"]').first().focus();
    await page.waitForSelector('.aff-btn.aff-visible', { timeout: 8000 });
    await page.click('.aff-btn');
    await page.waitForSelector('.aff-preview-overlay', { timeout: 10000 });
    await page.waitForSelector('.aff-preview-item', { timeout: 8000 });
    const rolePreview = await page.evaluate(() => ({
      count: document.querySelectorAll('.aff-preview-item').length,
      labels: Array.from(document.querySelectorAll('.aff-preview-label')).map(x => x.textContent),
      values: Array.from(document.querySelectorAll('.aff-preview-value')).map(x => x.textContent),
    }));
    ok('role survey preview has 3 answers', rolePreview.count === 3, JSON.stringify(rolePreview));
    ok('role survey uses heading text', rolePreview.labels[0].indexOf('是否满意') >= 0 && rolePreview.labels[1].indexOf('推荐给朋友') >= 0, JSON.stringify(rolePreview.labels));
    await page.click('#aff-confirm');
    await wait(400);
    const roleFilled = await page.evaluate(() => ({
      r1: document.querySelector('input[name="r1"]:checked') ? document.querySelector('input[name="r1"]:checked').value : '',
      r2: document.querySelector('input[name="r2"]:checked') ? document.querySelector('input[name="r2"]:checked').value : '',
      advice: document.querySelector('textarea[name="advice"]').value,
    }));
    ok('role survey answers filled', roleFilled.r1 === 'good' && roleFilled.r2 === 'yes' && roleFilled.advice.indexOf('整体') >= 0, JSON.stringify(roleFilled));

    // Pro with a license key but stale local boolean must bypass the 10-use quota.
    await page.goto("chrome-extension://" + extId + "/options/options.html");
    await page.waitForSelector("#apiProvider", { timeout: 8000 });
    await page.evaluate(async (mockEndpoint) => {
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true,
          previewMode: true,
          aiRecommend: true,
          learningMode: false,
          licenseActive: false,
          licenseKey: "TEST-PRO-KEY",
          apiProvider: "deepseek",
          apiEndpoint: mockEndpoint,
          apiModel: "deepseek-v4-flash",
          aiTotalUsage: 20,
        }, () => {
          chrome.storage.local.set({ apiKey: "sk-verify-mock" }, resolve);
        });
      });
    }, mockEndpoint);
    const sw = ctx.serviceWorkers()[0];
    await sw.evaluate(() => {
      const realFetch = globalThis.fetch.bind(globalThis);
      globalThis.fetch = async (url, opts) => {
        const u = String(url || "");
        if (u.indexOf("ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/api/ai/recommend") >= 0) {
          const body = JSON.parse((opts && opts.body) || "{}");
          if (!body.license_key) {
            return new Response(JSON.stringify({ ok: false, error: "quota_exhausted", usage: 10, remaining: 0 }), {
              status: 429, headers: { "Content-Type": "application/json" },
            });
          }
          return new Response(JSON.stringify({ ok: true, usage: 20, result: { "0": "13800138000", "1": "test note" } }), {
            status: 200, headers: { "Content-Type": "application/json" },
          });
        }
        if (u.indexOf("ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/api/ai/status") >= 0) {
          return new Response(JSON.stringify({ ok: true, pro: true, usage: 20 }), {
            status: 200, headers: { "Content-Type": "application/json" },
          });
        }
        return realFetch(url, opts);
      };
    });
    await page.goto("http://127.0.0.1:" + port + "/two");
    await page.waitForSelector("input#phone", { timeout: 5000 });
    await page.locator("input#phone").focus();
    await page.waitForSelector(".aff-btn.aff-visible", { timeout: 8000 });
    await page.click(".aff-btn");
    await page.waitForSelector(".aff-preview-overlay", { timeout: 15000 });
    await page.waitForSelector(".aff-preview-item", { timeout: 8000 });
    const proQuota = await page.evaluate(() => ({
      toast: Array.from(document.querySelectorAll(".aff-toast")).map(x => x.textContent).join("|"),
      values: Array.from(document.querySelectorAll(".aff-preview-value")).map(x => x.textContent),
    }));
    ok("server-confirmed pro bypasses 10-use quota", proQuota.toast.indexOf("已用完") < 0 && proQuota.values.length >= 1, JSON.stringify(proQuota));

    await page.goto("chrome-extension://" + extId + "/options/options.html");
    await page.waitForSelector("#apiProvider", { timeout: 8000 });
    await sw.evaluate(() => {
      const realFetch = globalThis.fetch.bind(globalThis);
      globalThis.fetch = async (url, opts) => {
        const u = String(url || "");
        if (u.indexOf("ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/api/ai/status") >= 0) {
          return new Response(JSON.stringify({ ok: true, pro: false, status: "revoked", error: "license_revoked", usage: 0, limit: 10, remaining: 10, next_check_seconds: 1800 }), {
            status: 200, headers: { "Content-Type": "application/json" },
          });
        }
        return realFetch(url, opts);
      };
    });
    await page.evaluate(async () => {
      await new Promise((resolve) => {
        chrome.storage.local.remove(["licenseStatusCache"], () => {
          chrome.storage.sync.set({
            licenseActive: true,
            licenseKey: "TEST-REVOKED-KEY",
            aiTotalUsage: 0,
          }, resolve);
        });
      });
    });
    await wait(300);
    const revokedStatus = await page.evaluate(async () => {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: "getStatus" }, (status) => {
          chrome.storage.sync.get(["licenseActive"], (sync) => {
            resolve({ status, sync });
          });
        });
      });
    });
    ok("revoked license status downgrades local pro", revokedStatus.status && revokedStatus.status.licenseActive === false && revokedStatus.status.licenseStatus === "revoked" && revokedStatus.sync.licenseActive === false, JSON.stringify(revokedStatus));

    await page.goto("chrome-extension://" + extId + "/options/options.html");
    await page.waitForSelector("#apiProvider", { timeout: 8000 });
    await page.evaluate(async (mockEndpoint) => {
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true,
          previewMode: true,
          aiRecommend: true,
          learningMode: false,
          licenseActive: true,
          licenseKey: "TEST-REVOKED-KEY",
          apiProvider: "deepseek",
          apiEndpoint: mockEndpoint,
          apiModel: "deepseek-v4-flash",
          aiTotalUsage: 0,
        }, () => {
          chrome.storage.local.set({ profile: { phone: "15087902089" }, apiKey: "sk-verify-mock" }, resolve);
        });
      });
    }, mockEndpoint);
    await sw.evaluate(() => {
      const realFetch = globalThis.fetch.bind(globalThis);
      globalThis.fetch = async (url, opts) => {
        const u = String(url || "");
        if (u.indexOf("ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/api/ai/recommend") >= 0) {
          return new Response(JSON.stringify({ ok: true, pro: false, usage: 1, remaining: 9, result: { "0": "13800138000" } }), {
            status: 200, headers: { "Content-Type": "application/json" },
          });
        }
        if (u.indexOf("ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/api/ai/status") >= 0) {
          return new Response(JSON.stringify({ ok: true, pro: false, status: "revoked", error: "license_revoked", usage: 0, limit: 10, remaining: 10, next_check_seconds: 1800 }), {
            status: 200, headers: { "Content-Type": "application/json" },
          });
        }
        return realFetch(url, opts);
      };
    });
    await page.goto("http://127.0.0.1:" + port + "/");
    await page.waitForSelector("input", { timeout: 5000 });
    await page.locator("input").first().focus();
    await page.waitForSelector(".aff-btn.aff-visible", { timeout: 8000 });
    await page.click(".aff-btn");
    await page.waitForSelector(".aff-preview-overlay", { timeout: 15000 });
    await page.waitForSelector(".aff-preview-item", { timeout: 8000 });
    const revokedFallback = await page.evaluate(() => ({
      toast: Array.from(document.querySelectorAll(".aff-toast")).map(x => x.textContent).join("|"),
      values: Array.from(document.querySelectorAll(".aff-preview-value")).map(x => x.textContent),
    }));
    ok("revoked license can still use free ai recommend quota", revokedFallback.toast.indexOf("Pro") < 0 && revokedFallback.values.join(",") === "13800138000", JSON.stringify(revokedFallback));
    await page.goto("chrome-extension://" + extId + "/popup/popup.html");
    await page.waitForSelector("#aiQuotaText", { timeout: 8000 });
    const freeUsageStatus = await page.evaluate(() => ({
      quotaText: document.querySelector("#aiQuotaText") ? document.querySelector("#aiQuotaText").textContent : "",
    }));
    ok("free ai recommend usage is visible in popup", freeUsageStatus.quotaText === "1 / 10", JSON.stringify(freeUsageStatus));

    await sw.evaluate(() => {
      const passThroughFetch = globalThis.fetch.bind(globalThis);
      globalThis.fetch = async (url, opts) => {
        const u = String(url || "");
        if (u.indexOf("ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/api/ai/status") >= 0) {
          return new Response(JSON.stringify({ ok: true, pro: true, status: "active", usage: 0, limit: 10, remaining: -1 }), {
            status: 200, headers: { "Content-Type": "application/json" },
          });
        }
        if (u.indexOf("ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/api/ai/direct-usage") >= 0) {
          return new Response(JSON.stringify({ ok: true, pro: true, status: "active", usage: 0, limit: 10, remaining: -1 }), {
            status: 200, headers: { "Content-Type": "application/json" },
          });
        }
        return passThroughFetch(url, opts);
      };
    });

    await page.evaluate(async (mockEndpoint) => {
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true,
          previewMode: true,
          inlineSuggest: true,
          aiRecommend: false,
          learningMode: false,
          licenseActive: true,
          licenseKey: "TEST-PRO-KEY",
          apiProvider: "custom",
          apiEndpoint: mockEndpoint,
          apiModel: "mock-model",
          aiTotalUsage: 0,
        }, () => {
          chrome.storage.local.set({ profile: { phone: "15087902089" }, apiKey: "sk-verify-mock" }, resolve);
        });
      });
    }, mockEndpoint);
    await page.goto("http://127.0.0.1:" + port + "/two");
    await page.waitForSelector("input#phone", { timeout: 5000 });
    await page.locator("input#phone").focus();
    await page.waitForSelector(".aff-inline-suggest-item", { timeout: 10000 });
    const inlineBeforePick = await page.evaluate(() => ({
      value: document.querySelector("input#phone").value,
      text: document.querySelector(".aff-inline-suggest-item") ? document.querySelector(".aff-inline-suggest-item").textContent : "",
    }));
    ok("inline ai suggest shows candidate without autofill", inlineBeforePick.value === "" && inlineBeforePick.text.indexOf("15087902089") >= 0, JSON.stringify(inlineBeforePick));
    await page.click(".aff-inline-suggest-item");
    await wait(250);
    const inlineAfterPick = await page.evaluate(() => ({
      value: document.querySelector("input#phone").value,
      hasDropdown: !!document.querySelector(".aff-inline-suggest"),
    }));
    ok("inline ai suggest fills only after user picks", inlineAfterPick.value === "15087902089" && !inlineAfterPick.hasDropdown, JSON.stringify(inlineAfterPick));

    await sw.evaluate(async () => {
      await new Promise((resolve) => chrome.storage.sync.set({ inlineSuggest: false }, resolve));
    });
    await page.goto("http://127.0.0.1:" + port + "/two");
    await page.waitForSelector("input#phone", { timeout: 5000 });
    await page.locator("input#phone").focus();
    await wait(1600);
    const inlineOff = await page.evaluate(() => !!document.querySelector(".aff-inline-suggest"));
    ok("inline ai suggest can be disabled", inlineOff === false, String(inlineOff));

    await sw.evaluate(async (mockEndpoint) => {
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true,
          inlineSuggest: true,
          licenseActive: false,
          licenseKey: "",
          apiProvider: "custom",
          apiEndpoint: mockEndpoint,
          apiModel: "mock-model",
        }, () => {
          chrome.storage.local.set({ profile: { phone: "15087902089" }, apiKey: "sk-verify-mock" }, resolve);
        });
      });
    }, mockEndpoint);
    await page.goto("http://127.0.0.1:" + port + "/two");
    await page.waitForSelector("input#phone", { timeout: 5000 });
    await page.locator("input#phone").focus();
    await wait(1600);
    const staleFreeInline = await page.evaluate(() => !!document.querySelector(".aff-inline-suggest"));
    ok("inline ai suggest does not trigger for stale free-user setting", staleFreeInline === false, String(staleFreeInline));

    await sw.evaluate(async () => {
      await new Promise((resolve) => chrome.storage.sync.set({ inlineSuggest: true, licenseActive: true }, resolve));
    });
    await page.goto("http://127.0.0.1:" + port + "/native-suggestions");
    await page.waitForSelector("#nativeSearch", { timeout: 5000 });
    await page.locator("#nativeSearch").focus();
    await wait(1600);
    const nativeSuggestState = await page.evaluate(() => ({
      hasPluginSuggest: !!document.querySelector(".aff-inline-suggest"),
      ownSuggestVisible: !!document.querySelector("#nativeList"),
    }));
    ok("inline ai suggest does not cover existing suggestions", nativeSuggestState.hasPluginSuggest === false && nativeSuggestState.ownSuggestVisible === true, JSON.stringify(nativeSuggestState));

    await sw.evaluate(async () => {
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true,
          inlineSuggest: true,
          licenseActive: true,
          licenseKey: "TEST-PRO-KEY",
          apiProvider: "deepseek",
          apiEndpoint: "",
          apiModel: "deepseek-v4-flash",
        }, () => {
          chrome.storage.local.set({ profile: {}, apiKey: "" }, resolve);
        });
      });
    });
    await page.goto("http://127.0.0.1:" + port + "/two");
    await page.waitForSelector("input#phone", { timeout: 5000 });
    await page.locator("input#phone").focus();
    await page.waitForSelector(".aff-inline-suggest-status", { timeout: 8000 });
    await wait(500);
    const inlineStatus = await page.evaluate(() => ({
      text: document.querySelector(".aff-inline-suggest-status") ? document.querySelector(".aff-inline-suggest-status").textContent : "",
      hasItem: !!document.querySelector(".aff-inline-suggest-item"),
    }));
    ok("inline ai suggest shows status when no result is available", inlineStatus.text.indexOf("还没有配置模型服务") >= 0 && inlineStatus.hasItem === false, JSON.stringify(inlineStatus));

    // ===== 本地模型接入 + 模型不可用时降级本地档案匹配 =====
    await page.goto("chrome-extension://" + extId + "/options/options.html");
    await page.waitForSelector("#apiProvider", { timeout: 8000 });
    await page.selectOption("#apiProvider", "ollama");
    await wait(300);
    const localPresetUi = await page.evaluate(() => ({
      provider: document.querySelector("#apiProvider").value,
      endpointVisible: document.querySelector("#customUrlField").style.display !== "none",
      endpoint: document.querySelector("#apiEndpoint").value,
      keyHintVisible: document.querySelector("#localKeyHint").style.display !== "none",
      keyValue: document.querySelector("#apiKey").value,
    }));
    ok("options exposes ollama local preset with editable endpoint and no key",
      localPresetUi.provider === "ollama" &&
        localPresetUi.endpointVisible &&
        localPresetUi.endpoint === "http://127.0.0.1:11434/v1/chat/completions" &&
        localPresetUi.keyHintVisible === true &&
        localPresetUi.keyValue === "",
      JSON.stringify(localPresetUi));

    const localMockEndpoint = "http://127.0.0.1:" + port + "/localmock/v1/chat/completions";
    // 本机可能真跑着 Ollama，先把已探测到的模型名清空，保证断言只看 mock 列表
    await page.evaluate(() => { document.querySelector("#apiModel").value = ""; });
    await page.fill("#apiEndpoint", localMockEndpoint);
    await page.dispatchEvent("#apiEndpoint", "change");
    await wait(1200);
    const autoModelDropdown = await page.evaluate(() => ({
      selectVisible: document.querySelector("#modelSelectRow").style.display !== "none",
      inputVisible: document.querySelector("#modelInputRow").style.display !== "none",
      selectOptions: Array.from(document.querySelectorAll("#apiModelSelect option")).map(o => o.value),
      selectValue: document.querySelector("#apiModelSelect").value,
      model: document.querySelector("#apiModel").value,
    }));
    ok("options auto-loads local model list into a dropdown",
      autoModelDropdown.selectVisible === true &&
        autoModelDropdown.inputVisible === false &&
        autoModelDropdown.selectOptions.indexOf("local-test-model") >= 0 &&
        autoModelDropdown.selectOptions.indexOf("local-test-model-2") >= 0 &&
        autoModelDropdown.model === autoModelDropdown.selectValue &&
        autoModelDropdown.model.length > 0,
      JSON.stringify(autoModelDropdown));

    await page.click("#modelManualBtn");
    const manualModelMode = await page.evaluate(() => ({
      selectVisible: document.querySelector("#modelSelectRow").style.display !== "none",
      inputVisible: document.querySelector("#modelInputRow").style.display !== "none",
    }));
    ok("options model dropdown can switch back to manual input",
      manualModelMode.inputVisible === true && manualModelMode.selectVisible === false,
      JSON.stringify(manualModelMode));

    await page.fill("#apiModel", "");
    await page.click("#detectModelsBtn");
    await wait(1200);
    const detectedLocalModels = await page.evaluate(() => ({
      model: document.querySelector("#apiModel").value,
      selectValue: document.querySelector("#apiModelSelect").value,
      options: Array.from(document.querySelectorAll("#apiModelSelect option")).map(o => o.value),
      message: document.querySelector("#detectResult").textContent,
    }));
    ok("options detects local model list and prefills model name",
      detectedLocalModels.model === "local-test-model" &&
        detectedLocalModels.selectValue === "local-test-model" &&
        detectedLocalModels.options.indexOf("local-test-model") >= 0 &&
        detectedLocalModels.options.indexOf("local-test-model-2") >= 0 &&
        detectedLocalModels.message.indexOf("读取到") >= 0,
      JSON.stringify(detectedLocalModels));

    await page.click("#saveBtn");
    await wait(400);
    const savedLocalConfig = await page.evaluate(async (expectedEndpoint) => new Promise((resolve) => {
      chrome.storage.sync.get(["apiProvider", "apiEndpoint", "apiModel"], (s) => {
        chrome.storage.local.get(["apiKey"], (l) => resolve({
          provider: s.apiProvider,
          endpoint: s.apiEndpoint,
          model: s.apiModel,
          key: l.apiKey,
          endpointOk: s.apiEndpoint === expectedEndpoint,
        }));
      });
    }), localMockEndpoint);
    ok("options saves local model config without api key",
      savedLocalConfig.provider === "ollama" && savedLocalConfig.endpointOk && savedLocalConfig.model === "local-test-model" && savedLocalConfig.key === "",
      JSON.stringify(savedLocalConfig));

    // 模型列表查询失败时必须静默：不报错、保住已填模型名、退回手动输入
    await page.fill("#apiEndpoint", "http://127.0.0.1:1/v1/chat/completions");
    await page.dispatchEvent("#apiEndpoint", "change");
    await wait(2500);
    const silentModelFailure = await page.evaluate(() => ({
      selectVisible: document.querySelector("#modelSelectRow").style.display !== "none",
      inputVisible: document.querySelector("#modelInputRow").style.display !== "none",
      message: document.querySelector("#detectResult").textContent.trim(),
      model: document.querySelector("#apiModel").value,
    }));
    ok("options silently falls back to manual model input when list query fails",
      silentModelFailure.inputVisible === true &&
        silentModelFailure.selectVisible === false &&
        silentModelFailure.message === "" &&
        silentModelFailure.model === "local-test-model",
      JSON.stringify(silentModelFailure));
    await page.fill("#apiEndpoint", localMockEndpoint);
    await page.dispatchEvent("#apiEndpoint", "change");
    await wait(600);

    const localFillProfile = { name: "张三", email: "zhangsan@example.com", address: "成都市武侯区天府大道1号" };

    const countersBeforeLocal = await sw.evaluate(() => ({
      recommend: globalThis.__affCloudRecommendCalls || 0,
      directUsage: globalThis.__affDirectUsageCalls || 0,
    }));
    await sw.evaluate(async (args) => {
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true, previewMode: true, aiRecommend: true, learningMode: false,
          licenseActive: false, licenseKey: "",
          apiProvider: "ollama", apiEndpoint: args.endpoint, apiModel: "local-test-model",
          aiTotalUsage: 5,
        }, () => {
          chrome.storage.local.set({ profile: args.profile, apiKey: "" }, resolve);
        });
      });
    }, { endpoint: localMockEndpoint, profile: localFillProfile });
    await page.goto("http://127.0.0.1:" + port + "/localpage");
    await page.waitForSelector("#lname", { timeout: 5000 });
    await page.locator("#lname").focus();
    await page.waitForSelector(".aff-btn.aff-visible", { timeout: 8000 });
    await page.click(".aff-btn");
    await page.waitForSelector(".aff-preview-overlay", { timeout: 15000 });
    const localModelPreview = await page.evaluate(() => ({
      notice: document.querySelector(".aff-preview-notice") ? document.querySelector(".aff-preview-notice").textContent : "",
      values: Array.from(document.querySelectorAll(".aff-preview-value")).map(v => v.textContent),
      count: document.querySelectorAll(".aff-preview-item").length,
    }));
    const countersAfterLocal = await sw.evaluate(() => ({
      recommend: globalThis.__affCloudRecommendCalls || 0,
      directUsage: globalThis.__affDirectUsageCalls || 0,
    }));
    ok("local model fills form without api key and bypasses cloud quota",
      localModelPreview.values.join("|").indexOf("local-model-name") >= 0 &&
        !localModelPreview.notice &&
        countersAfterLocal.recommend === countersBeforeLocal.recommend &&
        countersAfterLocal.directUsage === countersBeforeLocal.directUsage,
      JSON.stringify({ localModelPreview, countersBeforeLocal, countersAfterLocal }));
    await page.click("#aff-cancel");
    await wait(200);

    // 统一的 AI 配置判定：本地不需要 Key，云端仍然需要
    const aiStatusLocal = await sw.evaluate((endpoint) => new Promise((resolve) => {
      chrome.storage.sync.set({ apiProvider: "ollama", apiEndpoint: endpoint, apiModel: "local-test-model" }, () => {
        chrome.storage.local.set({ apiKey: "" }, () => resolve(resolveAiConfig()));
      });
    }), localMockEndpoint);
    ok("ai config status marks local model ready without api key",
      !!aiStatusLocal && aiStatusLocal.ready === true && aiStatusLocal.isLocal === true &&
        aiStatusLocal.hasKey === false && aiStatusLocal.reason === "" &&
        aiStatusLocal.apiKey === undefined,
      JSON.stringify(aiStatusLocal));

    const aiStatusCloudNoKey = await sw.evaluate(() => new Promise((resolve) => {
      chrome.storage.sync.set({
        apiProvider: "deepseek",
        apiEndpoint: "https://api.deepseek.com/v1/chat/completions",
        apiModel: "deepseek-v4-flash",
      }, () => {
        chrome.storage.local.set({ apiKey: "" }, () => resolve(resolveAiConfig()));
      });
    }));
    ok("ai config status still requires api key for cloud provider",
      !!aiStatusCloudNoKey && aiStatusCloudNoKey.ready === false &&
        aiStatusCloudNoKey.reason === "no_key" &&
        aiStatusCloudNoKey.reasonText.indexOf("API Key") >= 0,
      JSON.stringify(aiStatusCloudNoKey));

    const aiStatusNoModel = await sw.evaluate((endpoint) => new Promise((resolve) => {
      chrome.storage.sync.set({ apiProvider: "ollama", apiEndpoint: endpoint, apiModel: "" }, () => {
        chrome.storage.local.set({ apiKey: "" }, () => resolve(resolveAiConfig()));
      });
    }), localMockEndpoint);
    ok("ai config status asks for a local model when none is chosen",
      !!aiStatusNoModel && aiStatusNoModel.ready === false &&
        aiStatusNoModel.reason === "no_model" &&
        aiStatusNoModel.reasonText.indexOf("本地模型") >= 0,
      JSON.stringify(aiStatusNoModel));

    // popup 的状态文案也走同一个判定（本地模型无 Key 显示"本地模型"，云端缺 Key 显示"未配置"）
    await sw.evaluate((endpoint) => new Promise((resolve) => {
      chrome.storage.sync.set({ apiProvider: "ollama", apiEndpoint: endpoint, apiModel: "local-test-model" }, () => {
        chrome.storage.local.set({ apiKey: "" }, resolve);
      });
    }), localMockEndpoint);
    await page.goto("chrome-extension://" + extId + "/popup/popup.html");
    await page.waitForSelector("#apiStatus", { timeout: 5000 });
    await wait(600);
    const popupLocalStatus = await page.evaluate(() => ({
      text: document.querySelector("#apiStatus").textContent,
      muted: document.querySelector("#apiStatus").className,
    }));
    ok("popup shows local model status without api key",
      popupLocalStatus.text === "本地模型" && !/muted/.test(popupLocalStatus.muted),
      JSON.stringify(popupLocalStatus));

    await sw.evaluate(() => new Promise((resolve) => {
      chrome.storage.sync.set({
        apiProvider: "deepseek",
        apiEndpoint: "https://api.deepseek.com/v1/chat/completions",
        apiModel: "deepseek-v4-flash",
      }, () => {
        chrome.storage.local.set({ apiKey: "" }, resolve);
      });
    }));
    await page.goto("chrome-extension://" + extId + "/popup/popup.html");
    await page.waitForSelector("#apiStatus", { timeout: 5000 });
    await wait(600);
    const popupCloudStatus = await page.evaluate(() => ({
      text: document.querySelector("#apiStatus").textContent,
      muted: document.querySelector("#apiStatus").className,
    }));
    ok("popup shows unconfigured status when cloud provider has no key",
      popupCloudStatus.text === "未配置" && /muted/.test(popupCloudStatus.muted),
      JSON.stringify(popupCloudStatus));

    // 快捷键到底绑上没有：安装时 Chrome 只"尝试"绑定 suggested_key，撞车就留空。
    // 界面必须反映真实绑定，并且没绑上时明确提示去设置，而不是一直显示一个按了没反应的假快捷键
    const realShortcut = await sw.evaluate(async () => {
      const cmds = await chrome.commands.getAll();
      const fill = cmds.find(c => c.name === "ai-fill");
      const alt = cmds.find(c => c.name === "ai-fill-alt");
      return { fill: (fill && fill.shortcut) || "", alt: (alt && alt.shortcut) || "" };
    });
    const expectPrimary = realShortcut.fill || realShortcut.alt;
    await page.goto("chrome-extension://" + extId + "/popup/popup.html");
    await page.waitForSelector("#shortcutKeys", { timeout: 5000 });
    await wait(800);
    const shortcutUi = await page.evaluate(() => {
      const keysEl = document.querySelector("#shortcutKeys");
      const warnEl = document.querySelector("#shortcutWarn");
      return {
        keys: keysEl ? keysEl.textContent.replace(/\s+/g, "") : "",
        keysDisplay: keysEl ? keysEl.style.display : "flex",
        warnHidden: warnEl ? warnEl.hidden : true,
        warnText: document.querySelector("#shortcutWarnText") ? document.querySelector("#shortcutWarnText").textContent : "",
      };
    });
    ok("popup shows the real shortcut binding, or warns instead of faking one",
      expectPrimary
        ? shortcutUi.warnHidden && shortcutUi.keys === expectPrimary.replace(/\s+/g, "")
        : !shortcutUi.warnHidden && shortcutUi.keysDisplay === "none" && shortcutUi.warnText.indexOf("未设置") >= 0,
      JSON.stringify({ realShortcut, shortcutUi }));

    await page.goto("chrome-extension://" + extId + "/options/options.html");
    await page.waitForSelector("#shortcutValue", { timeout: 8000 });
    await wait(800);
    const shortcutOptionsUi = await page.evaluate(() => ({
      value: document.querySelector("#shortcutValue").textContent.trim(),
      help: document.querySelector("#shortcutHelp").textContent.trim(),
      hasButton: !!document.querySelector("#openShortcutsBtn"),
    }));
    ok("options page shows the shortcut state with a one-click 设置快捷键 entry",
      shortcutOptionsUi.hasButton &&
        (expectPrimary
          ? shortcutOptionsUi.value.indexOf(expectPrimary) >= 0
          : shortcutOptionsUi.value.indexOf("未设置") >= 0),
      JSON.stringify(shortcutOptionsUi));

    // 没绑上的分支：把状态写成"空绑定"，界面必须换成警告、并且不再显示假键位
    await page.evaluate(() => new Promise((resolve) => {
      chrome.storage.local.set({ shortcutState: { primary: "", missing: true, fillKey: "", altKey: "", at: Date.now() } }, resolve);
    }));
    await wait(400);
    const shortcutMissingOptions = await page.evaluate(() => ({
      value: document.querySelector("#shortcutValue").textContent.trim(),
      color: document.querySelector("#shortcutValue").style.color,
      help: document.querySelector("#shortcutHelp").textContent.trim(),
    }));
    ok("options page switches to an unset-shortcut warning when no key is bound",
      shortcutMissingOptions.value.indexOf("未设置") >= 0 && shortcutMissingOptions.help.indexOf("不会生效") >= 0,
      JSON.stringify(shortcutMissingOptions));

    await page.goto("chrome-extension://" + extId + "/popup/popup.html");
    await page.waitForSelector("#shortcutKeys", { timeout: 5000 });
    await wait(600);
    await page.evaluate(() => new Promise((resolve) => {
      chrome.storage.local.set({ shortcutState: { primary: "", missing: true, fillKey: "", altKey: "", at: Date.now() } }, resolve);
    }));
    await wait(400);
    const shortcutMissingPopup = await page.evaluate(() => {
      const keysEl = document.querySelector("#shortcutKeys");
      const warnEl = document.querySelector("#shortcutWarn");
      return {
        keys: keysEl ? keysEl.textContent.replace(/\s+/g, "") : "",
        keysDisplay: keysEl ? keysEl.style.display : "",
        warnHidden: warnEl ? warnEl.hidden : true,
        warnText: document.querySelector("#shortcutWarnText") ? document.querySelector("#shortcutWarnText").textContent : "",
        warnLink: !!document.querySelector("#shortcutWarnLink"),
      };
    });
    ok("popup hides the fake key and warns with a 立即设置 link when no shortcut is bound",
      shortcutMissingPopup.warnHidden === false && shortcutMissingPopup.keys === "" &&
        shortcutMissingPopup.keysDisplay === "none" && shortcutMissingPopup.warnLink === true &&
        shortcutMissingPopup.warnText.indexOf("未设置") >= 0,
      JSON.stringify(shortcutMissingPopup));
    await sw.evaluate(() => refreshShortcutState());

    // 本地服务没启动：连不上时用档案凑结果，不再报错
    await sw.evaluate(async (args) => {
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true, previewMode: true, aiRecommend: true, learningMode: false,
          licenseActive: false, licenseKey: "",
          apiProvider: "ollama", apiEndpoint: args.endpoint, apiModel: "local-test-model",
        }, () => {
          chrome.storage.local.set({ profile: args.profile, apiKey: "" }, resolve);
        });
      });
    }, { endpoint: "http://127.0.0.1:1/v1/chat/completions", profile: localFillProfile });
    await page.goto("http://127.0.0.1:" + port + "/localpage");
    await page.waitForSelector("#lname", { timeout: 5000 });
    await page.locator("#lname").focus();
    await page.waitForSelector(".aff-btn.aff-visible", { timeout: 8000 });
    await page.click(".aff-btn");
    await page.waitForSelector(".aff-preview-overlay, .aff-toast", { timeout: 20000 });
    const degradedPreview = await page.evaluate(() => ({
      notice: document.querySelector(".aff-preview-notice") ? document.querySelector(".aff-preview-notice").textContent : "",
      count: document.querySelectorAll(".aff-preview-item").length,
      values: Array.from(document.querySelectorAll(".aff-preview-value")).map(v => v.textContent),
      badges: Array.from(document.querySelectorAll(".aff-preview-item .aff-badge")).map(b => b.textContent),
      errorToast: !!document.querySelector(".aff-toast.aff-error"),
      loadingVisible: !!document.querySelector(".aff-fill-loading-overlay"),
    }));
    ok("unreachable local model degrades to local profile match",
      degradedPreview.notice.indexOf("本地档案匹配") >= 0 &&
        degradedPreview.count >= 3 &&
        degradedPreview.values.join("|").indexOf("张三") >= 0 &&
        degradedPreview.badges.indexOf("档案") >= 0 &&
        degradedPreview.errorToast === false &&
        degradedPreview.loadingVisible === false,
      JSON.stringify(degradedPreview));
    await page.click("#aff-cancel");
    await wait(200);

    // storage.sync 受 MAX_WRITE_OPERATIONS_PER_MINUTE 限流：撞上就等一分钟再写，别让用例被限流带崩
    const syncStorage = async (syncObj, localObj) => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const err = await sw.evaluate(async (args) => new Promise((resolve) => {
          chrome.storage.sync.set(args.sync, () => {
            if (chrome.runtime.lastError) { resolve(chrome.runtime.lastError.message); return; }
            chrome.storage.local.set(args.local || {}, () => resolve(chrome.runtime.lastError ? chrome.runtime.lastError.message : ""));
          });
        }), { sync: syncObj, local: localObj || {} });
        if (!err) return;
        if (!/MAX_WRITE_OPERATIONS|QUOTA_BYTES/.test(err)) throw new Error(err);
        console.log("storage.sync throttled, waiting 60s: " + err);
        await wait(60000);
      }
      throw new Error("storage.sync still throttled");
    };

    // 一个字段有多条候选值：预览里给下拉让用户挑；没开预览就默认填第一条
    await syncStorage({
      enabled: true, previewMode: true, aiRecommend: true, learningMode: false,
      licenseActive: false, licenseKey: "",
      apiProvider: "ollama", apiEndpoint: "http://127.0.0.1:" + port + "/localmockmulti/v1/chat/completions", apiModel: "local-test-model",
    }, { profile: {}, apiKey: "" });
    await page.goto("http://127.0.0.1:" + port + "/localpage");
    await page.waitForSelector("#lname", { timeout: 5000 });
    await page.locator("#lname").focus();
    await page.waitForSelector(".aff-btn.aff-visible", { timeout: 8000 });
    await page.click(".aff-btn");
    await page.waitForSelector(".aff-preview-overlay", { timeout: 20000 });
    const candidatePreview = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll(".aff-preview-item"));
      const emailRow = rows.find((r) => ((r.querySelector(".aff-preview-label") || {}).textContent || "") === "Email address");
      const nameRow = rows.find((r) => ((r.querySelector(".aff-preview-label") || {}).textContent || "") === "姓名");
      const sel = emailRow ? emailRow.querySelector(".aff-preview-select") : null;
      return {
        options: sel ? Array.from(sel.options).map((o) => o.value) : [],
        selected: sel ? sel.value : "",
        emailHasPlainValue: !!(emailRow && emailRow.querySelector(".aff-preview-value")),
        nameHasSelect: !!(nameRow && nameRow.querySelector(".aff-preview-select")),
      };
    });
    ok("multi-candidate field renders a select listing all candidates and defaults to the first",
      candidatePreview.options.length === 2 &&
        candidatePreview.options[0] === "multi-one@example.com" &&
        candidatePreview.selected === "multi-one@example.com" &&
        candidatePreview.emailHasPlainValue === false &&
        candidatePreview.nameHasSelect === false,
      JSON.stringify(candidatePreview));
    await page.selectOption(".aff-preview-select", "multi-two@example.com");
    await page.click("#aff-confirm");
    await wait(400);
    const pickedCandidateValue = await page.$eval("#lemail", (el) => el.value);
    ok("confirm fills the candidate the user picked in the dropdown",
      pickedCandidateValue === "multi-two@example.com",
      pickedCandidateValue);

    await syncStorage({ previewMode: false });
    await page.goto("http://127.0.0.1:" + port + "/localpage");
    await page.waitForSelector("#lname", { timeout: 5000 });
    await page.locator("#lname").focus();
    await page.waitForSelector(".aff-btn.aff-visible", { timeout: 8000 });
    await page.click(".aff-btn");
    await page.waitForSelector(".aff-toast", { timeout: 20000 });
    await wait(400);
    const defaultCandidateValue = await page.$eval("#lemail", (el) => el.value);
    ok("preview disabled fills the first candidate without asking",
      defaultCandidateValue === "multi-one@example.com",
      defaultCandidateValue);

    // 自定义字段名带序号（email1 / email2 / 邮箱3）：必须认出是“同一类邮箱”并给下拉
    await syncStorage({
      enabled: true, previewMode: true, aiRecommend: true, learningMode: false,
      licenseActive: false, licenseKey: "",
      apiProvider: "ollama", apiEndpoint: "http://127.0.0.1:1/v1/chat/completions", apiModel: "local-test-model",
    }, {
      profile: {
        name: "张三",
        email1: "one@example.com",
        email2: "two@example.com",
        "邮箱3": "three@example.com",
        address: "成都市武侯区天府大道1号",
      },
      apiKey: "",
    });
    await page.goto("http://127.0.0.1:" + port + "/localpage");
    await page.waitForSelector("#lname", { timeout: 5000 });
    await page.locator("#lname").focus();
    await page.waitForSelector(".aff-btn.aff-visible", { timeout: 8000 });
    await page.click(".aff-btn");
    await page.waitForSelector(".aff-preview-overlay", { timeout: 20000 });
    const numberedKeyCandidates = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll(".aff-preview-item"));
      const emailRow = rows.find((r) => ((r.querySelector(".aff-preview-label") || {}).textContent || "") === "Email address");
      const sel = emailRow ? emailRow.querySelector(".aff-preview-select") : null;
      return {
        options: sel ? Array.from(sel.options).map((o) => o.value) : [],
        notice: document.querySelector(".aff-preview-notice") ? document.querySelector(".aff-preview-notice").textContent : "",
      };
    });
    ok("numbered custom profile keys (email1/email2/邮箱3) become one email candidate group",
      numberedKeyCandidates.options.length === 3 &&
        numberedKeyCandidates.options.indexOf("one@example.com") >= 0 &&
        numberedKeyCandidates.options.indexOf("two@example.com") >= 0 &&
        numberedKeyCandidates.options.indexOf("three@example.com") >= 0 &&
        numberedKeyCandidates.options.indexOf("成都市武侯区天府大道1号") === -1,
      JSON.stringify(numberedKeyCandidates));
    await page.click("#aff-cancel");
    await wait(200);

    // 地址写成 Ollama 原生 /api/chat：必须被改写成 OpenAI 兼容路径，否则只会拿到 NDJSON 流
    await syncStorage({
      enabled: true, previewMode: true, aiRecommend: false, learningMode: false,
      licenseActive: false, licenseKey: "",
      apiProvider: "ollama", apiEndpoint: "http://127.0.0.1:" + port + "/localmock/api/chat", apiModel: "local-test-model",
    }, { profile: localFillProfile, apiKey: "" });
    await page.goto("http://127.0.0.1:" + port + "/localpage");
    await page.waitForSelector("#lname", { timeout: 5000 });
    await page.locator("#lname").focus();
    await page.waitForSelector(".aff-btn.aff-visible", { timeout: 8000 });
    await page.click(".aff-btn");
    await page.waitForSelector(".aff-preview-overlay", { timeout: 20000 });
    const nativePathPreview = await page.evaluate(() => ({
      notice: document.querySelector(".aff-preview-notice") ? document.querySelector(".aff-preview-notice").textContent : "",
      values: Array.from(document.querySelectorAll(".aff-preview-value")).map(v => v.textContent),
      badges: Array.from(document.querySelectorAll(".aff-preview-item .aff-badge")).map(b => b.textContent),
    }));
    ok("ollama native /api/chat endpoint is normalized and still returns model results",
      !nativePathPreview.notice &&
        nativePathPreview.values.join("|").indexOf("local-model-name") >= 0 &&
        nativePathPreview.badges.every(b => b !== "档案"),
      JSON.stringify(nativePathPreview));
    await page.click("#aff-cancel");
    await wait(200);

    await sw.evaluate(async (args) => {
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true, previewMode: true, aiRecommend: true, learningMode: false,
          licenseActive: false, licenseKey: "",
          apiProvider: "deepseek", apiEndpoint: "https://api.deepseek.com/chat/completions", apiModel: "deepseek-v4-flash",
        }, () => {
          chrome.storage.local.set({ profile: args.profile, apiKey: "" }, resolve);
        });
      });
    }, { profile: localFillProfile });
    await page.goto("http://127.0.0.1:" + port + "/localpage");
    await page.waitForSelector("#lname", { timeout: 5000 });
    await page.locator("#lname").focus();
    await page.waitForSelector(".aff-btn.aff-visible", { timeout: 8000 });
    await page.click(".aff-btn");
    await page.waitForSelector(".aff-preview-overlay", { timeout: 10000 });
    const missingKeyPreview = await page.evaluate(() => ({
      notice: document.querySelector(".aff-preview-notice") ? document.querySelector(".aff-preview-notice").textContent : "",
      count: document.querySelectorAll(".aff-preview-item").length,
      values: Array.from(document.querySelectorAll(".aff-preview-value")).map(v => v.textContent),
      errorToast: !!document.querySelector(".aff-toast.aff-error"),
    }));
    ok("missing api key degrades to local profile match instead of error",
      missingKeyPreview.notice.indexOf("还没有填写 API Key") >= 0 &&
        missingKeyPreview.notice.indexOf("本地档案匹配") >= 0 &&
        missingKeyPreview.count >= 3 &&
        missingKeyPreview.errorToast === false,
      JSON.stringify(missingKeyPreview));
    await page.click("#aff-cancel");
    await wait(200);

    // Free user at the quota limit: cloud recommend is still blocked, but the fill degrades to profile match.
    await page.goto("chrome-extension://" + extId + "/options/options.html");
    await page.waitForSelector("#apiProvider", { timeout: 8000 });
    await sw.evaluate(() => {
      const realFetch = globalThis.fetch.bind(globalThis);
      globalThis.__affQuotaRecommendCalls = 0;
      globalThis.fetch = async (url, opts) => {
        const u = String(url || "");
        if (u.indexOf("ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/api/ai/recommend") >= 0) {
          globalThis.__affQuotaRecommendCalls = (globalThis.__affQuotaRecommendCalls || 0) + 1;
          return new Response(JSON.stringify({ ok: false, error: "quota_exhausted", usage: 10, remaining: 0 }), {
            status: 429, headers: { "Content-Type": "application/json" },
          });
        }
        if (u.indexOf("ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/api/ai/status") >= 0) {
          return new Response(JSON.stringify({ ok: true, pro: false, status: "missing_license", usage: 10, limit: 10, remaining: 0 }), {
            status: 200, headers: { "Content-Type": "application/json" },
          });
        }
        return realFetch(url, opts);
      };
    });
    await page.evaluate(async () => {
      await new Promise((resolve) => {
        chrome.storage.sync.set({
          enabled: true,
          previewMode: true,
          inlineSuggest: false,
          aiRecommend: true,
          learningMode: false,
          licenseActive: false,
          licenseKey: "",
          apiProvider: "deepseek",
          // 故意指向没人监听的本地端口：额度用完后的降级探测会立刻失败并转本地档案匹配
          apiEndpoint: "http://127.0.0.1:1/v1/chat/completions",
          apiModel: "deepseek-v4-flash",
          aiTotalUsage: 20,
        }, () => {
          chrome.storage.local.set({ profile: { phone: "13800138000" }, apiKey: "sk-verify-mock" }, resolve);
        });
      });
    });
    await page.goto("http://127.0.0.1:" + port + "/two");
    await page.waitForSelector("input#phone", { timeout: 5000 });
    await page.locator("input#phone").focus();
    await page.waitForSelector(".aff-btn.aff-visible", { timeout: 8000 });
    await page.click(".aff-btn");
    await page.waitForSelector(".aff-preview-overlay, .aff-toast", { timeout: 15000 });
    await wait(600);
    const freeQuota = await page.evaluate(() => ({
      toast: Array.from(document.querySelectorAll(".aff-toast")).map(x => x.textContent).join("|"),
      hasOverlay: !!document.querySelector(".aff-preview-overlay"),
      notice: document.querySelector(".aff-preview-notice") ? document.querySelector(".aff-preview-notice").textContent : "",
      values: Array.from(document.querySelectorAll(".aff-preview-value")).map(v => v.textContent),
      errorToast: !!document.querySelector(".aff-toast.aff-error"),
    }));
    const quotaRecommendCalls = await sw.evaluate(() => globalThis.__affQuotaRecommendCalls || 0);
    ok("free quota blocks cloud recommend and degrades to local profile",
      quotaRecommendCalls >= 1 &&
        freeQuota.toast.indexOf("已用完") >= 0 &&
        freeQuota.notice.indexOf("本地档案匹配") >= 0 &&
        freeQuota.values.join("|").indexOf("13800138000") >= 0 &&
        freeQuota.errorToast === false,
      JSON.stringify({ freeQuota, quotaRecommendCalls }));
    // 旧版扩展（静态规则集未加载）必须能被界面识别出来，提示用户重新加载
    {
      const swNotice = ctx.serviceWorkers()[0];
      await swNotice.evaluate(async () => {
        try { await chrome.declarativeNetRequest.updateEnabledRulesets({ disableRulesetIds: ["local_ai_origin"] }); } catch (e) {}
        try { await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [9001] }); } catch (e) {}
      });
      await page.goto("chrome-extension://" + extId + "/options/options.html");
      await page.waitForSelector("#apiProvider", { timeout: 8000 });
      // 在界面上切到本地服务商，避免批量 E2E 把 storage.sync 的写配额打满
      await page.selectOption("#apiProvider", "ollama");
      await page.waitForTimeout(2500);
      const notice = await page.evaluate(() => ({
        hidden: document.getElementById("localOriginNotice").hidden,
        text: document.getElementById("localOriginNoticeText").textContent.trim(),
        provider: document.getElementById("apiProvider").value,
        endpoint: document.getElementById("apiEndpoint").value,
      }));
      ok("options page tells user to reload the extension when the origin ruleset is missing",
        notice.hidden === false && notice.text.indexOf("重新加载") >= 0 && notice.text.indexOf("chrome://extensions") >= 0,
        JSON.stringify(notice));
      await swNotice.evaluate(async () => {
        try { await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: ["local_ai_origin"] }); } catch (e) {}
      });
    }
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
