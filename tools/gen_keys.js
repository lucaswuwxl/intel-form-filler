// License Key Generator & Importer
// Usage:
//   node tools/gen_keys.js <count> [emails.txt]  → generate random keys, write licenses.csv
//   node tools/gen_keys.js import <key> <email>  → import single key to KV
//
// Keys are crypto-random and not derived from emails, so they cannot be
// predicted even if this file leaks. Set ADMIN_TOKEN (or CF_API_TOKEN) to auto-import.

const crypto = require("crypto");
const fs = require("fs");

const CLOUDBASE_URL = "https://ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com";
const WORKER_URL = CLOUDBASE_URL;
const API_TOKEN = process.env.ADMIN_TOKEN || process.env.CF_API_TOKEN || "";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateKey() {
  const bytes = crypto.randomBytes(12);
  let code = "";
  for (let i = 0; i < 12; i++) {
    code += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return "AFF-" + code.slice(0, 4) + "-" + code.slice(4, 8) + "-" + code.slice(8, 12);
}

async function importToKV(key, email) {
  if (!API_TOKEN) {
    console.log("Set CF_API_TOKEN to auto-import. Skipping:", key);
    return false;
  }
  const resp = await fetch(WORKER_URL + "/api/admin/import", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + API_TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ license_key: key, email: email || "" }),
  });
  let data = {};
  try {
    data = await resp.json();
  } catch (e) {}
  const ok = resp.ok && data.ok === true;
  console.log(key, email || "-", ok ? "✓ imported" : "✗ " + (data.error || ("HTTP " + resp.status)));
  return ok;
}

async function main() {
  const cmd = process.argv[2];

  if (cmd === "import") {
    await importToKV(process.argv[3], process.argv[4] || "");
    return;
  }

  const count = Math.max(1, Math.min(5000, Number(cmd) || 10));
  const emailsFile = process.argv[3];
  let emails = [];
  if (emailsFile && fs.existsSync(emailsFile)) {
    emails = fs.readFileSync(emailsFile, "utf8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  }

  const rows = [["email", "license_key"]];
  const n = emails.length > 0 ? emails.length : count;
  for (let i = 0; i < n; i++) {
    const email = emails[i] || "";
    const key = generateKey();
    rows.push([email, key]);
    console.log((email || "-") + " → " + key);
    await importToKV(key, email);
  }

  fs.writeFileSync("licenses.csv", rows.map((r) => r.join(",")).join("\n"));
  console.log("\nGenerated " + n + " keys → licenses.csv");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
