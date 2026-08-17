#!/usr/bin/env node
'use strict';
/*
 * Chrome Web Store OAuth 一次性授权工具
 * 运行后会在本地起一个临时 HTTP 服务，浏览器完成授权后自动换取 refresh token。
 *
 * 用法：
 *   node tools/webstore-oauth.js --client-id <CLIENT_ID> --client-secret <CLIENT_SECRET> [--port 8080]
 *   node tools/webstore-oauth.js --client-id <CLIENT_ID> --client-secret <CLIENT_SECRET> --print-url
 *   node tools/webstore-oauth.js --client-id <CLIENT_ID> --client-secret <CLIENT_SECRET> --code <授权码或完整回调URL>
 *
 * 前提：
 *   - Google Cloud 项目已开启 Chrome Web Store API
 *   - OAuth 客户端已配置回调地址 http://localhost:8080/oauth
 *   - 使用你的 Chrome Web Store 开发者账号授权
 *
 * 输出：
 *   WEBSTORE_ACCESS_TOKEN / WEBSTORE_REFRESH_TOKEN / WEBSTORE_CLIENT_ID / WEBSTORE_CLIENT_SECRET
 */
const http = require('http');
const https = require('https');
const { URL } = require('url');

const DEFAULT_SCOPE = 'https://www.googleapis.com/auth/chromewebstore';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    const normalizeKey = function(k) { return k.replace(/-([a-z])/g, function(m, c) { return c.toUpperCase(); }); };
    if (eq !== -1) {
      out[normalizeKey(arg.slice(2, eq))] = arg.slice(eq + 1);
    } else {
      const key = normalizeKey(arg.slice(2));
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { out[key] = next; i++; }
      else out[key] = true;
    }
  }
  return out;
}

function requestJson(method, url, headers, body) {
  return new Promise(function(resolve, reject) {
    const parsed = new URL(url);
    const req = https.request({
      method: method,
      hostname: parsed.hostname,
      port: parsed.port || 443,
      path: parsed.pathname + parsed.search,
      headers: headers || {},
    }, function(res) {
      const chunks = [];
      res.on('data', function(c) { chunks.push(c); });
      res.on('end', function() {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (e) { /* ignore */ }
        resolve({ status: res.statusCode, text: text, json: json });
      });
    });
    req.on('error', reject);
    if (body !== undefined && body !== null) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

function extractCode(value) {
  if (!value) return '';
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).searchParams.get('code') || '';
    } catch (e) { return ''; }
  }
  return trimmed;
}

function printTokens(clientId, clientSecret, tokenResp) {
  console.log('');
  console.log('请保存以下环境变量：');
  console.log('');
  console.log('WEBSTORE_CLIENT_ID=' + clientId);
  console.log('WEBSTORE_CLIENT_SECRET=' + clientSecret);
  console.log('WEBSTORE_REFRESH_TOKEN=' + tokenResp.refresh_token);
  console.log('');
  console.log('当前 access token（有效期约 1 小时，脚本会自动刷新，通常不需要保存）：');
  console.log('WEBSTORE_ACCESS_TOKEN=' + tokenResp.access_token);
}

async function exchangeCode(clientId, clientSecret, redirectUri, code) {
  const resp = await requestJson('POST', TOKEN_URL, { 'Content-Type': 'application/json' }, JSON.stringify({
    client_id: clientId,
    client_secret: clientSecret,
    code: code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  }));
  if (!resp.json || !resp.json.refresh_token) {
    throw new Error('换取 token 失败（HTTP ' + resp.status + '）: ' + resp.text.slice(0, 500));
  }
  return resp.json;
}

(async function main() {
  const args = parseArgs(process.argv.slice(2));
  const clientId = args.clientId || process.env.WEBSTORE_CLIENT_ID;
  const clientSecret = args.clientSecret || process.env.WEBSTORE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    console.error('缺少 --client-id / --client-secret，或未设置 WEBSTORE_CLIENT_ID / WEBSTORE_CLIENT_SECRET');
    process.exit(1);
  }
  const port = Number(args.port || process.env.WEBSTORE_OAUTH_PORT || 8080);
  const redirectUri = args.redirectUri || ('http://localhost:' + port + '/oauth');
  const scope = args.scope || DEFAULT_SCOPE;

  const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth' +
    '?client_id=' + encodeURIComponent(clientId) +
    '&redirect_uri=' + encodeURIComponent(redirectUri) +
    '&response_type=code' +
    '&scope=' + encodeURIComponent(scope) +
    '&access_type=offline' +
    '&prompt=consent';

  console.log('请在浏览器打开以下地址，并使用 Chrome Web Store 开发者账号授权：');
  console.log('');
  console.log(authUrl);
  console.log('');

  if (args.printUrl) {
    console.log('已生成授权地址（未启动本地服务）。请将授权后浏览器跳转到的完整 URL 复制回来，再配合 --code 使用。');
    return;
  }

  if (args.code) {
    const code = extractCode(args.code);
    if (!code) {
      console.error('--code 中未找到授权码，请粘贴浏览器跳转后的完整 URL 或 ?code=... 的值');
      process.exit(1);
    }
    try {
      const tokenResp = await exchangeCode(clientId, clientSecret, redirectUri, code);
      printTokens(clientId, clientSecret, tokenResp);
    } catch (err) {
      console.error(err && err.message ? err.message : err);
      process.exit(1);
    }
    return;
  }

  const server = http.createServer(function(req, res) {
    const parsed = new URL(req.url, 'http://localhost');
    if (parsed.pathname !== '/oauth') {
      res.statusCode = 404;
      res.end('not found');
      return;
    }
    const code = parsed.searchParams.get('code');
    const error = parsed.searchParams.get('error');
    if (error) {
      res.end('<h3>授权失败: ' + error + '</h3><p>请关闭本窗口后重试。</p>');
      server.close();
      process.exit(1);
    }
    if (!code) {
      res.end('<h3>缺少授权码</h3>');
      return;
    }
    res.end('<h3>授权成功，请关闭本窗口。</h3>');
    server.close();
    (async function() {
      try {
        const tokenResp = await exchangeCode(clientId, clientSecret, redirectUri, code);
        printTokens(clientId, clientSecret, tokenResp);
      } catch (err) {
        console.error(err && err.message ? err.message : err);
        process.exit(1);
      }
      process.exit(0);
    })().catch(function(err) {
      console.error('换取 token 失败: ' + (err && err.message ? err.message : err));
      process.exit(1);
    });
  });

  server.listen(port, '127.0.0.1', function() {
    console.log('等待授权回调: ' + redirectUri);
  });
})();
