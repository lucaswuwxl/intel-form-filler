// List license keys and activation status from Cloudflare KV.
// Usage: CF_API_TOKEN=xxx node tools/list_licenses.js
const https = require("https");

const ACCOUNT_ID = process.env.CF_ACCOUNT_ID || "ab5d840fc601a6714a7b521443c49e7b";
const NAMESPACE_ID = process.env.CF_KV_NAMESPACE_ID || "811c914303e24d6b89ff206ade106c9e";
const API_TOKEN = process.env.CF_API_TOKEN;

function api(path) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: "api.cloudflare.com",
        path,
        method: "GET",
        headers: { Authorization: `Bearer ${API_TOKEN}` },
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(body));
          } catch (e) {
            reject(new Error("Invalid JSON: " + body.slice(0, 200)));
          }
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

async function listKeys() {
  const keys = [];
  let cursor = null;
  do {
    let path = `/client/v4/accounts/${ACCOUNT_ID}/storage/kv/namespaces/${NAMESPACE_ID}/keys?limit=1000`;
    if (cursor) path += `&cursor=${encodeURIComponent(cursor)}`;
    const resp = await api(path);
    if (!resp.success) throw new Error(JSON.stringify(resp.errors));
    for (const k of resp.result) keys.push(k.name);
    cursor = resp.result_info && resp.result_info.cursor ? resp.result_info.cursor : null;
  } while (cursor);
  return keys;
}

async function getValue(key) {
  return api(`/client/v4/accounts/${ACCOUNT_ID}/storage/kv/namespaces/${NAMESPACE_ID}/values/${encodeURIComponent(key)}`);
}

function fmt(ts) {
  if (!ts) return "-";
  const d = new Date(Number(ts));
  return isNaN(d) ? String(ts) : d.toLocaleString("zh-CN", { hour12: false });
}

(async () => {
  if (!API_TOKEN) {
    console.error("Missing CF_API_TOKEN. Set it via environment variable.");
    process.exit(1);
  }
  const keys = await listKeys();
  const rows = [];
  for (const key of keys) {
    try {
      const raw = await getValue(key);
      let data = {};
      try {
        data = typeof raw === "string" ? JSON.parse(raw) : raw;
      } catch (e) {
        data = { raw: String(raw) };
      }
      const used = data.activated === true || Number(data.activated_at) > 0;
      rows.push({ key, used, email: data.email || "", importedAt: data.imported_at, activatedAt: data.activated_at });
    } catch (e) {
      rows.push({ key, used: null, email: "", importedAt: null, activatedAt: null, error: e.message });
    }
  }
  rows.sort((a, b) => {
    const sa = a.used === null ? 2 : (a.used ? 1 : 0);
    const sb = b.used === null ? 2 : (b.used ? 1 : 0);
    return sa - sb || String(a.key).localeCompare(String(b.key));
  });
  console.log("TOTAL=" + rows.length);
  console.log("KEY\tSTATUS\tEMAIL\tIMPORTED_AT\tACTIVATED_AT");
  for (const r of rows) {
    const status = r.used === true ? "USED" : (r.used === false ? "UNUSED" : "?");
    console.log([r.key, status, r.email, fmt(r.importedAt), fmt(r.activatedAt), r.error || ""].join("\t"));
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});