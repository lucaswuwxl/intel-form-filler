// ===== AI Form Filler Background Service Worker =====
// CloudBase 部署后替换为默认域名，如 https://aff-xxxx.service.tcloudbase.com
const LICENSE_SERVICE_URL = 'https://ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com';
const DIRECT_AI_ENTITLEMENT_CACHE_STORAGE_KEY = 'directAiEntitlementCache';
const LICENSE_STATUS_CACHE_STORAGE_KEY = 'licenseStatusCache';
const LICENSE_STATUS_ALARM_NAME = 'affLicenseStatusRefresh';
const LICENSE_STATUS_REFRESH_MINUTES = 30;
const LICENSE_STATUS_REFRESH_MS = LICENSE_STATUS_REFRESH_MINUTES * 60 * 1000;
const LICENSE_STATUS_GRACE_MS = 24 * 60 * 60 * 1000;
const AI_CHUNK_FIELD_THRESHOLD = 12;
const AI_CHUNK_SIZE = 8;
const AI_CHUNK_MAX_PARALLEL = 3;
const LOCATION_CONTEXT_CACHE_STORAGE_KEY = 'locationWeatherContextCache';
const LOCATION_CONTEXT_CACHE_MS = 30 * 60 * 1000;
const FREE_CUSTOM_FIELD_LIMIT = 5;
const MAX_CUSTOM_FIELD_LIMIT = 100;
let directAiEntitlementMemoryCache = null;
// Context menu
chrome.contextMenus.create({ id: 'aiFill', title: '✨ AI 填充', contexts: ['all'] }, function() { if (chrome.runtime.lastError) {} });
function migrateProfileToLocal() {
  chrome.storage.sync.get(['profile'], (d) => {
    const syncProfile = d.profile;
    if (!syncProfile || Object.keys(syncProfile).length === 0) return;
    chrome.storage.local.get(['profile'], (ld) => {
      if (ld.profile && Object.keys(ld.profile).length > 0) {
        chrome.storage.sync.remove(['profile']);
        return;
      }
      chrome.storage.local.set({ profile: syncProfile }, () => {
        chrome.storage.sync.remove(['profile']);
      });
    });
  });
}
function migrateApiKeyToLocal() {
  chrome.storage.sync.get(['apiKey'], (d) => {
    const syncApiKey = d.apiKey || '';
    if (!syncApiKey) return;
    chrome.storage.local.get(['apiKey'], (ld) => {
      if (ld.apiKey) {
        chrome.storage.sync.remove(['apiKey']);
        return;
      }
      chrome.storage.local.set({ apiKey: syncApiKey }, () => {
        chrome.storage.sync.remove(['apiKey']);
      });
    });
  });
}

const AI_REQUEST_TIMEOUT_MS = 120000;
const AI_LOCAL_REQUEST_TIMEOUT_MS = 180000;

const PROVIDER_DEFAULTS = {
  deepseek: { url: 'https://api.deepseek.com/chat/completions', model: 'deepseek-v4-flash' },
  qwen: { url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', model: 'qwen-plus' },
  openai: { url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini' },
  zhipu: { url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4-flash' },
  moonshot: { url: 'https://api.moonshot.cn/v1/chat/completions', model: 'moonshot-v1-8k' },
  // 本地模型：OpenAI 兼容接口，无需 API Key，不上传数据，不消耗云端 AI 推荐额度
  ollama: { url: 'http://127.0.0.1:11434/v1/chat/completions', model: '', local: true },
  lmstudio: { url: 'http://127.0.0.1:1234/v1/chat/completions', model: '', local: true },
  llamacpp: { url: 'http://127.0.0.1:8080/v1/chat/completions', model: '', local: true },
  vllm: { url: 'http://127.0.0.1:8000/v1/chat/completions', model: '', local: true },
  custom: { url: '', model: '' },
};

const LOCAL_PROVIDER_IDS = ['ollama', 'lmstudio', 'llamacpp', 'vllm', 'local'];

function isLocalProviderId(provider) {
  return LOCAL_PROVIDER_IDS.indexOf(String(provider || '').toLowerCase()) !== -1;
}

// localhost、回环地址、局域网私有网段、.local 主机名都视为本地模型服务
function isLocalHostName(hostname) {
  var h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === 'localhost' || h === '::1' || /^127\./.test(h)) return true;
  if (/\.local$/.test(h)) return true;
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return false;
}

function isLocalAiEndpoint(endpoint) {
  try {
    var url = new URL(normalizeChatCompletionsEndpoint(endpoint));
    return isLocalHostName(url.hostname);
  } catch (e) {
    return false;
  }
}

function isLocalAiTarget(provider, endpoint) {
  // 只有显式选择本地服务商才走"免 Key、免额度"的本地直连；自定义中转站即使指向 localhost 也维持原有规则
  return isLocalProviderId(provider);
}

function storageGetPromise(area, keys) {
  return new Promise(function(resolve) {
    area.get(keys, function(d) { resolve(d || {}); });
  });
}

function storageSetPromise(area, value) {
  return new Promise(function(resolve) {
    area.set(value, resolve);
  });
}

function storageRemovePromise(area, keys) {
  return new Promise(function(resolve) {
    area.remove(keys, resolve);
  });
}

// ===== AI 配置的唯一判定入口 =====
// 填充、随处问、AI 联想、popup 状态全部走这里，别再各自判断 apiKey / apiEndpoint / apiModel，
// 否则本地模型（不需要 Key）会在某些入口被误判成"未配置"。
async function resolveAiConfig() {
  const results = await Promise.all([
    storageGetPromise(chrome.storage.sync, ['apiProvider', 'apiEndpoint', 'apiModel', 'apiKey']),
    storageGetPromise(chrome.storage.local, ['apiProviderConfigs', 'apiKey']),
  ]);
  const syncData = results[0] || {};
  const localData = results[1] || {};
  const providerConfigs = (localData.apiProviderConfigs && typeof localData.apiProviderConfigs === 'object')
    ? localData.apiProviderConfigs
    : {};
  const explicitProvider = PROVIDER_DEFAULTS[syncData.apiProvider] ? syncData.apiProvider : '';
  const provider = explicitProvider || inferProviderFromConfig(syncData.apiEndpoint, syncData.apiModel) || 'deepseek';
  const providerCfg = providerConfigs[provider] || {};
  const defaults = PROVIDER_DEFAULTS[provider] || {};
  const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  // sync 里这三个键是"当前生效配置"（设置页保存时写入），只要键存在就以它为准，
  // 包括空值——这样用户清空模型名/地址后不会被旧的服务商配置兜回一个 stale 值
  const endpoint = String((hasOwn(syncData, 'apiEndpoint') ? syncData.apiEndpoint : (providerCfg.apiEndpoint || defaults.url)) || '').trim()
    // 本地服务商选中后地址留空时兜回默认端口：否则 Ollama 明明在跑，也会被判定成"没有配置模型服务"
    || (isLocalProviderId(provider) ? String(defaults.url || '').trim() : '');
  const model = String((hasOwn(syncData, 'apiModel') ? syncData.apiModel : providerCfg.apiModel) || '').trim();
  const hasActiveKeyField = hasOwn(localData, 'apiKey');
  const apiKey = String((hasActiveKeyField ? localData.apiKey : (providerCfg.apiKey || syncData.apiKey)) || '').trim();
  const isLocal = isLocalAiTarget(provider);
  let reason = '';
  let reasonText = '';
  if (!endpoint) {
    reason = 'no_service';
    reasonText = '还没有配置模型服务';
  } else if (!isLocal && !apiKey) {
    reason = 'no_key';
    reasonText = '还没有填写 API Key';
  } else if (!model) {
    reason = 'no_model';
    reasonText = isLocal ? '还没有选择本地模型' : '还没有选择模型';
  }
  // 注意：不要把 apiKey 放进返回值，content script / popup 只需要"能不能用"
  return {
    ready: !reason,
    reason: reason,
    reasonText: reasonText,
    provider: provider,
    endpoint: endpoint,
    model: model,
    isLocal: isLocal,
    hasKey: !!apiKey,
  };
}

function normalizeProviderEndpoint(endpoint) {
  return String(endpoint || '').trim().replace(/\/+$/, '').toLowerCase();
}

function inferProviderFromConfig(endpoint, model) {
  const endpointKey = normalizeProviderEndpoint(endpoint);
  const modelKey = String(model || '').trim().toLowerCase();
  const names = Object.keys(PROVIDER_DEFAULTS);
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    if (name === 'custom') continue;
    if (endpointKey && normalizeProviderEndpoint(PROVIDER_DEFAULTS[name].url) === endpointKey) return name;
    if (modelKey && modelKey === String(PROVIDER_DEFAULTS[name].model || '').toLowerCase()) return name;
  }
  return '';
}

// Fill apiProviderConfigs from legacy sync keys without overwriting newer local data.
// License key and activation state are intentionally left untouched.
function preserveConfigOnUpdate() {
  return Promise.all([
    storageGetPromise(chrome.storage.sync, ['apiProvider', 'apiEndpoint', 'apiModel', 'apiKey']),
    storageGetPromise(chrome.storage.local, ['apiProviderConfigs', 'apiKey', 'profile']),
  ]).then(function(results) {
    const syncData = results[0] || {};
    const localData = results[1] || {};
    const explicitProvider = PROVIDER_DEFAULTS[syncData.apiProvider] ? syncData.apiProvider : '';
    const inferredProvider = inferProviderFromConfig(syncData.apiEndpoint, syncData.apiModel);
    const activeProvider = explicitProvider || inferredProvider || 'deepseek';
    const providerConfigs = localData.apiProviderConfigs && typeof localData.apiProviderConfigs === 'object'
      ? localData.apiProviderConfigs
      : {};
    const activeCfg = Object.assign({}, providerConfigs[activeProvider] || {});
    if (!activeCfg.apiEndpoint && syncData.apiEndpoint) activeCfg.apiEndpoint = String(syncData.apiEndpoint);
    if (!activeCfg.apiModel && syncData.apiModel) activeCfg.apiModel = String(syncData.apiModel);
    if (!activeCfg.apiKey && (localData.apiKey || syncData.apiKey)) activeCfg.apiKey = localData.apiKey || syncData.apiKey;
    if (!providerConfigs[activeProvider]) {
      const defaults = PROVIDER_DEFAULTS[activeProvider] || PROVIDER_DEFAULTS.deepseek;
      if (!activeCfg.apiEndpoint && defaults.url) activeCfg.apiEndpoint = defaults.url;
      if (!activeCfg.apiModel && defaults.model) activeCfg.apiModel = defaults.model;
    }
    providerConfigs[activeProvider] = activeCfg;
    const writes = [
      storageSetPromise(chrome.storage.local, {
        apiProviderConfigs: providerConfigs,
        apiKey: activeCfg.apiKey || localData.apiKey || '',
      }),
      storageSetPromise(chrome.storage.sync, {
        apiProvider: activeProvider,
        apiEndpoint: activeCfg.apiEndpoint || syncData.apiEndpoint || '',
        apiModel: activeCfg.apiModel || syncData.apiModel || '',
      }),
    ];
    if (syncData.apiKey) writes.push(storageRemovePromise(chrome.storage.sync, ['apiKey']));
    return Promise.all(writes);
  }).catch(function(err) {
    console.warn('[AIFF] preserveConfigOnUpdate failed:', err);
  });
}

function isPotentiallyInjectableUrl(url) {
  return /^(https?:|file:)/i.test(String(url || ''));
}

function injectContentIntoExistingTabs() {
  if (!chrome.tabs || !chrome.scripting || typeof chrome.tabs.query !== 'function') return;
  chrome.tabs.query({}, function(tabs) {
    if (chrome.runtime.lastError) return;
    (tabs || []).forEach(function(tab) {
      if (!tab || tab.id == null || !isPotentiallyInjectableUrl(tab.url)) return;
      try {
        chrome.scripting.insertCSS({
          target: { tabId: tab.id, allFrames: true },
          files: ['content.css'],
        }, function() { if (chrome.runtime.lastError) {} });
        chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: ['content.js'],
        }, function() { if (chrome.runtime.lastError) {} });
      } catch (e) {}
    });
  });
}

// 本地模型服务（Ollama 等）默认只放行 localhost origin，扩展发起请求时带的是
// chrome-extension://<id>，会被直接 403。这里用 DNR 把本机/局域网请求的 Origin 头去掉。
const LOCAL_AI_ORIGIN_RULE_ID = 9001;
const LOCAL_AI_URL_REGEX = '^http://(?:127\\.0\\.0\\.1|localhost|\\[::1\\]|10\\.\\d+\\.\\d+\\.\\d+|192\\.168\\.\\d+\\.\\d+|172\\.(?:1[6-9]|2\\d|3[01])\\.\\d+\\.\\d+)(?::\\d+)?/';

let localOriginRuleReady = false;
let localOriginRuleState = { ready: false, staticRule: false, dynamicRule: false, needReload: false, rulesets: [] };

// 规则是否真的生效：静态规则集来自 manifest，只在扩展被（重新）加载时才存在；
// 若只有动态规则而没有静态规则集，说明当前跑的是旧版 manifest —— 需要用户在
// chrome://extensions 点一次「重新加载」，这一点必须能被界面识别出来。
function readLocalOriginRuleState() {
  return new Promise(function(resolve) {
    var dnr = chrome.declarativeNetRequest;
    var out = { ready: false, staticRule: false, dynamicRule: false, needReload: false, rulesets: [] };
    if (!dnr || !dnr.getEnabledRulesets) { resolve(out); return; }
    try {
      dnr.getEnabledRulesets(function(ids) {
        void chrome.runtime.lastError;
        out.rulesets = ids || [];
        out.staticRule = out.rulesets.indexOf('local_ai_origin') !== -1;
        if (!dnr.getDynamicRules) { finish(); return; }
        dnr.getDynamicRules(function(rules) {
          void chrome.runtime.lastError;
          out.dynamicRule = (rules || []).some(function(r) {
            return r && r.id === LOCAL_AI_ORIGIN_RULE_ID;
          });
          finish();
        });
      });
    } catch (e) { resolve(out); }
    function finish() {
      out.ready = out.staticRule || out.dynamicRule;
      out.needReload = !out.staticRule;
      localOriginRuleState = out;
      if (out.ready) localOriginRuleReady = true;
      resolve(out);
    }
  });
}

function ensureLocalAiOriginRule() {
  if (localOriginRuleReady) return Promise.resolve(true);
  if (!chrome.declarativeNetRequest || !chrome.declarativeNetRequest.updateDynamicRules) {
    localOriginRuleReady = true;
    return Promise.resolve(false);
  }
  return new Promise(function(resolve) {
    chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [LOCAL_AI_ORIGIN_RULE_ID],
      addRules: [{
        id: LOCAL_AI_ORIGIN_RULE_ID,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'origin', operation: 'remove' },
            { header: 'referer', operation: 'remove' },
          ],
        },
        condition: {
          regexFilter: LOCAL_AI_URL_REGEX,
          resourceTypes: ['xmlhttprequest', 'other'],
        },
      }],
    }, function() {
      if (chrome.runtime.lastError) {
        console.warn('[AIFF] local model origin rule failed:', chrome.runtime.lastError.message);
        resolve(false);
        return;
      }
      // 兜底规则已注册，但静态规则集要不要重载才能生效要单独确认，供设置页提示
      readLocalOriginRuleState().then(function(state) {
        localOriginRuleReady = state.ready;
        resolve(state.ready);
      });
    });
  });
}

migrateProfileToLocal();
migrateApiKeyToLocal();
preserveConfigOnUpdate();
ensureLocalAiOriginRule();
scheduleLicenseStatusRefresh();
refreshLicenseStatus({ force: true }).catch(function() {});
chrome.runtime.onStartup.addListener(() => {
  migrateProfileToLocal();
  migrateApiKeyToLocal();
  preserveConfigOnUpdate();
  ensureLocalAiOriginRule();
  scheduleLicenseStatusRefresh();
  refreshLicenseStatus({ force: true }).catch(function() {});
});
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'sync' && changes.licenseKey) {
    var oldLicenseKey = changes.licenseKey.oldValue || '';
    refreshLicenseStatus({ force: true }).catch(function() {});
    if (!oldLicenseKey) return;
    getDeviceId().then(function(deviceId) {
      return clearCachedDirectAiEntitlement(getDirectAiEntitlementCacheKey(deviceId, oldLicenseKey));
    }).catch(function() {});
  }
});

chrome.runtime.onInstalled.addListener((details) => {
  ensureLocalAiOriginRule();
  scheduleLicenseStatusRefresh();
  refreshLicenseStatus({ force: true }).catch(function() {});
  injectContentIntoExistingTabs();
  preserveConfigOnUpdate();
  if (details.reason === 'install') {
    chrome.contextMenus.create({
      id: 'openSettings',
      title: 'AI Form Filler 设置',
      contexts: ['action'],
    }, function() { if (chrome.runtime.lastError) {} });
    chrome.storage.sync.set({
      enabled: true,
      previewMode: true,
      inlineSuggest: false,
      locationContext: false,
      apiProvider: 'deepseek',
      apiEndpoint: 'https://api.deepseek.com/chat/completions',
      apiModel: 'deepseek-v4-flash',
    });
    chrome.storage.local.set({
      apiKey: '',
      profile: {
        name: '',
        email: '',
        phone: '',
        company: '',
        position: '',
        address: '',
        website: '',
        wechat: '',
      },
    });
    chrome.runtime.openOptionsPage();
    // 装完立刻把"快捷键到底绑上没有"读出来：撞车时 Chrome 会留空，
    // 设置页据此提示用户主动指定，而不是等按了没反应才发现
    setTimeout(function() { refreshShortcutState().catch(function() {}); }, 1500);
    setTimeout(function() { refreshShortcutState().catch(function() {}); }, 6000);
  }
});

chrome.runtime.onStartup.addListener(function() {
  refreshShortcutState().catch(function() {});
});

// 触发智能入口时先确认“选中文字”在哪个框架里。
// 选中内容在 iframe 里时，顶层页面拿不到选区，会误判成“没有选中/没有表单”，
// 所以这里把子框架里的选中文字取出来，交给顶层页面渲染预览（子框架里的预览会被裁切）。
async function findFrameWithSelection(tabId) {
  if (!chrome.scripting || !chrome.scripting.executeScript) return null;
  try {
    const frames = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        try {
          // 只有"页面上真的选了一段文字"才算随处问：焦点在 INPUT/TEXTAREA 时，
          // 浏览器会把输入框内的选区同步到 window.getSelection()，那属于编辑选区，不是选中内容。
          const el = document.activeElement;
          if (el && el.tagName && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return '';
          const sel = window.getSelection ? window.getSelection() : null;
          if (!sel || (typeof sel.isCollapsed === 'boolean' && sel.isCollapsed)) return '';
          const text = String(sel.toString() || '').replace(/\s+/g, ' ').trim();
          return text ? text.slice(0, 6000) : '';
        } catch (e) {
          return '';
        }
      },
    });
    let best = null;
    (frames || []).forEach(function(frame) {
      const text = frame && typeof frame.result === 'string' ? frame.result : '';
      if (text && (!best || text.length > best.text.length)) best = { frameId: frame.frameId, text };
    });
    return best;
  } catch (e) {
    return null;
  }
}

// 快捷键的目标是"光标所在的那张表"：先找出真正持有焦点的子框架。
// 只发给顶层框架时，光标在 iframe 表单里的话顶层拿不到 activeElement，
// 就会退化成"页面上第一个 form"。
async function findFrameWithFocus(tabId) {
  if (!chrome.scripting || !chrome.scripting.executeScript) return null;
  try {
    const frames = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      // 返回 0/1/2 打分：2 = 有焦点且光标在可填控件里，1 = 有光标但窗口未聚焦
      func: () => {
        try {
          const el = document.activeElement;
          if (!el || el === document.body || el === document.documentElement) return 0;
          const tag = el.tagName;
          const type = String(el.type || '').toLowerCase();
          if (!(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable)) return 0;
          if (['hidden', 'submit', 'button', 'reset', 'image', 'file'].indexOf(type) !== -1) return 0;
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return 0;
          return document.hasFocus() ? 2 : 1;
        } catch (e) {
          return 0;
        }
      },
    });
    let best = null;
    (frames || []).forEach(function(f) {
      const score = (f && typeof f.result === 'number') ? f.result : 0;
      if (score <= 0) return;
      if (!best || score > best.score) best = { frameId: f.frameId, score: score };
    });
    return best ? best.frameId : null;
  } catch (e) {
    return null;
  }
}

// 鼠标正悬浮着某张表时，只有那个框架知道（子框架里的 hover 顶层页面看不见）。
// 快捷键的目标顺序：光标所在框架 > 鼠标正悬浮的框架 > 顶层页面。
const HOVER_FRAME_TTL_MS = 15000;
const hoverFrameByTab = new Map();

if (chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener(function(tabId) { hoverFrameByTab.delete(tabId); });
}
if (chrome.tabs && chrome.tabs.onUpdated) {
  chrome.tabs.onUpdated.addListener(function(tabId, info) {
    if (info && info.status === 'loading') hoverFrameByTab.delete(tabId);
  });
}

function rememberHoverFrame(tabId, frameId, hasTarget) {
  if (tabId == null) return;
  if (hasTarget) {
    hoverFrameByTab.set(tabId, { frameId: frameId || 0, at: Date.now() });
    return;
  }
  const rec = hoverFrameByTab.get(tabId);
  if (rec && rec.frameId === (frameId || 0)) hoverFrameByTab.delete(tabId);
}

function recentHoverFrame(tabId) {
  const rec = hoverFrameByTab.get(tabId);
  if (!rec) return null;
  if (Date.now() - rec.at > HOVER_FRAME_TTL_MS) {
    hoverFrameByTab.delete(tabId);
    return null;
  }
  return rec.frameId;
}

async function dispatchSmartTrigger(tabId, source) {
  const selection = await findFrameWithSelection(tabId);
  if (selection && selection.frameId !== 0) {
    chrome.tabs.sendMessage(
      tabId,
      { type: 'triggerAskSelection', selectionText: selection.text },
      { frameId: 0 },
      function() { if (chrome.runtime.lastError) {} }
    );
    return;
  }
  const focusFrame = source === 'shortcut' ? await findFrameWithFocus(tabId) : null;
  const hoverFrame = source === 'shortcut' ? recentHoverFrame(tabId) : null;
  const targetFrame = focusFrame != null ? focusFrame : (hoverFrame != null ? hoverFrame : 0);
  const options = source === 'shortcut' ? { frameId: targetFrame } : undefined;
  chrome.tabs.sendMessage(tabId, { type: 'triggerFill', source }, options, function() {
    if (chrome.runtime.lastError && options) {
      // 顶层框架没有内容脚本时退回广播，保持旧行为
      chrome.tabs.sendMessage(tabId, { type: 'triggerFill', source }, function() { if (chrome.runtime.lastError) {} });
    }
  });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'openSettings') {
    chrome.runtime.openOptionsPage();
  }
  if (info.menuItemId === 'aiFill' && tab && tab.id != null) {
    dispatchSmartTrigger(tab.id, 'contextMenu').catch(function() {});
  }
});

if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener(function(alarm) {
    if (alarm && alarm.name === LICENSE_STATUS_ALARM_NAME) {
      refreshLicenseStatus({ force: true }).catch(function() {});
    }
  });
}

// 快捷键状态：Chrome 只会在安装时"尝试"绑定 suggested_key，
// 一旦和其它扩展撞车就留空，用户不主动设就等于没有快捷键——所以要把真实状态读出来告诉用户。
async function refreshShortcutState() {
  try {
    if (!chrome.commands || !chrome.commands.getAll) return null;
    const cmds = await chrome.commands.getAll();
    const fill = cmds.find(c => c.name === 'ai-fill');
    const alt = cmds.find(c => c.name === 'ai-fill-alt');
    const fillKey = (fill && fill.shortcut) || '';
    const altKey = (alt && alt.shortcut) || '';
    const state = {
      primary: fillKey || altKey,
      missing: !(fillKey || altKey),
      fillKey,
      altKey,
      at: Date.now(),
    };
    await chrome.storage.local.set({ shortcutState: state });
    return state;
  } catch (e) {
    return null;
  }
}

// Keyboard shortcut: Ctrl+Shift+X（备用 Alt+Shift+F）触发填充
chrome.commands.onCommand.addListener((command) => {
  if (command === 'ai-fill' || command === 'ai-fill-alt') {
    refreshShortcutState().catch(function() {});
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        dispatchSmartTrigger(tabs[0].id, 'shortcut').catch(function() {});
      }
    });
  }
});

refreshShortcutState().catch(function() {});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'callAI') {
    handleCallAI(message).then(result => sendResponse({ result })).catch(err => sendResponse({ error: err.message }));
    return true;
  }
  if (message.type === 'askSelectionAI') {
    handleAskSelectionAI(message).then(result => sendResponse({ result })).catch(err => sendResponse({ error: err.message }));
    return true;
  }
  if (message.type === 'aiConfigStatus') {
    resolveAiConfig().then(status => sendResponse({ status })).catch(err => sendResponse({ error: err.message }));
    return true;
  }
  if (message.type === 'getShortcutState') {
    refreshShortcutState().then(state => sendResponse({ state })).catch(err => sendResponse({ error: err.message }));
    return true;
  }
  if (message.type === 'hoverFrameTarget') {
    const tabId = sender && sender.tab ? sender.tab.id : null;
    rememberHoverFrame(tabId, sender ? sender.frameId : 0, message.hasTarget === true);
    sendResponse({ ok: true });
    return;
  }
  if (message.type === 'warmLocalModel') {
    // 立即回掉，预热在后台继续跑（fetch 会让 Service Worker 保持存活）
    warmUpLocalModel().catch(function() {});
    sendResponse({ ok: true });
    return;
  }
  if (message.type === 'ensureLocalOrigin') {
    // 选项页的"检测/测试连接"直接发 fetch，先确保去 Origin 的规则已生效，否则 Ollama 会回 403 空响应
    ensureLocalAiOriginRule()
      .then(() => readLocalOriginRuleState())
      .then(state => sendResponse({
        ok: !!state.ready,
        staticRule: !!state.staticRule,
        dynamicRule: !!state.dynamicRule,
        needReload: !!state.needReload,
        rulesets: state.rulesets || [],
      }))
      .catch(err => sendResponse({ ok: false, needReload: true, error: err.message }));
    return true;
  }
  if (message.type === 'getStatus') {
    chrome.storage.sync.get(
      ['enabled', 'previewMode', 'totalCount', 'licenseActive', 'aiTotalUsage', 'licenseKey'],
      async (data) => {
        const profile = await new Promise(function(resolve) {
          chrome.storage.local.get(['profile'], function(d) { resolve(d.profile || {}); });
        });
        const DEFAULT_KEYS = ['name', 'email', 'phone', 'company', 'position', 'address', 'website', 'wechat'];
        const customCount = Object.keys(profile).filter(function(k) { return DEFAULT_KEYS.indexOf(k) === -1; }).length;
        let usage = data.aiTotalUsage || 0;
        let licenseActive = data.licenseActive === true;
        let licenseStatus = licenseActive ? 'active' : 'inactive';
        let licenseStatusCached = false;
        try {
          const sd = await refreshLicenseStatus({ force: false });
          if (sd && sd.ok) {
            licenseActive = sd.pro === true;
            licenseStatus = sd.status || licenseStatus;
            licenseStatusCached = sd.cached === true;
            if (typeof sd.usage === 'number') usage = sd.usage;
          } else if (sd && sd.status) {
            licenseActive = false;
            licenseStatus = sd.status;
          }
        } catch (e) {}
        const customFieldLimit = licenseActive ? MAX_CUSTOM_FIELD_LIMIT : FREE_CUSTOM_FIELD_LIMIT;
        sendResponse({
          enabled: data.enabled !== false,
          dailyCount: data.totalCount || 0,
          previewMode: data.previewMode !== false,
          licenseActive: licenseActive,
          licenseStatus: licenseStatus,
          licenseStatusCached: licenseStatusCached,
          aiTotalUsage: usage,
          aiTotalLimit: 10,
          aiTotalRemaining: licenseActive ? -1 : Math.max(0, 10 - usage),
          customFieldCount: customCount,
          customFieldLimit: customFieldLimit,
          customFieldRemaining: Math.max(0, customFieldLimit - customCount),
        });
      }
    );
    return true;
  }
});

function getDeviceId() {
  return new Promise(function(resolve) {
    chrome.storage.local.get(['affDeviceId'], function(d) {
      var id = d.affDeviceId || '';
      if (id) { resolve(id); return; }
      id = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      chrome.storage.local.set({ affDeviceId: id }, function() { resolve(id); });
    });
  });
}

function getBrowserProfileInfo() {
  return new Promise(function(resolve) {
    if (!chrome.identity || typeof chrome.identity.getProfileUserInfo !== 'function') {
      resolve({ profile_email: '', profile_id: '' });
      return;
    }
    try {
      chrome.identity.getProfileUserInfo(function(info) {
        resolve({ profile_email: (info && info.email) || '', profile_id: (info && info.id) || '' });
      });
    } catch (e) {
      resolve({ profile_email: '', profile_id: '' });
    }
  });
}

function normalizeDirectAiLicenseKey(licenseKey) {
  return String(licenseKey || '').replace(/\s+/g, '').toUpperCase();
}

function getDirectAiEntitlementCacheKey(deviceId, licenseKey) {
  var normalizedKey = normalizeDirectAiLicenseKey(licenseKey);
  if (!normalizedKey) return '';
  return String(deviceId || '') + '|' + normalizedKey;
}

function getSessionStorageArea() {
  return chrome.storage && chrome.storage.session ? chrome.storage.session : null;
}

function scheduleLicenseStatusRefresh() {
  if (!chrome.alarms || typeof chrome.alarms.create !== 'function') return;
  try {
    chrome.alarms.create(LICENSE_STATUS_ALARM_NAME, {
      periodInMinutes: LICENSE_STATUS_REFRESH_MINUTES,
      delayInMinutes: LICENSE_STATUS_REFRESH_MINUTES,
    });
  } catch (e) {}
}

function getStoredLicenseStatusCache() {
  return new Promise(function(resolve) {
    chrome.storage.local.get([LICENSE_STATUS_CACHE_STORAGE_KEY], function(d) {
      resolve((d && d[LICENSE_STATUS_CACHE_STORAGE_KEY]) || null);
    });
  });
}

function setStoredLicenseStatusCache(cache) {
  return new Promise(function(resolve) {
    var data = {};
    data[LICENSE_STATUS_CACHE_STORAGE_KEY] = cache;
    chrome.storage.local.set(data, function() { resolve(); });
  });
}

function removeStoredLicenseStatusCache() {
  return new Promise(function(resolve) {
    chrome.storage.local.remove([LICENSE_STATUS_CACHE_STORAGE_KEY], function() { resolve(); });
  });
}

function licenseStatusCacheMatches(cache, deviceId, licenseKey) {
  return cache &&
    cache.device_id === deviceId &&
    normalizeDirectAiLicenseKey(cache.license_key) === normalizeDirectAiLicenseKey(licenseKey);
}

function isLicenseStatusCacheFresh(cache) {
  return cache && Number(cache.next_check_at || 0) > Date.now();
}

function isLicenseStatusCacheWithinGrace(cache) {
  var checkedAt = Number(cache && cache.checked_at) || 0;
  return checkedAt > 0 && Date.now() - checkedAt <= LICENSE_STATUS_GRACE_MS;
}

function normalizeLicenseStatusResponse(data) {
  var status = data && data.status ? String(data.status) : (data && data.pro === true ? 'active' : 'inactive');
  var pro = data && data.pro === true && status === 'active';
  return {
    ok: data && data.ok === true,
    pro: pro,
    status: status,
    usage: typeof (data && data.usage) === 'number' ? data.usage : undefined,
    nextCheckSeconds: Math.max(60, Number(data && data.next_check_seconds) || LICENSE_STATUS_REFRESH_MS / 1000),
  };
}

async function applyLicenseStatus(deviceId, licenseKey, info) {
  var now = Date.now();
  var cache = {
    device_id: deviceId,
    license_key: licenseKey || '',
    pro: info.pro === true,
    status: info.status || (info.pro ? 'active' : 'inactive'),
    checked_at: now,
    next_check_at: now + Math.max(60, Number(info.nextCheckSeconds) || LICENSE_STATUS_REFRESH_MS / 1000) * 1000,
  };
  if (typeof info.usage === 'number') cache.usage = info.usage;
  await setStoredLicenseStatusCache(cache);
  var syncPatch = { licenseActive: cache.pro };
  if (typeof info.usage === 'number') syncPatch.aiTotalUsage = info.usage;
  chrome.storage.sync.set(syncPatch);
  await syncCachedDirectAiEntitlement(deviceId, licenseKey || '', cache.pro, info.usage);
  return cache;
}

async function refreshLicenseStatus(options) {
  var opts = options || {};
  const st = await chrome.storage.sync.get(['licenseKey', 'aiTotalUsage', 'licenseActive']);
  const deviceId = await getDeviceId();
  const licenseKey = st.licenseKey || '';
  const cache = await getStoredLicenseStatusCache();
  if (!opts.force && licenseStatusCacheMatches(cache, deviceId, licenseKey) && isLicenseStatusCacheFresh(cache)) {
    var cachedUsage = typeof cache.usage === 'number' ? cache.usage : (st.aiTotalUsage || 0);
    if (typeof st.aiTotalUsage === 'number' && st.aiTotalUsage > cachedUsage) {
      cachedUsage = st.aiTotalUsage;
      cache.usage = cachedUsage;
      await setStoredLicenseStatusCache(cache);
    }
    return {
      ok: true,
      cached: true,
      pro: cache.pro === true,
      status: cache.status || (cache.pro ? 'active' : 'inactive'),
      usage: cachedUsage,
      grace: false,
    };
  }
  if (!normalizeDirectAiLicenseKey(licenseKey)) {
    await removeStoredLicenseStatusCache();
    chrome.storage.sync.set({ licenseActive: false });
    await clearCachedDirectAiEntitlement();
    return { ok: true, pro: false, status: 'missing_license', usage: st.aiTotalUsage || 0 };
  }
  let resp;
  try {
    resp = await fetch(LICENSE_SERVICE_URL + '/api/ai/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: deviceId, license_key: licenseKey }),
    });
  } catch (e) {
    if (licenseStatusCacheMatches(cache, deviceId, licenseKey) && cache.pro === true && isLicenseStatusCacheWithinGrace(cache)) {
      return { ok: true, cached: true, grace: true, pro: true, status: cache.status || 'active', usage: cache.usage };
    }
    chrome.storage.sync.set({ licenseActive: false });
    await clearCachedDirectAiEntitlement(getDirectAiEntitlementCacheKey(deviceId, licenseKey));
    return { ok: false, pro: false, status: 'network_error', error: e.message };
  }
  const data = await resp.json();
  if (!resp.ok || !data || data.ok !== true) {
    var errorStatus = (data && data.status) || (data && data.error) || ('http_' + resp.status);
    if (resp.status >= 500 && licenseStatusCacheMatches(cache, deviceId, licenseKey) && cache.pro === true && isLicenseStatusCacheWithinGrace(cache)) {
      return { ok: true, cached: true, grace: true, pro: true, status: cache.status || 'active', usage: cache.usage };
    }
    await applyLicenseStatus(deviceId, licenseKey, {
      pro: false,
      status: errorStatus,
      usage: typeof (data && data.usage) === 'number' ? data.usage : st.aiTotalUsage,
      nextCheckSeconds: LICENSE_STATUS_REFRESH_MS / 1000,
    });
    return { ok: false, pro: false, status: errorStatus };
  }
  const info = normalizeLicenseStatusResponse(data);
  const updated = await applyLicenseStatus(deviceId, licenseKey, info);
  return {
    ok: true,
    pro: updated.pro,
    status: updated.status,
    usage: typeof updated.usage === 'number' ? updated.usage : (st.aiTotalUsage || 0),
  };
}

function getSessionDirectAiEntitlementCache() {
  return new Promise(function(resolve) {
    var sessionStorage = getSessionStorageArea();
    if (!sessionStorage) { resolve(null); return; }
    try {
      sessionStorage.get([DIRECT_AI_ENTITLEMENT_CACHE_STORAGE_KEY], function(d) {
        if (chrome.runtime && chrome.runtime.lastError) { resolve(null); return; }
        resolve((d && d[DIRECT_AI_ENTITLEMENT_CACHE_STORAGE_KEY]) || null);
      });
    } catch (e) {
      resolve(null);
    }
  });
}

function setSessionDirectAiEntitlementCache(value) {
  return new Promise(function(resolve) {
    var sessionStorage = getSessionStorageArea();
    if (!sessionStorage) { resolve(); return; }
    var data = {};
    data[DIRECT_AI_ENTITLEMENT_CACHE_STORAGE_KEY] = value;
    try {
      sessionStorage.set(data, function() { resolve(); });
    } catch (e) {
      resolve();
    }
  });
}

function removeSessionDirectAiEntitlementCache() {
  return new Promise(function(resolve) {
    var sessionStorage = getSessionStorageArea();
    if (!sessionStorage) { resolve(); return; }
    try {
      sessionStorage.remove([DIRECT_AI_ENTITLEMENT_CACHE_STORAGE_KEY], function() { resolve(); });
    } catch (e) {
      resolve();
    }
  });
}

async function getCachedDirectAiEntitlement(cacheKey) {
  if (!cacheKey) return null;
  if (directAiEntitlementMemoryCache &&
      directAiEntitlementMemoryCache.cacheKey === cacheKey &&
      directAiEntitlementMemoryCache.pro === true) {
    return directAiEntitlementMemoryCache;
  }
  var cached = await getSessionDirectAiEntitlementCache();
  if (cached && cached.cacheKey === cacheKey && cached.pro === true) {
    directAiEntitlementMemoryCache = cached;
    return cached;
  }
  return null;
}

async function setCachedDirectAiEntitlement(cacheKey, usage) {
  if (!cacheKey) return;
  var cached = {
    cacheKey: cacheKey,
    pro: true,
    cachedAt: Date.now(),
  };
  if (typeof usage === 'number') cached.usage = usage;
  directAiEntitlementMemoryCache = cached;
  await setSessionDirectAiEntitlementCache(cached);
}

async function clearCachedDirectAiEntitlement(cacheKey) {
  var cached = directAiEntitlementMemoryCache || (await getSessionDirectAiEntitlementCache());
  if (!cacheKey || (cached && cached.cacheKey === cacheKey)) {
    directAiEntitlementMemoryCache = null;
    await removeSessionDirectAiEntitlementCache();
  }
}

async function syncCachedDirectAiEntitlement(deviceId, licenseKey, isPro, usage) {
  var cacheKey = getDirectAiEntitlementCacheKey(deviceId, licenseKey);
  if (isPro === true) {
    await setCachedDirectAiEntitlement(cacheKey, usage);
  } else {
    await clearCachedDirectAiEntitlement(cacheKey);
  }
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
      // Ollama 原生接口（/api/chat、/api/generate）默认按 NDJSON 流式返回，改写成 OpenAI 兼容路径才能直接解析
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
  return s.slice(0, 220);
}

function shouldRetryChatStatus(status) {
  return status === 400 || status === 404 || status === 422 || status === 500;
}

function singleUserMessages(systemPrompt, userMessage) {
  return [{ role: 'user', content: systemPrompt + '\n\n' + userMessage }];
}

function buildChatRequestVariants(model, messages, systemPrompt, userMessage, maxTokens, disableThinking, keepAlive) {
  var m = model || 'gpt-4o-mini';
  var budget = Number(maxTokens) || 4000;
  var list = [];
  // 本地 thinking 模型（qwen3.5 等）默认会先生成上千 token 的思考过程，同一道 8 字段填表题
  // 思考开着要 14s，关掉只要 1.6s，结果一致。Ollama 的 /v1 支持 reasoning_effort: "none"。
  if (disableThinking) {
    var fastBody = { model: m, messages: messages, temperature: 0.1, max_tokens: budget, reasoning_effort: 'none' };
    // keep_alive 只有 Ollama 认，避免空闲 5 分钟后重新加载模型（冷启动约 3 秒）
    if (keepAlive) list.push({ name: 'fast_no_thinking_keep_alive', body: Object.assign({ keep_alive: keepAlive }, fastBody) });
    list.push({ name: 'fast_no_thinking', body: fastBody });
  }
  list.push({ name: 'standard', body: { model: m, messages: messages, temperature: 0.1, max_tokens: budget } });
  list.push({ name: 'no_temperature', body: { model: m, messages: messages, max_tokens: budget } });
  list.push({ name: 'max_completion_tokens', body: { model: m, messages: messages, max_completion_tokens: budget } });
  list.push({ name: 'minimal', body: { model: m, messages: messages } });
  list.push({ name: 'single_user', body: { model: m, messages: singleUserMessages(systemPrompt, userMessage), max_tokens: budget } });
  list.push({ name: 'single_user_minimal', body: { model: m, messages: singleUserMessages(systemPrompt, userMessage) } });
  return list;
}

const LOCAL_CHAT_PATH = '/v1/chat/completions';

// 候选地址：原地址 → https 降级为 http → 同源的标准兼容路径
function localChatEndpointCandidates(chatUrl) {
  var out = [];
  var add = function(u) { var s = String(u || ''); if (s && out.indexOf(s) === -1) out.push(s); };
  var url;
  try { url = new URL(chatUrl); } catch (e) { return out; }
  add(url.toString());
  try {
    if (url.protocol === 'https:') {
      var httpUrl = new URL(url.toString());
      httpUrl.protocol = 'http:';
      add(httpUrl.toString());
    }
  } catch (e) {}
  try { add(url.origin + LOCAL_CHAT_PATH); } catch (e) {}
  return out;
}

function collectModelNames(payload) {
  var out = [];
  var push = function(v) { if (v && typeof v === 'string' && out.indexOf(v) === -1) out.push(v); };
  if (!payload) return out;
  (payload.data || []).forEach(function(m) { push(m && (m.id || m.name || m.model)); });
  (payload.models || []).forEach(function(m) { push(typeof m === 'string' ? m : (m && (m.name || m.id || m.model))); });
  return out;
}

async function probeLocalService(chatUrl, timeoutMs) {
  var origin;
  try { origin = new URL(chatUrl).origin; } catch (e) { return null; }
  var probes = [origin + '/api/tags', origin + '/v1/models'];
  for (var i = 0; i < probes.length; i++) {
    var ctrl = new AbortController();
    var timer = setTimeout(function() { ctrl.abort(); }, Number(timeoutMs) || 1800);
    try {
      var resp = await fetch(probes[i], { method: 'GET', signal: ctrl.signal });
      if (resp.ok) {
        var data = await resp.json();
        return { url: chatUrl, via: probes[i], models: collectModelNames(data) };
      }
    } catch (e) {
      // 探不动就换下一个候选，不在这里报错
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

async function repairLocalChatEndpoint(failedUrl) {
  var candidates = localChatEndpointCandidates(failedUrl);
  var tried = [];
  for (var i = 0; i < candidates.length; i++) {
    var cand = candidates[i];
    if (cand === failedUrl) continue;
    tried.push(cand);
    var probe = await probeLocalService(cand, 1800);
    if (probe && probe.url) {
      console.warn('[AIFF] local model endpoint repaired:', failedUrl, '->', probe.url);
      persistLocalEndpointFix(probe.url);
      return probe.url;
    }
  }
  return '';
}

// 只纠正本地地址，别把云端服务商的地址一起改掉
function persistLocalEndpointFix(fixedUrl) {
  try {
    storageGetPromise(chrome.storage.sync, ['apiEndpoint']).then(function(syncData) {
      if (!syncData || isLocalAiEndpoint(syncData.apiEndpoint || '')) {
        chrome.storage.sync.set({ apiEndpoint: fixedUrl });
      }
    }).catch(function() {});
    storageGetPromise(chrome.storage.local, ['apiProviderConfigs']).then(function(localData) {
      var configs = (localData && localData.apiProviderConfigs && typeof localData.apiProviderConfigs === 'object')
        ? localData.apiProviderConfigs
        : null;
      if (!configs) return;
      var changed = false;
      Object.keys(configs).forEach(function(provider) {
        var cfg = configs[provider];
        if (cfg && typeof cfg === 'object' && isLocalAiEndpoint(cfg.apiEndpoint || '')) {
          cfg.apiEndpoint = fixedUrl;
          changed = true;
        }
      });
      if (changed) chrome.storage.local.set({ apiProviderConfigs: configs });
    }).catch(function() {});
  } catch (e) {}
}

async function fetchCompatibleChatCompletion(endpoint, apiKey, model, messages, systemPrompt, userMessage, options) {
  var opts = options || {};
  var url = normalizeChatCompletionsEndpoint(endpoint);
  var isLocal = isLocalAiEndpoint(url);
  // 本地服务对 Origin 白名单很敏感，发请求前确保去 Origin 的规则已生效
  if (isLocal) await ensureLocalAiOriginRule();
  var timeoutMs = Number(opts.timeoutMs) || (isLocal ? AI_LOCAL_REQUEST_TIMEOUT_MS : AI_REQUEST_TIMEOUT_MS);
  // 本地模型：默认关闭思考模式（快 8-9 倍），不支持该参数的服务由变体重试链兜底
  var keepAlive = /:11434(?:[/?]|$)/.test(url) ? '30m' : '';
  var variants = buildChatRequestVariants(model, messages, systemPrompt, userMessage, isLocal ? 8192 : 4000, isLocal, keepAlive);
  var headers = { 'Content-Type': 'application/json' };
  // 本地模型服务不校验 Key，为空时不要发送 Authorization，避免部分服务直接拒绝空 Bearer
  if (apiKey) headers['Authorization'] = 'Bearer ' + apiKey;
  var errors = [];
  var repaired = false;
  for (var i = 0; i < variants.length; i++) {
    var variant = variants[i];
    var resp;
    var ctrl = new AbortController();
    var timer = setTimeout(function() { ctrl.abort(); }, timeoutMs);
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers: headers,
        body: JSON.stringify(variant.body),
        signal: ctrl.signal,
      });
    } catch (e) {
      var aborted = e && (e.name === 'AbortError' || /aborted/i.test(String(e.message || '')));
      if (aborted) {
        throw new Error('model_timeout: 模型 ' + Math.round(timeoutMs / 1000) + ' 秒没有响应（' + url + '）');
      }
      // 本地服务"明明在跑却连不上"，多半是协议/端口/路径写错了：探一遍候选地址，改对了就重试一次
      if (isLocal && !repaired) {
        repaired = true;
        var fixedUrl = await repairLocalChatEndpoint(url);
        if (fixedUrl) {
          url = fixedUrl;
          isLocal = isLocalAiEndpoint(url);
          keepAlive = /:11434(?:[/?]|$)/.test(url) ? '30m' : '';
          i = -1;
          continue;
        }
      }
      var triedList = isLocal ? localChatEndpointCandidates(url).join('、') : url;
      throw new Error((isLocal
        ? '无法连接本地模型服务（已尝试 ' + triedList + '，服务可能没启动或端口不对）: '
        : '无法连接 AI 服务（' + url + '）: ') + (e && e.message ? e.message : e));
    } finally {
      clearTimeout(timer);
    }
    if (resp.ok) return resp.json();
    var body = await resp.text();
    if (resp.status === 403 && isLocal && !String(body || '').trim()) {
      // Ollama 的 Origin 白名单拒绝在这种情况返回空 403
      var originState = await readLocalOriginRuleState().catch(function() { return null; });
      errors.push(originState && originState.needReload
        ? '本地模型拒绝了扩展请求（HTTP 403 空响应）：随包的放行规则还没生效。请打开 chrome://extensions，点本扩展的「重新加载」（只需一次）后重试'
        : '本地模型拒绝了扩展请求（HTTP 403 空响应）：放行规则未生效，请重新加载扩展，或设置 OLLAMA_ORIGINS=* 后重启 ollama');
    } else {
      errors.push('HTTP ' + resp.status + ' (' + variant.name + '): ' + compactErrorBody(body));
    }
    if (!shouldRetryChatStatus(resp.status)) break;
  }
  throw new Error('API error: ' + errors.join(' | '));
}

function getChatResponseText(data) {
  var choice = data && data.choices && data.choices[0];
  var msg = choice && choice.message;
  // Ollama 的 thinking 模型会把思考放在 message.reasoning，content 可能为空
  var content = msg && (msg.content || msg.reasoning_content || msg.reasoning);
  if (Array.isArray(content)) {
    content = content.map(function(part) {
      if (typeof part === 'string') return part;
      return part && (part.text || part.content || '');
    }).join('');
  }
  if (!content && choice && choice.text) content = choice.text;
  if (!content && data && data.output_text) content = data.output_text;
  return String(content || '');
}

function extractJsonObject(text) {
  var start = String(text || '').indexOf('{');
  while (start >= 0) {
    var depth = 0, inStr = false, escaped = false;
    for (var i = start; i < text.length; i++) {
      var c = text[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) return text.slice(start, i + 1); }
    }
    start = text.indexOf('{', start + 1);
  }
  return null;
}

// 小模型输出被截断（finish_reason=length / max_tokens 用尽）时，尽量把 JSON 补全成一个可解析对象
function repairTruncatedJson(str) {
  var s = String(str || '');
  var inStr = false, escaped = false, depthObj = 0, depthArr = 0;
  for (var i = 0; i < s.length; i++) {
    var c = s[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depthObj++;
    else if (c === '}') depthObj--;
    else if (c === '[') depthArr++;
    else if (c === ']') depthArr--;
  }
  var out = s;
  if (inStr) out += '"';
  out = out.replace(/,\s*"[^"]*"\s*:\s*"?\s*$/, '').replace(/,\s*$/, '');
  while (depthArr-- > 0) out += ']';
  while (depthObj-- > 0) out += '}';
  return out;
}

function parseAIJsonResult(data) {
  var content = getChatResponseText(data);
  console.log('[AIFF] Raw (' + content.length + ' chars):', content.slice(0, 400));
  var clean = content
    .replace(/\{\{\s*JSON\s*\}?\}?/gi, '')
    .replace(/\{\{\s*\/JSON\s*\}?\}?/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();
  var jsonStr = extractJsonObject(clean);
  if (!jsonStr) {
    var braceStart = clean.indexOf('{');
    if (braceStart >= 0) {
      try {
        var repairedOnly = JSON.parse(repairTruncatedJson(clean.slice(braceStart)));
        console.warn('[AIFF] Recovered truncated JSON');
        return repairedOnly;
      } catch (e) {}
    }
    console.error('[AIFF] No JSON in:', content.slice(0, 400));
    throw new Error('AI returned no valid JSON. Please try again.');
  }
  try {
    console.log('[AIFF] Parsing (' + jsonStr.length + ' chars):', jsonStr.slice(0, 200));
    return JSON.parse(jsonStr);
  } catch (e) {
    try {
      var repaired = JSON.parse(repairTruncatedJson(jsonStr));
      console.warn('[AIFF] Recovered truncated JSON after parse error');
      return repaired;
    } catch (e2) {}
    console.error('[AIFF] Parse error:', e.message, '|', jsonStr.slice(0, 400));
    throw new Error('AI JSON parse failed. Please try again.');
  }
}

function isCustomApiProvider(provider) {
  return String(provider || '').toLowerCase() === 'custom';
}

function isLocalClientHost(hostname) {
  return isLocalHostName(hostname);
}

function assertClientAiEndpointAllowed(endpoint) {
  var normalized = normalizeChatCompletionsEndpoint(endpoint);
  if (!normalized) throw new Error('请先在设置中选择模型服务并填写 API 地址');
  var url;
  try {
    url = new URL(normalized);
  } catch (e) {
    throw new Error('Invalid API endpoint: ' + normalized);
  }
  if (url.protocol === 'https:') return normalized;
  if (url.protocol === 'http:' && isLocalHostName(url.hostname)) return normalized;
  throw new Error('自定义 API 直连需要 HTTPS（本机或局域网内的本地模型端点除外）');
}

async function syncDirectAiUsage(msg, options) {
  const opts = options || {};
  const st = await chrome.storage.sync.get(['licenseKey']);
  const deviceId = await getDeviceId();
  const licenseKey = st.licenseKey || '';
  const cacheKey = getDirectAiEntitlementCacheKey(deviceId, licenseKey);
  if (opts.requirePro === true && !normalizeDirectAiLicenseKey(licenseKey)) {
    chrome.storage.sync.set({ licenseActive: false });
    await clearCachedDirectAiEntitlement();
    throw new Error('pro_required');
  }
  if (opts.requirePro === true) {
    const status = await refreshLicenseStatus({ force: false });
    if (!status || status.pro !== true) {
      chrome.storage.sync.set({ licenseActive: false });
      await clearCachedDirectAiEntitlement(cacheKey);
      throw new Error((status && status.status) || 'pro_required');
    }
  }
  if (opts.requirePro === true && opts.consume !== true) {
    const cached = await getCachedDirectAiEntitlement(cacheKey);
    if (cached) {
      chrome.storage.sync.set({ licenseActive: true });
      return { ok: true, pro: true, usage: cached.usage, cached: true };
    }
  }
  const profileInfo = await getBrowserProfileInfo();
  let resp;
  try {
    resp = await fetch(LICENSE_SERVICE_URL + '/api/ai/direct-usage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        license_key: licenseKey,
        device_id: deviceId,
        profile_email: profileInfo.profile_email,
        profile_id: profileInfo.profile_id,
        consume: opts.consume === true,
        require_pro: opts.requirePro === true,
      }),
    });
  } catch (e) {
    throw new Error('Could not connect to license service (' + LICENSE_SERVICE_URL + '): ' + e.message);
  }
  const data = await resp.json();
  if (typeof data.usage === 'number') {
    chrome.storage.sync.set({ aiTotalUsage: data.usage });
  }
  if (typeof data.pro === 'boolean') {
    chrome.storage.sync.set({ licenseActive: data.pro === true });
  }
  if (!data || data.ok !== true) {
    await clearCachedDirectAiEntitlement(cacheKey);
    throw new Error((data && data.error) || 'AI usage check failed');
  }
  if (opts.requirePro === true && data.pro === true) {
    await setCachedDirectAiEntitlement(cacheKey, data.usage);
  } else if (opts.requirePro === true && data.pro === false) {
    await clearCachedDirectAiEntitlement(cacheKey);
  }
  return data;
}

function shouldCountDirectAiUsage(msg, result) {
  if (msg.surveyMode === true) return true;
  const profile = msg.profile && typeof msg.profile === 'object' ? msg.profile : {};
  const profileVals = Object.values(profile).filter(function(v) { return v && String(v).length > 0; });
  return Object.values(result || {}).some(function(v) {
    return v && profileVals.indexOf(v) === -1;
  });
}

function chatEndpointFor(msg) {
  var raw = String((msg && msg.apiEndpoint) || '').trim();
  // 选中本地服务商但地址留空时，直接用该服务商的默认地址（如 Ollama 的 127.0.0.1:11434）
  if (!raw && msg && isLocalProviderId(msg.apiProvider)) {
    raw = String((PROVIDER_DEFAULTS[msg.apiProvider] || {}).url || '').trim();
  }
  return normalizeChatCompletionsEndpoint(raw);
}

// 本地模型第一次调用要把模型加载进显存（实测冷启动 3.6s，常驻后 0.55s）。
// 页面出现表单/按钮时先发一个空 prompt 的预热请求，让用户按快捷键时模型已经在内存里。
const LOCAL_WARM_COOLDOWN_MS = 8 * 60 * 1000;
let localWarmKey = '';
let localWarmAt = 0;

async function warmUpLocalModel() {
  try {
    const status = await resolveAiConfig();
    if (!status || !status.ready || !status.isLocal || !status.model) return { ok: false, reason: 'not_local' };
    const endpoint = normalizeChatCompletionsEndpoint(status.endpoint);
    let origin = '';
    try { origin = new URL(endpoint).origin; } catch (e) { return { ok: false, reason: 'bad_url' }; }
    if (!isLocalAiEndpoint(endpoint)) return { ok: false, reason: 'not_local_host' };
    // 只有 Ollama 支持"空 prompt + keep_alive"式预热，其它本地服务不猜接口
    if (!/:11434(?:\/|$)/.test(endpoint) && !/:11434$/.test(origin)) return { ok: false, reason: 'unsupported' };
    const key = origin + '|' + status.model;
    if (key === localWarmKey && Date.now() - localWarmAt < LOCAL_WARM_COOLDOWN_MS) return { ok: true, cached: true };
    localWarmKey = key;
    localWarmAt = Date.now();
    await ensureLocalAiOriginRule();
    const ctrl = new AbortController();
    const timer = setTimeout(function() { ctrl.abort(); }, 90000);
    try {
      await fetch(origin + '/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: status.model, prompt: '', keep_alive: '30m', stream: false }),
        signal: ctrl.signal,
      });
    } catch (e) {
      // 预热失败不影响正常填充：真实请求会自己重试
    } finally {
      clearTimeout(timer);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: 'error' };
  }
}

async function handleAskSelectionAI(msg) {
  const text = String(msg.selectionText || '').replace(/\s+/g, ' ').trim();
  if (!text) throw new Error('no_selection');
  const normalizedEndpoint = chatEndpointFor(msg);
  const directEndpoint = assertClientAiEndpointAllowed(normalizedEndpoint);
  const clippedText = text.length > 6000 ? text.slice(0, 6000) + '\n\n[Text truncated]' : text;
  const systemPrompt = [
    'You are a concise reading and writing assistant.',
    'The user selected text on a web page and asked for help.',
    'Answer in the same language as the selected text when possible.',
    'If the text is a question, answer it directly.',
    'If the text is a passage, summarize key points and provide useful analysis.',
    'Do not mention browser internals or extension implementation details.',
  ].join(' ');
  const userMessage = 'Selected text:\n' + clippedText + '\n\nProvide a helpful answer or analysis:';
  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userMessage },
  ];
  const data = await fetchCompatibleChatCompletion(directEndpoint, msg.apiKey, msg.apiModel, messages, systemPrompt, userMessage);
  const answer = getChatResponseText(data).trim();
  if (!answer) throw new Error('AI returned an empty answer. Please try again.');
  return {
    question: text,
    answer: answer,
  };
}

function quotePromptValue(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\s+/g, ' ').trim();
}

function normalizeProfileKey(key) {
  return String(key || '').toLowerCase().replace(/[\s:：*（）()\-_/\\]+/g, '');
}

function isSensitiveProfileKey(key) {
  const raw = String(key || '').toLowerCase();
  const norm = normalizeProfileKey(key);
  if (/密码|口令|令牌|密钥|私钥|许可证|激活码|管理员/.test(raw)) return true;
  return /password|pwd|token|secret|apikey|authorization|bearer|license|licence|privatekey|accesskey|admintoken|adminkey/.test(norm);
}

function fieldNeedsLocationContext(field) {
  const hint = [
    field && field.label,
    field && field.labelSummary,
    field && field.questionText,
    field && field.placeholder,
    field && field.name,
    field && field.id,
  ].filter(Boolean).join(' ').toLowerCase();
  return /地址|所在地|位置|定位|城市|地区|省份|省市|国家|邮编|邮政|天气|气温|温度|出行|通勤|旅行|旅游|活动|穿衣|address|location|city|region|province|country|postal|zip|weather|temperature|travel|commute|activity/.test(hint);
}

function shouldAttachLocationContext(msg, fields) {
  return msg &&
    msg.locationContext === true &&
    msg.aiRecommend === true &&
    msg.surveyMode !== true &&
    Array.isArray(fields) &&
    fields.some(fieldNeedsLocationContext);
}

function weatherCodeText(code) {
  const map = {
    0: 'clear',
    1: 'mainly clear',
    2: 'partly cloudy',
    3: 'overcast',
    45: 'fog',
    48: 'depositing rime fog',
    51: 'light drizzle',
    53: 'moderate drizzle',
    55: 'dense drizzle',
    61: 'slight rain',
    63: 'moderate rain',
    65: 'heavy rain',
    71: 'slight snow',
    73: 'moderate snow',
    75: 'heavy snow',
    80: 'rain showers',
    95: 'thunderstorm',
  };
  return map[Number(code)] || ('weather code ' + code);
}

async function fetchJsonWithTimeout(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(function() { ctrl.abort(); }, timeoutMs || 5000);
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

function sanitizeLocationWeatherContext(ctx) {
  if (!ctx || typeof ctx !== 'object') return null;
  const city = String(ctx.city || '').trim();
  const region = String(ctx.region || '').trim();
  const country = String(ctx.country || '').trim();
  if (!city && !region && !country) return null;
  const weather = ctx.weather && typeof ctx.weather === 'object' ? ctx.weather : {};
  return {
    city: city,
    region: region,
    country: country,
    timezone: String(ctx.timezone || '').trim(),
    weather: {
      temperature: typeof weather.temperature === 'number' ? weather.temperature : null,
      windspeed: typeof weather.windspeed === 'number' ? weather.windspeed : null,
      condition: String(weather.condition || '').trim(),
    },
  };
}

function formatLocationWeatherContext(ctx) {
  const safe = sanitizeLocationWeatherContext(ctx);
  if (!safe) return '';
  const lines = [];
  const loc = [safe.city, safe.region, safe.country].filter(Boolean).join(', ');
  if (loc) lines.push('- approximate_location: ' + loc);
  if (safe.timezone) lines.push('- timezone: ' + safe.timezone);
  if (safe.weather) {
    const parts = [];
    if (typeof safe.weather.temperature === 'number') parts.push(safe.weather.temperature + '°C');
    if (safe.weather.condition) parts.push(safe.weather.condition);
    if (typeof safe.weather.windspeed === 'number') parts.push('wind ' + safe.weather.windspeed + ' km/h');
    if (parts.length) lines.push('- current_weather: ' + parts.join(', '));
  }
  return lines.join('\n');
}

function profileLocationEntries(profile) {
  const out = [];
  Object.keys(profile || {}).forEach(function(key) {
    if (isSensitiveProfileKey(key)) return;
    const rawKey = String(key || '');
    const norm = normalizeProfileKey(rawKey);
    if (!/地址|所在地|位置|城市|地区|省份|省市|国家|邮编|邮政|address|location|city|region|province|country|postal|zip/.test(rawKey.toLowerCase() + ' ' + norm)) return;
    const value = profile[key];
    if (value === undefined || value === null || String(value).trim() === '') return;
    out.push({ key: rawKey, value: String(value).trim() });
  });
  return out.slice(0, 6);
}

function formatProfileLocationContext(profile) {
  const entries = profileLocationEntries(profile);
  if (!entries.length) return '';
  return entries.map(function(e) {
    const val = e.value.length > 120 ? e.value.slice(0, 120) + '...' : e.value;
    return '- ' + e.key + ': ' + val;
  }).join('\n');
}

async function getLocationWeatherContext() {
  const cached = await storageGetPromise(chrome.storage.local, [LOCATION_CONTEXT_CACHE_STORAGE_KEY]);
  const cache = cached[LOCATION_CONTEXT_CACHE_STORAGE_KEY];
  if (cache && cache.value && Date.now() - (cache.ts || 0) < LOCATION_CONTEXT_CACHE_MS) {
    return sanitizeLocationWeatherContext(cache.value);
  }
  const geo = await fetchJsonWithTimeout('https://ipwho.is/', 5000);
  if (!geo || geo.success === false) throw new Error((geo && geo.message) || 'IP location lookup failed');
  const lat = Number(geo.latitude);
  const lon = Number(geo.longitude);
  let weather = {};
  if (isFinite(lat) && isFinite(lon)) {
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + encodeURIComponent(lat) +
      '&longitude=' + encodeURIComponent(lon) + '&current_weather=true&timezone=auto';
    const data = await fetchJsonWithTimeout(url, 5000);
    const current = data && data.current_weather ? data.current_weather : {};
    weather = {
      temperature: typeof current.temperature === 'number' ? current.temperature : null,
      windspeed: typeof current.windspeed === 'number' ? current.windspeed : null,
      condition: current.weathercode !== undefined ? weatherCodeText(current.weathercode) : '',
    };
  }
  const value = sanitizeLocationWeatherContext({
    city: geo.city,
    region: geo.region,
    country: geo.country,
    timezone: geo.timezone && (geo.timezone.id || geo.timezone),
    weather: weather,
  });
  if (value) {
    await storageSetPromise(chrome.storage.local, {
      [LOCATION_CONTEXT_CACHE_STORAGE_KEY]: { ts: Date.now(), value: value },
    });
  }
  return value;
}

async function maybeAttachLocationContext(msg, fields) {
  if (msg && Object.prototype.hasOwnProperty.call(msg, 'locationContextData')) return msg;
  if (!shouldAttachLocationContext(msg, fields)) return msg;
  try {
    const ctx = await getLocationWeatherContext();
    if (!ctx) return msg;
    return Object.assign({}, msg, { locationContextData: ctx });
  } catch (err) {
    console.warn('[AIFF] location/weather context unavailable:', err && err.message ? err.message : err);
    return msg;
  }
}

function buildFillPrompt(fields, profile, aiRecommend, surveyMode, locationContextData) {
  const fieldDescriptions = fields.map((f, i) => {
    if (surveyMode) {
      const q = f.questionText || f.question || f.label || ('Question ' + i);
      const qs = f.questionSummary || f.labelSummary || '';
      const parts = ['Question ' + i + ': "' + quotePromptValue(q) + '"'];
      if (qs && qs !== q) parts.push('summary: "' + quotePromptValue(qs) + '"');
      const typeLabel = f.type === 'radio' ? 'single-choice'
        : f.type === 'checkbox' ? 'multiple-choice'
        : f.type === 'textarea' ? 'fill-in'
        : f.type === 'select' ? 'dropdown'
        : (f.type || 'unknown');
      parts.push('type: ' + typeLabel);
      if (f.radioOptions) parts.push('options: [' + f.radioOptions + ']');
      else if (f.checkboxOptions) parts.push('options: [' + f.checkboxOptions + ']');
      else if (f.options) parts.push('options: [' + f.options + ']');
      return parts.join('\n  ');
    }
    const parts = [];
    if (f.labelSummary && f.labelSummary !== f.label) parts.push('label_summary: "' + quotePromptValue(f.labelSummary) + '"');
    if (f.label) parts.push('label: "' + quotePromptValue(f.label) + '"');
    if (f.type) parts.push('type: "' + quotePromptValue(f.type) + '"');
    if (f.placeholder) parts.push('placeholder: "' + quotePromptValue(f.placeholder) + '"');
    if (f.name) parts.push('name: "' + quotePromptValue(f.name) + '"');
    if (f.required) parts.push('required: true');
    if (f.options) parts.push('options: [' + f.options + ']');
    if (f.type === 'radio' && f.radioOptions) parts.push('options: [' + f.radioOptions + ']');
    if (f.type === 'checkbox' && f.checkboxOptions) parts.push('options: [' + f.checkboxOptions + ']');
    return 'Field ' + i + ': ' + parts.join(', ');
  }).join('\n');

  const profileEntries = Object.entries(profile || {}).filter(e => e[1]).map(function(e) {
    var val = String(e[1]);
    if (val.length > 80) val = val.slice(0, 80) + '...';
    return [e[0], val];
  });
  const profileStr = profileEntries.length > 0
    ? profileEntries.map(e => '- ' + e[0] + ': ' + e[1]).join('\n')
    : '(未设置个人信息)';
  const profileLocationStr = !surveyMode && aiRecommend ? formatProfileLocationContext(profile) : '';
  const profileLocationBlock = profileLocationStr
    ? '\n\nProfile Location Context (user-provided; highest priority for location/address fields):\n' + profileLocationStr
    : '';
  const locationContextStr = !surveyMode && aiRecommend ? formatLocationWeatherContext(locationContextData) : '';
  const locationContextBlock = locationContextStr
    ? '\n\nIP Location/Weather Context (coarse fallback; may reflect ISP/VPN/proxy location; never output the IP):\n' + locationContextStr
    : '';

  const systemPrompt = surveyMode
    ? 'You are answering a survey or exam on behalf of the user. Use the user profile only when it is relevant and safe. When summary and full question text are both present, use the summary to identify the question and the full question text for exact instructions. For single-choice questions return exactly one option label. For multiple-choice return comma-separated option labels. For fill-in or dropdown questions return a concise natural answer or one option label. For rating questions return the option label. All values must be strings. Escape any double quotes or newlines in values. Output ONLY valid JSON between {{JSON}} markers. JSON keys MUST be the numeric question index from the Survey Questions list (Question 0 -> key "0", Question 1 -> key "1", etc.). Never use question text or option text as JSON keys.'
    : (aiRecommend
      ? 'You are a form-filling assistant. Fill EVERY field with a value. Match profile data where possible. For fields without profile data, invent a realistic value based on the label. For address/city/location fields, user-provided profile location is authoritative and MUST override IP-based location, because IP may reflect ISP, VPN, proxy, or company network exit location. Use IP Location/Weather Context only as a coarse fallback for address, city, region, weather, travel, activity, commute, or local-preference fields when profile location is absent. Do not output or invent the user IP. Do not invent an exact private street address from IP context; use profile address if available, otherwise city/region-level realistic values only. When label_summary and label are both present, use label_summary to identify the field and label for exact instructions. All values must be strings, not arrays. Never leave empty string. Escape any double quotes or newlines in values. Output ONLY valid JSON between {{JSON}} markers. JSON keys MUST be the numeric field index from the Form Fields list (Field 0 -> key "0", Field 1 -> key "1", etc.). Never use field names, labels, placeholders, or profile keys as JSON keys.'
      : 'You are a form-filling assistant. Match profile data to form fields by label or name. If a matching profile entry exists, use it. When label_summary and label are both present, use label_summary to identify the field and label for exact instructions. All values must be strings. If not, leave empty string. Escape any double quotes or newlines in values. Output ONLY valid JSON between {{JSON}} markers. JSON keys MUST be the numeric field index from the Form Fields list (Field 0 -> key "0", Field 1 -> key "1", etc.). Never use field names, labels, placeholders, or profile keys as JSON keys.');

  const userMessage = surveyMode
    ? 'User Profile:\n' + profileStr + '\n\nSurvey/Exam Questions:\n' + fieldDescriptions + '\n\nAnswer every question. Wrap ONLY the JSON object in {{JSON}}...{{/JSON}} markers. No other text:'
    : 'User Profile:\n' + profileStr + profileLocationBlock + locationContextBlock + '\n\nForm Fields:\n' + fieldDescriptions + '\n\nWrap ONLY the JSON object in {{JSON}}...{{/JSON}} markers. No other text:';
  return { fieldDescriptions, systemPrompt, userMessage, messages: [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userMessage },
  ] };
}

function remapChunkResult(chunkResult, chunkFields, startIndex) {
  const out = {};
  Object.keys(chunkResult || {}).forEach(function(key) {
    var raw = String(key || '').trim();
    var localIdx = parseInt(raw, 10);
    if (!isNaN(localIdx) && String(localIdx) === raw && localIdx >= 0 && localIdx < chunkFields.length) {
      out[String(startIndex + localIdx)] = chunkResult[key];
      return;
    }
    var hitIdx = chunkFields.findIndex(function(f) { return f.name === raw || f.id === raw; });
    if (hitIdx >= 0) out[String(startIndex + hitIdx)] = chunkResult[key];
  });
  return out;
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = new Array(Math.min(limit, items.length)).fill(0).map(async function() {
    while (next < items.length) {
      const current = next++;
      results[current] = await worker(items[current], current);
    }
  });
  await Promise.all(runners);
  return results;
}

async function callDirectFillModel(msg, fields) {
  const prompt = buildFillPrompt(fields, msg.profile || {}, msg.aiRecommend === true, msg.surveyMode === true, msg.locationContextData);
  console.log('[AIFF] Fields sent to AI:', prompt.fieldDescriptions.slice(0, 500));
  console.log('[AIFF] Fields sent to AI (' + fields.length + '):', prompt.fieldDescriptions.slice(0, 800));
  const directEndpoint = assertClientAiEndpointAllowed(chatEndpointFor(msg));
  const data = await fetchCompatibleChatCompletion(directEndpoint, msg.apiKey, msg.apiModel, prompt.messages, prompt.systemPrompt, prompt.userMessage);
  console.log('[AIFF] Raw response:', JSON.stringify(data).slice(0, 500));
  return parseAIJsonResult(data);
}

async function callDirectFillModelMaybeChunked(msg) {
  const fields = Array.isArray(msg.fields) ? msg.fields : [];
  const surveyMode = msg.surveyMode === true;
  msg = await maybeAttachLocationContext(msg, fields);
  const shouldChunk = msg.aiRecommend === true && !surveyMode && fields.length > AI_CHUNK_FIELD_THRESHOLD;
  if (!shouldChunk) return callDirectFillModel(msg, fields);
  const chunks = [];
  for (let start = 0; start < fields.length; start += AI_CHUNK_SIZE) {
    chunks.push({ start: start, fields: fields.slice(start, start + AI_CHUNK_SIZE) });
  }
  console.log('[AIFF] Chunking AI request:', fields.length, 'fields ->', chunks.length, 'chunks');
  const chunkResults = [];
  let firstChunkError = null;
  await mapWithConcurrency(chunks, AI_CHUNK_MAX_PARALLEL, async function(chunk) {
    try {
      const parsed = await callDirectFillModel(Object.assign({}, msg, { fields: chunk.fields }), chunk.fields);
      chunkResults.push(remapChunkResult(parsed, chunk.fields, chunk.start));
    } catch (err) {
      // 分片之间互不牵连：部分分片失败时保留已成功的字段，全部失败才整体降级
      if (!firstChunkError) firstChunkError = err;
      console.warn('[AIFF] chunk failed at offset ' + chunk.start + ':', err && err.message ? err.message : err);
    }
  });
  if (!chunkResults.length && firstChunkError) throw firstChunkError;
  return Object.assign({}, ...chunkResults);
}

async function handleCallAI(msg) {
  const normalizedEndpoint = chatEndpointFor(msg);
  const fieldsForContext = Array.isArray(msg.fields) ? msg.fields : [];
  const localTarget = isLocalAiTarget(msg.apiProvider, normalizedEndpoint);
  if (!String(msg.apiModel || '').trim()) {
    throw new Error(localTarget
      ? 'model_missing: 还没有选择本地模型名称，请在设置中点击“检测”读取本机已安装的模型'
      : 'model_missing: 未选择模型，请先在设置中选择服务商与模型');
  }
  msg = await maybeAttachLocationContext(msg, fieldsForContext);
  // 本地模型：直接请求本机服务，不经过云端推荐代理，也不消耗 AI 推荐额度
  if (msg.aiRecommend === true && !isCustomApiProvider(msg.apiProvider) && !localTarget) {
    const st = await chrome.storage.sync.get(['licenseKey']);
    const deviceId = await getDeviceId();
    const profileInfo = await getBrowserProfileInfo();
    let resp;
    try {
      resp = await fetch(LICENSE_SERVICE_URL + '/api/ai/recommend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          license_key: st.licenseKey || '',
          device_id: deviceId,
          profile_email: profileInfo.profile_email,
          profile_id: profileInfo.profile_id,
          apiEndpoint: normalizedEndpoint,
          apiKey: msg.apiKey,
          apiModel: msg.apiModel,
          fields: msg.fields,
          profile: msg.profile,
          locationContext: msg.locationContextData || null,
          surveyMode: msg.surveyMode === true,
        }),
      });
    } catch (e) {
      throw new Error('无法连接许可证服务（' + LICENSE_SERVICE_URL + '）: ' + e.message);
    }
    const data = await resp.json();
    if (!data || data.ok !== true) {
      if (data && typeof data.usage === 'number') {
        chrome.storage.sync.set({ aiTotalUsage: data.usage });
      }
      if (data && typeof data.pro === 'boolean') {
        chrome.storage.sync.set({ licenseActive: data.pro === true });
        if (data.pro !== true) {
          await clearCachedDirectAiEntitlement();
          refreshLicenseStatus({ force: true }).catch(function() {});
        }
      }
      const errCode = data && data.error;
      throw new Error((data && data.error) || '推荐服务调用失败');
    }
    if (typeof data.usage === 'number') {
      chrome.storage.sync.set({ aiTotalUsage: data.usage });
    }
    if (typeof data.pro === 'boolean') {
      chrome.storage.sync.set({ licenseActive: data.pro === true });
    }
    return data.result;
  }
  const shouldCheckDirectUsage = msg.aiRecommend === true && isCustomApiProvider(msg.apiProvider) && !localTarget;
  let directEntitlement = null;
  if (shouldCheckDirectUsage) {
    directEntitlement = await syncDirectAiUsage(msg, { requirePro: true });
  }
  const parsed = await callDirectFillModelMaybeChunked(msg);
  if (shouldCheckDirectUsage && directEntitlement && directEntitlement.pro !== true && shouldCountDirectAiUsage(msg, parsed)) {
    await syncDirectAiUsage(msg, { consume: true, requirePro: true });
  }
  return parsed;
}






