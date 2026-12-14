'use strict';

// AI Form Filler - License & AI quota server (Tencent CloudBase cloud function)
// Runtime: Node.js 18.16
// HTTP 云接入: path /{proxy+} -> this function
// Database collections: licenses, usage, usage_ip, orders

const cloud = require('@cloudbase/node-sdk');
const qrcode = require('qrcode-generator');

const app = cloud.init({ env: cloud.SYMBOL_CURRENT_ENV });
const db = app.database();

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const FREE_AI_LIMIT = 10;
const FREE_AI_IP_DAILY_LIMIT = 30;
const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const AI_CHUNK_FIELD_THRESHOLD = 12;
const AI_CHUNK_SIZE = 8;
const AI_CHUNK_MAX_PARALLEL = 3;

function env(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === null || v === '') return fallback;
  return v;
}

function json(data, status) {
  return {
    statusCode: status || 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS },
    body: JSON.stringify(data),
  };
}

function textHtml(htmlText, status) {
  return {
    statusCode: status || 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...CORS },
    body: htmlText,
  };
}

function redirect(url) {
  return { statusCode: 302, headers: { Location: url, ...CORS }, body: '' };
}

function webcrypto() {
  if (globalThis.crypto && globalThis.crypto.subtle) return globalThis.crypto;
  return require('crypto').webcrypto;
}

function randomBytes(n) {
  const bytes = new Uint8Array(n);
  webcrypto().getRandomValues(bytes);
  return bytes;
}

function normalizeLicenseKey(input) {
  return String(input || '').replace(/\s+/g, '').toUpperCase();
}

function looksLikeLicenseKey(key) {
  const compact = String(key || '').replace(/[- ]/g, '');
  return compact.length >= 8 && /^[A-Z0-9]+$/.test(compact);
}

function generateLicenseKey() {
  const bytes = randomBytes(12);
  let code = '';
  for (let i = 0; i < 12; i++) {
    code += KEY_ALPHABET[bytes[i] % KEY_ALPHABET.length];
  }
  return 'AFF-' + code.slice(0, 4) + '-' + code.slice(4, 8) + '-' + code.slice(8, 12);
}

// ---------- CloudBase database helpers ----------
async function dbGet(col, id) {
  try {
    const res = await db.collection(col).doc(String(id || '')).get();
    if (res && res.data && res.data.length) return res.data[0];
    return null;
  } catch (e) {
    return null;
  }
}

async function dbSet(col, id, data) {
  const copy = Object.assign({}, data);
  delete copy._id;
  await db.collection(col).doc(String(id || '')).set(copy);
}

async function dbAdd(col, id, data) {
  await db.collection(col).add(Object.assign({ _id: id }, data));
}

async function dbRemove(col, id) {
  try {
    await db.collection(col).doc(String(id || '')).remove();
  } catch (e) {
    // ignore missing document
  }
}

async function dbList(col) {
  const items = [];
  const pageSize = 1000;
  let skip = 0;
  for (let i = 0; i < 20; i++) {
    const res = await db.collection(col).skip(skip).limit(pageSize).get();
    const rows = (res && res.data) || [];
    items.push.apply(items, rows);
    if (rows.length < pageSize) break;
    skip += rows.length;
  }
  return items;
}

async function verifyGumroadLicense(licenseKey) {
  const productId = env('GUMROAD_PRODUCT_ID', 'qdkbsp');
  const params = new URLSearchParams({ product_id: productId, license_key: licenseKey });
  try {
    const resp = await fetch('https://api.gumroad.com/v2/licenses/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    const data = await resp.json();
    if (data && data.success === true && data.purchase && data.purchase.license_key) {
      return { valid: true, email: data.purchase.email || '', purchase: data.purchase };
    }
    return { valid: false, error: 'invalid_license' };
  } catch (e) {
    return { valid: false, error: 'gumroad_unreachable' };
  }
}

function getHeader(headers, name) {
  const lower = String(name || '').toLowerCase();
  for (const k of Object.keys(headers || {})) {
    if (String(k).toLowerCase() === lower) return headers[k];
  }
  return '';
}

function getClientIp(event, headers) {
  const ctx = (event && event.requestContext) || {};
  if (ctx.sourceIp) return ctx.sourceIp;
  const real = getHeader(headers, 'x-real-ip');
  if (real) return real;
  const fwd = getHeader(headers, 'x-forwarded-for') || '';
  if (fwd) return fwd.split(',')[0].trim();
  return getHeader(headers, 'client-ip') || '';
}

function clientMeta(event, headers, payload) {
  return {
    ip: getClientIp(event, headers),
    country: getHeader(headers, 'cf-ipcountry') || '',
    ua: String(getHeader(headers, 'user-agent') || '').slice(0, 500),
    device_id: (payload && payload.device_id) || '',
    profile_email: (payload && payload.profile_email) || '',
    profile_id: (payload && payload.profile_id) || '',
    platform: (payload && payload.platform) || '',
    language: (payload && payload.language) || '',
    timezone: (payload && payload.timezone) || '',
  };
}

function isLicenseRevoked(doc) {
  const status = String((doc && doc.status) || '').toLowerCase();
  return doc && (doc.revoked === true || status === 'revoked' || status === 'disabled');
}

function isLicenseExpired(doc) {
  const expiresAt = Number(doc && doc.expires_at) || 0;
  return expiresAt > 0 && expiresAt <= Date.now();
}

function licenseStatus(doc, deviceId) {
  if (!doc) return { pro: false, status: 'not_found', error: 'license_not_activated' };
  if (isLicenseRevoked(doc)) return { pro: false, status: 'revoked', error: 'license_revoked' };
  if (isLicenseExpired(doc)) return { pro: false, status: 'expired', error: 'license_expired' };
  const activated = doc.activated === true || Number(doc.activated_at) > 0;
  if (!activated) return { pro: false, status: 'inactive', error: 'license_not_activated' };
  if (doc.device_id && deviceId && doc.device_id !== deviceId) {
    return { pro: false, status: 'device_mismatch', error: 'device_not_bound' };
  }
  return { pro: true, status: 'active' };
}

function licenseSearchText(item) {
  return [
    item.key,
    item.email,
    item.status,
    item.source,
    item.device_id,
    item.profile_email,
    item.profile_id,
    item.ip,
    item.country,
    item.platform,
    item.language,
    item.timezone,
    item.ua,
    item.revoked_reason,
    item.remark,
  ].map(function (v) { return String(v || '').toLowerCase(); }).join('\n');
}

async function getLicenseEntitlement(key, deviceId) {
  const normalizedKey = normalizeLicenseKey(key);
  if (!normalizedKey) return { pro: false, status: 'missing_license', error: 'missing_license', doc: null };
  const doc = await dbGet('licenses', normalizedKey);
  const result = licenseStatus(doc, deviceId);
  result.doc = doc;
  result.key = normalizedKey;
  return result;
}

function requestOrigin(headers) {
  const host = getHeader(headers, 'host') || getHeader(headers, 'x-forwarded-host') || '';
  if (!host) return '';
  const proto = getHeader(headers, 'x-forwarded-proto') || 'https';
  return proto + '://' + host;
}

// ---------- AI recommend proxy & server-side quota ----------
function defaultAllowedAiEndpoints() {
  return [
    'https://api.deepseek.com/chat/completions',
    'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    'https://api.openai.com/v1/chat/completions',
    'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    'https://api.moonshot.cn/v1/chat/completions',
  ];
}

function normalizeChatCompletionsEndpoint(endpoint) {
  let raw = String(endpoint || '').trim();
  if (!raw) return raw;
  if (!/^https?:\/\//i.test(raw)) {
    raw = /^(localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(raw) ? 'http://' + raw : 'https://' + raw;
  }
  try {
    const url = new URL(raw);
    const path = url.pathname.replace(/\/+$/, '');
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

function normalizeEndpointForCompare(endpoint) {
  return normalizeChatCompletionsEndpoint(endpoint).replace(/\/+$/, '');
}

function ipv4Parts(hostname) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(hostname || '').trim());
  if (!m) return null;
  const parts = m.slice(1).map(function (p) { return Number(p); });
  if (parts.some(function (p) { return !Number.isInteger(p) || p < 0 || p > 255; })) return null;
  return parts;
}

function isBlockedCustomEndpointHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === 'metadata.google.internal' || host === 'metadata.tencentyun.com' || host === 'metadata.tencentcloudapi.com') return true;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;
  if (/^(fc|fd|fe80):/i.test(host)) return true;
  const parts = ipv4Parts(host);
  if (!parts) return false;
  const a = parts[0], b = parts[1];
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return false;
}

function isSafeCustomAiEndpoint(endpoint) {
  try {
    const url = new URL(normalizeChatCompletionsEndpoint(endpoint));
    if (url.protocol !== 'https:') return false;
    if (url.username || url.password) return false;
    if (isBlockedCustomEndpointHost(url.hostname)) return false;
    return /\/chat\/completions\/?$/i.test(url.pathname);
  } catch (e) {
    return false;
  }
}

function isAllowedEndpointEntry(entry, target) {
  const raw = String(entry || '').trim();
  if (!raw) return false;
  if (raw === '*') return /^https:\/\//i.test(target);
  if (raw.endsWith('/*')) {
    const prefix = normalizeEndpointForCompare(raw.slice(0, -2)).replace(/\/chat\/completions$/i, '');
    return target === prefix || target.indexOf(prefix + '/') === 0;
  }
  return target === normalizeEndpointForCompare(raw);
}

function isAllowedAiEndpoint(endpoint) {
  const extras = String(env('ALLOWED_AI_ENDPOINTS', ''))
    .split(',')
    .map(function (s) { return s.trim(); })
    .filter(Boolean);
  const target = normalizeEndpointForCompare(endpoint);
  return defaultAllowedAiEndpoints().concat(extras).some(function (e) {
    return isAllowedEndpointEntry(e, target);
  });
}

function isEndpointAllowedForPlan(endpoint, isPro) {
  if (isAllowedAiEndpoint(endpoint)) return true;
  if (!isSafeCustomAiEndpoint(endpoint)) return false;
  if (env('ALLOW_CUSTOM_AI_ENDPOINTS') === 'true') return true;
  return isPro && env('ALLOW_PRO_CUSTOM_AI_ENDPOINTS', 'true') !== 'false';
}

function endpointNotAllowedHint(endpoint, isPro) {
  if (!isSafeCustomAiEndpoint(endpoint)) {
    return 'Custom endpoints must be public HTTPS OpenAI-compatible chat/completions URLs. Localhost, private IPs, metadata hosts, and non-HTTPS URLs are blocked.';
  }
  if (isPro) {
    return 'Set ALLOW_PRO_CUSTOM_AI_ENDPOINTS=true or add this endpoint to ALLOWED_AI_ENDPOINTS.';
  }
  return 'Free users can use built-in/allowed endpoints only. Add this endpoint to ALLOWED_AI_ENDPOINTS or activate Pro.';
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

function sanitizeProfileForAI(profile) {
  const out = {};
  Object.keys(profile || {}).forEach(function (key) {
    if (!isSensitiveProfileKey(key)) out[key] = profile[key];
  });
  return out;
}

function sanitizeLocationContext(ctx) {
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

function formatLocationContext(ctx) {
  const safe = sanitizeLocationContext(ctx);
  if (!safe) return '';
  const lines = [];
  const loc = [safe.city, safe.region, safe.country].filter(Boolean).join(', ');
  if (loc) lines.push('- approximate_location: ' + loc);
  if (safe.timezone) lines.push('- timezone: ' + safe.timezone);
  const parts = [];
  if (safe.weather && typeof safe.weather.temperature === 'number') parts.push(safe.weather.temperature + '°C');
  if (safe.weather && safe.weather.condition) parts.push(safe.weather.condition);
  if (safe.weather && typeof safe.weather.windspeed === 'number') parts.push('wind ' + safe.weather.windspeed + ' km/h');
  if (parts.length) lines.push('- current_weather: ' + parts.join(', '));
  return lines.join('\n');
}

function profileLocationEntries(profile) {
  const out = [];
  Object.keys(profile || {}).forEach(function (key) {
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
  return entries.map(function (e) {
    const val = e.value.length > 120 ? e.value.slice(0, 120) + '...' : e.value;
    return '- ' + e.key + ': ' + val;
  }).join('\n');
}

function describeField(f, i, surveyMode) {
  function quotePromptValue(value) {
    return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\s+/g, ' ').trim();
  }
  if (surveyMode) {
    const q = f.questionText || f.question || f.label || ('Question ' + i);
    const qs = f.questionSummary || f.labelSummary || '';
    const typeLabel = f.type === 'radio' ? 'single-choice'
      : f.type === 'checkbox' ? 'multiple-choice'
      : f.type === 'textarea' ? 'fill-in'
      : f.type === 'select' ? 'dropdown'
      : (f.type || 'unknown');
    const parts = ['Question ' + i + ': "' + quotePromptValue(q) + '"', 'type: ' + typeLabel];
    if (qs && qs !== q) parts.splice(1, 0, 'summary: "' + quotePromptValue(qs) + '"');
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
}

function buildRecommendRequest(payload) {
  const fields = Array.isArray(payload.fields) ? payload.fields : [];
  const profile = sanitizeProfileForAI(payload.profile && typeof payload.profile === 'object' ? payload.profile : {});
  const surveyMode = payload.surveyMode === true;
  const fieldDescriptions = fields.map(function (f, i) { return describeField(f, i, surveyMode); }).join('\n');
  const profileEntries = Object.entries(profile).filter(function (e) { return e[1]; }).map(function (e) {
    let val = String(e[1]);
    if (val.length > 80) val = val.slice(0, 80) + '...';
    return [e[0], val];
  });
  const profileStr = profileEntries.length > 0
    ? profileEntries.map(function (e) { return '- ' + e[0] + ': ' + e[1]; }).join('\n')
    : '(未配置个人信息)';
  const profileLocationStr = !surveyMode ? formatProfileLocationContext(profile) : '';
  const profileLocationBlock = profileLocationStr
    ? '\n\nProfile Location Context (user-provided; highest priority for location/address fields):\n' + profileLocationStr
    : '';
  const locationContextStr = !surveyMode ? formatLocationContext(payload.locationContext) : '';
  const locationContextBlock = locationContextStr
    ? '\n\nIP Location/Weather Context (coarse fallback; may reflect ISP/VPN/proxy location; never output the IP):\n' + locationContextStr
    : '';
  const systemPrompt = surveyMode
    ? 'You are answering a survey or exam on behalf of the user. Use the user profile only when it is relevant and safe. When summary and full question text are both present, use the summary to identify the question and the full question text for exact instructions. For single-choice questions return exactly one option label. For multiple-choice return comma-separated option labels. For fill-in or dropdown questions return a concise natural answer or one option label. For rating questions return the option label. All values must be strings. Escape any double quotes or newlines in values. Output ONLY valid JSON between {{JSON}} markers. JSON keys MUST be the numeric question index from the Survey Questions list (Question 0 -> key "0", Question 1 -> key "1", etc.). Never use question text or option text as JSON keys.'
    : 'You are a form-filling assistant. Fill EVERY field with a value. Match profile data where possible. For fields without profile data, invent a realistic value based on the label. For address/city/location fields, user-provided profile location is authoritative and MUST override IP-based location, because IP may reflect ISP, VPN, proxy, or company network exit location. Use IP Location/Weather Context only as a coarse fallback for address, city, region, weather, travel, activity, commute, or local-preference fields when profile location is absent. Do not output or invent the user IP. Do not invent an exact private street address from IP context; use profile address if available, otherwise city/region-level realistic values only. When label_summary and label are both present, use label_summary to identify the field and label for exact instructions. All values must be strings, not arrays. Never leave empty string. Escape any double quotes or newlines in values. Output ONLY valid JSON between {{JSON}} markers. JSON keys MUST be the numeric field index from the Form Fields list (Field 0 -> key "0", Field 1 -> key "1", etc.). Never use field names, labels, placeholders, or profile keys as JSON keys.';
  const userMessage = surveyMode
    ? 'User Profile:\n' + profileStr + '\n\nSurvey/Exam Questions:\n' + fieldDescriptions + '\n\nAnswer every question. Wrap ONLY the JSON object in {{JSON}}...{{/JSON}} markers. No other text:'
    : 'User Profile:\n' + profileStr + profileLocationBlock + locationContextBlock + '\n\nForm Fields:\n' + fieldDescriptions + '\n\nWrap ONLY the JSON object in {{JSON}}...{{/JSON}} markers. No other text:';
  return {
    model: payload.apiModel || 'gpt-4o-mini',
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ],
    temperature: 0.1,
    max_tokens: 4000,
  };
}

function flattenMessages(messages) {
  return (messages || []).map(function (m) {
    const role = m && m.role ? String(m.role) : 'user';
    return role.toUpperCase() + ':\n' + String((m && m.content) || '');
  }).join('\n\n');
}

function buildChatRequestVariants(body) {
  const model = body.model || 'gpt-4o-mini';
  const messages = body.messages || [];
  const singleUser = [{ role: 'user', content: flattenMessages(messages) }];
  return [
    { name: 'standard', body: { model: model, messages: messages, temperature: 0.1, max_tokens: 4000 } },
    { name: 'no_temperature', body: { model: model, messages: messages, max_tokens: 4000 } },
    { name: 'max_completion_tokens', body: { model: model, messages: messages, max_completion_tokens: 4000 } },
    { name: 'minimal', body: { model: model, messages: messages } },
    { name: 'single_user', body: { model: model, messages: singleUser, max_tokens: 4000 } },
    { name: 'single_user_minimal', body: { model: model, messages: singleUser } },
  ];
}

function shouldRetryChatStatus(status) {
  return status === 400 || status === 404 || status === 422 || status === 500;
}

function compactErrorBody(text) {
  let s = String(text || '').replace(/\s+/g, ' ').trim();
  try {
    const json = JSON.parse(text);
    if (json && json.error) {
      if (typeof json.error === 'string') s = json.error;
      else if (json.error.message) s = json.error.message;
    } else if (json && json.message) {
      s = json.message;
    }
  } catch (e) {}
  return s.slice(0, 220);
}

function getChatResponseText(data) {
  const choice = data && data.choices && data.choices[0];
  const msg = choice && choice.message;
  let content = msg && (msg.content || msg.reasoning_content);
  if (Array.isArray(content)) {
    content = content.map(function (part) {
      if (typeof part === 'string') return part;
      return part && (part.text || part.content || '');
    }).join('');
  }
  if (!content && choice && choice.text) content = choice.text;
  if (!content && data && data.output_text) content = data.output_text;
  return String(content || '');
}

function extractJsonContent(content) {
  let clean = String(content || '')
    .replace(/\{\{JSON\}?\}?/gi, '')
    .replace(/\{\{\/JSON\}?\}?/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();
  let start = clean.indexOf('{');
  while (start >= 0) {
    let depth = 0;
    let inStr = false;
    let escaped = false;
    for (let i = start; i < clean.length; i++) {
      const c = clean[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) return clean.slice(start, i + 1);
      }
    }
    start = clean.indexOf('{', start + 1);
  }
  return null;
}

function remapChunkResult(chunkResult, chunkFields, startIndex) {
  const out = {};
  Object.keys(chunkResult || {}).forEach(function (key) {
    const raw = String(key || '').trim();
    const localIdx = parseInt(raw, 10);
    if (!isNaN(localIdx) && String(localIdx) === raw && localIdx >= 0 && localIdx < chunkFields.length) {
      out[String(startIndex + localIdx)] = chunkResult[key];
      return;
    }
    const hitIdx = chunkFields.findIndex(function (f) { return f.name === raw || f.id === raw; });
    if (hitIdx >= 0) out[String(startIndex + hitIdx)] = chunkResult[key];
  });
  return out;
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = new Array(Math.min(limit, items.length)).fill(0).map(async function () {
    while (next < items.length) {
      const current = next++;
      results[current] = await worker(items[current], current);
    }
  });
  await Promise.all(runners);
  return results;
}

async function callRecommendModelOnce(payload, fields) {
  const body = buildRecommendRequest(Object.assign({}, payload, { fields: fields }));
  const endpoint = normalizeChatCompletionsEndpoint(payload.apiEndpoint);
  const variants = buildChatRequestVariants(body);
  const errors = [];
  let data = null;
  for (let i = 0; i < variants.length; i++) {
    const variant = variants[i];
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + payload.apiKey,
      },
      body: JSON.stringify(variant.body),
    });
    if (resp.ok) {
      data = await resp.json();
      break;
    }
    const text = await resp.text();
    errors.push('HTTP ' + resp.status + ' (' + variant.name + '): ' + compactErrorBody(text));
    if (!shouldRetryChatStatus(resp.status)) break;
  }
  if (!data) throw new Error('API error: ' + errors.join(' | '));
  const content = getChatResponseText(data);
  const jsonStr = extractJsonContent(content);
  if (!jsonStr) throw new Error('AI returned no valid JSON. Please try again.');
  return JSON.parse(jsonStr);
}

async function callRecommendModel(payload) {
  const fields = Array.isArray(payload.fields) ? payload.fields : [];
  const surveyMode = payload.surveyMode === true;
  const shouldChunk = !surveyMode && fields.length > AI_CHUNK_FIELD_THRESHOLD;
  if (!shouldChunk) return callRecommendModelOnce(payload, fields);
  const chunks = [];
  for (let start = 0; start < fields.length; start += AI_CHUNK_SIZE) {
    chunks.push({ start: start, fields: fields.slice(start, start + AI_CHUNK_SIZE) });
  }
  const chunkResults = await mapWithConcurrency(chunks, AI_CHUNK_MAX_PARALLEL, async function (chunk) {
    const parsed = await callRecommendModelOnce(payload, chunk.fields);
    return remapChunkResult(parsed, chunk.fields, chunk.start);
  });
  return Object.assign({}, ...chunkResults);
}

async function getAiUsage(deviceId) {
  const rec = await dbGet('usage', deviceId);
  return rec && Number(rec.count) > 0 ? rec : { count: 0 };
}

async function bumpAiUsage(deviceId, count) {
  await dbSet('usage', deviceId, { count: count, updated_at: Date.now() });
}

function ipDailyKey(event, headers) {
  const ip = getClientIp(event, headers);
  const d = new Date();
  const p = function (n) { return String(n).padStart(2, '0'); };
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ':' + ip;
}

// ---------- Alipay OpenAPI v2 (RSA2) helpers ----------
const ALIPAY_PROD_GATEWAY = 'https://openapi.alipay.com/gateway.do';
const ALIPAY_SANDBOX_GATEWAY = 'https://openapi-sandbox.dl.alipaydev.com/gateway.do';

function alipayGateway() {
  if (env('ALIPAY_GATEWAY')) return env('ALIPAY_GATEWAY');
  if (env('ALIPAY_ENV') === 'sandbox' || env('ALIPAY_SANDBOX') === 'true') return ALIPAY_SANDBOX_GATEWAY;
  return ALIPAY_PROD_GATEWAY;
}

function signString(params) {
  return Object.keys(params)
    .sort()
    .map(function (k) { return k + '=' + String(params[k]); })
    .join('&');
}

function alipayTimestamp(date) {
  const bj = new Date((date || new Date()).getTime() + 8 * 3600 * 1000);
  const p = function (n) { return String(n).padStart(2, '0'); };
  return bj.getUTCFullYear() + '-' + p(bj.getUTCMonth() + 1) + '-' + p(bj.getUTCDate()) +
    ' ' + p(bj.getUTCHours()) + ':' + p(bj.getUTCMinutes()) + ':' + p(bj.getUTCSeconds());
}

function pemToDer(pem) {
  const body = String(pem || '').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  return Buffer.from(body, 'base64');
}

function derLength(n) {
  if (n < 128) return [n];
  const bytes = [];
  let v = n;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v = Math.floor(v / 256);
  }
  return [0x80 | bytes.length].concat(bytes);
}

function derWrap(tag, payload) {
  return new Uint8Array([tag].concat(derLength(payload.length), Array.from(payload)));
}

function pkcs1ToPkcs8(pkcs1Der) {
  const oid = new Uint8Array([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]);
  const algId = derWrap(0x30, new Uint8Array([].concat(Array.from(oid), 0x05, 0x00)));
  const zero = new Uint8Array([0x02, 0x01, 0x00]);
  const inner = derWrap(0x04, pkcs1Der);
  return derWrap(0x30, new Uint8Array([].concat(Array.from(zero), Array.from(algId), Array.from(inner))));
}

function bytesToBase64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

function base64ToBytes(b64) {
  return Buffer.from(String(b64 || ''), 'base64');
}

async function importAlipayPrivateKey(pem) {
  const der = pemToDer(pem);
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  try {
    return await webcrypto().subtle.importKey('pkcs8', der, algorithm, false, ['sign']);
  } catch (e) {
    return await webcrypto().subtle.importKey('pkcs8', pkcs1ToPkcs8(der), algorithm, false, ['sign']);
  }
}

async function importAlipayPublicKey(pem) {
  return webcrypto().subtle.importKey('spki', pemToDer(pem), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
}

async function rsa2Sign(privatePem, content) {
  const key = await importAlipayPrivateKey(privatePem);
  const sig = await webcrypto().subtle.sign({ name: 'RSASSA-PKCS1-v1_5' }, key, new TextEncoder().encode(content));
  return bytesToBase64(new Uint8Array(sig));
}

async function rsa2Verify(publicPem, content, signature) {
  try {
    const key = await importAlipayPublicKey(publicPem);
    return await webcrypto().subtle.verify({ name: 'RSASSA-PKCS1-v1_5' }, key, base64ToBytes(signature), new TextEncoder().encode(content));
  } catch (e) {
    return false;
  }
}

async function buildSignedParams(method, bizContent, extra) {
  const params = {
    app_id: env('ALIPAY_APP_ID'),
    method: method,
    format: 'JSON',
    charset: 'utf-8',
    sign_type: 'RSA2',
    timestamp: alipayTimestamp(),
    version: '1.0',
    biz_content: JSON.stringify(bizContent),
  };
  if (extra && extra.notify_url) params.notify_url = extra.notify_url;
  if (extra && extra.return_url) params.return_url = extra.return_url;
  params.sign = await rsa2Sign(env('ALIPAY_PRIVATE_KEY'), signString(params));
  return params;
}

async function alipayApi(method, bizContent, extra) {
  const params = await buildSignedParams(method, bizContent, extra);
  try {
    const resp = await fetch(alipayGateway(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
      body: new URLSearchParams(params).toString(),
    });
    const raw = await resp.text();
    let data = {};
    try { data = JSON.parse(raw); } catch (e) {}
    return { data: data, raw: raw };
  } catch (e) {
    return { data: { error: 'gateway_unreachable' }, raw: '' };
  }
}

function alipayResponseNode(raw, nodeKey) {
  const marker = '"' + nodeKey + '":';
  const idx = String(raw || '').indexOf(marker);
  if (idx < 0) return '';
  let i = idx + marker.length;
  while (i < raw.length && /\s/.test(raw[i])) i++;
  if (raw[i] !== '{') return '';
  let depth = 0;
  let inString = false;
  let escaped = false;
  const start = i;
  for (; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return raw.slice(start, i + 1);
    }
  }
  return '';
}

function qrSvg(data) {
  const qr = qrcode(0, 'M');
  qr.addData(String(data || ''));
  qr.make();
  return qr.createSvgTag(5, 10);
}

function withoutSign(obj) {
  const out = {};
  for (const k of Object.keys(obj || {})) {
    if (k === 'sign' || k === 'sign_type') continue;
    const v = obj[k];
    out[k] = typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v == null ? '' : v);
  }
  return out;
}

// ---------- Payment order helpers ----------
async function getOrder(outTradeNo) {
  return dbGet('orders', outTradeNo);
}

async function saveOrder(order) {
  await dbSet('orders', order.out_trade_no, order);
}

async function createAlipayOrder() {
  const outTradeNo = 'AFF' + Date.now() + Math.random().toString(36).slice(2, 8).toUpperCase();
  const order = {
    out_trade_no: outTradeNo,
    product: 'pro',
    title: 'AI Form Filler Pro 激活码',
    amount: env('ALIPAY_AMOUNT', '9.90'),
    status: 'pending',
    created_at: Date.now(),
  };
  await saveOrder(order);
  return order;
}

async function assignLicenseToOrder(order) {
  const all = await dbList('licenses');
  const candidates = [];
  for (const doc of all) {
    const key = doc._id || '';
    if (key.indexOf('order:') === 0 || key.indexOf('usage:') === 0 || key.indexOf('usage-ip:') === 0) continue;
    if (doc.activated || Number(doc.activated_at) > 0 || doc.assigned_order) continue;
    candidates.push({ key: key, data: doc });
    if (candidates.length >= 30) break;
  }
  if (!candidates.length) return null;
  const pick = candidates[Math.floor(Math.random() * candidates.length)];
  pick.data.assigned_order = order.out_trade_no;
  pick.data.assigned_at = Date.now();
  pick.data.source = pick.data.source || 'alipay';
  await dbSet('licenses', pick.key, pick.data);
  return pick.key;
}

async function markOrderPaid(order, info) {
  const licenseKey = await assignLicenseToOrder(order);
  order.status = 'paid';
  order.paid_at = Date.now();
  order.trade_no = info.trade_no || '';
  order.buyer_id = info.buyer_id || info.buyer_user_id || '';
  order.buyer_logon_id = info.buyer_logon_id || '';
  order.total_amount = info.total_amount || '';
  order.license_key = licenseKey || '';
  await saveOrder(order);
  return order;
}

async function syncOrderWithAlipay(order) {
  const result = await alipayApi('alipay.trade.query', { out_trade_no: order.out_trade_no });
  const data = result.data;
  const raw = result.raw;
  const resp = data && data.alipay_trade_query_response;
  if (!resp || resp.code !== '10000') return order;
  const rawNode = alipayResponseNode(raw, 'alipay_trade_query_response');
  const signOk = await rsa2Verify(env('ALIPAY_PUBLIC_KEY'), rawNode, String(data.sign || ''));
  if (!signOk) return order;
  const paid = resp.trade_status === 'TRADE_SUCCESS' || resp.trade_status === 'TRADE_FINISHED';
  if (paid && order.status !== 'paid') {
    order = await markOrderPaid(order, resp);
    order.synced = true;
  }
  return order;
}

function payPageHtml(amount) {
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>购买 Pro - AI Form Filler</title>',
    '<style>',
    'body{background:#10131a;color:#e8ecf3;font-family:-apple-system,"Segoe UI",sans-serif;margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh}',
    '.card{width:min(420px,92vw);background:#171c26;border:1px solid #242b38;border-radius:12px;padding:24px;box-sizing:border-box}',
    'h1{font-size:18px;margin:0 0 4px}',
    '.sub{color:#8b95a7;font-size:13px;margin-bottom:18px}',
    '.price{font-size:34px;font-weight:700;margin:6px 0 18px}',
    '.price small{font-size:14px;color:#8b95a7;font-weight:400}',
    'button{width:100%;background:#1677ff;border:0;color:#fff;border-radius:8px;padding:12px;font-size:15px;cursor:pointer}',
    'button:disabled{opacity:.55;cursor:not-allowed}',
    '.status{margin-top:14px;font-size:13px;color:#9aa5b8;word-break:break-all;min-height:18px}',
    '.status.err{color:#fda4af}',
    '.qr-wrap{margin-top:14px;background:#fff;border-radius:10px;padding:14px;display:none;justify-content:center}',
    '.qr-wrap svg{width:220px;height:220px;display:block}',
    '.key{background:#0e1219;border:1px solid #2a3342;border-radius:8px;padding:12px;font-family:ui-monospace,Menlo,monospace;font-size:14px;margin-top:14px;word-break:break-all;display:none}',
    '.query{display:inline-block;margin-top:12px;font-size:13px;color:#7aa2ff;text-decoration:none}',
    '</style>',
    '</head>',
    '<body>',
    '<div class="card">',
    '<h1>AI Form Filler Pro 激活码</h1>',
    '<div class="sub">支付宝支付，支付成功后自动发放激活码</div>',
    '<div class="price">¥<span id="amount"></span> <small>一次性买断</small></div>',
    '<button id="payBtn">支付宝支付</button>',
    '<a class="query" id="queryBtn" href="#" style="display:none">支付完成？查询订单</a>',
    '<div class="qr-wrap" id="qrBox"></div>',
    '<div class="status" id="status">准备创建订单...</div>',
    '<div class="key" id="keyBox"><div style="color:#8b95a7;font-size:12px;margin-bottom:6px">你的激活码（在插件设置页粘贴激活）</div><span id="key"></span></div>',
    '</div>',
    '<script>',
    'var amount = ' + JSON.stringify(amount) + ';',
    'var outTradeNo = "";',
    'var statusEl = document.getElementById("status");',
    'var keyBox = document.getElementById("keyBox");',
    'var keyEl = document.getElementById("key");',
    'var btn = document.getElementById("payBtn");',
    'var queryBtn = document.getElementById("queryBtn");',
    'var qrBox = document.getElementById("qrBox");',
    'document.getElementById("amount").textContent = amount;',
    'function setStatus(text, err) { statusEl.textContent = text; statusEl.className = "status" + (err ? " err" : ""); }',
    'function showKey(key) { keyEl.textContent = key || "（暂无可用激活码，请联系管理员）"; keyBox.style.display = "block"; btn.disabled = false; setStatus("支付成功！请在插件设置页粘贴激活码完成激活。"); }',
    'async function poll() {',
    '  for (var i = 0; i < 120; i++) {',
    '    await new Promise(function (r) { setTimeout(r, 2500); });',
    '    try {',
    '      var res = await fetch("/api/order/" + outTradeNo);',
    '      var data = await res.json();',
    '      if (data.status === "paid") { showKey(data.license_key); return; }',
    '    } catch (e) {}',
    '  }',
    '  setStatus("订单仍在处理中，请点击查询订单手动确认。");',
    '}',
    'async function createOrder() {',
    '  btn.disabled = true;',
    '  setStatus("正在创建订单...");',
    '  try {',
    '    var res = await fetch("/api/pay/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ product: "pro" }) });',
    '    var data = await res.json();',
    '    if (!data.ok) throw new Error(data.error || "创建订单失败");',
    '    outTradeNo = data.out_trade_no;',
    '    qrBox.innerHTML = data.qr_svg || "";',
    '    qrBox.style.display = "flex";',
    '    queryBtn.style.display = "inline-block";',
    '    setStatus("订单已创建，请使用支付宝扫码支付。支付完成后激活码会自动显示。");',
    '    poll();',
    '  } catch (e) { btn.disabled = false; setStatus(e.message, true); }',
    '}',
    'async function queryOrder() {',
    '  if (!outTradeNo) return;',
    '  setStatus("正在查询订单状态...");',
    '  try {',
    '    var res = await fetch("/api/pay/query?out_trade_no=" + encodeURIComponent(outTradeNo));',
    '    var data = await res.json();',
    '    if (data.order && data.order.status === "paid") showKey(data.order.license_key);',
    '    else if (data.order) setStatus("订单状态：" + (data.order.status === "pending" ? "待支付" : data.order.status));',
    '    else setStatus("未找到订单", true);',
    '  } catch (e) { setStatus(e.message, true); }',
    '}',
    'btn.addEventListener("click", createOrder);',
    'queryBtn.addEventListener("click", function (e) { e.preventDefault(); queryOrder(); });',
    '</script>',
    '</body>',
    '</html>'
  ].join('\n');
}

const PAY_RETURN_HTML = [
  '<!doctype html>',
  '<html lang="zh-CN">',
  '<head>',
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  '<title>支付结果 - AI Form Filler</title>',
  '<style>',
  'body{margin:0;background:#10131a;color:#e8ecf3;font-family:-apple-system,"Segoe UI",sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center}',
  '.card{width:min(420px,92vw);background:#171c26;border:1px solid #242b38;border-radius:12px;padding:24px;box-sizing:border-box}',
  'h1{font-size:18px;margin:0 0 12px}',
  '.status{font-size:13px;color:#9aa5b8;word-break:break-all}',
  '.key{background:#0e1219;border:1px solid #2a3342;border-radius:8px;padding:12px;font-family:ui-monospace,Menlo,monospace;font-size:14px;margin-top:14px;word-break:break-all;display:none}',
  '</style>',
  '</head>',
  '<body>',
  '<div class="card">',
  '<h1>支付结果</h1>',
  '<div class="status" id="status">正在确认支付结果...</div>',
  '<div class="key" id="keyBox"><div style="color:#8b95a7;font-size:12px;margin-bottom:6px">你的激活码（在插件设置页粘贴激活）</div><span id="key"></span></div>',
  '</div>',
  '<script>',
  'var params = new URLSearchParams(location.search);',
  'var outTradeNo = params.get("out_trade_no") || "";',
  'var statusEl = document.getElementById("status");',
  'var keyBox = document.getElementById("keyBox");',
  'var keyEl = document.getElementById("key");',
  'async function poll() {',
  '  if (!outTradeNo) { statusEl.textContent = "缺少订单号，请返回购买页查询"; return; }',
  '  for (var i = 0; i < 120; i++) {',
  '    try {',
  '      var res = await fetch("/api/order/" + encodeURIComponent(outTradeNo));',
  '      var data = await res.json();',
  '      if (data.status === "paid") {',
  '        keyEl.textContent = data.license_key || "（暂无可用激活码，请联系管理员）";',
  '        keyBox.style.display = "block";',
  '        statusEl.textContent = "支付成功！请在插件设置页粘贴激活码完成激活。";',
  '        return;',
  '      }',
  '    } catch (e) {}',
  '    await new Promise(function (r) { setTimeout(r, 2500); });',
  '  }',
  '  statusEl.textContent = "正在等待支付结果，请稍后回到购买页点击查询订单。";',
  '}',
  'poll();',
  '</script>',
  '</body>',
  '</html>'
].join('\n');

const PRIVACY_HTML = [
  '<!doctype html>',
  '<html lang="zh-CN">',
  '<head>',
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  '<title>隐私政策 - AI Form Filler</title>',
  '<style>',
  'body{margin:0;background:#10131a;color:#e8ecf3;font-family:-apple-system,"Segoe UI",sans-serif}',
  '.wrap{max-width:760px;margin:0 auto;padding:32px 20px}',
  'h1{font-size:22px}',
  'h2{font-size:16px;margin-top:26px}',
  'p{font-size:14px;line-height:1.8;color:#c3ccda}',
  '.meta{color:#8b95a7;font-size:13px}',
  '</style>',
  '</head>',
  '<body>',
  '<div class="wrap">',
  '<h1>隐私政策</h1>',
  '<div class="meta">最后更新：2026-08-08</div>',
  '<h2>本地数据</h2>',
  '<p>个人信息档案、API Key、模型配置、扩展设置与本地用量计数保存在你的浏览器扩展存储中。个人信息档案包括姓名、邮箱、电话、公司、职位、地址、网站、微信及自定义字段。</p>',
  '<h2>基础填充</h2>',
  '<p>点击“AI 填充”时，表单字段描述和个人档案会作为请求的一部分，直接发送到你配置的 AI 服务商或自定义模型接口，不经过我们的服务器。</p>',
  '<h2>AI 推荐</h2>',
  '<p>使用内置服务商开启“AI 推荐”或问卷/试卷作答时，为执行免费次数限制与 Pro 授权校验，请求会经过 CloudBase 后端转发。后端仅在内存中转发表单字段与档案，不会持久化表单内容或个人档案。</p>',
  '<p>选择“自定义 API”时，模型请求由浏览器扩展后台直接请求你配置的模型端点，不经过 CloudBase 推荐代理。未命中浏览器会话缓存时，扩展会请求 CloudBase 轻量权益接口判断 Pro 状态；该接口只接收设备标识和激活码（如已填写），不接收 API Key、表单字段、个人档案或模型返回内容。</p>',
  '<h2>Pro 激活</h2>',
  '<p>激活 Pro 时记录并存储：激活码、激活时间、设备标识、IP、国家/地区、浏览器 UA、平台、语言、时区，以及（如 Chrome 已登录）Chrome 账号邮箱与账号 ID，用于激活码校验、防滥用、售后验证与争议处理。</p>',
  '<h2>数据存储与第三方</h2>',
  '<p>激活记录与用量计数存储在腾讯云 CloudBase 云数据库中。AI 服务商由你自行选择并配置，请求内容按服务商隐私政策处理；购买渠道按对应平台规则处理订单信息。</p>',
  '<h2>联系</h2>',
  '<p>如需删除与激活码关联的记录，请提供激活码并联系 lucaswxl@outlook.com。</p>',
  '</div>',
  '</body>',
  '</html>'
].join('\n');

const ADMIN_HTML = [
  '<!doctype html>',
  '<!-- admin v3 2026-08-17 -->',
  '<html lang="zh-CN">',
  '<head>',
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  '<title>激活码管理 - AI Form Filler</title>',
  '<style>',
  'body{margin:0;background:#10131a;color:#e8ecf3;font-family:-apple-system,"Segoe UI",sans-serif}',
  '.wrap{max-width:980px;margin:0 auto;padding:24px 16px}',
  'h1{font-size:20px;margin:0 0 4px}',
  '.sub{color:#8b95a7;font-size:13px;margin-bottom:20px}',
  'a{color:#7aa2ff;font-size:13px}',
  '.card{background:#171c26;border:1px solid #242b38;border-radius:10px;padding:16px;margin-bottom:16px}',
  '.table-card{overflow-x:auto}',
  'label{display:block;font-size:13px;color:#9aa5b8;margin-bottom:6px}',
  'input{background:#0e1219;border:1px solid #2a3342;color:#e8ecf3;border-radius:6px;padding:8px 10px;font-size:14px;box-sizing:border-box}',
  'input:focus{outline:2px solid #3b82f6}',
  'button{background:#1f2937;border:1px solid #334155;color:#e8ecf3;border-radius:6px;padding:8px 12px;font-size:14px;cursor:pointer}',
  'button:hover{background:#27364a}',
  'button.primary{background:#2563eb;border-color:#2563eb;color:#fff}',
  'button.danger{background:#7f1d1d;border-color:#991b1b;color:#fecaca}',
  '.row{display:flex;gap:10px;flex-wrap:wrap}',
  '.row input{flex:1;min-width:180px}',
  'table{width:100%;border-collapse:collapse;font-size:13px}',
  'th,td{text-align:left;padding:8px 6px;border-bottom:1px solid #232b39;vertical-align:middle}',
  'th{color:#8b95a7;font-weight:500}',
  '.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px}',
  '.badge.used{background:#3f1d1d;color:#fda4af}',
  '.badge.unused{background:#14301f;color:#86efac}',
  '.mono{font-family:ui-monospace,Menlo,monospace}',
  '.license-key{white-space:nowrap}',
  '.actions-cell{display:flex;gap:6px;flex-wrap:nowrap;align-items:center}',
  '.actions-cell button{white-space:nowrap}',
  '.remark-input{width:100%;min-width:150px}',
  '.msg{font-size:13px;margin-top:8px}',
  '.msg.ok{color:#86efac}',
  '.msg.err{color:#fda4af}',
  '.empty{color:#8b95a7;padding:16px 6px}',
  '</style>',
  '</head>',
  '<body>',
  '<div class="wrap">',
  '<h1>AI Form Filler 激活码管理 <a href="/admin-orders">订单管理</a></h1>',
  '<div class="sub">管理数据直接读写 CloudBase 云数据库（licenses 集合），请妥善保管管理 Token。</div>',
  '<div class="card">',
  '<label>管理 Token</label>',
  '<input type="password" id="token" placeholder="输入 ADMIN_TOKEN" style="width:100%">',
  '<div class="row" style="margin-top:10px">',
  '<input id="searchKey" placeholder="查询激活码 / 邮箱 / 设备 / IP / 状态" style="min-width:260px">',
  '<button class="primary" id="loadBtn">加载激活码</button>',
  '<button id="clearSearchBtn">清空查询</button>',
  '</div>',
  '<div class="msg" id="msg"></div>',
  '</div>',
  '<div class="card">',
  '<label>生成激活码</label>',
  '<div class="row">',
  '<input id="genEmail" placeholder="邮箱（可选）">',
  '<input id="genRemark" placeholder="备注（可选）">',
  '<input id="genCount" placeholder="数量（1-50）" value="1" style="max-width:120px">',
  '<button class="primary" id="genBtn">生成</button>',
  '</div>',
  '</div>',
  '<div class="card">',
  '<label>导入激活码</label>',
  '<div class="row">',
  '<input id="impKey" placeholder="激活码，如 AFF-XXXX-XXXX-XXXX" style="min-width:260px">',
  '<input id="impEmail" placeholder="邮箱（可选）">',
  '<input id="impRemark" placeholder="备注（可选）">',
  '<button class="primary" id="impBtn">导入</button>',
  '</div>',
  '</div>',
  '<div class="card table-card">',
  '<table>',
  '<thead><tr><th>激活码</th><th>邮箱</th><th>状态</th><th>来源</th><th>备注</th><th>设备</th><th>IP</th><th>激活时间</th><th>操作</th></tr></thead>',
  '<tbody id="rows"><tr><td colspan="9" class="empty">先输入 Token 并点击加载激活码</td></tr></tbody>',
  '</table>',
  '</div>',
  '</div>',
  '<script>',
  'function esc(s){ return String(s == null ? "" : s).replace(/[&<>"\']/g, function(c){ return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", \'"\': "&quot;", "\'": "&#39;" }[c]); }); }',
  'function fmt(ts){ return ts ? new Date(Number(ts)).toLocaleString("zh-CN", { hour12: false }) : "-"; }',
  'async function adminFetch(url, options){ var opts = options || {}; var headers = Object.assign({}, opts.headers || {}, { "Authorization": "Bearer " + document.getElementById("token").value.trim() }); var res = await fetch(url, Object.assign({}, opts, { headers: headers })); var data; try { data = await res.json(); } catch (e) { data = {}; } if (!res.ok || data.ok === false) throw new Error(data.error || ("HTTP " + res.status)); return data; }',
  'async function loadKeys(){',
  '  var msg = document.getElementById("msg");',
  '  msg.textContent = "加载中...";',
  '  msg.className = "msg";',
  '  try {',
  '    var keyword = document.getElementById("searchKey").value.trim();',
  '    var data = await adminFetch("/api/admin/keys" + (keyword ? "?q=" + encodeURIComponent(keyword) : ""));',
  '    var rows = document.getElementById("rows");',
  '    rows.innerHTML = "";',
  '    if (!data.keys.length) { rows.innerHTML = \'<tr><td colspan="9" class="empty">暂无激活码</td></tr>\'; }',
  '    data.keys.forEach(function (item) {',
  '      var badge = item.revoked ? \'<span class="badge used">已失效</span>\' : (item.status === "expired" ? \'<span class="badge used">已过期</span>\' : (item.activated ? \'<span class="badge used">已使用</span>\' : \'<span class="badge unused">未使用</span>\'));',
  '      var tr = document.createElement("tr");',
  '      var revokeBtn = item.revoked ? \'<button data-key="\' + esc(item.key) + \'" data-act="restore">恢复</button>\' : \'<button class="danger" data-key="\' + esc(item.key) + \'" data-act="revoke">失效</button>\';',
  '      var remarkCell = \'<td><input class="remark-input" data-key="\' + esc(item.key) + \'" value="\' + esc(item.remark || "") + \'" maxlength="200" placeholder="备注"></td>\';',
  '      var actionCell = \'<td><div class="actions-cell"><button data-key="\' + esc(item.key) + \'" data-act="copy">复制</button><button data-key="\' + esc(item.key) + \'" data-act="remark">保存备注</button>\' + revokeBtn + \'<button class="danger" data-key="\' + esc(item.key) + \'" data-act="reset">重置</button><button class="danger" data-key="\' + esc(item.key) + \'" data-act="delete">删除</button></div></td>\';',
  '      tr.innerHTML = \'<td class="mono license-key">\' + esc(item.key) + \'</td><td>\' + esc(item.email || "-") + \'</td><td>\' + badge + \'</td><td>\' + esc(item.source || "-") + \'</td>\' + remarkCell + \'<td>\' + esc(item.device_id || "-") + \'</td><td>\' + esc(item.ip || "-") + \'</td><td>\' + fmt(item.activated_at) + \'</td>\' + actionCell;',
  '      rows.appendChild(tr);',
  '    });',
  '    msg.textContent = keyword ? ("匹配 " + data.count + " 个激活码") : ("共 " + data.count + " 个激活码");',
  '    msg.className = "msg ok";',
  '  } catch (e) { msg.textContent = e.message; msg.className = "msg err"; }',
  '}',
  'document.getElementById("loadBtn").addEventListener("click", loadKeys);',
  'document.getElementById("token").addEventListener("keydown", function (e) { if (e.key === "Enter") loadKeys(); });',
  'document.getElementById("searchKey").addEventListener("keydown", function (e) { if (e.key === "Enter") loadKeys(); });',
  'document.getElementById("clearSearchBtn").addEventListener("click", function () { document.getElementById("searchKey").value = ""; loadKeys(); });',
  'document.getElementById("genBtn").addEventListener("click", async function () {',
  '  var msg = document.getElementById("msg");',
  '  try {',
  '    var data = await adminFetch("/api/admin/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: document.getElementById("genEmail").value.trim(), remark: document.getElementById("genRemark").value.trim(), count: Number(document.getElementById("genCount").value) || 1 }) });',
  '    msg.textContent = "已生成 " + data.keys.length + " 个激活码：" + data.keys.join(", ");',
  '    msg.className = "msg ok";',
  '    loadKeys();',
  '  } catch (e) { msg.textContent = e.message; msg.className = "msg err"; }',
  '});',
  'document.getElementById("impBtn").addEventListener("click", async function () {',
  '  var msg = document.getElementById("msg");',
  '  try {',
  '    await adminFetch("/api/admin/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ license_key: document.getElementById("impKey").value.trim(), email: document.getElementById("impEmail").value.trim(), remark: document.getElementById("impRemark").value.trim() }) });',
  '    msg.textContent = "导入成功";',
  '    msg.className = "msg ok";',
  '    loadKeys();',
  '  } catch (e) { msg.textContent = e.message; msg.className = "msg err"; }',
  '});',
  'function fallbackCopyText(text){',
  '  var ta = document.createElement("textarea");',
  '  ta.value = text;',
  '  ta.style.position = "fixed";',
  '  ta.style.left = "-9999px";',
  '  document.body.appendChild(ta);',
  '  ta.focus();',
  '  ta.select();',
  '  try { document.execCommand("copy"); } finally { ta.remove(); }',
  '  return Promise.resolve();',
  '}',
  'function copyText(text){',
  '  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).catch(function(){ return fallbackCopyText(text); });',
  '  return fallbackCopyText(text);',
  '}',
  'document.getElementById("rows").addEventListener("click", async function (e) {',
  '  var btn = e.target.closest("button");',
  '  if (!btn) return;',
  '  var msg = document.getElementById("msg");',
  '  var key = btn.getAttribute("data-key");',
  '  var act = btn.getAttribute("data-act");',
  '  try {',
  '    if (act === "copy") { await copyText(key); msg.textContent = "已复制激活码：" + key; msg.className = "msg ok"; return; }',
  '    if (act === "revoke" && !confirm("确定要让该激活码失效吗？客户端下次校验后会降级为免费版。")) return;',
  '    if (act === "reset") await adminFetch("/api/admin/keys/" + encodeURIComponent(key) + "/reset", { method: "POST" });',
  '    if (act === "revoke") await adminFetch("/api/admin/keys/" + encodeURIComponent(key) + "/revoke", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "admin" }) });',
  '    if (act === "restore") await adminFetch("/api/admin/keys/" + encodeURIComponent(key) + "/restore", { method: "POST" });',
  '    if (act === "remark") {',
  '      var input = Array.prototype.find.call(document.querySelectorAll("input.remark-input"), function(el){ return el.getAttribute("data-key") === key; });',
  '      await adminFetch("/api/admin/keys/" + encodeURIComponent(key) + "/remark", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ remark: input ? input.value.trim() : "" }) });',
  '    }',
  '    if (act === "delete") await adminFetch("/api/admin/keys/" + encodeURIComponent(key), { method: "DELETE" });',
  '    msg.textContent = "操作成功";',
  '    msg.className = "msg ok";',
  '    loadKeys();',
  '  } catch (err) { msg.textContent = err.message; msg.className = "msg err"; }',
  '});',
  '  document.getElementById("rows").addEventListener("keydown", function (e) {',
  '    if (e.key === "Enter" && e.target && e.target.classList && e.target.classList.contains("remark-input")) {',
  '      e.preventDefault();',
  '      var key = e.target.getAttribute("data-key");',
  '      var saveBtn = Array.prototype.find.call(document.querySelectorAll("button[data-act=\'remark\']"), function(btn){ return btn.getAttribute("data-key") === key; });',
  '      if (saveBtn) saveBtn.click();',
  '    }',
  '  });',
  '</script>',
  '</body>',
  '</html>'
].join('\n');

const ADMIN_ORDERS_HTML = [
  '<!doctype html>',
  '<html lang="zh-CN">',
  '<head>',
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  '<title>订单管理 - AI Form Filler</title>',
  '<style>',
  'body{margin:0;background:#10131a;color:#e8ecf3;font-family:-apple-system,"Segoe UI",sans-serif}',
  '.wrap{max-width:1100px;margin:0 auto;padding:24px 16px}',
  'h1{font-size:20px;margin:0 0 4px}',
  '.sub{color:#8b95a7;font-size:13px;margin-bottom:20px}',
  'a{color:#7aa2ff}',
  '.card{background:#171c26;border:1px solid #242b38;border-radius:10px;padding:16px;margin-bottom:16px}',
  'label{display:block;font-size:13px;color:#9aa5b8;margin-bottom:6px}',
  'input{background:#0e1219;border:1px solid #2a3342;color:#e8ecf3;border-radius:6px;padding:8px 10px;font-size:14px;box-sizing:border-box}',
  'button.primary{background:#2563eb;border:1px solid #2563eb;color:#fff;border-radius:6px;padding:8px 12px;font-size:14px;cursor:pointer}',
  'table{width:100%;border-collapse:collapse;font-size:13px}',
  'th,td{text-align:left;padding:8px 6px;border-bottom:1px solid #232b39;vertical-align:middle;word-break:break-all}',
  'th{color:#8b95a7;font-weight:500}',
  '.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px}',
  '.badge.paid{background:#14301f;color:#86efac}',
  '.badge.pending{background:#3f2f14;color:#fcd34d}',
  '.mono{font-family:ui-monospace,Menlo,monospace}',
  '.msg{font-size:13px;margin-top:8px}',
  '.msg.err{color:#fda4af}',
  '.empty{color:#8b95a7;padding:16px 6px}',
  '</style>',
  '</head>',
  '<body>',
  '<div class="wrap">',
  '<h1>AI Form Filler 订单管理 <a href="/admin">激活码管理</a></h1>',
  '<div class="sub">订单数据来自 CloudBase 云数据库（orders 集合）。</div>',
  '<div class="card">',
  '<label>管理 Token</label>',
  '<input type="password" id="token" placeholder="输入 ADMIN_TOKEN" style="width:100%">',
  '<button class="primary" id="loadBtn" style="margin-top:10px">加载订单</button>',
  '<div class="msg" id="msg"></div>',
  '</div>',
  '<div class="card">',
  '<table>',
  '<thead><tr><th>订单号</th><th>金额</th><th>状态</th><th>支付宝交易号</th><th>买家账号</th><th>激活码</th><th>创建时间</th><th>支付时间</th></tr></thead>',
  '<tbody id="rows"><tr><td colspan="8" class="empty">先输入 Token 并点击加载订单</td></tr></tbody>',
  '</table>',
  '</div>',
  '</div>',
  '<script>',
  'function esc(s){ return String(s == null ? "" : s).replace(/[&<>"\']/g, function(c){ return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", \'"\': "&quot;", "\'": "&#39;" }[c]); }); }',
  'function fmt(ts){ return ts ? new Date(Number(ts)).toLocaleString("zh-CN", { hour12: false }) : "-"; }',
  'async function loadOrders(){',
  '  var msg = document.getElementById("msg");',
  '  msg.textContent = "加载中...";',
  '  msg.className = "msg";',
  '  var token = document.getElementById("token").value.trim();',
  '  if (!token) { msg.textContent = "请输入管理 Token"; msg.className = "msg err"; return; }',
  '  try {',
  '    var res = await fetch("/api/admin/orders", { headers: { "Authorization": "Bearer " + token } });',
  '    var data; try { data = await res.json(); } catch (e) { data = {}; }',
  '    if (!res.ok || data.ok === false) throw new Error(data.error || ("HTTP " + res.status));',
  '    var rows = document.getElementById("rows");',
  '    rows.innerHTML = "";',
  '    if (!data.orders.length) { rows.innerHTML = \'<tr><td colspan="8" class="empty">暂无订单</td></tr>\'; }',
  '    data.orders.forEach(function (o) {',
  '      var badge = \'<span class="badge \' + (o.status === "paid" ? "paid" : "pending") + \'">\' + (o.status === "paid" ? "已支付" : "待支付") + "</span>";',
  '      var tr = document.createElement("tr");',
  '      tr.innerHTML = \'<td class="mono">\' + esc(o.out_trade_no) + \'</td><td>¥\' + esc(o.amount) + \'</td><td>\' + badge + \'</td><td>\' + esc(o.trade_no || "-") + \'</td><td>\' + esc(o.buyer_logon_id || "-") + \'</td><td class="mono">\' + esc(o.license_key || "-") + \'</td><td>\' + fmt(o.created_at) + \'</td><td>\' + fmt(o.paid_at) + "</td>";',
  '      rows.appendChild(tr);',
  '    });',
  '    msg.textContent = "共 " + data.orders.length + " 笔订单";',
  '    msg.className = "msg";',
  '  } catch (e) { msg.textContent = e.message; msg.className = "msg err"; }',
  '}',
  'document.getElementById("loadBtn").addEventListener("click", loadOrders);',
  'document.getElementById("token").addEventListener("keydown", function (e) { if (e.key === "Enter") loadOrders(); });',
  '</script>',
  '</body>',
  '</html>'
].join('\n');

// ---------- HTTP handler ----------
async function handle(event, headers, method, path, query, bodyText) {
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: CORS, body: '' };
  }

  const alipayConfigured = !!(env('ALIPAY_APP_ID') && env('ALIPAY_PRIVATE_KEY') && env('ALIPAY_PUBLIC_KEY'));
  const purchaseUrl = env('PURCHASE_URL');
  const gumroadUrl = env('GUMROAD_URL') || 'https://gumroad.com/l/qdkbsp';
  const origin = requestOrigin(headers);

  if (path === '/buy' || path === '/' || path === '/pay') {
    if (purchaseUrl) return redirect(purchaseUrl);
    if (alipayConfigured) return textHtml(payPageHtml(env('ALIPAY_AMOUNT', '9.90')));
    return redirect(gumroadUrl);
  }
  if (path === '/privacy') return textHtml(PRIVACY_HTML);
  if (path === '/pay/return') return textHtml(PAY_RETURN_HTML);
  if (path === '/admin-orders') return textHtml(ADMIN_ORDERS_HTML);
  if (path === '/admin') return textHtml(ADMIN_HTML);

  const auth = getHeader(headers, 'authorization') || '';
  const adminToken = String(env('ADMIN_TOKEN') || '');
  const adminConfigured = !!adminToken && adminToken !== 'undefined' && adminToken !== 'null';
  const isAdmin = adminConfigured && auth === 'Bearer ' + adminToken;
  if (path.indexOf('/api/admin/') === 0 && !adminConfigured) {
    return json({ ok: false, error: 'admin_token_not_configured' }, 503);
  }
  if (path.indexOf('/api/admin/') === 0 && !isAdmin) {
    return { statusCode: 401, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CORS }, body: 'Unauthorized' };
  }

  function parseBody() {
    try { return JSON.parse(bodyText || '{}'); } catch (e) { return {}; }
  }

  if (path === '/api/pay/create' && method === 'POST') {
    if (!alipayConfigured) return json({ ok: false, error: 'not_configured' }, 503);
    const order = await createAlipayOrder();
    const result = await alipayApi('alipay.trade.precreate', {
      out_trade_no: order.out_trade_no,
      total_amount: order.amount,
      subject: order.title,
    }, {
      notify_url: env('ALIPAY_NOTIFY_URL') || (origin ? origin + '/api/pay/notify' : ''),
    });
    const data = result.data;
    const raw = result.raw;
    const resp = data && data.alipay_trade_precreate_response;
    if (!resp || resp.code !== '10000') {
      return json({ ok: false, error: resp ? (resp.sub_msg || resp.msg) : 'alipay_error', detail: resp }, 502);
    }
    const rawNode = alipayResponseNode(raw, 'alipay_trade_precreate_response');
    const signOk = await rsa2Verify(env('ALIPAY_PUBLIC_KEY'), rawNode, String(data.sign || ''));
    if (!signOk) {
      return json({
        ok: false,
        error: 'alipay_public_key_mismatch',
        message: '支付宝公钥不匹配：请到沙箱控制台复制「支付宝公钥」更新 ALIPAY_PUBLIC_KEY（不是应用公钥）',
      }, 502);
    }
    order.qr_code = resp.qr_code || '';
    order.alipay_trade_no = resp.trade_no || '';
    await saveOrder(order);
    return json({
      ok: true,
      out_trade_no: order.out_trade_no,
      amount: order.amount,
      qr_code: resp.qr_code || '',
      qr_svg: qrSvg(resp.qr_code || ''),
    });
  }

  if (path === '/api/pay/diagnose' && (method === 'GET' || method === 'POST')) {
    if (!alipayConfigured) {
      return json({ ok: false, checks: [{ name: 'config', ok: false, message: '缺少 ALIPAY_APP_ID / ALIPAY_PRIVATE_KEY / ALIPAY_PUBLIC_KEY' }] });
    }
    const checks = [];
    checks.push({ name: 'config', ok: true, message: '三个支付宝配置均已设置' });
    const testContent = 'aff-diagnose-' + Date.now();
    let privateOk = true;
    try { await rsa2Sign(env('ALIPAY_PRIVATE_KEY'), testContent); } catch (e) { privateOk = false; }
    checks.push({ name: 'private_key', ok: privateOk, message: privateOk ? '应用私钥可正常签名' : '应用私钥解析失败，请检查 ALIPAY_PRIVATE_KEY' });
    const result = await alipayApi('alipay.trade.query', { out_trade_no: 'AFF_DIAGNOSE_' + Date.now() });
    const data = result.data;
    const raw = result.raw;
    const resp = data && data.alipay_trade_query_response;
    const gatewayOk = !!(resp && resp.code);
    checks.push({ name: 'gateway', ok: gatewayOk, message: gatewayOk ? '网关连通（code=' + resp.code + '）' : '网关请求失败：' + JSON.stringify(data) });
    let alipayKeyOk = false;
    if (gatewayOk && data.sign) {
      const rawNode = alipayResponseNode(raw, 'alipay_trade_query_response');
      alipayKeyOk = await rsa2Verify(env('ALIPAY_PUBLIC_KEY'), rawNode, String(data.sign || ''));
    }
    checks.push({ name: 'alipay_public_key', ok: alipayKeyOk, message: alipayKeyOk ? 'ALIPAY_PUBLIC_KEY 可校验支付宝响应，配置正确' : 'ALIPAY_PUBLIC_KEY 无法校验支付宝响应，请复制沙箱控制台的「支付宝公钥」' });
    return json({ ok: checks.every(function (c) { return c.ok; }), checks: checks });
  }

  if (path === '/api/pay/notify' && method === 'POST') {
    const params = {};
    try {
      const form = new URLSearchParams(bodyText || '');
      for (const pair of form.entries()) params[pair[0]] = String(pair[1]);
    } catch (e) {
      return { statusCode: 400, headers: { 'Content-Type': 'text/plain' }, body: 'failure' };
    }
    const sign = params.sign || '';
    const signOk = await rsa2Verify(env('ALIPAY_PUBLIC_KEY'), signString(withoutSign(params)), sign);
    if (!signOk) return { statusCode: 400, headers: { 'Content-Type': 'text/plain' }, body: 'failure' };
    if (params.app_id !== env('ALIPAY_APP_ID')) return { statusCode: 400, headers: { 'Content-Type': 'text/plain' }, body: 'failure' };
    let order = await getOrder(params.out_trade_no || '');
    if (!order) return { statusCode: 404, headers: { 'Content-Type': 'text/plain' }, body: 'failure' };
    if (Math.abs(Number(params.total_amount) - Number(order.amount)) > 0.001) {
      return { statusCode: 400, headers: { 'Content-Type': 'text/plain' }, body: 'failure' };
    }
    if (order.status === 'paid') return { statusCode: 200, headers: { 'Content-Type': 'text/plain' }, body: 'success' };
    if (params.trade_status === 'TRADE_SUCCESS' || params.trade_status === 'TRADE_FINISHED') {
      order = await markOrderPaid(order, {
        trade_no: params.trade_no,
        buyer_id: params.buyer_id,
        buyer_logon_id: params.buyer_logon_id,
        total_amount: params.total_amount,
      });
      order.notify_raw = JSON.stringify(params);
      await saveOrder(order);
    }
    return { statusCode: 200, headers: { 'Content-Type': 'text/plain' }, body: 'success' };
  }

  if (path === '/api/pay/query' && (method === 'GET' || method === 'POST')) {
    if (!alipayConfigured) return json({ ok: false, error: 'not_configured' }, 503);
    const outTradeNo = (query && query.out_trade_no) || '';
    const order = await getOrder(outTradeNo);
    if (!order) return json({ ok: false, error: 'order_not_found' }, 404);
    const synced = await syncOrderWithAlipay(order);
    return json({
      ok: true,
      order: {
        out_trade_no: synced.out_trade_no,
        status: synced.status,
        amount: synced.amount,
        trade_no: synced.trade_no || '',
        buyer_logon_id: synced.buyer_logon_id || '',
        buyer_id: synced.buyer_id || '',
        license_key: synced.status === 'paid' ? (synced.license_key || '') : '',
        created_at: synced.created_at,
        paid_at: synced.paid_at || null,
      },
    });
  }

  if (path.indexOf('/api/order/') === 0 && method === 'GET') {
    const outTradeNo = decodeURIComponent(path.slice('/api/order/'.length));
    const order = await getOrder(outTradeNo);
    if (!order) return json({ ok: false, error: 'order_not_found' }, 404);
    return json({
      ok: true,
      status: order.status,
      license_key: order.status === 'paid' ? (order.license_key || '') : '',
      amount: order.amount,
      created_at: order.created_at,
    });
  }

  if (path === '/api/admin/generate' && method === 'POST') {
    const payload = parseBody();
    const n = Math.max(1, Math.min(50, Number(payload.count) || 1));
    const keys = [];
    for (let i = 0; i < n; i++) {
      let key = generateLicenseKey();
      for (let attempts = 0; attempts < 5; attempts++) {
        const exists = await dbGet('licenses', key);
        if (exists) { key = generateLicenseKey(); continue; }
        break;
      }
      try {
        await dbAdd('licenses', key, { email: payload.email || '', remark: String(payload.remark || '').trim().slice(0, 200), imported_at: Date.now(), source: 'admin_generate' });
        keys.push(key);
      } catch (e) {
        // duplicate key, skip
      }
    }
    return json({ ok: true, keys: keys });
  }

  if (path === '/api/admin/import' && method === 'POST') {
    const payload = parseBody();
    const key = normalizeLicenseKey(payload.license_key);
    if (!key || !looksLikeLicenseKey(key)) return json({ ok: false, error: 'bad_format' }, 400);
    const existing = await dbGet('licenses', key);
    if (existing) return json({ ok: false, error: 'key_already_exists' }, 409);
    try {
      await dbAdd('licenses', key, { email: payload.email || '', remark: String(payload.remark || '').trim().slice(0, 200), imported_at: Date.now() });
    } catch (e) {
      return json({ ok: false, error: 'key_already_exists' }, 409);
    }
    return json({ ok: true });
  }

  if (path === '/api/admin/keys' && method === 'GET') {
    const all = await dbList('licenses');
    const items = [];
    const q = String((query && (query.q || query.query || query.keyword)) || '').trim().toLowerCase();
    for (const doc of all) {
      const key = doc._id || '';
      if (key.indexOf('order:') === 0 || key.indexOf('usage:') === 0 || key.indexOf('usage-ip:') === 0) continue;
      const item = {
        key: key,
        email: doc.email || '',
        remark: doc.remark || '',
        imported_at: doc.imported_at || null,
        activated: doc.activated === true || Number(doc.activated_at) > 0,
        activated_at: doc.activated_at || null,
        status: isLicenseRevoked(doc) ? 'revoked' : (isLicenseExpired(doc) ? 'expired' : ((doc.activated === true || Number(doc.activated_at) > 0) ? 'active' : 'inactive')),
        revoked: isLicenseRevoked(doc),
        revoked_at: doc.revoked_at || null,
        revoked_reason: doc.revoked_reason || '',
        expires_at: doc.expires_at || null,
        source: doc.source || '',
        device_id: doc.device_id || '',
        profile_email: doc.profile_email || '',
        profile_id: doc.profile_id || '',
        ip: doc.ip || '',
        country: doc.country || '',
        platform: doc.platform || '',
        language: doc.language || '',
        timezone: doc.timezone || '',
        ua: doc.ua || '',
      };
      if (q && licenseSearchText(item).indexOf(q) === -1) continue;
      items.push(item);
    }
    return json({ ok: true, count: items.length, total: all.length, query: q, keys: items });
  }

  if (path === '/api/admin/orders' && method === 'GET') {
    const all = await dbList('orders');
    all.sort(function (a, b) { return (b.created_at || 0) - (a.created_at || 0); });
    return json({ ok: true, count: all.length, orders: all });
  }

  if (path.indexOf('/api/admin/keys/') === 0 && method === 'POST') {
    const rest = decodeURIComponent(path.slice('/api/admin/keys/'.length)).split('/');
    const key = (rest[0] || '').toUpperCase();
    const action = rest[1];
    if (action === 'remark') {
      const doc = await dbGet('licenses', key);
      if (!doc) return json({ ok: false, error: 'key_not_found' }, 404);
      const payload = parseBody();
      doc.remark = String((payload && payload.remark) || '').trim().slice(0, 200);
      await dbSet('licenses', key, doc);
      return json({ ok: true });
    }
    if (action === 'reset') {
      const doc = await dbGet('licenses', key);
      if (!doc) return json({ ok: false, error: 'key_not_found' }, 404);
      doc.activated = false;
      doc.activated_at = null;
      doc.status = 'inactive';
      doc.revoked = false;
      doc.revoked_at = null;
      doc.revoked_reason = '';
      await dbSet('licenses', key, doc);
      return json({ ok: true });
    }
    if (action === 'revoke') {
      const doc = await dbGet('licenses', key);
      if (!doc) return json({ ok: false, error: 'key_not_found' }, 404);
      const payload = parseBody();
      doc.status = 'revoked';
      doc.revoked = true;
      doc.revoked_at = Date.now();
      doc.revoked_reason = String((payload && payload.reason) || 'admin').slice(0, 120);
      await dbSet('licenses', key, doc);
      return json({ ok: true });
    }
    if (action === 'restore') {
      const doc = await dbGet('licenses', key);
      if (!doc) return json({ ok: false, error: 'key_not_found' }, 404);
      doc.status = doc.activated || Number(doc.activated_at) > 0 ? 'active' : 'inactive';
      doc.revoked = false;
      doc.revoked_at = null;
      doc.revoked_reason = '';
      await dbSet('licenses', key, doc);
      return json({ ok: true });
    }
    return json({ ok: false, error: 'unknown_action' }, 400);
  }

  if (path.indexOf('/api/admin/keys/') === 0 && method === 'DELETE') {
    const rest = decodeURIComponent(path.slice('/api/admin/keys/'.length)).split('/');
    const key = (rest[0] || '').toUpperCase();
    await dbRemove('licenses', key);
    return json({ ok: true });
  }

  if (path === '/api/verify-license') {
    if (method === 'GET') return json({ valid: false, error: 'method_not_allowed' }, 405);
    const payload = parseBody();
    const key = normalizeLicenseKey(payload.license_key);
    if (!key || !looksLikeLicenseKey(key)) return json({ valid: false, error: 'bad_format' }, 400);
    const meta = clientMeta(event, headers, payload);
    const existing = await dbGet('licenses', key);
    if (existing) {
      if (isLicenseRevoked(existing)) return json({ valid: false, error: 'license_revoked' }, 403);
      if (isLicenseExpired(existing)) return json({ valid: false, error: 'license_expired' }, 403);
      if (existing.activated || Number(existing.activated_at) > 0) return json({ valid: false, error: 'already_activated' });
      existing.activated = true;
      existing.activated_at = Date.now();
      Object.assign(existing, meta);
      await dbSet('licenses', key, existing);
      return json({ valid: true });
    }
    const gum = await verifyGumroadLicense(key);
    if (!gum.valid) {
      return json({ valid: false, error: gum.error === 'gumroad_unreachable' ? 'verify_failed' : 'invalid_license' });
    }
    const record = {
      email: gum.email || '',
      product_id: env('GUMROAD_PRODUCT_ID', 'qdkbsp'),
      imported_at: Date.now(),
      source: 'gumroad',
      activated: true,
      activated_at: Date.now(),
    };
    Object.assign(record, meta);
    try {
      await dbAdd('licenses', key, record);
    } catch (e) {
      return json({ valid: false, error: 'already_activated' });
    }
    return json({ valid: true });
  }

  if (path === '/api/ai/recommend' && method === 'POST') {
    const payload = parseBody();
    if (!payload || typeof payload !== 'object') return json({ ok: false, error: 'bad_json' }, 400);
    const deviceId = String(payload.device_id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    const apiEndpoint = normalizeChatCompletionsEndpoint(payload.apiEndpoint);
    const apiKey = String(payload.apiKey || '');
    const apiModel = String(payload.apiModel || '');
    const fields = Array.isArray(payload.fields) ? payload.fields.slice(0, 100) : [];
    const profile = payload.profile && typeof payload.profile === 'object' ? payload.profile : {};
    const profileForAI = sanitizeProfileForAI(profile);
    const surveyMode = payload.surveyMode === true;
    if (!deviceId || !apiKey || !apiEndpoint || !fields.length) {
      return json({ ok: false, error: 'missing_params' }, 400);
    }
    const key = normalizeLicenseKey(payload.license_key);
    let isPro = false;
    if (key) {
      const entitlement = await getLicenseEntitlement(key, deviceId);
      isPro = entitlement.pro === true;
    }
    if (!isEndpointAllowedForPlan(apiEndpoint, isPro)) {
      return json({
        ok: false,
        error: 'endpoint_not_allowed',
        endpoint: apiEndpoint,
        pro: isPro,
        hint: endpointNotAllowedHint(apiEndpoint, isPro),
      }, 403);
    }
    let usage = 0;
    if (!isPro) {
      const rec = await getAiUsage(deviceId);
      usage = rec.count || 0;
      if (usage >= FREE_AI_LIMIT) {
        return json({ ok: false, error: 'quota_exhausted', usage: usage, remaining: 0 }, 429);
      }
      const ipKey = ipDailyKey(event, headers);
      const ipRec = await dbGet('usage_ip', ipKey);
      if (Number(ipRec && ipRec.count) >= FREE_AI_IP_DAILY_LIMIT) {
        return json({ ok: false, error: 'rate_limited' }, 429);
      }
    }
    let result;
    try {
      result = await callRecommendModel({ apiEndpoint: apiEndpoint, apiKey: apiKey, apiModel: apiModel, fields: fields, profile: profileForAI, locationContext: payload.locationContext, surveyMode: surveyMode });
    } catch (e) {
      return json({ ok: false, error: e.message || 'model_call_failed' }, 502);
    }
    if (!result || typeof result !== 'object' || Object.keys(result).length === 0) {
      return json({ ok: false, error: 'empty_result' }, 502);
    }
    const profileVals = Object.values(profileForAI).filter(function (v) { return v && String(v).length > 0; });
    const hasRecommendation = Object.values(result).some(function (v) { return v && profileVals.indexOf(v) === -1; });
    const shouldCountUsage = surveyMode || hasRecommendation;
    if (!isPro && shouldCountUsage) {
      usage = usage + 1;
      await bumpAiUsage(deviceId, usage);
      const ipKey = ipDailyKey(event, headers);
      const ipRec = await dbGet('usage_ip', ipKey);
      await dbSet('usage_ip', ipKey, { count: (Number(ipRec && ipRec.count) || 0) + 1, updated_at: Date.now() });
    }
    return json({
      ok: true,
      result: result,
      usage: isPro ? undefined : usage,
      remaining: isPro ? undefined : Math.max(0, FREE_AI_LIMIT - usage),
      pro: isPro,
    });
  }

  if (path === '/api/ai/status' && method === 'POST') {
    const payload = parseBody();
    const deviceId = String((payload && payload.device_id) || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    const key = normalizeLicenseKey(payload && payload.license_key);
    let pro = false;
    let status = key ? 'not_found' : 'missing_license';
    let error = key ? 'license_not_activated' : '';
    if (key) {
      const entitlement = await getLicenseEntitlement(key, deviceId);
      pro = entitlement.pro === true;
      status = entitlement.status;
      error = entitlement.error || '';
    }
    if (!deviceId) return json({ ok: false, error: 'device_required' }, 400);
    const rec = await getAiUsage(deviceId);
    const usage = rec.count || 0;
    return json({ ok: true, pro: pro, status: status, error: error, usage: usage, limit: FREE_AI_LIMIT, remaining: pro ? -1 : Math.max(0, FREE_AI_LIMIT - usage), next_check_seconds: 1800 });
  }

  if (path === '/api/ai/direct-usage' && method === 'POST') {
    const payload = parseBody();
    if (!payload || typeof payload !== 'object') return json({ ok: false, error: 'bad_json' }, 400);
    const deviceId = String(payload.device_id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    if (!deviceId) return json({ ok: false, error: 'device_required' }, 400);

    const key = normalizeLicenseKey(payload.license_key);
    let isPro = false;
    if (key) {
      const entitlement = await getLicenseEntitlement(key, deviceId);
      if (!entitlement.pro) {
        return json({ ok: false, error: entitlement.error || 'pro_required', status: entitlement.status, pro: false }, 403);
      }
      isPro = entitlement.pro === true;
    }

    const rec = await getAiUsage(deviceId);
    let usage = rec.count || 0;
    if (isPro) {
      return json({ ok: true, pro: true, usage: usage, limit: FREE_AI_LIMIT, remaining: -1 });
    }

    return json({ ok: false, error: 'pro_required', pro: false, usage: usage, limit: FREE_AI_LIMIT, remaining: Math.max(0, FREE_AI_LIMIT - usage) }, 403);
  }

  return { statusCode: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CORS }, body: 'Not found' };
}

exports.main = async (event, context) => {
  try {
    const headers = {};
    const rawHeaders = (event && event.headers) || {};
    for (const k of Object.keys(rawHeaders)) {
      headers[String(k).toLowerCase()] = rawHeaders[k];
    }
    const method = (event && event.httpMethod) || 'GET';
    let path = (event && event.path) || '/';
    if (path.indexOf('/') !== 0) path = '/' + path;
    const query = (event && event.queryStringParameters) || {};
    let bodyText = '';
    try {
      if (event && event.isBase64Encoded && event.body) {
        bodyText = Buffer.from(String(event.body), 'base64').toString('utf8');
      } else if (event && event.body) {
        bodyText = String(event.body);
      }
    } catch (e) {
      bodyText = '';
    }
    return await handle(event, headers, method, path, query, bodyText);
  } catch (e) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS },
      body: JSON.stringify({ ok: false, error: 'internal_error', message: String((e && e.message) || e) }),
    };
  }
};
