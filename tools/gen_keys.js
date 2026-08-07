// License Key Generator & Importer
// Usage: node gen_keys.js <emails.txt>          → generate keys
//        node gen_keys.js import <key> <email>  → import single key to KV

const crypto = require("crypto");
const fs = require("fs");

const SECRET = "ai-form-filler-2026";
const WORKER_URL = "https://ai-form-filler-license.lucaswxl.workers.dev";
const API_TOKEN = process.env.CF_API_TOKEN || "";

function generateKey(email) {
  const hash = crypto.createHmac("sha256", SECRET)
    .update(email.toLowerCase().trim() + SECRET)
    .digest("hex");
  return "AFF-" + hash.slice(0, 4).toUpperCase() + "-" + hash.slice(4, 8).toUpperCase() + "-" + hash.slice(8, 12).toUpperCase();
}

async function importToKV(key, email) {
  if (!API_TOKEN) {
    console.log("Set CF_API_TOKEN to auto-import. Skipping:", key);
    return;
  }
  const resp = await fetch(`${WORKER_URL}/api/admin/import`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${API_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ license_key: key, email })
  });
  const data = await resp.json();
  console.log(key, email, data.ok ? "✓ imported" : "✗ failed");
}

async function main() {
  const cmd = process.argv[2];
  
  if (cmd === "import") {
    await importToKV(process.argv[3], process.argv[4] || "");
    return;
  }
  
  // Batch generate from file
  const file = cmd || "emails.txt";
  if (!fs.existsSync(file)) {
    console.log("No emails.txt. Creating demo...");
    fs.writeFileSync("emails.txt", "user@example.com\n");
    console.log("Created emails.txt - add one email per line, then re-run");
    return;
  }
  
  const emails = fs.readFileSync(file, "utf8").split("\n").map(l => l.trim()).filter(Boolean);
  const output = ["email,license_key"];
  
  for (const email of emails) {
    const key = generateKey(email);
    output.push(`${email},${key}`);
    console.log(`${email} → ${key}`);
    await importToKV(key, email);
  }
  
  const csv = output.join("\n");
  fs.writeFileSync("licenses.csv", csv);
  console.log(`\nGenerated ${emails.length} keys → licenses.csv`);
}

main().catch(console.error);
