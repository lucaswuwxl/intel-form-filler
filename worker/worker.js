export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    
    // Purchase page - redirect to Gumroad
    if (url.pathname === "/buy" || url.pathname === "/") {
      return Response.redirect(env.GUMROAD_URL || "https://gumroad.com/l/qdkbsp", 302);
    }

    // Verify license
    if (url.pathname === "/api/verify-license" && request.method === "POST") {
      try {
        const { license_key } = await request.json();
        if (!license_key) return Response.json({ valid: false }, { status: 400 });
        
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
