export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/buy" || url.pathname === "/") {
      return Response.redirect(env.GUMROAD_URL || "https://gumroad.com/l/qdkbsp", 302);
    }

    if (url.pathname === "/api/admin/import" && request.method === "POST") {
      const auth = request.headers.get("Authorization");
      if (!auth || auth !== "Bearer " + env.ADMIN_TOKEN) {
        return new Response("Unauthorized", { status: 401 });
      }
      const { license_key, email } = await request.json();
      await env.LICENSES.put(license_key.toUpperCase(), JSON.stringify({
        device_id: "",
        email: email || "",
        activated_at: 0,
      }));
      return Response.json({ ok: true });
    }

    if (url.pathname === "/api/verify-license" && request.method === "POST") {
      const { license_key, device_id } = await request.json();
      if (!license_key) return Response.json({ valid: false }, { status: 400 });

      // Check KV first
      const existing = await env.LICENSES.get(license_key.toUpperCase());
      if (existing) {
        const data = JSON.parse(existing);
        if (data.device_id === device_id) return Response.json({ valid: true });
        if (!data.device_id) {
          data.device_id = device_id || "";
          data.activated_at = Date.now();
          await env.LICENSES.put(license_key.toUpperCase(), JSON.stringify(data));
          return Response.json({ valid: true });
        }
        return Response.json({ valid: false, error: "already_activated" });
      }

      // Fallback: Gumroad
      const resp = await fetch("https://api.gumroad.com/v2/licenses/verify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `product_id=${env.GUMROAD_PRODUCT_ID}&license_key=${encodeURIComponent(license_key)}`,
      });
      const data = await resp.json();
      if (data.success) {
        await env.LICENSES.put(license_key.toUpperCase(), JSON.stringify({
          device_id: device_id || "",
          email: data.purchase?.email || "",
          activated_at: Date.now(),
        }));
        return Response.json({ valid: true });
      }
      return Response.json({ valid: false });
    }

    return new Response("Not found", { status: 404 });
  },
};
