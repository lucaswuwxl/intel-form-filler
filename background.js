// ===== AI Form Filler Background Service Worker =====
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    chrome.contextMenus.create({
      id: 'openSettings',
      title: 'AI Form Filler 设置',
      contexts: ['action'],
    });
    chrome.storage.sync.set({
      enabled: true,
      previewMode: true,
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
      apiEndpoint: 'https://api.openai.com/v1/chat/completions',
      apiKey: '',
      apiModel: 'gpt-4o-mini',
    });
    chrome.runtime.openOptionsPage();
  }
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === 'openSettings') {
    chrome.runtime.openOptionsPage();
  }
});

// Keyboard shortcut: Alt+Shift+F triggers fill on active tab
chrome.commands.onCommand.addListener((command) => {
  if (command === 'ai-fill') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        chrome.tabs.sendMessage(tabs[0].id, { type: 'triggerFill' }, function() { if (chrome.runtime.lastError) {} });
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
      ['enabled', 'previewMode', 'totalCount'],
      (data) => {
        
        sendResponse({
          enabled: data.enabled !== false,
          dailyCount: data.totalCount || 0,
        previewMode: data.previewMode !== false,
        });
      }
    );
    return true;
  }
});


async function handleCallAI(msg) {
  const fieldDescriptions = msg.fields.map((f, i) => {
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

  const profileEntries = Object.entries(msg.profile).filter(e => e[1]);
  const profileStr = profileEntries.length > 0
    ? profileEntries.map(e => '- ' + e[0] + ': ' + e[1]).join('\n')
    : '(未设置个人信息)';

  const systemPrompt = (msg.aiRecommend
    ? 'You are a form-filling assistant. Fill EVERY field with a value. Match profile data where possible. For fields without profile data, invent a realistic value based on the label. Never leave empty string. Output ONLY JSON between {{JSON}} markers. Example: {{JSON}}{"0":"Zhang San","1":"zhangsan@example.com","2":"swimming"}{{/JSON}}'
    : 'You are a form-filling assistant. Match profile data to form fields by label or name. If a matching profile entry exists, use it. If not, leave empty string. Output ONLY JSON between {{JSON}} markers. Example: {{JSON}}{"0":"Zhang San","1":"zhangsan@example.com","2":""}{{/JSON}}');

  console.log('[AIFF] Fields sent to AI:', fieldDescriptions.slice(0, 500));
  console.log('[AIFF] Fields sent to AI (' + msg.fields.length + '):', fieldDescriptions.slice(0, 800));
  const userMessage = 'User Profile:\n' + profileStr + '\n\nForm Fields:\n' + fieldDescriptions + '\n\nWrap ONLY the JSON object in {{JSON}}...{{/JSON}} markers. No other text:';

  const response = await fetch(msg.apiEndpoint, {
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
      max_tokens: 2000,
      thinking: { type: 'disabled' },
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error('API error ' + response.status + ': ' + body.slice(0, 200));
  }

  const data = await response.json();
  console.log('[AIFF] Raw response:', JSON.stringify(data).slice(0, 500));

  let content = data.choices?.[0]?.message?.content || data.choices?.[0]?.message?.reasoning_content || "";
  console.log('[AIFF] Raw (' + content.length + ' chars):', content.slice(0, 400));

  // Try marker extraction first
  var m = content.match(/\{\{JSON\}\}([\s\S]*?)\{\{\/JSON\}\}/i);
  var jsonStr = m ? m[1].trim() : null;

  if (!jsonStr) {
    // Fallback: strip markdown, find balanced braces
    var stripped = content.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
    var s = stripped.indexOf('{');
    if (s >= 0) {
      var d = 0;
      for (var i = s; i < stripped.length; i++) {
        if (stripped[i] === '{') d++;
        if (stripped[i] === '}') d--;
        if (d === 0) { jsonStr = stripped.slice(s, i + 1); break; }
      }
    }
  }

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