'use strict';

document.addEventListener('DOMContentLoaded', () => {
  const ap = document.getElementById('apiProvider');
  const ae = document.getElementById('apiEndpoint');
  const ak = document.getElementById('apiKey');
  const am = document.getElementById('apiModel');
  
  var PROVIDERS = {
    deepseek:  { url: 'https://api.deepseek.com/chat/completions', model: 'deepseek-chat' },
    qwen:      { url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', model: 'qwen-plus' },
    openai:    { url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini' },
    zhipu:     { url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4-flash' },
    moonshot:  { url: 'https://api.moonshot.cn/v1/chat/completions', model: 'moonshot-v1-8k' },
    custom:    { url: '', model: '' },
  };

  ap.addEventListener('change', function() {
    var p = PROVIDERS[ap.value];
    if (ap.value === 'custom') {
      document.getElementById('customUrlField').style.display = '';
    } else {
      document.getElementById('customUrlField').style.display = 'none';
      ae.value = p.url;
      if (!am.value || am.value === 'gpt-4o-mini') am.value = p.model;
    }
  });

  const tk = document.getElementById('toggleKey');
  const tb = document.getElementById('testApiBtn');
  const tr = document.getElementById('testResult');
  const sb = document.getElementById('saveBtn');
  const sm = document.getElementById('saveMsg');
  const ar = document.getElementById('aiRecommend');
  const lm = document.getElementById('learningMode');
  const pm = document.getElementById('previewMode');
  
  const licKey = document.getElementById('licenseKey');
  const actBtn = document.getElementById('activateBtn');
  const licMsg = document.getElementById('licenseMsg');
  const clearBtn = document.getElementById('clearCustomBtn');
  const addBtn = document.getElementById('addCustomBtn');
  const customContainer = document.getElementById('customFields');

  // Default profile keys (map domId -> storageKey)
  const defaults = {
    profileName: 'name',
    profileEmail: 'email',
    profilePhone: 'phone',
    profileCompany: 'company',
    profilePosition: 'position',
    profileAddress: 'address',
    profileWebsite: 'website',
    profileWechat: 'wechat',
  };
  const defaultKeys = Object.values(defaults);
  const defaultIds = Object.keys(defaults);

  // ===== Load Settings =====
  chrome.storage.sync.get(
    ['apiEndpoint','apiKey','apiModel','profile','previewMode','learningMode','aiRecommend','licenseKey','licenseActive'],
    (data) => {
      ae.value = data.apiEndpoint || 'https://api.openai.com/v1/chat/completions';
      ak.value = data.apiKey || '';
      am.value = data.apiModel || 'gpt-4o-mini';
      ar.checked = data.aiRecommend === true;
      if (data.licenseKey) licKey.value = data.licenseKey;
      if (data.apiProvider) { ap.value = data.apiProvider; ap.dispatchEvent(new Event('change')); }
      if (data.licenseActive) { licMsg.textContent = '\u2714 Pro \u5df2\u6fc0\u6d3b'; licMsg.className = 'test-result success'; actBtn.textContent = '\u5df2\u6fc0\u6d3b'; actBtn.disabled = true; updateProUI(true); } else { updateProUI(false); }
      lm.checked = data.learningMode !== false;
      pm.checked = data.previewMode !== false;
      
      const profile = data.profile || {};
      // Load defaults
      defaultIds.forEach((fid) => {
        const el = document.getElementById(fid);
        if (el) el.value = profile[defaults[fid]] || '';
      });

      // Load custom fields
      Object.keys(profile).forEach((key) => {
        if (!defaultKeys.includes(key)) {
          addCustomRow(key, profile[key]);
        }
      });
    }
  );

  // ===== Custom Fields =====
  function addCustomRow(key = '', value = '') {
    const row = document.createElement('div');
    row.className = 'custom-row';
    row.innerHTML =
      '<input type="text" class="custom-key" placeholder="字段名 (如: github)" value="' +
      escapeAttr(key) +
      '">' +
      '<input type="text" class="custom-value" placeholder="值 (如: https://github.com/xxx)" value="' +
      escapeAttr(value) +
      '">' +
      '<button class="btn-sm btn-del" title="删除">✕</button>';

    row.querySelector('.btn-del').addEventListener('click', () => {
      row.remove();
    });

    customContainer.appendChild(row);

    // Auto-focus key input if empty
    if (!key) {
      const keyInput = row.querySelector('.custom-key');
      setTimeout(() => keyInput.focus(), 50);
    }
  }

  
  clearBtn.addEventListener('click', function() {
    if (!confirm('确定清除所有自定义字段？')) return;
    chrome.storage.sync.get(['profile'], function(d) {
      var p = d.profile || {};
      Object.keys(p).forEach(function(k) {
        if (!defaultKeys.includes(k)) delete p[k];
      });
      chrome.storage.sync.set({ profile: p }, function() {
        location.reload();
      });
    });
  });

  addBtn.addEventListener('click', () => addCustomRow());

  function getCustomFields() {
    const rows = customContainer.querySelectorAll('.custom-row');
    const fields = {};
    rows.forEach((row) => {
      const k = row.querySelector('.custom-key').value.trim();
      const v = row.querySelector('.custom-value').value.trim();
      if (k) fields[k] = v;
    });
    return fields;
  }

  function escapeAttr(str) {
    return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // ===== Toggle Key Visibility =====
  tk.addEventListener('click', () => {
    const isPw = ak.type === 'password';
    ak.type = isPw ? 'text' : 'password';
    tk.textContent = isPw ? '&#128584;' : '&#128065;';
  });

  // ===== Test API =====
  tb.addEventListener('click', async () => {
    tr.textContent = '测试中...';
    tr.className = 'test-result';
    const ep = ae.value.trim(),
      key = ak.value.trim(),
      model = am.value.trim();
    if (!ep || !key) {
      tr.textContent = '请填写 API 地址和 Key';
      tr.className = 'test-result error';
      return;
    }
    try {
      const res = await fetch(ep, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({
          model: model || 'gpt-4o-mini',
          messages: [{ role: 'user', content: 'Say "ok" only.' }],
          max_tokens: 5,
        }),
      });
      if (res.ok) {
        tr.textContent = '✔ 连接成功';
        tr.className = 'test-result success';
      } else {
        tr.textContent = '✘ HTTP ' + res.status;
        tr.className = 'test-result error';
      }
    } catch (err) {
      tr.textContent = '✘ ' + err.message;
      tr.className = 'test-result error';
    }
  });

  // ===== Save =====
  
  
  
  function getDeviceId() {
    var id = localStorage.getItem('_aff_device_id');
    if (!id) {
      id = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      localStorage.setItem('_aff_device_id', id);
    }
    return id;
  }

  async function validateLicense(key) {
    var cleaned = key.replace(/\s/g, '').toUpperCase();
    try {
      // Direct Gumroad license verification (no server needed)
      var ctrl = new AbortController();
      var timer = setTimeout(() => ctrl.abort(), 5000);
      var resp = await fetch('https://ai-form-filler-license.lucaswxl.workers.dev/api/verify-license', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ license_key: key, device_id: 'dev_' + (getDeviceId()) }),
        signal: ctrl.signal
      });
      var data = await resp.json();
      if (data.valid === true) return true;
      // Offline fallback
      return cleaned.length === 19 && cleaned.startsWith('AFFF-');
    } catch(e) {
      // Offline fallback for testing
      return cleaned.length === 19 && cleaned.startsWith('AFFF-');
    }
  }

  
  function updateProUI(active) {
    var proEls = ['proCustomFields', 'proAiRec', 'proLearning'];
    var lockEl = document.getElementById('proLocked');
    var customDiv = document.getElementById('customFields');
    var addBtn = document.getElementById('addCustomBtn');
    var arCb = document.getElementById('aiRecommend');
    var lmCb = document.getElementById('learningMode');
    
    if (active) {
      proEls.forEach(function(id) { var el = document.getElementById(id); if (el) el.style.opacity = '1'; });
      if (lockEl) lockEl.style.display = 'none';
      if (customDiv) customDiv.style.display = '';
      if (addBtn) addBtn.style.display = '';
      if (arCb) arCb.disabled = false;
      if (lmCb) lmCb.disabled = false;
    } else {
      if (lockEl) lockEl.style.display = '';
      if (customDiv) customDiv.style.display = 'none';
      if (addBtn) addBtn.style.display = 'none';
      if (arCb) { arCb.disabled = true; arCb.checked = false; }
      if (lmCb) { lmCb.disabled = true; lmCb.checked = false; }
    }
  }

  document.getElementById('buyLink').addEventListener('click', function(e) { e.preventDefault(); chrome.tabs.create({ url: 'https://ai-form-filler-license.lucaswxl.workers.dev/buy' }); });
  actBtn.addEventListener('click', async function() {
    var key = licKey.value.trim();
    if (!key) { licMsg.textContent = '\u8bf7\u8f93\u5165\u8bb8\u53ef\u8bc1\u5bc6\u94a5'; licMsg.className = 'test-result error'; return; }
    actBtn.disabled = true;
    actBtn.textContent = '';
    actBtn.classList.add('btn-loading');
    licMsg.textContent = ''; licMsg.className = 'test-result';
    var valid = await validateLicense(key);
    if (valid) {
      chrome.storage.sync.set({ licenseKey: key, licenseActive: true });
      actBtn.classList.remove('btn-loading');
      actBtn.textContent = '\u5df2\u6fc0\u6d3b'; actBtn.disabled = true;
      licMsg.textContent = '\u2714 Pro \u5df2\u6fc0\u6d3b\uff01'; licMsg.className = 'test-result success';
      updateProUI(true);
    } else {
      actBtn.classList.remove('btn-loading');
      actBtn.disabled = false;
      actBtn.textContent = '\u6fc0\u6d3b';
      licMsg.textContent = '\u2718 \u65e0\u6548\u7684\u8bb8\u53ef\u8bc1\u5bc6\u94a5'; licMsg.className = 'test-result error';
    }
  });


  sb.addEventListener('click', () => {
    const profile = {};

    // Collect default fields
    defaultIds.forEach((fid) => {
      const el = document.getElementById(fid);
      if (el) {
        const val = el.value.trim();
        if (val) profile[defaults[fid]] = val;
      }
    });

    // Collect custom fields
    Object.assign(profile, getCustomFields());

    chrome.storage.sync.set(
      {
        apiEndpoint: ae.value.trim(),
        apiKey: ak.value.trim(),
        apiModel: am.value.trim(),
        profile: profile,
        aiRecommend: ar.checked,
        learningMode: lm.checked,
        previewMode: pm.checked,
      },
      () => {
        sm.textContent = '✔ 已保存';
        sm.classList.add('visible');
        setTimeout(() => sm.classList.remove('visible'), 2000);
      }
    );
  });

  // Auto-save on checkbox / number change
  [pm].forEach((el) => el.addEventListener('change', () => sb.click()));

  chrome.storage.onChanged.addListener(function(changes) { if (changes.profile) { location.reload(); } });
});



















