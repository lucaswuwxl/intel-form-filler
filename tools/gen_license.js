const crypto = require("crypto");
const SECRET = "ai-form-filler-2026-secret-key";
function gen(email) {
  const hash = crypto.createHmac("sha256", SECRET).update(email.toLowerCase().trim()).digest("hex");
  return "AFFF-" + hash.slice(0,4).toUpperCase() + "-" + hash.slice(4,8).toUpperCase() + "-" + hash.slice(8,12).toUpperCase();
}
console.log(gen(process.argv[2] || "user@example.com"));
