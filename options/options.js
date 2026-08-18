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
  const MAX_CUSTOM_FIELD_LIMIT = 100;
  let isPro = false;

  const PROVIDERS = {
    deepseek: { url: 'https://api.deepseek.com/chat/completions', model: 'deepseek-v4-flash' },
    qwen:     { url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', model: 'qwen-plus' },
    openai:   { url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini' },
    zhipu:    { url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4-flash' },
    moonshot: { url: 'https://api.moonshot.cn/v1/chat/completions', model: 'moonshot-v1-8k' },
    custom:   { url: '', model: '' },
  };

  let currentProvider = '';
  let providerConfigs = {};
  let apiConfigTimer = null;

  function providerDefaults(provider) {
    return PROVIDERS[provider] || PROVIDERS.deepseek;
  }

  function sameProviderEndpoint(a, b) {
    if (!a || !b) return false;
    return normalizeChatCompletionsEndpoint(a).replace(/\/+$/, '').toLowerCase() ===
      normalizeChatCompletionsEndpoint(b).replace(/\/+$/, '').toLowerCase();
  }

  function providerByDefaultEndpoint(endpoint) {
    if (!endpoint) return '';
    return Object.keys(PROVIDERS).find(function(provider) {
      return provider !== 'custom' && sameProviderEndpoint(endpoint, PROVIDERS[provider].url);
    }) || '';
  }

  function providerByDefaultModel(model) {
    const normalized = String(model || '').trim().toLowerCase();
    if (!normalized) return '';
    return Object.keys(PROVIDERS).find(function(provider) {
      return provider !== 'custom' && normalized === String(PROVIDERS[provider].model || '').toLowerCase();
    }) || '';
  }

  function inferProviderFromConfig(endpoint, model) {
    return providerByDefaultEndpoint(endpoint) || providerByDefaultModel(model) || '';
  }

  function sanitizeProviderConfig(provider, cfg) {
    const defaultsForProvider = providerDefaults(provider);
    const raw = cfg || {};
    let endpoint = raw.apiEndpoint || raw.endpoint || '';
    let model = raw.apiModel || raw.model || '';
    if (provider !== 'custom') {
      const endpointProvider = providerByDefaultEndpoint(endpoint);
      const modelProvider = providerByDefaultModel(model);
      if (!endpoint || (endpointProvider && endpointProvider !== provider)) {
        endpoint = defaultsForProvider.url || '';
      }
      if (!model || (modelProvider && modelProvider !== provider)) {
        model = defaultsForProvider.model || '';
      }
    }
    return {
      apiEndpoint: endpoint || defaultsForProvider.url || '',
      apiModel: model || defaultsForProvider.model || '',
      apiKey: raw.apiKey || '',
    };
  }

  function getStoredProviderConfig(provider) {
    const cfg = providerConfigs && providerConfigs[provider] ? providerConfigs[provider] : {};
    return sanitizeProviderConfig(provider, cfg);
  }

  function readCurrentProviderConfig(normalizeEndpoint) {
    return {
      apiEndpoint: normalizeEndpoint ? normalizeChatCompletionsEndpoint(ae.value) : ae.value.trim(),
      apiModel: am.value.trim(),
      apiKey: ak.value.trim(),
    };
  }

  function persistProviderConfigs() {
    chrome.storage.local.set({ apiProviderConfigs: providerConfigs });
  }

  function rememberCurrentProviderConfig(normalizeEndpoint) {
    if (!currentProvider) return;
    providerConfigs[currentProvider] = readCurrentProviderConfig(normalizeEndpoint === true);
    persistProviderConfigs();
  }

  function scheduleRememberCurrentProviderConfig() {
    clearTimeout(apiConfigTimer);
    apiConfigTimer = setTimeout(() => rememberCurrentProviderConfig(false), 250);
  }

  function applyProviderConfig(provider) {
    const cfg = getStoredProviderConfig(provider);
    providerConfigs[provider] = cfg;
    persistProviderConfigs();
    document.getElementById('customUrlField').style.display = ap.value === 'custom' ? '' : 'none';
    const defaultsForProvider = providerDefaults(provider);
    ae.placeholder = defaultsForProvider.url || '';
    am.placeholder = defaultsForProvider.model || 'model-name';
    ae.value = cfg.apiEndpoint;
    am.value = cfg.apiModel;
    ak.value = cfg.apiKey;
  }

  ap.addEventListener('change', () => {
    rememberCurrentProviderConfig(false);
    currentProvider = ap.value;
    applyProviderConfig(currentProvider);
    tr.textContent = '';
    tr.className = 'test-result';
  });

  [ae, am, ak].forEach((el) => el.addEventListener('input', scheduleRememberCurrentProviderConfig));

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
    const explicitProvider = PROVIDERS[data.apiProvider] ? data.apiProvider : '';
    const inferredProvider = inferProviderFromConfig(data.apiEndpoint, data.apiModel);
    const savedProvider = explicitProvider || inferredProvider || defaultProvider;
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

    chrome.storage.local.get(['profile', 'apiKey', 'apiProviderConfigs'], (lp) => {
      providerConfigs = lp.apiProviderConfigs && typeof lp.apiProviderConfigs === 'object' ? lp.apiProviderConfigs : {};
      let activeCfg = Object.assign({}, providerConfigs[savedProvider] || {});
      if (!activeCfg.apiEndpoint && data.apiEndpoint) activeCfg.apiEndpoint = data.apiEndpoint;
      if (!activeCfg.apiModel && data.apiModel) activeCfg.apiModel = data.apiModel;
      if (!activeCfg.apiKey && (lp.apiKey || data.apiKey)) activeCfg.apiKey = lp.apiKey || data.apiKey;
      activeCfg = sanitizeProviderConfig(savedProvider, activeCfg);
      providerConfigs[savedProvider] = activeCfg;
      chrome.storage.local.set({ apiProviderConfigs: providerConfigs, apiKey: activeCfg.apiKey || '' });
      if (data.apiKey) chrome.storage.sync.remove(['apiKey']);

      ap.value = savedProvider;
      currentProvider = savedProvider;
      applyProviderConfig(savedProvider);

      const profile = lp.profile || {};
      defaultIds.forEach((fid) => {
        const el = document.getElementById(fid);
        if (el) el.value = profile[defaults[fid]] || '';
      });
      var customKeys = Object.keys(profile).filter(function(k) { return !defaultKeys.includes(k); });
      customKeys = customKeys.slice(0, getCustomFieldLimit());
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
    const limit = getCustomFieldLimit();
    const quotaEl = document.getElementById('customQuotaText');
    if (isPro) {
      if (quotaEl) quotaEl.textContent = count + ' / ' + limit + '（Pro）';
    } else {
      if (quotaEl) quotaEl.textContent = count + ' / ' + limit + '（免费版）';
    }
    addBtn.disabled = count >= limit;
  }

  function getCustomFieldLimit() {
    return isPro ? MAX_CUSTOM_FIELD_LIMIT : FREE_CUSTOM_FIELD_LIMIT;
  }

  addBtn.addEventListener('click', () => {
    const limit = getCustomFieldLimit();
    if (customContainer.querySelectorAll('.custom-row').length >= limit) {
      const msg = document.getElementById('customQuotaText');
      if (msg) msg.textContent = isPro
        ? '自定义字段最多 ' + MAX_CUSTOM_FIELD_LIMIT + ' 个，避免 AI 消耗过量'
        : '免费版最多 ' + FREE_CUSTOM_FIELD_LIMIT + ' 个自定义字段，升级 Pro 可用 ' + MAX_CUSTOM_FIELD_LIMIT + ' 个';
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

  function normalizeChatCompletionsEndpoint(endpoint) {
    var raw = String(endpoint || '').trim();
    if (!raw) return raw;
    if (!/^https?:\/\//i.test(raw)) {
      raw = /^(localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(raw) ? 'http://' + raw : 'https://' + raw;
    }
    try {
      var url = new URL(raw);
      var path = url.pathname.replace(/\/+$/, '');
      if (!path || path === '/') {
        url.pathname = '/v1/chat/completions';
      } else if (/\/(v1|compatible-mode\/v1|api\/paas\/v4)$/i.test(path)) {
        url.pathname = path + '/chat/completions';
      } else {
        url.pathname = path;
      }
      return url.toString();
    } catch (e) {
      return raw;
    }
  }

  function compactErrorBody(text) {
    var s = String(text || '').replace(/\s+/g, ' ').trim();
    try {
      var json = JSON.parse(text);
      if (json && json.error) {
        if (typeof json.error === 'string') s = json.error;
        else if (json.error.message) s = json.error.message;
      } else if (json && json.message) {
        s = json.message;
      }
    } catch (e) {}
    return s.slice(0, 160);
  }

  function shouldRetryChatStatus(status) {
    return status === 400 || status === 404 || status === 422 || status === 500;
  }

  function buildChatRequestVariants(model, userContent) {
    var m = model || providerDefaults(ap.value).model || 'gpt-4o-mini';
    var messages = [{ role: 'user', content: userContent }];
    return [
      { name: 'standard', body: { model: m, messages: messages, temperature: 0.1, max_tokens: 16 } },
      { name: 'no_temperature', body: { model: m, messages: messages, max_tokens: 16 } },
      { name: 'max_completion_tokens', body: { model: m, messages: messages, max_completion_tokens: 16 } },
      { name: 'minimal', body: { model: m, messages: messages } },
    ];
  }

  async function testCompatibleChatCompletion(endpoint, apiKey, model) {
    var url = normalizeChatCompletionsEndpoint(endpoint);
    var variants = buildChatRequestVariants(model, 'Say "ok" only.');
    var errors = [];
    for (var i = 0; i < variants.length; i++) {
      var variant = variants[i];
      var res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
        body: JSON.stringify(variant.body),
      });
      if (res.ok) return { ok: true, url: url };
      var text = await res.text();
      errors.push('HTTP ' + res.status + ' (' + variant.name + '): ' + compactErrorBody(text));
      if (!shouldRetryChatStatus(res.status)) break;
    }
    return { ok: false, url: url, error: errors.join(' | ') };
  }

  tk.addEventListener('click', () => {
    const isPw = ak.type === 'password';
    ak.type = isPw ? 'text' : 'password';
    tk.textContent = isPw ? '\u{1F648}' : '\u{1F441}';
  });

  tb.addEventListener('click', async () => {
    tr.textContent = '测试中...';
    tr.className = 'test-result';
    const ep = normalizeChatCompletionsEndpoint(ae.value), key = ak.value.trim(), model = am.value.trim();
    if (!ep || !key) { tr.textContent = '请填写 API 地址和 Key'; tr.className = 'test-result error'; return; }
    try {
      const res = await testCompatibleChatCompletion(ep, key, model);
      if (res.ok) {
        ae.value = res.url;
        rememberCurrentProviderConfig(false);
        tr.textContent = '✔ 连接成功';
        tr.className = 'test-result success';
      } else {
        tr.textContent = '✘ ' + (res.error || '连接失败');
        tr.className = 'test-result error';
      }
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
    const customLimit = getCustomFieldLimit();
    const keys = Object.keys(customFields);
    if (keys.length > customLimit) {
      keys.slice(customLimit).forEach(function(k) { delete customFields[k]; });
    }
    Object.assign(profile, customFields);
    const normalizedEndpoint = normalizeChatCompletionsEndpoint(ae.value);
    ae.value = normalizedEndpoint;
    currentProvider = ap.value;
    providerConfigs[currentProvider] = readCurrentProviderConfig(true);
    chrome.storage.sync.set({
      apiEndpoint: normalizedEndpoint,
      apiModel: am.value.trim(),
      apiProvider: ap.value,
      previewMode: pm.checked,
      learningMode: lm.checked,
      aiRecommend: ar.checked,
    });
    chrome.storage.sync.remove(['apiKey']);
    chrome.storage.local.set({ profile: profile, apiKey: ak.value.trim(), apiProviderConfigs: providerConfigs }, () => {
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
