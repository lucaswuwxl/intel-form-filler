export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // ===== 购买页面 =====
    if (path === "/buy" || path === "/") {
      return new Response(BUY_HTML, { headers: { "Content-Type": "text/html;charset=utf-8" } });
    }

    // ===== 管理后台 =====
    if (path === "/admin") {
      const auth = request.headers.get("Authorization");
      if (!auth || auth !== "Bearer " + env.ADMIN_TOKEN) {
        return new Response("Unauthorized", { status: 401 });
      }
      const orders = await env.ORDERS.list({ limit: 100 });
      const items = [];
      for (const key of orders.keys) {
        const data = await env.ORDERS.get(key.name, "json");
        if (data) items.push(data);
      }
      items.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
      return Response.json(items);
    }

    // ===== 创建订单 =====
    if (path === "/api/create-order" && request.method === "POST") {
      try {
        const { email } = await request.json();
        const outTradeNo = "AFF" + Date.now().toString(36).toUpperCase();
        
        // Call Payjs to create native payment
        const payjsResp = await fetch("https://payjs.cn/api/native", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            mchid: env.PAYJS_MCHID,
            total_fee: env.PRICE_FEN || "1900",
            out_trade_no: outTradeNo,
            body: "AI Form Filler Pro - Lifetime",
            attach: email || "no-email",
            notify_url: `https://${url.hostname}/api/pay-callback`,
          }),
        });
        const pdata = await payjsResp.json();
        
        // Save order pending
        await env.ORDERS.put(outTradeNo, JSON.stringify({
          out_trade_no: outTradeNo,
          email: email || "",
          status: "pending",
          created_at: Date.now(),
          payjs_code_url: pdata.code_url || "",
        }));
        
        return Response.json({ 
          ok: true, 
          qrcode: pdata.code_url, 
          out_trade_no: outTradeNo 
        });
      } catch (e) {
        return Response.json({ ok: false, error: e.message }, { status: 500 });
      }
    }

    // ===== 支付回调 =====
    if (path === "/api/pay-callback" && request.method === "POST") {
      const body = await request.text();
      const params = new URLSearchParams(body);
      const outTradeNo = params.get("out_trade_no");
      const returnCode = params.get("return_code");
      
      if (returnCode === "1" && outTradeNo) {
        // Generate license key
        const licenseKey = await generateLicense(outTradeNo, env.SECRET);
        
        await env.ORDERS.put(outTradeNo, JSON.stringify({
          out_trade_no: outTradeNo,
          email: params.get("attach") || "",
          status: "paid",
          license_key: licenseKey,
          paid_at: Date.now(),
          transaction_id: params.get("transaction_id") || "",
        }));
      }
      return new Response("success");
    }

    // ===== 查询订单状态 =====
    if (path === "/api/order-status") {
      const outTradeNo = url.searchParams.get("out_trade_no");
      if (!outTradeNo) return Response.json({ ok: false, error: "missing out_trade_no" }, { status: 400 });
      const order = await env.ORDERS.get(outTradeNo, "json");
      if (!order) return Response.json({ ok: false, error: "order not found" }, { status: 404 });
      return Response.json({ ok: true, status: order.status, license_key: order.license_key || "" });
    }

    // ===== 验证许可证 =====
    if (path === "/api/verify-license" && request.method === "POST") {
      try {
        const { license_key } = await request.json();
        if (!license_key) return Response.json({ valid: false }, { status: 400 });
        
        // Check KV first
        const kvOrders = await env.ORDERS.list();
        for (const key of kvOrders.keys) {
          const order = await env.ORDERS.get(key.name, "json");
          if (order && order.license_key === license_key && order.status === "paid") {
            return Response.json({ valid: true });
          }
        }
        
        // Fallback: Gumroad API
        const resp = await fetch("https://api.gumroad.com/v2/licenses/verify", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: `product_id=${env.GUMROAD_PRODUCT_ID}&license_key=${encodeURIComponent(license_key)}`,
        });
        const data = await resp.json();
        return Response.json({ valid: data.success === true });
      } catch (e) {
        return Response.json({ valid: false, error: e.message }, { status: 500 });
      }
    }

    return new Response("Not found", { status: 404 });
  },
};

function generateLicense(seed, secret) {
  const hash = simpleHash(seed + secret + Date.now());
  return "AFF-" + hash.slice(0, 4).toUpperCase() + "-" + hash.slice(4, 8).toUpperCase() + "-" + hash.slice(8, 12).toUpperCase();
}

function simpleHash(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash |= 0;
  }
  return Math.abs(hash).toString(16).padStart(12, "0");
}

const BUY_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>AI Form Filler Pro - Purchase</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#12121e;color:#e0e0e0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:20px}
.card{background:#1a1a2e;border:1px solid #2a2a3e;border-radius:12px;padding:32px;max-width:420px;width:100%;text-align:center}
h1{font-size:22px;color:#e8e8ff;margin-bottom:4px}
.price{font-size:36px;font-weight:700;color:#5a5aff;margin:16px 0}
.features{text-align:left;margin:20px 0;font-size:13px;color:#999;line-height:2}
.features li{list-style:"✓ ";color:#6fcf8f}
input{width:100%;padding:10px 14px;background:#0e0e1a;border:1px solid #2a2a3e;border-radius:6px;color:#e0e0e0;font-size:14px;margin:12px 0;outline:none}
input:focus{border-color:#5a5aff}
.btn{display:block;width:100%;padding:14px;background:#3a3aff;color:#fff;border:none;border-radius:8px;font-size:16px;font-weight:600;cursor:pointer;margin-top:12px}
.btn:disabled{opacity:0.5;cursor:not-allowed}
.qrcode{margin:20px auto;display:none}
.qrcode img{max-width:200px;border-radius:8px;border:1px solid #2a2a3e}
.status{margin-top:16px;font-size:14px;min-height:20px}
.status.success{color:#6fcf8f}
.status.error{color:#df4a4a}
.result{display:none;margin-top:16px;padding:16px;background:#1a3a2a;border:1px solid #2a5a3a;border-radius:8px}
.result code{display:block;font-size:18px;color:#6fcf8f;letter-spacing:2px;margin:8px 0}
</style>
</head>
<body>
<div class="card">
<h1>AI Form Filler Pro</h1>
<p style="color:#888;font-size:14px">终身买断，永久更新</p>
<div class="price">$19</div>
<ul class="features">
<li>自定义字段</li>
<li>AI 智能推荐</li>
<li>学习模式</li>
<li>无限使用</li>
</ul>
<input type="email" id="email" placeholder="输入邮箱接收许可证密钥">
<button class="btn" id="payBtn" onclick="startPay()">微信 / 支付宝支付</button>
<div class="qrcode" id="qrcode"></div>
<div class="status" id="status"></div>
<div class="result" id="result">
<p style="color:#888;font-size:12px">许可证密钥（复制到插件设置页激活）</p>
<code id="licenseKey"></code>
</div>
</div>
<script>
let pollTimer = null;
async function startPay() {
  const email = document.getElementById("email").value.trim();
  const btn = document.getElementById("payBtn");
  btn.disabled = true; btn.textContent = "创建订单中...";
  
  try {
    const resp = await fetch("/api/create-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email })
    });
    const data = await resp.json();
    if (!data.ok) { showStatus("创建订单失败", "error"); return; }
    
    document.getElementById("qrcode").innerHTML = '<img src="' + data.qrcode + '" alt="支付二维码"><p style="font-size:12px;color:#888;margin-top:8px">扫码支付 $19</p>';
    document.getElementById("qrcode").style.display = "block";
    btn.textContent = "等待支付...";
    
    pollTimer = setInterval(() => checkStatus(data.out_trade_no), 2000);
  } catch(e) {
    showStatus("网络错误", "error");
    btn.disabled = false; btn.textContent = "微信 / 支付宝支付";
  }
}

async function checkStatus(outTradeNo) {
  const resp = await fetch("/api/order-status?out_trade_no=" + outTradeNo);
  const data = await resp.json();
  if (data.status === "paid") {
    clearInterval(pollTimer);
    showStatus("支付成功！", "success");
    document.getElementById("licenseKey").textContent = data.license_key;
    document.getElementById("result").style.display = "block";
    document.getElementById("payBtn").style.display = "none";
  }
}

function showStatus(msg, type) {
  const el = document.getElementById("status");
  el.textContent = msg; el.className = "status " + (type || "");
}
</script>
</body>
</html>`;
