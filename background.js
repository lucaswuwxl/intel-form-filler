// ===== AI Form Filler Background Service Worker =====
// CloudBase 部署后替换为默认域名，如 https://aff-xxxx.service.tcloudbase.com
const LICENSE_WORKER = 'https://ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com';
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
migrateProfileToLocal();
chrome.runtime.onStartup.addListener(() => { migrateProfileToLocal(); });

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
      apiEndpoint: 'https://api.openai.com/v1/chat/completions',
      apiKey: '',
      apiModel: 'gpt-4o-mini',
    });
    chrome.storage.local.set({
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
          const resp = await fetch(LICENSE_WORKER + '/api/ai/status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ device_id: deviceId, license_key: data.licenseKey || '' }),
          });
          const sd = await resp.json();
          if (sd && sd.ok) {
            licenseActive = sd.pro === true;
            if (typeof sd.usage === 'number') usage = sd.usage;
            chrome.storage.sync.set({ aiTotalUsage: usage, licenseActive: licenseActive });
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

async function handleCallAI(msg) {
  if (msg.aiRecommend === true) {
    const st = await chrome.storage.sync.get(['licenseActive', 'aiTotalUsage', 'licenseKey']);
    const hasPro = st.licenseActive === true || !!(st.licenseKey && String(st.licenseKey).trim());
    if (!hasPro) {
      const usage = st.aiTotalUsage || 0;
      if (usage >= 10) {
        throw new Error('AI 推荐次数已用完（共 10 次），解锁 Pro 使用无限推荐');
      }
    }
    const deviceId = await getDeviceId();
    const profileInfo = await getBrowserProfileInfo();
    let resp;
    try {
      resp = await fetch(LICENSE_WORKER + '/api/ai/recommend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          license_key: st.licenseKey || '',
          device_id: deviceId,
          profile_email: profileInfo.profile_email,
          profile_id: profileInfo.profile_id,
          apiEndpoint: msg.apiEndpoint,
          apiKey: msg.apiKey,
          apiModel: msg.apiModel,
          fields: msg.fields,
          profile: msg.profile,
        }),
      });
    } catch (e) {
      throw new Error('无法连接许可证服务（' + LICENSE_WORKER + '）: ' + e.message);
    }
    const data = await resp.json();
    if (!data || data.ok !== true) {
      if (data && typeof data.usage === 'number') {
        chrome.storage.sync.set({ aiTotalUsage: data.usage });
      }
      const errCode = data && data.error;
      if (errCode === 'quota_exhausted' || errCode === 'rate_limited') {
        console.log('[AIFF] Server blocked recommend (' + errCode + '), fallback to basic profile matching');
        return handleCallAI(Object.assign({}, msg, { aiRecommend: false }));
      }
      throw new Error((data && data.error) || '推荐服务调用失败');
    }
    if (typeof data.usage === 'number') {
      chrome.storage.sync.set({ aiTotalUsage: data.usage });
    }
    return data.result;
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

  let response;
  try {
    response = await fetch(msg.apiEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + msg.apiKey,
      },
      body: JSON.stringify({
        model: msg.apiModel || 'gpt-4o-mini',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage },
        ],
        temperature: 0.1,
        max_tokens: 4000,
        thinking: { type: 'disabled' },
      }),
    });
  } catch (e) {
    throw new Error('无法连接 AI 服务（' + msg.apiEndpoint + '）: ' + e.message);
  }

  if (!response.ok) {
    const body = await response.text();
    throw new Error('API error ' + response.status + ': ' + body.slice(0, 200));
  }

  const data = await response.json();
  console.log('[AIFF] Raw response:', JSON.stringify(data).slice(0, 500));

  let content = data.choices?.[0]?.message?.content || data.choices?.[0]?.message?.reasoning_content || "";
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

  try {
    console.log('[AIFF] Parsing (' + jsonStr.length + ' chars):', jsonStr.slice(0, 200));
    return JSON.parse(jsonStr);
  } catch (e) {
    console.error('[AIFF] Parse error:', e.message, '|', jsonStr.slice(0, 400));
    throw new Error('AI JSON parse failed. Please try again.');
  }
}






