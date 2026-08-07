const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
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




const ADMIN_HTML = `<!doctype html>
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
  <h1>AI Form Filler 激活码管理</h1>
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
  $("detailBody").textContent = lines.join("\n");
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }
    if (url.pathname === "/buy" || url.pathname === "/") {
      return Response.redirect(env.GUMROAD_URL || "https://gumroad.com/l/qdkbsp", 302);
    }
    if (url.pathname === "/admin") {
      return new Response(ADMIN_HTML, { headers: { "Content-Type": "text/html; charset=utf-8", ...CORS } });
    }
    const auth = request.headers.get("Authorization");
    const isAdmin = auth === "Bearer " + env.ADMIN_TOKEN;
    if (url.pathname.startsWith("/api/admin/") && !isAdmin) {
      return new Response("Unauthorized", { status: 401 });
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
        for (const item of page.keys) keys.push(item.name);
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
    return new Response("Not found", { status: 404, headers: CORS });
  },
};