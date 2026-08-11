// ===== AI Form Filler Background Service Worker =====
// CloudBase 部署后替换为默认域名，如 https://aff-xxxx.service.tcloudbase.com
const LICENSE_SERVICE_URL = 'https://ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com';
const DIRECT_AI_ENTITLEMENT_CACHE_STORAGE_KEY = 'directAiEntitlementCache';
let directAiEntitlementMemoryCache = null;
const ASK_SELECTION_CONTEXT_MENU_ID = 'aiAskSelection';
// Context menu
chrome.contextMenus.create({ id: 'aiFill', title: '✨ AI 填充', contexts: ['all'] }, function() { if (chrome.runtime.lastError) {} });
chrome.contextMenus.create({ id: ASK_SELECTION_CONTEXT_MENU_ID, title: '\uD83D\uDCAC \u968F\u5904\u95EE\uFF1AAI \u5206\u6790\u9009\u4E2D\u6587\u5B57', contexts: ['selection'] }, function() { if (chrome.runtime.lastError) {} });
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
migrateProfileToLocal();
migrateApiKeyToLocal();
chrome.runtime.onStartup.addListener(() => { migrateProfileToLocal(); migrateApiKeyToLocal(); });
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'sync' && changes.licenseKey) {
    var oldLicenseKey = changes.licenseKey.oldValue || '';
    if (!oldLicenseKey) return;
    getDeviceId().then(function(deviceId) {
      return clearCachedDirectAiEntitlement(getDirectAiEntitlementCacheKey(deviceId, oldLicenseKey));
    }).catch(function() {});
  }
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    chrome.contextMenus.create({
      id: 'openSettings',
      title: 'AI Form Filler 设置',
      contexts: ['action'],
    }, function() { if (chrome.runtime.lastError) {} });
    chrome.storage.sync.set({
      enabled: true,
      previewMode: true,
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
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'openSettings') {
    chrome.runtime.openOptionsPage();
  }
  if (info.menuItemId === 'aiFill' && tab && tab.id != null) {
    chrome.tabs.sendMessage(tab.id, { type: 'triggerFill', source: 'contextMenu' }, function() { if (chrome.runtime.lastError) {} });
  }
  if (info.menuItemId === ASK_SELECTION_CONTEXT_MENU_ID && tab && tab.id != null) {
    chrome.tabs.sendMessage(tab.id, {
      type: 'triggerAskSelection',
      source: 'contextMenu',
      selectionText: info.selectionText || '',
    }, function() { if (chrome.runtime.lastError) {} });
  }
});

// Keyboard shortcut: Ctrl+Shift+X triggers fill on active tab
chrome.commands.onCommand.addListener((command) => {
  if (command === 'ai-fill') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        chrome.tabs.sendMessage(tabs[0].id, { type: 'triggerFill', source: 'shortcut' }, function() { if (chrome.runtime.lastError) {} });
      }
    });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'callAI') {
    handleCallAI(message).then(result => sendResponse({ result })).catch(err => sendResponse({ error: err.message }));
    return true;
  }
  if (message.type === 'askSelectionAI') {
    handleAskSelectionAI(message).then(result => sendResponse({ result })).catch(err => sendResponse({ error: err.message }));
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
        try {
          const deviceId = await getDeviceId();
          const resp = await fetch(LICENSE_SERVICE_URL + '/api/ai/status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ device_id: deviceId, license_key: data.licenseKey || '' }),
          });
          const sd = await resp.json();
          if (sd && sd.ok) {
            licenseActive = sd.pro === true;
            if (typeof sd.usage === 'number') usage = sd.usage;
            chrome.storage.sync.set({ aiTotalUsage: usage, licenseActive: licenseActive });
            await syncCachedDirectAiEntitlement(deviceId, data.licenseKey || '', licenseActive, usage);
          }
        } catch (e) {}
        sendResponse({
          enabled: data.enabled !== false,
          dailyCount: data.totalCount || 0,
          previewMode: data.previewMode !== false,
          licenseActive: licenseActive,
          aiTotalUsage: usage,
          aiTotalLimit: 10,
          aiTotalRemaining: licenseActive ? -1 : Math.max(0, 10 - usage),
          customFieldCount: customCount,
          customFieldLimit: 5,
          customFieldRemaining: Math.max(0, 5 - customCount),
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

function buildChatRequestVariants(model, messages, systemPrompt, userMessage) {
  var m = model || 'gpt-4o-mini';
  return [
    { name: 'standard', body: { model: m, messages: messages, temperature: 0.1, max_tokens: 4000 } },
    { name: 'no_temperature', body: { model: m, messages: messages, max_tokens: 4000 } },
    { name: 'max_completion_tokens', body: { model: m, messages: messages, max_completion_tokens: 4000 } },
    { name: 'minimal', body: { model: m, messages: messages } },
    { name: 'single_user', body: { model: m, messages: singleUserMessages(systemPrompt, userMessage), max_tokens: 4000 } },
    { name: 'single_user_minimal', body: { model: m, messages: singleUserMessages(systemPrompt, userMessage) } },
  ];
}

async function fetchCompatibleChatCompletion(endpoint, apiKey, model, messages, systemPrompt, userMessage) {
  var url = normalizeChatCompletionsEndpoint(endpoint);
  var variants = buildChatRequestVariants(model, messages, systemPrompt, userMessage);
  var errors = [];
  for (var i = 0; i < variants.length; i++) {
    var variant = variants[i];
    var resp;
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + apiKey,
        },
        body: JSON.stringify(variant.body),
      });
    } catch (e) {
      throw new Error('无法连接 AI 服务（' + url + '）: ' + e.message);
    }
    if (resp.ok) return resp.json();
    var body = await resp.text();
    errors.push('HTTP ' + resp.status + ' (' + variant.name + '): ' + compactErrorBody(body));
    if (!shouldRetryChatStatus(resp.status)) break;
  }
  throw new Error('API error: ' + errors.join(' | '));
}

function getChatResponseText(data) {
  var choice = data && data.choices && data.choices[0];
  var msg = choice && choice.message;
  var content = msg && (msg.content || msg.reasoning_content);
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

function isCustomApiProvider(provider) {
  return String(provider || '').toLowerCase() === 'custom';
}

function isLocalClientHost(hostname) {
  var h = String(hostname || '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
}

function assertClientAiEndpointAllowed(endpoint) {
  var normalized = normalizeChatCompletionsEndpoint(endpoint);
  var url;
  try {
    url = new URL(normalized);
  } catch (e) {
    throw new Error('Invalid API endpoint: ' + normalized);
  }
  if (url.protocol === 'https:') return normalized;
  if (url.protocol === 'http:' && isLocalClientHost(url.hostname)) return normalized;
  throw new Error('Custom API direct mode requires HTTPS, except localhost/127.0.0.1 local model endpoints.');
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

async function handleAskSelectionAI(msg) {
  const text = String(msg.selectionText || '').replace(/\s+/g, ' ').trim();
  if (!text) throw new Error('no_selection');
  const normalizedEndpoint = normalizeChatCompletionsEndpoint(msg.apiEndpoint);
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

async function handleCallAI(msg) {
  const normalizedEndpoint = normalizeChatCompletionsEndpoint(msg.apiEndpoint);
  if (msg.aiRecommend === true && !isCustomApiProvider(msg.apiProvider)) {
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
  const shouldCheckDirectUsage = msg.aiRecommend === true && isCustomApiProvider(msg.apiProvider);
  let directEntitlement = null;
  if (shouldCheckDirectUsage) {
    directEntitlement = await syncDirectAiUsage(msg, { requirePro: true });
  }
  const surveyMode = msg.surveyMode === true;
  const fieldDescriptions = msg.fields.map((f, i) => {
    if (surveyMode) {
      const q = f.questionText || f.question || f.label || ('Question ' + i);
      const parts = ['Question ' + i + ': "' + q + '"'];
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
    if (f.label) parts.push('label: "' + f.label + '"');
    if (f.type) parts.push('type: "' + f.type + '"');
    if (f.placeholder) parts.push('placeholder: "' + f.placeholder + '"');
    if (f.name) parts.push('name: "' + f.name + '"');
    if (f.required) parts.push('required: true');
    if (f.options) parts.push('options: [' + f.options + ']');
    if (f.type === 'radio' && f.radioOptions) parts.push('options: [' + f.radioOptions + ']');
    if (f.type === 'checkbox' && f.checkboxOptions) parts.push('options: [' + f.checkboxOptions + ']');
    return 'Field ' + i + ': ' + parts.join(', ');
  }).join('\n');

  const profileEntries = Object.entries(msg.profile).filter(e => e[1]).map(function(e) {
    var val = e[1];
    if (val.length > 80) val = val.slice(0, 80) + '...';
    return [e[0], val];
  });
  const profileStr = profileEntries.length > 0
    ? profileEntries.map(e => '- ' + e[0] + ': ' + e[1]).join('\n')
    : '(未设置个人信息)';

  const systemPrompt = surveyMode
    ? 'You are answering a survey or exam on behalf of the user. Use the user profile only when it is relevant and safe. For single-choice questions return exactly one option label. For multiple-choice return comma-separated option labels. For fill-in or dropdown questions return a concise natural answer or one option label. For rating questions return the option label. All values must be strings. Escape any double quotes or newlines in values. Output ONLY valid JSON between {{JSON}} markers. JSON keys MUST be the numeric question index from the Survey Questions list (Question 0 -> key "0", Question 1 -> key "1", etc.). Never use question text or option text as JSON keys.'
    : (msg.aiRecommend
      ? 'You are a form-filling assistant. Fill EVERY field with a value. Match profile data where possible. For fields without profile data, invent a realistic value based on the label. All values must be strings, not arrays. Never leave empty string. Escape any double quotes or newlines in values. Output ONLY valid JSON between {{JSON}} markers. JSON keys MUST be the numeric field index from the Form Fields list (Field 0 -> key "0", Field 1 -> key "1", etc.). Never use field names, labels, placeholders, or profile keys as JSON keys.'
      : 'You are a form-filling assistant. Match profile data to form fields by label or name. If a matching profile entry exists, use it. All values must be strings. If not, leave empty string. Escape any double quotes or newlines in values. Output ONLY valid JSON between {{JSON}} markers. JSON keys MUST be the numeric field index from the Form Fields list (Field 0 -> key "0", Field 1 -> key "1", etc.). Never use field names, labels, placeholders, or profile keys as JSON keys.');

  console.log('[AIFF] Fields sent to AI:', fieldDescriptions.slice(0, 500));
  console.log('[AIFF] Fields sent to AI (' + msg.fields.length + '):', fieldDescriptions.slice(0, 800));
  const userMessage = surveyMode
    ? 'User Profile:\n' + profileStr + '\n\nSurvey/Exam Questions:\n' + fieldDescriptions + '\n\nAnswer every question. Wrap ONLY the JSON object in {{JSON}}...{{/JSON}} markers. No other text:'
    : 'User Profile:\n' + profileStr + '\n\nForm Fields:\n' + fieldDescriptions + '\n\nWrap ONLY the JSON object in {{JSON}}...{{/JSON}} markers. No other text:';

  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userMessage },
  ];
  const directEndpoint = assertClientAiEndpointAllowed(normalizedEndpoint);
  const data = await fetchCompatibleChatCompletion(directEndpoint, msg.apiKey, msg.apiModel, messages, systemPrompt, userMessage);
  console.log('[AIFF] Raw response:', JSON.stringify(data).slice(0, 500));

  let content = getChatResponseText(data);
  console.log('[AIFF] Raw (' + content.length + ' chars):', content.slice(0, 400));

  // Strip markers and markdown, then find JSON while respecting quoted strings.
  function extractJsonObject(text) {
    var start = text.indexOf('{');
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
  var clean = content
    .replace(/\{\{\s*JSON\s*\}?\}?/gi, '')
    .replace(/\{\{\s*\/JSON\s*\}?\}?/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();
  var jsonStr = extractJsonObject(clean);

  if (!jsonStr) {
    console.error('[AIFF] No JSON in:', content.slice(0, 400));
    throw new Error('AI returned no valid JSON. Please try again.');
  }

  let parsed;
  try {
    console.log('[AIFF] Parsing (' + jsonStr.length + ' chars):', jsonStr.slice(0, 200));
    parsed = JSON.parse(jsonStr);
  } catch (e) {
    console.error('[AIFF] Parse error:', e.message, '|', jsonStr.slice(0, 400));
    throw new Error('AI JSON parse failed. Please try again.');
  }
  if (shouldCheckDirectUsage && directEntitlement && directEntitlement.pro !== true && shouldCountDirectAiUsage(msg, parsed)) {
    await syncDirectAiUsage(msg, { consume: true, requirePro: true });
  }
  return parsed;
}






