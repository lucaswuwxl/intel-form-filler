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
  const locationContext = document.getElementById('locationContext');
  const inlineSuggest = document.getElementById('inlineSuggest');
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
    ollama:   { url: 'http://127.0.0.1:11434/v1/chat/completions', model: '', local: true },
    lmstudio: { url: 'http://127.0.0.1:1234/v1/chat/completions', model: '', local: true },
    llamacpp: { url: 'http://127.0.0.1:8080/v1/chat/completions', model: '', local: true },
    vllm:     { url: 'http://127.0.0.1:8000/v1/chat/completions', model: '', local: true },
    custom:   { url: '', model: '' },
  };

  const LOCAL_PROVIDERS = ['ollama', 'lmstudio', 'llamacpp', 'vllm'];

  function isLocalProvider(provider) {
    return LOCAL_PROVIDERS.indexOf(String(provider || '')) !== -1;
  }

  function isLocalHostName(hostname) {
    const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (!h) return false;
    if (h === 'localhost' || h === '::1' || /^127\./.test(h)) return true;
    if (/\.local$/.test(h)) return true;
    if (/^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
    return false;
  }

  function isLocalEndpointUrl(endpoint) {
    try {
      return isLocalHostName(new URL(normalizeChatCompletionsEndpoint(endpoint)).hostname);
    } catch (e) {
      return false;
    }
  }

  // 服务商是否需要手填 API 地址：自定义全部手填，本地模型允许改端口/局域网地址
  function providerShowsEndpoint(provider) {
    return provider === 'custom' || isLocalProvider(provider);
  }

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
      if (endpointProvider && endpointProvider !== provider) {
        endpoint = defaultsForProvider.url || '';
      } else if (!endpoint) {
        endpoint = defaultsForProvider.url || '';
      }
      if (modelProvider && modelProvider !== provider) {
        model = defaultsForProvider.model || '';
      } else if (!model && !isLocalProvider(provider)) {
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

  function updateProviderHints(provider) {
    const local = isLocalProvider(provider);
    document.getElementById('customUrlField').style.display = providerShowsEndpoint(provider) ? '' : 'none';
    document.getElementById('localKeyHint').style.display = local ? '' : 'none';
    ak.placeholder = local ? '本地模型无需填写' : 'sk-...';
    const hint = document.getElementById('endpointHint');
    if (!hint) return;
    if (local) {
      const defaultUrl = providerDefaults(provider).url || '';
      hint.textContent = '默认 ' + defaultUrl + '。改了端口或部署在局域网其他机器时在这里改，例如 http://192.168.1.8:11434。';
    } else if (provider === 'custom') {
      hint.textContent = '填 https://中转站域名/v1 或完整的 /chat/completions 地址。';
    } else {
      hint.textContent = '';
    }
  }

  function applyProviderConfig(provider) {
    const cfg = getStoredProviderConfig(provider);
    providerConfigs[provider] = cfg;
    persistProviderConfigs();
    const defaultsForProvider = providerDefaults(provider);
    updateProviderHints(provider);
    ae.placeholder = defaultsForProvider.url || '';
    am.placeholder = defaultsForProvider.model || 'model-name';
    ae.value = cfg.apiEndpoint;
    am.value = cfg.apiModel;
    ak.value = cfg.apiKey;
    resetDetectResult();
    modelManualMode = false;
    showModelInputMode();
    // 本地模型：选中即自动读一次本机模型列表，省掉手记模型名
    if (isLocalProvider(provider) || isLocalEndpointUrl(cfg.apiEndpoint)) {
      refreshLocalOriginNotice();
      detectModels({ silent: true });
    }
  }

  ap.addEventListener('change', () => {
    rememberCurrentProviderConfig(false);
    currentProvider = ap.value;
    applyProviderConfig(currentProvider);
    tr.textContent = '';
    tr.className = 'test-result';
  });

  document.getElementById('detectModelsBtn').addEventListener('click', () => {
    modelManualMode = false;
    detectModels({});
  });
  const modelSelect = document.getElementById('apiModelSelect');
  if (modelSelect) {
    modelSelect.addEventListener('change', () => {
      am.value = modelSelect.value;
      scheduleRememberCurrentProviderConfig();
    });
  }
  const modelManualBtn = document.getElementById('modelManualBtn');
  if (modelManualBtn) {
    modelManualBtn.addEventListener('click', () => {
      showModelInputMode(true);
      am.focus();
      am.select();
    });
  }
  ae.addEventListener('change', () => {
    if (isLocalProvider(ap.value) || isLocalEndpointUrl(ae.value)) detectModels({ silent: true });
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
    'previewMode', 'learningMode', 'aiRecommend', 'locationContext', 'inlineSuggest', 'licenseKey', 'licenseActive'
  ], (data) => {
    const defaultProvider = Object.keys(PROVIDERS)[0];
    const explicitProvider = PROVIDERS[data.apiProvider] ? data.apiProvider : '';
    const inferredProvider = inferProviderFromConfig(data.apiEndpoint, data.apiModel);
    const savedProvider = explicitProvider || inferredProvider || defaultProvider;
    ar.checked = data.aiRecommend === true;
    if (data.licenseKey) licKey.value = data.licenseKey;
    const active = data.licenseActive === true;
    if (active) {
      licMsg.textContent = '✔ Pro 已激活';
      licMsg.className = 'test-result success';
      actBtn.textContent = '已激活';
      actBtn.disabled = true;
    }
    lm.checked = data.learningMode !== false;
    pm.checked = data.previewMode !== false;
    locationContext.checked = data.locationContext === true;
    inlineSuggest.checked = active && data.inlineSuggest === true;
    updateProUI(active);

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
      } else if (/\/api\/(chat|generate)$/i.test(path)) {
        // Ollama 原生接口默认按 NDJSON 流式返回，统一改写成 OpenAI 兼容路径
        url.pathname = path.replace(/\/api\/(chat|generate)$/i, '/v1/chat/completions');
      } else if (/\/v1\/chat$/i.test(path)) {
        url.pathname = path.replace(/\/v1\/chat$/i, '/v1/chat/completions');
      } else {
        url.pathname = path;
      }
      return url.toString();
    } catch (e) {
      return raw;
    }
  }

  let detectSeq = 0;

  function resetDetectResult() {
    const el = document.getElementById('detectResult');
    if (el) { el.textContent = ''; el.className = 'test-result'; }
  }

  // 模型名称控件有两种形态：读到模型列表用下拉框，读不到就用输入框手动填
  // 用户点过「手动输入」后就一直保留输入框，别被后台自动探测又切回下拉框
  let modelManualMode = false;

  function showModelInputMode(userInitiated) {
    if (userInitiated) modelManualMode = true;
    const selectRow = document.getElementById('modelSelectRow');
    const inputRow = document.getElementById('modelInputRow');
    if (selectRow) selectRow.style.display = 'none';
    if (inputRow) inputRow.style.display = '';
  }

  function renderModelSelect(ids) {
    const selectRow = document.getElementById('modelSelectRow');
    const inputRow = document.getElementById('modelInputRow');
    const select = document.getElementById('apiModelSelect');
    if (modelManualMode || !select || !selectRow || !inputRow || !ids || !ids.length) {
      showModelInputMode();
      return;
    }
    const current = am.value.trim();
    const list = ids.slice();
    if (current && list.indexOf(current) === -1) list.unshift(current);
    select.innerHTML = '';
    list.forEach((id) => {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = id;
      select.appendChild(opt);
    });
    select.value = current || list[0];
    if (!current) {
      am.value = select.value;
      scheduleRememberCurrentProviderConfig();
    }
    inputRow.style.display = 'none';
    selectRow.style.display = '';
  }

  function resetDetectResult() {
    const el = document.getElementById('detectResult');
    if (!el) return;
    el.textContent = '';
    el.className = 'test-result';
  }

  function modelsEndpointFrom(endpoint) {
    const normalized = normalizeChatCompletionsEndpoint(endpoint);
    return String(normalized || '').replace(/\/chat\/completions$/i, '/models');
  }

  async function fetchJsonQuiet(url, timeoutMs, headers) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: headers || {} });
      if (!res.ok) return null;
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  function collectModelIds(payload) {
    const out = [];
    const push = (v) => {
      if (v && typeof v === 'string' && out.indexOf(v) === -1) out.push(v);
    };
    if (!payload) return out;
    (payload.data || []).forEach((m) => push(m && (m.id || m.name || m.model)));
    (payload.models || []).forEach((m) => push(typeof m === 'string' ? m : (m && (m.name || m.id || m.model))));
    return out;
  }

  // 本地服务（Ollama 等）会拒掉带扩展 Origin 的请求，先让后台确认去 Origin 的规则已生效
  function ensureLocalOriginRule() {
    return new Promise(function(resolve) {
      try {
        chrome.runtime.sendMessage({ type: 'ensureLocalOrigin' }, function(res) {
          void chrome.runtime.lastError;
          resolve(res || { ok: false, needReload: true });
        });
      } catch (e) {
        resolve({ ok: false, needReload: true });
      }
    });
  }

  // 静态规则集是随 manifest 发布的，只有扩展被重新加载过才会存在；
  // 当前跑的是旧版时直接提示用户去 chrome://extensions 点一次「重新加载」。
  function updateLocalOriginNotice(state) {
    const box = document.getElementById('localOriginNotice');
    if (!box) return;
    const local = isLocalProvider(ap.value) || isLocalEndpointUrl(ae.value || '');
    const need = !!state && state.needReload === true && local;
    box.hidden = !need;
  }

  async function refreshLocalOriginNotice() {
    try {
      updateLocalOriginNotice(await ensureLocalOriginRule());
    } catch (e) {}
  }

  const openExtensionsBtn = document.getElementById('openExtensionsBtn');
  if (openExtensionsBtn) {
    openExtensionsBtn.addEventListener('click', () => {
      try {
        chrome.tabs.create({ url: 'chrome://extensions' });
      } catch (e) {}
    });
  }

  // 快捷键绑定状态：Chrome 只在安装时"尝试"绑定 suggested_key（撞车就留空），
  // 所以这里把真实绑定展示出来，没绑上就明确提示去手动设置，而不是让用户按了没反应才发现
  function renderShortcutState(state) {
    const valueEl = document.getElementById('shortcutValue');
    const helpEl = document.getElementById('shortcutHelp');
    if (!valueEl) return;
    const primary = state && state.primary ? String(state.primary) : '';
    if (primary) {
      valueEl.textContent = primary;
      valueEl.style.color = '#7de07d';
      if (helpEl) helpEl.textContent = '当前绑定：' + primary + '（改了快捷键后要刷新已打开的页面才会生效）';
    } else {
      valueEl.textContent = '未设置（默认键可能被其他扩展占用）';
      valueEl.style.color = '#ff9d6b';
      if (helpEl) helpEl.textContent = '点「设置快捷键」到 chrome://extensions/shortcuts 里给本扩展指定一个键；不设置的话快捷键不会生效。';
    }
  }

  function refreshShortcutUi() {
    try {
      chrome.runtime.sendMessage({ type: 'getShortcutState' }, (res) => {
        if (chrome.runtime.lastError) return;
        if (res && res.state) { renderShortcutState(res.state); return; }
        chrome.storage.local.get(['shortcutState'], (d) => renderShortcutState(d && d.shortcutState));
      });
    } catch (e) {}
  }

  const openShortcutsBtn = document.getElementById('openShortcutsBtn');
  if (openShortcutsBtn) {
    openShortcutsBtn.addEventListener('click', () => {
      try {
        chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
      } catch (e) {}
    });
  }
  refreshShortcutUi();
  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(function(changes, area) {
      if (area === 'local' && changes.shortcutState) renderShortcutState(changes.shortcutState.newValue);
    });
  }

  // 读取服务可用模型：优先 OpenAI 兼容 /v1/models，本地服务再兜底 Ollama 的 /api/tags
  async function detectModels(opts) {
    const options = opts || {};
    const resultEl = document.getElementById('detectResult');
    const endpoint = normalizeChatCompletionsEndpoint(ae.value || providerDefaults(ap.value).url);
    if (!endpoint) {
      if (!options.silent && resultEl) { resultEl.textContent = '请先填写 API 地址'; resultEl.className = 'test-result error'; }
      return [];
    }
    const seq = ++detectSeq;
    if (resultEl) {
      if (options.silent) { resultEl.textContent = ''; resultEl.className = 'test-result'; }
      else { resultEl.textContent = '读取中...'; resultEl.className = 'test-result'; }
    }
    const key = ak.value.trim();
    const authHeaders = key ? { Authorization: 'Bearer ' + key } : {};
    let ids = [];
    updateLocalOriginNotice(await ensureLocalOriginRule());
    try {
      ids = collectModelIds(await fetchJsonQuiet(modelsEndpointFrom(endpoint), 5000, authHeaders));
    } catch (e) {}
    if (!ids.length) {
      try {
        const origin = new URL(endpoint).origin;
        ids = collectModelIds(await fetchJsonQuiet(origin + '/api/tags', 4000));
      } catch (e) {}
    }
    if (seq !== detectSeq) return ids;
    const localTarget = isLocalProvider(ap.value) || isLocalEndpointUrl(endpoint);
    // 本地模型列表里常常混着 embedding / rerank 模型，它们不能对话，剔掉免得用户选错
    let chatIds = ids;
    if (localTarget && ids.length > 1) {
      const usable = ids.filter((id) => !/embed|rerank|reranker/i.test(String(id)));
      if (usable.length) chatIds = usable;
    }
    const list = document.getElementById('modelOptions');
    if (list) {
      list.innerHTML = chatIds.map((id) => '<option value="' + escapeAttr(id) + '"></option>').join('');
    }
    if (localTarget && chatIds.length) {
      renderModelSelect(chatIds);
    } else {
      // 读不到模型列表就静默退回手动输入，不打扰用户
      showModelInputMode();
    }
    if (chatIds.length) {
      if (!am.value.trim()) {
        am.value = chatIds[0];
        scheduleRememberCurrentProviderConfig();
      }
      if (resultEl) {
        resultEl.textContent = localTarget
          ? '✔ 读取到 ' + chatIds.length + ' 个模型，可在下拉框选择'
          : '✔ 读取到 ' + chatIds.length + ' 个模型，可点输入框选择';
        resultEl.className = 'test-result success';
      }
    } else if (!options.silent && resultEl) {
      resultEl.textContent = localTarget
        ? '✘ 没读到模型，请确认本地服务已启动（如 ollama serve）后重试'
        : '✘ 该服务不返回模型列表，手动填写模型名即可';
      resultEl.className = 'test-result error';
    }
    return ids;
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

  async function testCompatibleChatCompletion(endpoint, apiKey, model, isLocal) {
    var url = normalizeChatCompletionsEndpoint(endpoint);
    var variants = buildChatRequestVariants(model, 'Say "ok" only.');
    var headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
    var errors = [];
    for (var i = 0; i < variants.length; i++) {
      var variant = variants[i];
      var ctrl = new AbortController();
      var timer = setTimeout(function() { ctrl.abort(); }, isLocal ? 60000 : 30000);
      var res;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: headers,
          body: JSON.stringify(variant.body),
          signal: ctrl.signal,
        });
      } catch (e) {
        clearTimeout(timer);
        var aborted = e && (e.name === 'AbortError' || /aborted/i.test(String(e.message || '')));
        if (aborted) return { ok: false, url: url, error: '连接超时，模型没有在限定时间内返回' };
        throw new Error((isLocal ? '连不上本地模型服务，请确认已启动（如 ollama serve）: ' : '连不上该服务，请检查网络或地址: ') + (e && e.message ? e.message : e));
      }
      clearTimeout(timer);
      if (res.ok) return { ok: true, url: url };
      var text = await res.text();
      if (res.status === 403 && isLocal && !String(text || '').trim()) {
        errors.push('HTTP 403 空响应：本地模型的放行规则没生效，请到 chrome://extensions 点本扩展的「重新加载」（只需一次）');
        break;
      }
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
    const ep = normalizeChatCompletionsEndpoint(ae.value || providerDefaults(ap.value).url), key = ak.value.trim(), model = am.value.trim();
    const local = isLocalProvider(ap.value) || isLocalEndpointUrl(ep);
    if (!ep || (!key && !local)) { tr.textContent = '请填写 API 地址和 Key'; tr.className = 'test-result error'; return; }
    if (!model) { tr.textContent = '请先填写或检测出模型名称'; tr.className = 'test-result error'; return; }
    try {
      if (local) updateLocalOriginNotice(await ensureLocalOriginRule());
      const res = await testCompatibleChatCompletion(ep, key, model, local);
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
    const inlineSuggestCb = document.getElementById('inlineSuggest');
    if (active) {
      if (lockEl) lockEl.style.display = 'none';
      if (customDiv) customDiv.style.display = '';
      if (addBtnEl) addBtnEl.style.display = '';
      if (arCb) arCb.disabled = false;
      if (lmCb) lmCb.disabled = false;
      if (inlineSuggestCb) inlineSuggestCb.disabled = false;
    } else {
      if (lockEl) lockEl.style.display = '';
      if (customDiv) customDiv.style.display = '';
      if (addBtnEl) addBtnEl.style.display = '';
      if (arCb) arCb.disabled = false;
      if (lmCb) { lmCb.disabled = true; lmCb.checked = false; }
      if (inlineSuggestCb) { inlineSuggestCb.disabled = true; inlineSuggestCb.checked = false; }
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
    const normalizedEndpoint = normalizeChatCompletionsEndpoint(ae.value || providerDefaults(ap.value).url);
    ae.value = normalizedEndpoint;
    currentProvider = ap.value;
    providerConfigs[currentProvider] = readCurrentProviderConfig(true);
    const localMode = isLocalProvider(currentProvider) || isLocalEndpointUrl(normalizedEndpoint);
    chrome.storage.sync.set({
      apiEndpoint: normalizedEndpoint,
      apiModel: am.value.trim(),
      apiProvider: ap.value,
      previewMode: pm.checked,
      learningMode: lm.checked,
      aiRecommend: ar.checked,
      locationContext: locationContext.checked,
      inlineSuggest: isPro && inlineSuggest.checked,
    });
    chrome.storage.sync.remove(['apiKey']);
    chrome.storage.local.set({ profile: profile, apiKey: ak.value.trim(), apiProviderConfigs: providerConfigs }, () => {
      sm.textContent = (!ak.value.trim() && !localMode)
        ? '✔ 已保存（未填 Key，将只做本地档案匹配）'
        : (!am.value.trim() ? '✔ 已保存（还没选模型，点“检测模型”读取本机模型）' : '✔ 已保存');
      sm.classList.add('visible');
      setTimeout(() => sm.classList.remove('visible'), 2400);
    });
  });

  [pm, locationContext, inlineSuggest].forEach((el) => el.addEventListener('change', () => sb.click()));

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.profile) location.reload();
  });
});
