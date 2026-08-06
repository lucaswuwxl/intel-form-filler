export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // POST /verify - verify license key
    if (url.pathname === "/verify" && request.method === "POST") {
      try {
        const { license_key, device_id } = await request.json();
        if (!license_key) return Response.json({ valid: false, error: "missing key" }, { status: 400 });

        // Check KV cache first
        const cacheKey = `lic:${license_key.toUpperCase()}`;
        const cached = await env.LICENSES.get(cacheKey);
        if (cached) {
          const data = JSON.parse(cached);
          return Response.json({ valid: data.valid, email: data.email });
        }

        // Call Gumroad API
        const resp = await fetch("https://api.gumroad.com/v2/licenses/verify", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: `product_id=${env.GUMROAD_PRODUCT_ID}&license_key=${encodeURIComponent(license_key)}`,
        });

        if (!resp.ok) {
          return Response.json({ valid: false, error: "gumroad error" }, { status: 502 });
        }

        const gumroad = await resp.json();
        const valid = gumroad.success === true;
        const email = gumroad.purchase?.email || "";

        // Cache result (1 day for valid, 1 hour for invalid)
        const ttl = valid ? 86400 : 3600;
        await env.LICENSES.put(cacheKey, JSON.stringify({ valid, email }), { expirationTtl: ttl });

        return Response.json({ valid, email });
      } catch (e) {
        return Response.json({ valid: false, error: e.message }, { status: 500 });
      }
    }

    return Response.json({ status: "ok" });
  },
};
