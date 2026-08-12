const PRIVACY_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Privacy Policy - AI Form Filler</title>
  <style>
    body{margin:0;background:#fff;color:#1f2937;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif}
    main{max-width:760px;margin:0 auto;padding:32px 20px 48px}
    h1{margin:0 0 8px;font-size:26px;line-height:1.3}
    h2{margin:28px 0 10px;font-size:18px;line-height:1.35}
    p,li{font-size:15px;line-height:1.75}
    .meta{color:#64748b;font-size:14px}
  </style>
</head>
<body>
  <main>
    <h1>Privacy Policy</h1>
    <p class="meta">Last updated: 2026-08-11</p>

    <h2>1. Scope</h2>
    <p>This policy applies to the AI Form Filler browser extension. By installing or using the extension, you acknowledge this privacy policy.</p>

    <h2>2. Local browser data</h2>
    <p>User profiles, API keys, model configuration, extension settings, and local usage counters are stored in the browser extension storage. User profiles may include name, email, phone number, company, job title, address, website, messaging account, and custom fields entered by the user.</p>

    <h2>3. Basic form filling</h2>
    <p>When the user clicks AI Fill, form field descriptions and the selected user profile may be sent directly from the extension to the AI service or custom model endpoint configured by the user. These requests do not pass through our server. Processing is subject to the privacy policy and terms of the configured AI service.</p>

    <h2>4. AI recommendation</h2>
    <p>When using the built-in AI recommendation provider, including questionnaire or quiz assistance, requests may be proxied through the license backend to enforce free usage limits and Pro entitlement checks. The backend forwards form fields and profile content in memory only and does not persist form content or user profile content.</p>
    <p>When Custom API is selected, model requests are sent directly from the browser extension to the configured model endpoint. They do not pass through the recommendation proxy. If local entitlement cache is missing or expired, the extension may call a lightweight entitlement endpoint to check Pro status. That endpoint receives only a device identifier and, when available, a license key. It does not receive API keys, form fields, user profiles, prompts, or model responses.</p>

    <h2>5. Ask Anywhere</h2>
    <p>When the user selects text on a web page and triggers the AI Fill entry or shortcut, only the selected text is sent directly from the extension to the AI service or custom model endpoint configured by the user. Ask Anywhere requests do not pass through the license backend and do not include user profiles, license keys, or form fields.</p>

    <h2>6. Pro activation</h2>
    <p>During Pro activation, we may store the license key, activation time, device identifier, IP address, country or region, browser user agent, platform, language, timezone, and, when Chrome account information is available, the Chrome account email and account ID. This data is used for license verification, abuse prevention, customer support, and dispute handling.</p>
    <p>The extension checks whether a Pro license remains valid when the browser starts and about every 30 minutes. This lightweight check sends only the device identifier and license key, and does not send API keys, form fields, user profiles, selected text, prompts, or AI responses.</p>

    <h2>7. Retention</h2>
    <p>Activation records and usage counters are stored in a cloud database for the period needed for license verification, support, and anti-abuse purposes. To request deletion of records associated with a license key, contact us using the email below and provide the relevant license key for verification.</p>

    <h2>8. Third parties</h2>
    <p>AI services are selected and configured by the user. Request content sent to those services is handled according to the relevant provider's privacy policy. Purchases are handled by independent payment or order platforms according to their own rules.</p>

    <h2>9. Permissions</h2>
    <ul>
      <li>storage: stores settings and user profiles locally in the browser.</li>
      <li>activeTab: reads the current page form structure when the user starts filling.</li>
      <li>contextMenus: provides right-click entry points for form filling and Ask Anywhere.</li>
      <li>alarms: schedules a lightweight Pro license status check about every 30 minutes.</li>
      <li>identity and identity.email: reads Chrome account information during Pro activation for identity confirmation, abuse prevention, and support verification.</li>
      <li>host permissions: identifies forms and shows fill controls on pages visited by the user.</li>
    </ul>

    <h2>10. Contact</h2>
    <p>Email: lucaswxl@outlook.com</p>
  </main>
</body>
</html>`;

function htmlResponse(status = 200) {
  return new Response(PRIVACY_HTML, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=300',
      'x-robots-tag': 'noarchive',
    },
  });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'GET' || request.method === 'HEAD') {
      if (url.pathname === '/' || url.pathname === '/privacy') {
        return htmlResponse();
      }
    }
    return new Response('Not found', { status: 404 });
  },
};
