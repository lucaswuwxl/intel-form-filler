import qrcode from "qrcode-generator";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS },
  });
}

function normalizeLicenseKey(input) {
  return String(input || "").replace(/\s+/g, "").toUpperCase();
}

function looksLikeLicenseKey(key) {
  const compact = String(key || "").replace(/[- ]/g, "");
  return compact.length >= 8 && /^[A-Z0-9]+$/.test(compact);
}

let keyRows = [];

async function verifyGumroadLicense(env, licenseKey) {
  const productId = env.GUMROAD_PRODUCT_ID || "qdkbsp";
  const form = new URLSearchParams({ product_id: productId, license_key: licenseKey });
  try {
    const resp = await fetch("https://api.gumroad.com/v2/licenses/verify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const data = await resp.json();
    if (data && data.success === true && data.purchase && data.purchase.license_key) {
      return { valid: true, email: data.purchase.email || "", purchase: data.purchase };
    }
    return { valid: false, error: "invalid_license" };
  } catch (e) {
    return { valid: false, error: "gumroad_unreachable" };
  }
}

const KEY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateLicenseKey() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let code = "";
  for (let i = 0; i < 12; i++) {
    code += KEY_ALPHABET[bytes[i] % KEY_ALPHABET.length];
  }
  return "AFF-" + code.slice(0, 4) + "-" + code.slice(4, 8) + "-" + code.slice(8, 12);
}
function clientMeta(request, payload) {
  const cfIp = request.headers.get("CF-Connecting-IP") || "";
  const forwarded = request.headers.get("x-forwarded-for") || "";
  return {
    ip: cfIp || (forwarded ? forwarded.split(",")[0].trim() : ""),
    country: request.headers.get("CF-IPCountry") || "",
    ua: (request.headers.get("User-Agent") || "").slice(0, 500),
    device_id: (payload && payload.device_id) || "",
    profile_email: (payload && payload.profile_email) || "",
    profile_id: (payload && payload.profile_id) || "",
    platform: (payload && payload.platform) || "",
    language: (payload && payload.language) || "",
    timezone: (payload && payload.timezone) || "",
  };
}




// ---------- AI recommend proxy & server-side quota ----------
const FREE_AI_LIMIT = 10;
const FREE_AI_IP_DAILY_LIMIT = 30;

function defaultAllowedAiEndpoints() {
  return [
    'https://api.deepseek.com/chat/completions',
    'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    'https://api.openai.com/v1/chat/completions',
    'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    'https://api.moonshot.cn/v1/chat/completions',
  ];
}

function isAllowedAiEndpoint(env, endpoint) {
  const extras = String(env.ALLOWED_AI_ENDPOINTS || '').split(',').map(s => s.trim()).filter(Boolean);
  const target = String(endpoint || '').replace(/\/+$/, '');
  return defaultAllowedAiEndpoints().concat(extras).some(e => target === String(e).replace(/\/+$/, ''));
}

function describeField(f, i) {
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
}

function buildRecommendRequest(payload) {
  const fields = Array.isArray(payload.fields) ? payload.fields : [];
  const profile = payload.profile && typeof payload.profile === 'object' ? payload.profile : {};
  const fieldDescriptions = fields.map(describeField).join('\n');
  const profileEntries = Object.entries(profile).filter(e => e[1]).map(function(e) {
    var val = String(e[1]);
    if (val.length > 80) val = val.slice(0, 80) + '...';
    return [e[0], val];
  });
  const profileStr = profileEntries.length > 0
    ? profileEntries.map(e => '- ' + e[0] + ': ' + e[1]).join('\n')
    : '(未设置个人信息)';
  const systemPrompt = 'You are a form-filling assistant. Fill EVERY field with a value. Match profile data where possible. For fields without profile data, invent a realistic value based on the label. All values must be strings, not arrays. Never leave empty string. Escape any double quotes or newlines in values. Output ONLY valid JSON between {{JSON}} markers.';
  const userMessage = 'User Profile:\n' + profileStr + '\n\nForm Fields:\n' + fieldDescriptions + '\n\nWrap ONLY the JSON object in {{JSON}}...{{/JSON}} markers. No other text:';
  return {
    model: payload.apiModel || 'gpt-4o-mini',
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ],
    temperature: 0.1,
    max_tokens: 4000,
    thinking: { type: 'disabled' },
  };
}

function extractJsonContent(content) {
  var clean = String(content || '').replace(/\{\{JSON\}?\}?/gi, '').replace(/\{\{\/JSON\}?\}?/gi, '').replace(/```json\s*/gi, '').replace(/```/g, '').trim();
  var s = clean.indexOf('{');
  if (s < 0) return null;
  var d = 0;
  for (var i = s; i < clean.length; i++) {
    if (clean[i] === '{') d++;
    if (clean[i] === '}') d--;
    if (d === 0) return clean.slice(s, i + 1);
  }
  return null;
}

async function callRecommendModel(payload) {
  const body = buildRecommendRequest(payload);
  const resp = await fetch(payload.apiEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + payload.apiKey,
    },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error('API error ' + resp.status + ': ' + text.slice(0, 200));
  }
  const data = await resp.json();
  const content = data.choices?.[0]?.message?.content || data.choices?.[0]?.message?.reasoning_content || '';
  const jsonStr = extractJsonContent(content);
  if (!jsonStr) throw new Error('AI returned no valid JSON. Please try again.');
  return JSON.parse(jsonStr);
}

async function getAiUsage(env, deviceId) {
  const raw = await env.LICENSES.get('usage:' + deviceId);
  if (!raw) return { count: 0 };
  try { return JSON.parse(raw); } catch (e) { return { count: 0 }; }
}

async function bumpAiUsage(env, deviceId, usage) {
  await env.LICENSES.put('usage:' + deviceId, JSON.stringify({ count: usage, updated_at: Date.now() }));
}

function ipDailyKey(request) {
  const ip = request.headers.get('CF-Connecting-IP') || '';
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return 'usage-ip:' + d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ':' + ip;
}

// ---------- Alipay OpenAPI v2 (RSA2) helpers ----------
const ALIPAY_PROD_GATEWAY = "https://openapi.alipay.com/gateway.do";
const ALIPAY_SANDBOX_GATEWAY = "https://openapi-sandbox.dl.alipaydev.com/gateway.do";

function alipayGateway(env) {
  if (env.ALIPAY_GATEWAY) return env.ALIPAY_GATEWAY;
  if (env.ALIPAY_ENV === "sandbox" || env.ALIPAY_SANDBOX === "true") return ALIPAY_SANDBOX_GATEWAY;
  return ALIPAY_PROD_GATEWAY;
}

function signString(params) {
  return Object.keys(params)
    .sort()
    .map((k) => k + "=" + String(params[k]))
    .join("&");
}

function alipayTimestamp(date = new Date()) {
  const bj = new Date(date.getTime() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return (
    bj.getUTCFullYear() + "-" + p(bj.getUTCMonth() + 1) + "-" + p(bj.getUTCDate()) +
    " " + p(bj.getUTCHours()) + ":" + p(bj.getUTCMinutes()) + ":" + p(bj.getUTCSeconds())
  );
}

function pemToDer(pem) {
  const body = String(pem || "").replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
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
  const algId = derWrap(0x30, new Uint8Array([...oid, 0x05, 0x00]));
  const zero = new Uint8Array([0x02, 0x01, 0x00]);
  const inner = derWrap(0x04, pkcs1Der);
  return derWrap(0x30, new Uint8Array([...zero, ...algId, ...inner]));
}

function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(String(b64 || ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function importAlipayPrivateKey(pem) {
  const der = pemToDer(pem);
  try {
    return await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  } catch (e) {
    return await crypto.subtle.importKey("pkcs8", pkcs1ToPkcs8(der), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  }
}

async function importAlipayPublicKey(pem) {
  return crypto.subtle.importKey("spki", pemToDer(pem), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
}

async function rsa2Sign(privatePem, content) {
  const key = await importAlipayPrivateKey(privatePem);
  const sig = await crypto.subtle.sign({ name: "RSASSA-PKCS1-v1_5" }, key, new TextEncoder().encode(content));
  return bytesToBase64(new Uint8Array(sig));
}

async function rsa2Verify(publicPem, content, signature) {
  try {
    const key = await importAlipayPublicKey(publicPem);
    return await crypto.subtle.verify({ name: "RSASSA-PKCS1-v1_5" }, key, base64ToBytes(signature), new TextEncoder().encode(content));
  } catch (e) {
    return false;
  }
}

async function buildSignedParams(env, method, bizContent, extra = {}) {
  const params = {
    app_id: env.ALIPAY_APP_ID,
    method,
    format: "JSON",
    charset: "utf-8",
    sign_type: "RSA2",
    timestamp: alipayTimestamp(),
    version: "1.0",
    biz_content: JSON.stringify(bizContent),
  };
  if (extra.notify_url) params.notify_url = extra.notify_url;
  if (extra.return_url) params.return_url = extra.return_url;
  params.sign = await rsa2Sign(env.ALIPAY_PRIVATE_KEY, signString(params));
  return params;
}

async function alipayApi(env, method, bizContent, extra = {}) {
  const params = await buildSignedParams(env, method, bizContent, extra);
  try {
    const resp = await fetch(alipayGateway(env), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
      body: new URLSearchParams(params).toString(),
    });
    const raw = await resp.text();
    let data = {};
    try {
      data = JSON.parse(raw);
    } catch (e) {}
    return { data, raw };
  } catch (e) {
    return { data: { error: "gateway_unreachable" }, raw: "" };
  }
}

function alipayResponseNode(raw, nodeKey) {
  const marker = '"' + nodeKey + '":';
  const idx = String(raw || "").indexOf(marker);
  if (idx < 0) return "";
  let i = idx + marker.length;
  while (i < raw.length && /\s/.test(raw[i])) i++;
  if (raw[i] !== "{") return "";
  let depth = 0, inString = false, escaped = false;
  const start = i;
  for (; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (ch === "\\") { escaped = true; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return raw.slice(start, i + 1);
    }
  }
  return "";
}

function qrSvg(data) {
  const qr = qrcode(0, "M");
  qr.addData(String(data || ""));
  qr.make();
  return qr.createSvgTag(5, 10);
}

function withoutSign(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (k === "sign" || k === "sign_type") continue;
    out[k] = typeof v === "object" && v !== null ? JSON.stringify(v) : String(v == null ? "" : v);
  }
  return out;
}

// ---------- Payment order helpers ----------
function orderKey(outTradeNo) {
  return "order:" + String(outTradeNo || "");
}

async function getOrder(env, outTradeNo) {
  const raw = await env.LICENSES.get(orderKey(outTradeNo));
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

async function saveOrder(env, order) {
  await env.LICENSES.put(orderKey(order.out_trade_no), JSON.stringify(order));
}

async function createAlipayOrder(env) {
  const outTradeNo = "AFF" + Date.now() + Math.random().toString(36).slice(2, 8).toUpperCase();
  const order = {
    out_trade_no: outTradeNo,
    product: "pro",
    title: "AI Form Filler Pro 激活码",
    amount: env.ALIPAY_AMOUNT || "9.90",
    status: "pending",
    created_at: Date.now(),
  };
  await saveOrder(env, order);
  return order;
}

async function assignLicenseToOrder(env, order) {
  let cursor;
  const candidates = [];
  do {
    const page = cursor
      ? await env.LICENSES.list({ cursor, limit: 1000 })
      : await env.LICENSES.list({ limit: 1000 });
    for (const item of page.keys) {
      if (String(item.name).startsWith("order:")) continue;
      let data = {};
      try {
        data = JSON.parse(await env.LICENSES.get(item.name));
      } catch (e) {}
      if (data.activated || Number(data.activated_at) > 0 || data.assigned_order) continue;
      candidates.push({ key: item.name, data });
      if (candidates.length >= 30) break;
    }
    cursor = page.list_complete ? null : page.cursor;
    if (candidates.length >= 30) break;
  } while (cursor);
  if (!candidates.length) return null;
  const pick = candidates[Math.floor(Math.random() * candidates.length)];
  pick.data.assigned_order = order.out_trade_no;
  pick.data.assigned_at = Date.now();
  pick.data.source = pick.data.source || "alipay";
  await env.LICENSES.put(pick.key, JSON.stringify(pick.data));
  return pick.key;
}

async function markOrderPaid(env, order, info) {
  const licenseKey = await assignLicenseToOrder(env, order);
  order.status = "paid";
  order.paid_at = Date.now();
  order.trade_no = info.trade_no || "";
  order.buyer_id = info.buyer_id || info.buyer_user_id || "";
  order.buyer_logon_id = info.buyer_logon_id || "";
  order.total_amount = info.total_amount || "";
  order.license_key = licenseKey || "";
  await saveOrder(env, order);
  return order;
}

async function syncOrderWithAlipay(env, order) {
  const { data, raw } = await alipayApi(env, "alipay.trade.query", { out_trade_no: order.out_trade_no });
  const resp = data && data.alipay_trade_query_response;
  if (!resp || resp.code !== "10000") return order;
  const rawNode = alipayResponseNode(raw, "alipay_trade_query_response");
  const signOk = await rsa2Verify(env.ALIPAY_PUBLIC_KEY, rawNode, String(data.sign || ""));
  if (!signOk) return order;
  const paid = resp.trade_status === "TRADE_SUCCESS" || resp.trade_status === "TRADE_FINISHED";
  if (paid && order.status !== "paid") {
    order = await markOrderPaid(env, order, resp);
    order.synced = true;
  }
  return order;
}

function payPageHtml(env, origin) {
  const amount = env.ALIPAY_AMOUNT || "9.90";
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>购买 Pro - AI Form Filler</title>
<style>
:root{color-scheme:dark}
body{margin:0;background:#10131a;color:#e8ecf3;font-family:-apple-system,"Segoe UI",sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center}
.card{width:min(420px,92vw);background:#171c26;border:1px solid #242b38;border-radius:12px;padding:24px;box-sizing:border-box}
h1{font-size:18px;margin:0 0 4px}
.sub{color:#8b95a7;font-size:13px;margin-bottom:18px}
.price{font-size:34px;font-weight:700;margin:6px 0 18px}
.price small{font-size:14px;color:#8b95a7;font-weight:400}
button{width:100%;background:#1677ff;border:0;color:#fff;border-radius:8px;padding:12px;font-size:15px;cursor:pointer}
button:disabled{opacity:.55;cursor:not-allowed}
.status{margin-top:14px;font-size:13px;color:#9aa5b8;word-break:break-all;min-height:18px}
.status.err{color:#fda4af}
.qr-wrap{margin-top:14px;background:#fff;border-radius:10px;padding:14px;display:none;justify-content:center}
.qr-wrap svg{width:220px;height:220px;display:block}
.key{background:#0e1219;border:1px solid #2a3342;border-radius:8px;padding:12px;font-family:ui-monospace,Menlo,monospace;font-size:14px;margin-top:14px;word-break:break-all;display:none}
.query{display:inline-block;margin-top:12px;font-size:13px;color:#7aa2ff;text-decoration:none}
</style>
</head>
<body>
<div class="card">
  <h1>AI Form Filler Pro 激活码</h1>
  <div class="sub">支付宝支付，支付成功后自动发放激活码</div>
  <div class="price">¥<span id="amount"></span> <small>一次性买断</small></div>
  <button id="payBtn">支付宝支付</button>
  <a class="query" id="queryBtn" href="#" style="display:none">支付完成？查询订单</a>
  <div class="qr-wrap" id="qrBox"></div>
  <div class="status" id="status">准备创建订单...</div>
  <div class="key" id="keyBox">
    <div style="color:#8b95a7;font-size:12px;margin-bottom:6px">你的激活码（在插件设置页粘贴激活）</div>
    <span id="key"></span>
  </div>
</div>
<script>
const amount = ${JSON.stringify(amount)};
let outTradeNo = "";
const statusEl = document.getElementById("status");
const keyBox = document.getElementById("keyBox");
const keyEl = document.getElementById("key");
const btn = document.getElementById("payBtn");
const queryBtn = document.getElementById("queryBtn");
const qrBox = document.getElementById("qrBox");
document.getElementById("amount").textContent = amount;

function setStatus(text, err) {
  statusEl.textContent = text;
  statusEl.className = "status" + (err ? " err" : "");
}

function showKey(key) {
  keyEl.textContent = key || "（暂时无可用激活码，请联系管理员）";
  keyBox.style.display = "block";
  btn.disabled = false;
  setStatus("支付成功！请在插件设置页粘贴激活码完成激活。");
}

async function poll() {
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 2500));
    try {
      const res = await fetch("/api/order/" + outTradeNo);
      const data = await res.json();
      if (data.status === "paid") {
        showKey(data.license_key);
        return;
      }
    } catch (e) {}
  }
  setStatus("订单仍在处理中，请点击“查询订单”手动确认。");
}

async function createOrder() {
  btn.disabled = true;
  setStatus("正在创建订单...");
  try {
    const res = await fetch("/api/pay/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ product: "pro" }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "创建订单失败");
    outTradeNo = data.out_trade_no;
    qrBox.innerHTML = data.qr_svg || "";
    qrBox.style.display = "flex";
    queryBtn.style.display = "inline-block";
    setStatus("订单已创建，请使用支付宝扫码支付。支付完成后激活码会自动显示。");
    poll();
  } catch (e) {
    btn.disabled = false;
    setStatus(e.message, true);
  }
}

async function queryOrder() {
  if (!outTradeNo) return;
  setStatus("正在查询订单状态...");
  try {
    const res = await fetch("/api/pay/query?out_trade_no=" + encodeURIComponent(outTradeNo));
    const data = await res.json();
    if (data.order && data.order.status === "paid") {
      showKey(data.order.license_key);
    } else if (data.order) {
      setStatus("订单状态：" + (data.order.status === "pending" ? "待支付" : data.order.status));
    } else {
      setStatus("未找到订单", true);
    }
  } catch (e) {
    setStatus(e.message, true);
  }
}

btn.addEventListener("click", createOrder);
queryBtn.addEventListener("click", (e) => { e.preventDefault(); queryOrder(); });
<\/script>
</body>
</html>`;
}

const PAY_RETURN_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>支付结果 - AI Form Filler</title>
<style>
:root{color-scheme:dark}
body{margin:0;background:#10131a;color:#e8ecf3;font-family:-apple-system,"Segoe UI",sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center}
.card{width:min(420px,92vw);background:#171c26;border:1px solid #242b38;border-radius:12px;padding:24px;box-sizing:border-box}
h1{font-size:18px;margin:0 0 12px}
.status{font-size:13px;color:#9aa5b8;word-break:break-all}
.key{background:#0e1219;border:1px solid #2a3342;border-radius:8px;padding:12px;font-family:ui-monospace,Menlo,monospace;font-size:14px;margin-top:14px;word-break:break-all;display:none}
</style>
</head>
<body>
<div class="card">
  <h1>支付结果</h1>
  <div class="status" id="status">正在确认支付结果...</div>
  <div class="key" id="keyBox">
    <div style="color:#8b95a7;font-size:12px;margin-bottom:6px">你的激活码（在插件设置页粘贴激活）</div>
    <span id="key"></span>
  </div>
</div>
<script>
const params = new URLSearchParams(location.search);
const outTradeNo = params.get("out_trade_no") || "";
const statusEl = document.getElementById("status");
const keyBox = document.getElementById("keyBox");
const keyEl = document.getElementById("key");

async function poll() {
  if (!outTradeNo) {
    statusEl.textContent = "缺少订单号，请返回购买页查询";
    return;
  }
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch("/api/order/" + encodeURIComponent(outTradeNo));
      const data = await res.json();
      if (data.status === "paid") {
        keyEl.textContent = data.license_key || "（暂时无可用激活码，请联系管理员）";
        keyBox.style.display = "block";
        statusEl.textContent = "支付成功！请在插件设置页粘贴激活码完成激活。";
        return;
      }
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 2500));
  }
  statusEl.textContent = "正在等待支付结果，请稍后回到购买页点击“查询订单”。";
}
poll();
<\/script>
</body>
</html>`;

const ADMIN_ORDERS_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>订单管理 - AI Form Filler</title>
<style>
:root{color-scheme:dark}
body{margin:0;background:#10131a;color:#e8ecf3;font-family:-apple-system,"Segoe UI",sans-serif}
.wrap{max-width:1100px;margin:0 auto;padding:24px 16px}
h1{font-size:20px;margin:0 0 4px}
.sub{color:#8b95a7;font-size:13px;margin-bottom:20px}
a{color:#7aa2ff}
.card{background:#171c26;border:1px solid #242b38;border-radius:10px;padding:16px;margin-bottom:16px}
label{display:block;font-size:13px;color:#9aa5b8;margin-bottom:6px}
input{background:#0e1219;border:1px solid #2a3342;color:#e8ecf3;border-radius:6px;padding:8px 10px;font-size:14px;box-sizing:border-box}
button{background:#1f2937;border:1px solid #334155;color:#e8ecf3;border-radius:6px;padding:8px 12px;font-size:14px;cursor:pointer}
button.primary{background:#2563eb;border-color:#2563eb;color:#fff}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:8px 6px;border-bottom:1px solid #232b39;vertical-align:middle;word-break:break-all}
th{color:#8b95a7;font-weight:500}
.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px}
.badge.paid{background:#14301f;color:#86efac}
.badge.pending{background:#3f2f14;color:#fcd34d}
.msg{font-size:13px;margin-top:8px}
.msg.err{color:#fda4af}
.empty{color:#8b95a7;padding:16px 6px}
</style>
</head>
<body>
<div class="wrap">
  <h1>AI Form Filler 订单管理</h1>
  <div class="sub"><a href="/admin">激活码管理</a> · 数据来自 Cloudflare KV（LICENSES，order: 前缀）</div>
  <div class="card">
    <label>管理 Token</label>
    <input type="password" id="token" placeholder="输入 ADMIN_TOKEN" style="width:100%">
    <button class="primary" id="loadBtn" style="margin-top:10px">加载订单</button>
    <div class="msg" id="msg"></div>
  </div>
  <div class="card">
    <table>
      <thead><tr><th>订单号</th><th>金额</th><th>状态</th><th>支付宝交易号</th><th>买家账号</th><th>激活码</th><th>创建时间</th><th>支付时间</th></tr></thead>
      <tbody id="rows"><tr><td colspan="8" class="empty">先输入 Token 并点击“加载订单”</td></tr></tbody>
    </table>
  </div>
</div>
<script>
const $ = (id) => document.getElementById(id);
function fmt(ts){ return ts ? new Date(Number(ts)).toLocaleString("zh-CN", { hour12: false }) : "-"; }
function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
async function loadOrders(){
  const msg = $("msg");
  msg.textContent = "加载中...";
  msg.className = "msg";
  const token = $("token").value.trim();
  if (!token) { msg.textContent = "请输入管理 Token"; msg.className = "msg err"; return; }
  try {
    const res = await fetch("/api/admin/orders", { headers: { "Authorization": "Bearer " + token } });
    const data = await res.json();
    if (!res.ok || data.ok === false) throw new Error(data.error || ("HTTP " + res.status));
    const rows = $("rows");
    rows.innerHTML = "";
    if (!data.orders.length) { rows.innerHTML = '<tr><td colspan="8" class="empty">暂无订单</td></tr>'; }
    for (const o of data.orders) {
      const badge = '<span class="badge ' + (o.status === "paid" ? "paid" : "pending") + '">' + (o.status === "paid" ? "已支付" : "待支付") + "</span>";
      const tr = document.createElement("tr");
      tr.innerHTML = '<td class="mono">' + esc(o.out_trade_no) + '</td><td>¥' + esc(o.amount) + '</td><td>' + badge + '</td><td>' + esc(o.trade_no || "-") + '</td><td>' + esc(o.buyer_logon_id || "-") + '</td><td class="mono">' + esc(o.license_key || "-") + '</td><td>' + fmt(o.created_at) + '</td><td>' + fmt(o.paid_at) + "</td>";
      rows.appendChild(tr);
    }
    msg.textContent = "共 " + data.orders.length + " 笔订单";
    msg.className = "msg";
  } catch (e) {
    msg.textContent = e.message;
    msg.className = "msg err";
  }
}
$("loadBtn").addEventListener("click", loadOrders);
$("token").addEventListener("keydown", (e) => { if (e.key === "Enter") loadOrders(); });
<\/script>
</body>
</html>`;

const ADMIN_HTML = `<!-- admin v2 2026-08-09 -->
<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AI Form Filler 激活码管理</title>
<style>
:root{color-scheme:dark}
body{margin:0;background:#10131a;color:#e8ecf3;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.wrap{max-width:980px;margin:0 auto;padding:24px 16px}
h1{font-size:20px;margin:0 0 4px}
.sub{color:#8b95a7;font-size:13px;margin-bottom:20px}
.card{background:#171c26;border:1px solid #242b38;border-radius:10px;padding:16px;margin-bottom:16px}
label{display:block;font-size:13px;color:#9aa5b8;margin-bottom:6px}
input{background:#0e1219;border:1px solid #2a3342;color:#e8ecf3;border-radius:6px;padding:8px 10px;font-size:14px;box-sizing:border-box}
input:focus{outline:2px solid #3b82f6}
button{background:#1f2937;border:1px solid #334155;color:#e8ecf3;border-radius:6px;padding:8px 12px;font-size:14px;cursor:pointer}
button:hover{background:#27364a}
button.primary{background:#2563eb;border-color:#2563eb;color:#fff}
button.danger{background:#7f1d1d;border-color:#991b1b;color:#fecaca}
.row{display:flex;gap:10px;flex-wrap:wrap}
.row input{flex:1;min-width:180px}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:8px 6px;border-bottom:1px solid #232b39;vertical-align:middle}
th{color:#8b95a7;font-weight:500}
.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px}
.badge.used{background:#3f1d1d;color:#fda4af}
.badge.unused{background:#14301f;color:#86efac}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.msg{font-size:13px;margin-top:8px}
.msg.ok{color:#86efac}
.msg.err{color:#fda4af}
.empty{color:#8b95a7;padding:16px 6px}
.modal-backdrop{position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:10}
.modal{background:#171c26;border:1px solid #2a3342;border-radius:10px;padding:18px;max-width:680px;width:92%;max-height:82vh;overflow:auto}
.modal h3{margin:0 0 10px;font-size:16px}
.modal pre{white-space:pre-wrap;word-break:break-all;font-size:13px;color:#c7d0de;background:#0e1219;border:1px solid #232b39;border-radius:8px;padding:12px;margin:0 0 12px}
</style>
</head>
<body>
<div class="wrap">
  <h1>AI Form Filler 激活码管理 <a href="/admin-orders" style="color:#7aa2ff;font-size:13px;font-weight:400">订单管理</a></h1>
  <div class="sub">管理数据直接读写 Cloudflare KV（LICENSES），请妥善保管管理 Token。</div>
  <div class="card">
    <label>管理 Token</label>
    <div class="row">
      <input type="password" id="token" placeholder="输入 ADMIN_TOKEN">
      <button class="primary" id="loadBtn">加载列表</button>
    </div>
    <div class="msg" id="authMsg"></div>
  </div>
  <div class="card">
    <label>导入新激活码</label>
    <div class="row">
      <input id="newKey" placeholder="AFF-XXXX-XXXX-XXXX / Gumroad 密钥">
      <input id="newEmail" placeholder="购买邮箱（可选）">
      <button id="importBtn">导入</button>
    </div>
    <div class="msg" id="importMsg"></div>
  </div>
  <div class="card">
    <label>生成新激活码</label>
    <div class="row">
      <input id="genEmail" placeholder="购买邮箱（可选）">
      <input id="genCount" type="number" min="1" max="50" value="1" style="max-width:120px">
      <button class="primary" id="genBtn">生成</button>
    </div>
    <div class="msg" id="genMsg"></div>
  </div>
  <div class="card">
    <table>
      <thead><tr><th>激活码</th><th>状态</th><th>邮箱</th><th>导入时间</th><th>激活时间</th><th>操作</th></tr></thead>
      <tbody id="rows"><tr><td colspan="6" class="empty">先输入 Token 并点击“加载列表”</td></tr></tbody>
    </table>
  <div class="modal-backdrop" id="detailModal" style="display:none">
    <div class="modal">
      <h3>激活详情</h3>
      <pre id="detailBody"></pre>
      <button id="detailClose">关闭</button>
    </div>
  </div>
</div>
<script>
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (ts) => ts ? new Date(Number(ts)).toLocaleString("zh-CN", { hour12: false }) : "-";

function looksLikeLicenseKey(key) {
  const compact = String(key || "").replace(/[- ]/g, "");
  return compact.length >= 8 && /^[A-Z0-9]+$/.test(compact);
}

function setMsg(el, text, ok) {
  el.textContent = text;
  el.className = "msg " + (ok ? "ok" : "err");
}

async function adminFetch(path, options) {
  const token = $("token").value.trim();
  if (!token) throw new Error("请先输入管理 Token");
  const res = await fetch(path, Object.assign({}, options, {
    headers: Object.assign({ "Content-Type": "application/json", "Authorization": "Bearer " + token }, (options && options.headers) || {})
  }));
  let data;
  try { data = await res.json(); } catch (e) { data = { error: "响应不是 JSON" }; }
  if (!res.ok || data.ok === false) throw new Error(data.error || ("HTTP " + res.status));
  return data;
}

async function loadKeys() {
  const msg = $("authMsg");
  setMsg(msg, "加载中...", true);
  try {
    const data = await adminFetch("/api/admin/keys");
    const rows = $("rows");
    rows.innerHTML = "";
    keyRows = data.keys || [];
    if (keyRows.length === 0) {
      rows.innerHTML = '<tr><td colspan="6" class="empty">暂无激活码</td></tr>';
    }
    for (let i = 0; i < keyRows.length; i++) {
      const item = keyRows[i];
      const tr = document.createElement("tr");
      const used = !!item.activated;
      const badge = '<span class="badge ' + (used ? "used" : "unused") + '">' + (used ? "已使用" : "未使用") + "</span>";
      const actions = '<button class="detailBtn" data-index="' + i + '">详情</button> <button class="resetBtn" data-key="' + esc(item.key) + '">重置</button> <button class="delBtn danger" data-key="' + esc(item.key) + '">删除</button>';
      tr.innerHTML = '<td class="mono">' + esc(item.key) + "</td><td>" + badge + "</td><td>" + esc(item.email) + "</td><td>" + fmt(item.imported_at) + "</td><td>" + fmt(item.activated_at) + "</td><td>" + actions + "</td>";
      rows.appendChild(tr);
    }
    rows.querySelectorAll(".detailBtn").forEach((b) => b.addEventListener("click", () => showDetail(Number(b.dataset.index))));
    rows.querySelectorAll(".resetBtn").forEach((b) => b.addEventListener("click", () => resetKey(b.dataset.key)));
    rows.querySelectorAll(".delBtn").forEach((b) => b.addEventListener("click", () => deleteKey(b.dataset.key)));
    setMsg(msg, "共 " + keyRows.length + " 个激活码", true);
  } catch (e) {
    setMsg(msg, e.message, false);
  }
}

async function resetKey(key) {
  const msg = $("authMsg");
  if (!confirm("确认重置 " + key + " ？重置后该 Key 可再次激活。")) return;
  try {
    await adminFetch("/api/admin/keys/" + encodeURIComponent(key) + "/reset", { method: "POST" });
    setMsg(msg, "已重置 " + key, true);
    loadKeys();
  } catch (e) {
    setMsg(msg, e.message, false);
  }
}

async function deleteKey(key) {
  const msg = $("authMsg");
  if (!confirm("确认删除 " + key + " ？此操作不可恢复。")) return;
  try {
    await adminFetch("/api/admin/keys/" + encodeURIComponent(key), { method: "DELETE" });
    setMsg(msg, "已删除 " + key, true);
    loadKeys();
  } catch (e) {
    setMsg(msg, e.message, false);
  }
}

function showDetail(index) {
  const item = keyRows[index];
  if (!item) return;
  const lines = [
    "激活码: " + item.key,
    "状态: " + (item.activated ? "已使用" : "未使用"),
    "邮箱: " + (item.email || "-"),
    "Chrome 账号邮箱: " + (item.profile_email || "-"),
    "Chrome 账号 ID: " + (item.profile_id || "-"),
    "设备 ID: " + (item.device_id || "-"),
    "IP: " + (item.ip || "-"),
    "国家/地区: " + (item.country || "-"),
    "平台: " + (item.platform || "-"),
    "语言: " + (item.language || "-"),
    "时区: " + (item.timezone || "-"),
    "来源: " + (item.source || "-"),
    "导入时间: " + fmt(item.imported_at),
    "激活时间: " + fmt(item.activated_at),
    "UA: " + (item.ua || "-"),
  ];
  $("detailBody").textContent = lines.join("\\n");
  $("detailModal").style.display = "flex";
}

$("detailClose").addEventListener("click", () => { $("detailModal").style.display = "none"; });
$("detailModal").addEventListener("click", (e) => { if (e.target === $("detailModal")) $("detailModal").style.display = "none"; });

$("loadBtn").addEventListener("click", loadKeys);
$("token").addEventListener("keydown", (e) => { if (e.key === "Enter") loadKeys(); });
$("importBtn").addEventListener("click", async () => {
  const msg = $("importMsg");
  const key = $("newKey").value.trim().toUpperCase();
  const email = $("newEmail").value.trim();
  if (!looksLikeLicenseKey(key)) {
    setMsg(msg, "激活码格式不正确", false);
    return;
  }
  try {
    await adminFetch("/api/admin/import", { method: "POST", body: JSON.stringify({ license_key: key, email }) });
    setMsg(msg, "导入成功 " + key, true);
    $("newKey").value = "";
    $("newEmail").value = "";
    loadKeys();
  } catch (e) {
    setMsg(msg, e.message, false);
  }
});

$("genBtn").addEventListener("click", async () => {
  const msg = $("genMsg");
  const email = $("genEmail").value.trim();
  const count = Math.max(1, Math.min(50, parseInt($("genCount").value, 10) || 1));
  setMsg(msg, "生成中...", true);
  try {
    const data = await adminFetch("/api/admin/generate", { method: "POST", body: JSON.stringify({ email, count }) });
    setMsg(msg, "已生成 " + (data.keys || []).length + " 个：" + (data.keys || []).join("，"), true);
    loadKeys();
  } catch (e) {
    setMsg(msg, e.message, false);
  }
});
</script>
</body>
</html>`;

const PRIVACY_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>隐私政策 - AI Form Filler</title>
<style>
body{margin:0;background:#10131a;color:#e8ecf3;font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;line-height:1.7}
.wrap{max-width:820px;margin:0 auto;padding:32px 20px 60px}
h1{font-size:24px;margin:0 0 8px}
h2{font-size:17px;margin:28px 0 8px;color:#9fb0ff}
p,li{font-size:14px;color:#c4ccda}
.meta{color:#8b95a7;font-size:13px;margin-bottom:24px}
a{color:#7aa2ff}
</style>
</head>
<body>
<div class="wrap">
<h1>AI Form Filler 隐私政策</h1>
<div class="meta">最后更新：2026-08-08</div>
<h2>本地数据</h2>
<p>个人信息档案、API Key、设置与用量计数仅保存在你的浏览器（chrome.storage.sync / chrome.storage.local），我们无法读取。</p>
<h2>基础填充</h2>
<p>点击“AI 填充”时，表单字段描述和个人档案作为请求的一部分，直接发送到你配置的 AI 服务商，不经过我们的服务器。</p>
<h2>AI 推荐</h2>
<p>开启 AI 推荐时，为执行免费次数与 Pro 授权校验，请求会经 License Worker（ai-form-filler-license.lucaswxl.workers.dev）转发到你配置的 AI 服务商。Worker 仅在内存中转发表单字段与档案，持久化内容仅为设备 AI 推荐用量计数。</p>
<h2>Pro 激活</h2>
<p>激活 Pro 时记录并存储：激活码、激活时间、设备标识、IP、国家/地区、浏览器 UA、平台、语言、时区，以及（如 Chrome 已登录）Chrome 账号邮箱与账号 ID，用于防滥用与售后。</p>
<h2>第三方</h2>
<p>AI 服务商由你自行选择；Cloudflare 提供 Worker 与 KV 存储；购买渠道（闲鱼等）按平台规则处理订单信息。</p>
<h2>联系</h2>
<p>如需删除与激活码关联的记录，请提供激活码并联系 lucaswxl@outlook.com。</p>
</div>
</body>
</html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    const alipayConfigured = !!(env.ALIPAY_APP_ID && env.ALIPAY_PRIVATE_KEY && env.ALIPAY_PUBLIC_KEY);
    if (url.pathname === "/buy" || url.pathname === "/" || url.pathname === "/pay") {
      if (env.PURCHASE_URL) {
        return Response.redirect(env.PURCHASE_URL, 302);
      }
      if (alipayConfigured) {
        return new Response(payPageHtml(env, url.origin), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...CORS } });
      }
      return Response.redirect(env.GUMROAD_URL || "https://gumroad.com/l/qdkbsp", 302);
    }
    if (url.pathname === "/privacy") {
      return new Response(PRIVACY_HTML, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...CORS } });
    }
    if (url.pathname === "/pay/return") {
      return new Response(PAY_RETURN_HTML, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...CORS } });
    }
    if (url.pathname === "/admin-orders") {
      return new Response(ADMIN_ORDERS_HTML, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...CORS } });
    }
    if (url.pathname === "/admin") {
      return new Response(ADMIN_HTML, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...CORS } });
    }
    const auth = request.headers.get("Authorization");
    const isAdmin = auth === "Bearer " + env.ADMIN_TOKEN;
    if (url.pathname.startsWith("/api/admin/") && !isAdmin) {
      return new Response("Unauthorized", { status: 401 });
    }
    if (url.pathname === "/api/pay/create" && request.method === "POST") {
      if (!alipayConfigured) return json({ ok: false, error: "not_configured" }, 503);
      const order = await createAlipayOrder(env);
      const { data, raw } = await alipayApi(env, "alipay.trade.precreate", {
        out_trade_no: order.out_trade_no,
        total_amount: order.amount,
        subject: order.title,
      }, {
        notify_url: env.ALIPAY_NOTIFY_URL || url.origin + "/api/pay/notify",
      });
      const resp = data && data.alipay_trade_precreate_response;
      if (!resp || resp.code !== "10000") {
        return json({ ok: false, error: resp ? resp.sub_msg || resp.msg : "alipay_error", detail: resp }, 502);
      }
      const rawNode = alipayResponseNode(raw, "alipay_trade_precreate_response");
      const signOk = await rsa2Verify(env.ALIPAY_PUBLIC_KEY, rawNode, String(data.sign || ""));
      if (!signOk) {
        return json({
          ok: false,
          error: "alipay_public_key_mismatch",
          message: "支付宝公钥不匹配：请到沙箱控制台复制「支付宝公钥」更新 worker/.env 的 ALIPAY_PUBLIC_KEY（不是应用公钥）",
        }, 502);
      }
      order.qr_code = resp.qr_code || "";
      order.alipay_trade_no = resp.trade_no || "";
      await saveOrder(env, order);
      return json({
        ok: true,
        out_trade_no: order.out_trade_no,
        amount: order.amount,
        qr_code: resp.qr_code || "",
        qr_svg: qrSvg(resp.qr_code || ""),
      });
    }
    if (url.pathname === "/api/pay/diagnose" && (request.method === "GET" || request.method === "POST")) {
      if (!alipayConfigured) {
        return json({ ok: false, checks: [{ name: "config", ok: false, message: "缺少 ALIPAY_APP_ID / ALIPAY_PRIVATE_KEY / ALIPAY_PUBLIC_KEY" }] });
      }
      const checks = [];
      checks.push({ name: "config", ok: true, message: "三个支付宝配置均已设置" });
      const testContent = "aff-diagnose-" + Date.now();
      let privateOk = true;
      try {
        await rsa2Sign(env.ALIPAY_PRIVATE_KEY, testContent);
      } catch (e) {
        privateOk = false;
      }
      checks.push({ name: "private_key", ok: privateOk, message: privateOk ? "应用私钥可正常签名" : "应用私钥解析失败，请检查 ALIPAY_PRIVATE_KEY" });
      const { data, raw } = await alipayApi(env, "alipay.trade.query", { out_trade_no: "AFF_DIAGNOSE_" + Date.now() });
      const resp = data && data.alipay_trade_query_response;
      const gatewayOk = !!(resp && resp.code);
      checks.push({ name: "gateway", ok: gatewayOk, message: gatewayOk ? "沙箱网关连通（code=" + resp.code + "）" : "网关请求失败：" + JSON.stringify(data) });
      let alipayKeyOk = false;
      if (gatewayOk && data.sign) {
        const rawNode = alipayResponseNode(raw, "alipay_trade_query_response");
        alipayKeyOk = await rsa2Verify(env.ALIPAY_PUBLIC_KEY, rawNode, String(data.sign || ""));
      }
      checks.push({ name: "alipay_public_key", ok: alipayKeyOk, message: alipayKeyOk ? "ALIPAY_PUBLIC_KEY 可校验支付宝响应，配置正确" : "ALIPAY_PUBLIC_KEY 无法校验支付宝响应，请复制沙箱控制台的「支付宝公钥」" });
      return json({ ok: checks.every((c) => c.ok), checks });
    }
    if (url.pathname === "/api/pay/notify" && request.method === "POST") {
      const form = await request.formData();
      const params = {};
      for (const [k, v] of form.entries()) params[k] = String(v);
      const sign = params.sign || "";
      const signOk = await rsa2Verify(env.ALIPAY_PUBLIC_KEY, signString(withoutSign(params)), sign);
      if (!signOk) return new Response("failure", { status: 400 });
      if (params.app_id !== env.ALIPAY_APP_ID) return new Response("failure", { status: 400 });
      const order = await getOrder(env, params.out_trade_no || "");
      if (!order) return new Response("failure", { status: 404 });
      if (Math.abs(Number(params.total_amount) - Number(order.amount)) > 0.001) {
        return new Response("failure", { status: 400 });
      }
      if (order.status === "paid") return new Response("success");
      if (params.trade_status === "TRADE_SUCCESS" || params.trade_status === "TRADE_FINISHED") {
        await markOrderPaid(env, order, {
          trade_no: params.trade_no,
          buyer_id: params.buyer_id,
          buyer_logon_id: params.buyer_logon_id,
          total_amount: params.total_amount,
        });
        order.notify_raw = JSON.stringify(params);
        await saveOrder(env, order);
      }
      return new Response("success");
    }
    if (url.pathname === "/api/pay/query" && (request.method === "GET" || request.method === "POST")) {
      if (!alipayConfigured) return json({ ok: false, error: "not_configured" }, 503);
      const outTradeNo = url.searchParams.get("out_trade_no") || "";
      const order = await getOrder(env, outTradeNo);
      if (!order) return json({ ok: false, error: "order_not_found" }, 404);
      const synced = await syncOrderWithAlipay(env, order);
      return json({
        ok: true,
        order: {
          out_trade_no: synced.out_trade_no,
          status: synced.status,
          amount: synced.amount,
          trade_no: synced.trade_no || "",
          buyer_logon_id: synced.buyer_logon_id || "",
          buyer_id: synced.buyer_id || "",
          license_key: synced.status === "paid" ? synced.license_key || "" : "",
          created_at: synced.created_at,
          paid_at: synced.paid_at || null,
        },
      });
    }
    if (url.pathname.startsWith("/api/order/") && request.method === "GET") {
      const outTradeNo = decodeURIComponent(url.pathname.slice("/api/order/".length));
      const order = await getOrder(env, outTradeNo);
      if (!order) return json({ ok: false, error: "order_not_found" }, 404);
      return json({
        ok: true,
        status: order.status,
        license_key: order.status === "paid" ? order.license_key || "" : "",
        amount: order.amount,
        created_at: order.created_at,
      });
    }
    if (url.pathname === "/api/admin/generate" && request.method === "POST") {
      const { email, count } = await request.json();
      const n = Math.max(1, Math.min(50, Number(count) || 1));
      const keys = [];
      for (let i = 0; i < n; i++) {
        let key;
        let attempts = 0;
        do {
          key = generateLicenseKey();
          attempts++;
        } while ((await env.LICENSES.get(key)) && attempts < 5);
        if (attempts >= 5) continue;
        await env.LICENSES.put(key, JSON.stringify({ email: email || "", imported_at: Date.now(), source: "admin_generate" }));
        keys.push(key);
      }
      return json({ ok: true, keys });
    }
    if (url.pathname === "/api/admin/import" && request.method === "POST") {
      const { license_key, email } = await request.json();
      const key = normalizeLicenseKey(license_key);
      if (!key || !looksLikeLicenseKey(key)) return json({ ok: false, error: "bad_format" }, 400);
      const existing = await env.LICENSES.get(key);
      if (existing) return json({ ok: false, error: "key_already_exists" }, 409);
      await env.LICENSES.put(key, JSON.stringify({ email: email || "", imported_at: Date.now() }));
      return json({ ok: true });
    }
    if (url.pathname === "/api/admin/keys" && request.method === "GET") {
      const keys = [];
      let cursor;
      do {
        const page = cursor
          ? await env.LICENSES.list({ cursor, limit: 1000 })
          : await env.LICENSES.list({ limit: 1000 });
        for (const item of page.keys) {
          if (!String(item.name).startsWith("order:") && !String(item.name).startsWith("usage:") && !String(item.name).startsWith("usage-ip:")) keys.push(item.name);
        }
        cursor = page.list_complete ? null : page.cursor;
      } while (cursor);
      const items = [];
      for (const name of keys) {
        const raw = await env.LICENSES.get(name);
        let data = {};
        try { data = raw ? JSON.parse(raw) : {}; } catch (e) {}
        items.push({
          key: name,
          email: data.email || "",
          imported_at: data.imported_at || null,
          activated: data.activated === true || Number(data.activated_at) > 0,
          activated_at: data.activated_at || null,
          source: data.source || "",
          device_id: data.device_id || "",
          profile_email: data.profile_email || "",
          profile_id: data.profile_id || "",
          ip: data.ip || "",
          country: data.country || "",
          platform: data.platform || "",
          language: data.language || "",
          timezone: data.timezone || "",
          ua: data.ua || "",
        });
      }
      return json({ ok: true, count: items.length, keys: items });
    }
    if (url.pathname === "/api/admin/orders" && request.method === "GET") {
      const orders = [];
      let cursor;
      do {
        const page = cursor
          ? await env.LICENSES.list({ cursor, limit: 1000, prefix: "order:" })
          : await env.LICENSES.list({ limit: 1000, prefix: "order:" });
        for (const item of page.keys) {
          const raw = await env.LICENSES.get(item.name);
          try { orders.push(JSON.parse(raw)); } catch (e) {}
        }
        cursor = page.list_complete ? null : page.cursor;
      } while (cursor);
      orders.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
      return json({ ok: true, count: orders.length, orders });
    }
    if (url.pathname.startsWith("/api/admin/keys/") && request.method === "POST") {
      const rest = decodeURIComponent(url.pathname.slice("/api/admin/keys/".length)).split("/");
      const key = (rest[0] || "").toUpperCase();
      const action = rest[1];
      if (action === "reset") {
        const raw = await env.LICENSES.get(key);
        if (!raw) return json({ ok: false, error: "key_not_found" }, 404);
        const data = JSON.parse(raw);
        data.activated = false;
        data.activated_at = null;
        await env.LICENSES.put(key, JSON.stringify(data));
        return json({ ok: true });
      }
      return json({ ok: false, error: "unknown_action" }, 400);
    }
    if (url.pathname.startsWith("/api/admin/keys/") && request.method === "DELETE") {
      const rest = decodeURIComponent(url.pathname.slice("/api/admin/keys/".length)).split("/");
      const key = (rest[0] || "").toUpperCase();
      await env.LICENSES.delete(key);
      return json({ ok: true });
    }
    if (url.pathname === "/api/verify-license") {
      if (request.method === "GET") return json({ valid: false, error: "method_not_allowed" }, 405);
      let payload = {};
      try { payload = await request.json(); } catch (e) {}
      const key = normalizeLicenseKey(payload.license_key);
      const deviceId = payload.device_id || "";
      if (!key || !looksLikeLicenseKey(key)) return json({ valid: false, error: "bad_format" }, 400);
      const meta = clientMeta(request, payload);
      const existing = await env.LICENSES.get(key);
      if (existing) {
        let data = {};
        try { data = JSON.parse(existing); } catch (e) {}
        if (data.activated || Number(data.activated_at) > 0) return json({ valid: false, error: "already_activated" });
        data.activated = true;
        data.activated_at = Date.now();
        Object.assign(data, meta);
        await env.LICENSES.put(key, JSON.stringify(data));
        return json({ valid: true });
      }
      const gum = await verifyGumroadLicense(env, key);
      if (!gum.valid) {
        return json({ valid: false, error: gum.error === "gumroad_unreachable" ? "verify_failed" : "invalid_license" });
      }
      const record = {
        email: gum.email || "",
        product_id: env.GUMROAD_PRODUCT_ID || "qdkbsp",
        imported_at: Date.now(),
        source: "gumroad",
        activated: true,
        activated_at: Date.now(),
      };
      Object.assign(record, meta);
      await env.LICENSES.put(key, JSON.stringify(record));
      return json({ valid: true });
    }
    if (url.pathname === "/api/ai/recommend" && request.method === "POST") {
      let payload = {};
      try { payload = await request.json(); } catch (e) { return json({ ok: false, error: "bad_json" }, 400); }
      const deviceId = String(payload.device_id || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
      const apiEndpoint = String(payload.apiEndpoint || "");
      const apiKey = String(payload.apiKey || "");
      const apiModel = String(payload.apiModel || "");
      const fields = Array.isArray(payload.fields) ? payload.fields.slice(0, 100) : [];
      const profile = payload.profile && typeof payload.profile === "object" ? payload.profile : {};
      if (!deviceId || !apiKey || !apiEndpoint || !fields.length) {
        return json({ ok: false, error: "missing_params" }, 400);
      }
      if (!isAllowedAiEndpoint(env, apiEndpoint)) {
        return json({ ok: false, error: "endpoint_not_allowed" }, 403);
      }
      const key = normalizeLicenseKey(payload.license_key);
      let isPro = false;
      if (key) {
        const raw = await env.LICENSES.get(key);
        if (!raw) return json({ ok: false, error: "license_not_activated" }, 403);
        let data = {};
        try { data = JSON.parse(raw); } catch (e) {}
        if (!(data.activated || Number(data.activated_at) > 0)) {
          return json({ ok: false, error: "license_not_activated" }, 403);
        }
        if (data.device_id && data.device_id !== deviceId) {
          return json({ ok: false, error: "device_not_bound" }, 403);
        }
        isPro = true;
      }
      let usage = 0;
      if (!isPro) {
        const rec = await getAiUsage(env, deviceId);
        usage = rec.count || 0;
        if (usage >= FREE_AI_LIMIT) {
          return json({ ok: false, error: "quota_exhausted", usage: usage, remaining: 0 }, 429);
        }
        const ipRaw = await env.LICENSES.get(ipDailyKey(request));
        if (Number(ipRaw || 0) >= FREE_AI_IP_DAILY_LIMIT) {
          return json({ ok: false, error: "rate_limited" }, 429);
        }
      }
      let result;
      try {
        result = await callRecommendModel({ apiEndpoint, apiKey, apiModel, fields, profile });
      } catch (e) {
        return json({ ok: false, error: e.message || "model_call_failed" }, 502);
      }
      if (!result || typeof result !== "object" || Object.keys(result).length === 0) {
        return json({ ok: false, error: "empty_result" }, 502);
      }
      const profileVals = Object.values(profile).filter(v => v && String(v).length > 0);
      const hasRecommendation = Object.values(result).some(v => v && profileVals.indexOf(v) === -1);
      if (!isPro && hasRecommendation) {
        usage = usage + 1;
        await bumpAiUsage(env, deviceId, usage);
        const ipKey = ipDailyKey(request);
        const ipRaw = await env.LICENSES.get(ipKey);
        await env.LICENSES.put(ipKey, String((Number(ipRaw) || 0) + 1));
      }
      return json({
        ok: true,
        result: result,
        usage: isPro ? undefined : usage,
        remaining: isPro ? undefined : Math.max(0, FREE_AI_LIMIT - usage),
        pro: isPro,
      });
    }
    if (url.pathname === "/api/ai/status" && request.method === "POST") {
      let payload = {};
      try { payload = await request.json(); } catch (e) {}
      const deviceId = String(payload.device_id || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
      const key = normalizeLicenseKey(payload.license_key);
      let pro = false;
      if (key) {
        const raw = await env.LICENSES.get(key);
        if (raw) {
          try {
            const data = JSON.parse(raw);
            pro = !!(data.activated || Number(data.activated_at) > 0);
          } catch (e) {}
        }
      }
      if (!deviceId) return json({ ok: false, error: "device_required" }, 400);
      const rec = await getAiUsage(env, deviceId);
      const usage = rec.count || 0;
      return json({ ok: true, pro: pro, usage: usage, limit: FREE_AI_LIMIT, remaining: pro ? -1 : Math.max(0, FREE_AI_LIMIT - usage) });
    }
    return new Response("Not found", { status: 404, headers: CORS });
  },
};
