'use strict';

document.addEventListener('DOMContentLoaded', () => {
  const ap = document.getElementById('apiProvider');
  const ae = document.getElementById('apiEndpoint');
  const ak = document.getElementById('apiKey');
  const am = document.getElementById('apiModel');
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
  const FREE_CUSTOM_FIELD_LIMIT = 5;
  let isPro = false;

  const PROVIDERS = {
    deepseek: { url: 'https://api.deepseek.com/chat/completions', model: 'deepseek-v4-flash' },
    qwen:     { url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', model: 'qwen-plus' },
    openai:   { url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini' },
    zhipu:    { url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4-flash' },
    moonshot: { url: 'https://api.moonshot.cn/v1/chat/completions', model: 'moonshot-v1-8k' },
    custom:   { url: '', model: '' },
  };

  ap.addEventListener('change', () => {
    const p = PROVIDERS[ap.value];
    document.getElementById('customUrlField').style.display = ap.value === 'custom' ? '' : 'none';
    if (ap.value !== 'custom') {
      ae.value = p.url;
      am.value = p.model;
    }
  });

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

  chrome.storage.sync.get([
    'apiEndpoint', 'apiKey', 'apiModel', 'apiProvider',
    'previewMode', 'learningMode', 'aiRecommend', 'licenseKey', 'licenseActive'
  ], (data) => {
    const defaultProvider = Object.keys(PROVIDERS)[0];
    const savedProvider = data.apiProvider || defaultProvider;
    ap.value = savedProvider;
    if (data.apiProvider) {
      ae.value = data.apiEndpoint || PROVIDERS[savedProvider].url;
      am.value = data.apiModel || PROVIDERS[savedProvider].model;
    } else {
      ae.value = PROVIDERS[savedProvider].url;
      am.value = PROVIDERS[savedProvider].model;
    }
    ak.value = data.apiKey || '';
    ar.checked = data.aiRecommend === true;
    if (data.licenseKey) licKey.value = data.licenseKey;
    if (data.licenseActive) {
      licMsg.textContent = '✔ Pro 已激活';
      licMsg.className = 'test-result success';
      actBtn.textContent = '已激活';
      actBtn.disabled = true;
      updateProUI(true);
    } else {
      updateProUI(false);
    }
    lm.checked = data.learningMode !== false;
    pm.checked = data.previewMode !== false;

    chrome.storage.local.get(['profile'], (lp) => {
      const profile = lp.profile || {};
      defaultIds.forEach((fid) => {
        const el = document.getElementById(fid);
        if (el) el.value = profile[defaults[fid]] || '';
      });
      var customKeys = Object.keys(profile).filter(function(k) { return !defaultKeys.includes(k); });
      if (!isPro && customKeys.length > FREE_CUSTOM_FIELD_LIMIT) customKeys = customKeys.slice(0, FREE_CUSTOM_FIELD_LIMIT);
      customKeys.forEach(function(key) { addCustomRow(key, profile[key]); });
      updateCustomQuotaUI();
    });
  });

  function addCustomRow(key = '', value = '') {
    if (Array.isArray(value)) value = value.join(', ');
    if (typeof value !== 'string') value = String(value == null ? '' : value);
    const row = document.createElement('div');
    row.className = 'custom-row';
    row.innerHTML =
      '<input type="text" class="custom-key" placeholder="字段名" value="' + escapeAttr(key) + '">' +
      '<input type="text" class="custom-value" placeholder="值" value="' + escapeAttr(value) + '">' +
      '<button class="btn-sm btn-del" title="删除">✕</button>';
    row.querySelector('.btn-del').addEventListener('click', () => {
      row.remove();
      updateCustomQuotaUI();
    });
    customContainer.appendChild(row);
    updateCustomQuotaUI();
  }

  function updateCustomQuotaUI() {
    const count = customContainer.querySelectorAll('.custom-row').length;
    const quotaEl = document.getElementById('customQuotaText');
    if (isPro) {
      if (quotaEl) quotaEl.textContent = count + ' 个（Pro 无限）';
      addBtn.disabled = false;
    } else {
      if (quotaEl) quotaEl.textContent = count + ' / ' + FREE_CUSTOM_FIELD_LIMIT + '（免费版）';
      addBtn.disabled = count >= FREE_CUSTOM_FIELD_LIMIT;
    }
  }

  addBtn.addEventListener('click', () => {
    if (!isPro && customContainer.querySelectorAll('.custom-row').length >= FREE_CUSTOM_FIELD_LIMIT) {
      const msg = document.getElementById('customQuotaText');
      if (msg) msg.textContent = '免费版最多 ' + FREE_CUSTOM_FIELD_LIMIT + ' 个自定义字段，升级 Pro 解锁无限';
      return;
    }
    addCustomRow();
  });
  clearBtn.addEventListener('click', () => {
    if (!confirm('确定清除所有自定义字段？')) return;
    chrome.storage.local.get(['profile'], (d) => {
      const p = d.profile || {};
      Object.keys(p).forEach((k) => { if (!defaultKeys.includes(k)) delete p[k]; });
      chrome.storage.local.set({ profile: p }, () => location.reload());
    });
  });

  function getCustomFields() {
    const fields = {};
    customContainer.querySelectorAll('.custom-row').forEach((row) => {
      const k = row.querySelector('.custom-key').value.trim();
      const v = row.querySelector('.custom-value').value.trim();
      if (k) fields[k] = v;
    });
    return fields;
  }

  function escapeAttr(str) {
    return String(str).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  tk.addEventListener('click', () => {
    const isPw = ak.type === 'password';
    ak.type = isPw ? 'text' : 'password';
    tk.textContent = isPw ? '\u{1F648}' : '\u{1F441}';
  });

  tb.addEventListener('click', async () => {
    tr.textContent = '测试中...';
    tr.className = 'test-result';
    const ep = ae.value.trim(), key = ak.value.trim(), model = am.value.trim();
    if (!ep || !key) { tr.textContent = '请填写 API 地址和 Key'; tr.className = 'test-result error'; return; }
    try {
      const res = await fetch(ep, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({ model: model || 'gpt-4o-mini', messages: [{ role: 'user', content: 'Say "ok" only.' }], max_tokens: 5 }),
      });
      if (res.ok) { tr.textContent = '✔ 连接成功'; tr.className = 'test-result success'; }
      else { tr.textContent = '✘ HTTP ' + res.status; tr.className = 'test-result error'; }
    } catch (err) {
      tr.textContent = '✘ ' + err.message;
      tr.className = 'test-result error';
    }
  });

  function getDeviceId() {
    let id = localStorage.getItem('_aff_device_id');
    if (!id) {
      id = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      localStorage.setItem('_aff_device_id', id);
    }
    chrome.storage.local.set({ affDeviceId: id });
    return id;
  }

  function looksLikeLicenseKey(key) {
    const compact = key.replace(/[\s-]/g, '').toUpperCase();
    return compact.length >= 8 && /^[A-Z0-9]+$/.test(compact);
  }

  function getProfileInfo() {
    return new Promise((resolve) => {
      if (!chrome.identity || typeof chrome.identity.getProfileUserInfo !== 'function') {
        resolve({ profile_email: '', profile_id: '' });
        return;
      }
      try {
        chrome.identity.getProfileUserInfo((info) => {
          resolve({
            profile_email: (info && info.email) || '',
            profile_id: (info && info.id) || '',
          });
        });
      } catch (e) {
        resolve({ profile_email: '', profile_id: '' });
      }
    });
  }

  function getClientMeta() {
    const meta = {
      ua: navigator.userAgent || '',
      platform: navigator.platform || '',
      language: navigator.language || '',
    };
    try {
      meta.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch (e) {
      meta.timezone = '';
    }
    return meta;
  }

  async function validateLicense(key) {
    const cleaned = key.replace(/\s/g, '').toUpperCase();
    if (!looksLikeLicenseKey(cleaned)) return { valid: false, error: 'bad_format' };
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const profile = await getProfileInfo();
      const meta = getClientMeta();
      // CloudBase 部署后替换为默认域名，如 https://aff-xxxx.service.tcloudbase.com
      const resp = await fetch('https://ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/api/verify-license', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ license_key: cleaned, device_id: getDeviceId() }, profile, meta)),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      const data = await resp.json();
      console.log('[AFF] License response:', data);
      if (data.valid === true) return { valid: true };
      return { valid: false, error: data.error || 'invalid' };
    } catch (e) {
      console.warn('[AFF] License server unreachable:', e.message || e);
      return { valid: false, error: 'network_error' };
    }
  }

  actBtn.addEventListener('click', async () => {
    const key = licKey.value.trim();
    if (!key) { licMsg.textContent = '请输入许可证密钥'; licMsg.className = 'test-result error'; return; }
    actBtn.disabled = true;
    actBtn.textContent = '';
    actBtn.classList.add('btn-loading');
    licMsg.textContent = '';
    const valid = await validateLicense(key);
    if (valid.valid) {
      chrome.storage.sync.set({ licenseKey: key, licenseActive: true });
      actBtn.classList.remove('btn-loading');
      actBtn.textContent = '已激活';
      actBtn.disabled = true;
      licMsg.textContent = '✔ Pro 已激活！';
      licMsg.className = 'test-result success';
      updateProUI(true);
    } else {
      actBtn.classList.remove('btn-loading');
      actBtn.disabled = false;
      actBtn.textContent = '激活';
      licMsg.textContent = valid.error === 'already_activated' ? '该激活码已被使用' : (valid.error === 'network_error' ? '无法连接激活服务器，请检查网络后重试' : '✘ 无效的许可证密钥');
      licMsg.className = 'test-result error';
    }
  });

  document.getElementById('buyLink').addEventListener('click', (e) => {
    e.preventDefault();
    chrome.tabs.create({ url: 'https://www.goofish.com/item?spm=a21ybx.personal.feeds.1.c9f56ac2YCtFW9&id=1074520728837&categoryId=50025461' });
  });

  function updateProUI(active) {
    isPro = active;
    const lockEl = document.getElementById('proLocked');
    const customDiv = document.getElementById('customFields');
    const addBtnEl = document.getElementById('addCustomBtn');
    const arCb = document.getElementById('aiRecommend');
    const lmCb = document.getElementById('learningMode');
    if (active) {
      if (lockEl) lockEl.style.display = 'none';
      if (customDiv) customDiv.style.display = '';
      if (addBtnEl) addBtnEl.style.display = '';
      if (arCb) arCb.disabled = false;
      if (lmCb) lmCb.disabled = false;
    } else {
      if (lockEl) lockEl.style.display = '';
      if (customDiv) customDiv.style.display = '';
      if (addBtnEl) addBtnEl.style.display = '';
      if (arCb) arCb.disabled = false;
      if (lmCb) { lmCb.disabled = true; lmCb.checked = false; }
    }
    updateCustomQuotaUI();
  }

  sb.addEventListener('click', () => {
    const profile = {};
    defaultIds.forEach((fid) => {
      const el = document.getElementById(fid);
      const val = el ? el.value.trim() : '';
      if (val) profile[defaults[fid]] = val;
    });
    const customFields = getCustomFields();
    if (!isPro) {
      const keys = Object.keys(customFields);
      if (keys.length > FREE_CUSTOM_FIELD_LIMIT) {
        keys.slice(FREE_CUSTOM_FIELD_LIMIT).forEach(function(k) { delete customFields[k]; });
      }
    }
    Object.assign(profile, customFields);
    chrome.storage.sync.set({
      apiEndpoint: ae.value.trim(),
      apiKey: ak.value.trim(),
      apiModel: am.value.trim(),
      apiProvider: ap.value,
      previewMode: pm.checked,
      learningMode: lm.checked,
      aiRecommend: ar.checked,
    });
    chrome.storage.local.set({ profile: profile }, () => {
      sm.textContent = '✔ 已保存';
      sm.classList.add('visible');
      setTimeout(() => sm.classList.remove('visible'), 2000);
    });
  });

  [pm].forEach((el) => el.addEventListener('change', () => sb.click()));

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.profile) location.reload();
  });
});
