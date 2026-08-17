#!/usr/bin/env node
'use strict';
/*
 * Chrome Web Store 一键上传/发布脚本
 *
 * 用法示例：
 *   node tools/publish-webstore.js --zip release/ai-form-filler-1.3.0.zip --item-id <ITEM_ID>
 *   node tools/publish-webstore.js --upload-only  --zip <ZIP> --item-id <ITEM_ID>
 *   node tools/publish-webstore.js --publish-only --item-id <ITEM_ID>
 *   node tools/publish-webstore.js --status       --item-id <ITEM_ID>
 *
 * 凭据优先级：
 *   1. --token / WEBSTORE_ACCESS_TOKEN（直接用 access token）
 *   2. GOOGLE_APPLICATION_CREDENTIALS（服务账号 JSON，需对商品有发布权限）
 *   3. WEBSTORE_CLIENT_ID + WEBSTORE_CLIENT_SECRET + WEBSTORE_REFRESH_TOKEN（个人 Google 账号推荐）
 *
 * 详细说明见 tools/WEBSTORE-PUBLISH.md
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');

const SCOPES = 'https://www.googleapis.com/auth/chromewebstore';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const UPLOAD_BASE = 'https://www.googleapis.com/upload/chromewebstore/v1.1/items';
const API_BASE = 'https://www.googleapis.com/chromewebstore/v1.1/items';

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) { out._.push(arg); continue; }
    const eq = arg.indexOf('=');
    const normalizeKey = function(k) { return k.replace(/-([a-z])/g, function(m, c) { return c.toUpperCase(); }); };
    if (eq !== -1) {
      out[normalizeKey(arg.slice(2, eq))] = arg.slice(eq + 1);
    } else {
      const key = normalizeKey(arg.slice(2));
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        out[key] = next;
        i++;
      } else {
        out[key] = true;
      }
    }
  }
  return out;
}

function fail(message) {
  console.error('错误: ' + message);
  process.exit(1);
}

function requestJson(method, url, headers, body) {
  return new Promise(function(resolve, reject) {
    const parsed = new URL(url);
    const options = {
      method: method,
      hostname: parsed.hostname,
      port: parsed.port || 443,
      path: parsed.pathname + parsed.search,
      headers: headers || {},
    };
    const req = https.request(options, function(res) {
      const chunks = [];
      res.on('data', function(c) { chunks.push(c); });
      res.on('end', function() {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (e) { /* not json */ }
        resolve({ status: res.statusCode, text: text, json: json });
      });
    });
    req.on('error', reject);
    if (body !== undefined && body !== null) {
      if (Buffer.isBuffer(body)) {
        options.headers['Content-Length'] = body.length;
        req.write(body);
      } else if (typeof body === 'string') {
        options.headers['Content-Length'] = Buffer.byteLength(body);
        req.write(body);
      }
    }
    req.end();
  });
}

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function tokenFromRefreshToken(clientId, clientSecret, refreshToken) {
  const resp = await requestJson('POST', TOKEN_URL, { 'Content-Type': 'application/json' }, JSON.stringify({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  }));
  if (!resp.json || !resp.json.access_token) {
    throw new Error('刷新 token 失败（HTTP ' + resp.status + '）: ' + resp.text.slice(0, 500));
  }
  return resp.json.access_token;
}

async function tokenFromServiceAccount(credentialsPath) {
  const key = JSON.parse(fs.readFileSync(credentialsPath, 'utf8'));
  if (!key.client_email || !key.private_key) {
    throw new Error('服务账号 JSON 缺少 client_email 或 private_key');
  }
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claim = {
    iss: key.client_email,
    scope: SCOPES,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  };
  const jwt = base64url(JSON.stringify(header)) + '.' + base64url(JSON.stringify(claim));
  const signature = crypto.sign('RSA-SHA256', Buffer.from(jwt), key.private_key);
  const assertion = jwt + '.' + base64url(signature);
  const body = 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') +
    '&assertion=' + encodeURIComponent(assertion);
  const resp = await requestJson('POST', TOKEN_URL, { 'Content-Type': 'application/x-www-form-urlencoded' }, body);
  if (!resp.json || !resp.json.access_token) {
    throw new Error('服务账号换取 token 失败（HTTP ' + resp.status + '）: ' + resp.text.slice(0, 500));
  }
  return resp.json.access_token;
}

async function getAccessToken(args, env) {
  if (args.token) return args.token;
  if (env.WEBSTORE_ACCESS_TOKEN) return env.WEBSTORE_ACCESS_TOKEN;
  if (env.GOOGLE_APPLICATION_CREDENTIALS) {
    const p = env.GOOGLE_APPLICATION_CREDENTIALS;
    if (!fs.existsSync(p)) throw new Error('找不到服务账号文件: ' + p);
    return tokenFromServiceAccount(p);
  }
  const clientId = env.WEBSTORE_CLIENT_ID;
  const clientSecret = env.WEBSTORE_CLIENT_SECRET;
  const refreshToken = env.WEBSTORE_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      '缺少凭据。请设置 WEBSTORE_ACCESS_TOKEN，或设置 GOOGLE_APPLICATION_CREDENTIALS，或设置 WEBSTORE_CLIENT_ID / WEBSTORE_CLIENT_SECRET / WEBSTORE_REFRESH_TOKEN'
    );
  }
  return tokenFromRefreshToken(clientId, clientSecret, refreshToken);
}

async function uploadItem(itemId, zipPath, token) {
  if (!fs.existsSync(zipPath)) throw new Error('找不到 zip 文件: ' + zipPath);
  const zip = fs.readFileSync(zipPath);
  const url = UPLOAD_BASE + '/' + encodeURIComponent(itemId) + '?uploadType=media';
  const resp = await requestJson('PUT', url, {
    Authorization: 'Bearer ' + token,
    'x-goog-api-version': '2',
    'Content-Type': 'application/zip',
  }, zip);
  if (resp.status >= 300 || !resp.json || resp.json.uploadState !== 'SUCCESS') {
    throw new Error('上传失败（HTTP ' + resp.status + '）: ' + resp.text.slice(0, 800));
  }
  return resp.json;
}

async function publishItem(itemId, token, target, deployPercentage) {
  const payload = { target: target || 'default' };
  if (deployPercentage !== undefined && deployPercentage !== null && deployPercentage !== '') {
    payload.deployPercentage = Number(deployPercentage);
  }
  const url = API_BASE + '/' + encodeURIComponent(itemId) + '/publish';
  const resp = await requestJson('POST', url, {
    Authorization: 'Bearer ' + token,
    'x-goog-api-version': '2',
    'Content-Type': 'application/json',
  }, JSON.stringify(payload));
  if (resp.status >= 300) {
    throw new Error('发布失败（HTTP ' + resp.status + '）: ' + resp.text.slice(0, 800));
  }
  return resp.json || {};
}

async function getItemStatus(itemId, token) {
  const url = API_BASE + '/' + encodeURIComponent(itemId) + '?projection=draft';
  const resp = await requestJson('GET', url, {
    Authorization: 'Bearer ' + token,
    'x-goog-api-version': '2',
  });
  if (resp.status >= 300) {
    throw new Error('查询状态失败（HTTP ' + resp.status + '）: ' + resp.text.slice(0, 800));
  }
  return resp.json || {};
}

function printHelp() {
  console.log([
    'Chrome Web Store 一键上传/发布脚本',
    '',
    '用法:',
    '  node tools/publish-webstore.js --zip <ZIP> --item-id <ITEM_ID>',
    '  node tools/publish-webstore.js --upload-only --zip <ZIP> --item-id <ITEM_ID>',
    '  node tools/publish-webstore.js --publish-only --item-id <ITEM_ID>',
    '  node tools/publish-webstore.js --status --item-id <ITEM_ID>',
    '',
    '参数:',
    '  --zip <path>            发布包路径，如 release/ai-form-filler-1.3.0.zip',
    '  --item-id <id>          商店商品 ID（扩展 URL 末尾 32 位），也支持 WEBSTORE_ITEM_ID',
    '  --token <token>         Google OAuth access token（也可用 WEBSTORE_ACCESS_TOKEN）',
    '  --target <target>       default 或 trustedTesters，默认 default',
    '  --deploy-percentage <n> 灰度发布百分比，1-100',
    '  --upload-only           只上传草稿，不发布',
    '  --publish-only          只发布当前草稿',
    '  --status                查询商品草稿状态',
    '  --dry-run               只打印配置，不调用 Google API',
    '  --help                  显示帮助',
    '',
    '环境变量:',
    '  WEBSTORE_CLIENT_ID / WEBSTORE_CLIENT_SECRET / WEBSTORE_REFRESH_TOKEN',
    '  或 GOOGLE_APPLICATION_CREDENTIALS（服务账号 JSON）',
    '',
    '详细说明: tools/WEBSTORE-PUBLISH.md',
  ].join('\n'));
}

(async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { printHelp(); return; }

  const itemId = args.itemId || process.env.WEBSTORE_ITEM_ID;
  if (!itemId) fail('缺少 --item-id，或未设置 WEBSTORE_ITEM_ID');

  const mode = args.status ? 'status' : (args.publishOnly ? 'publish' : (args.uploadOnly ? 'upload' : 'both'));
  const zipPath = args.zip || process.env.WEBSTORE_ZIP || '';
  if (mode === 'both' || mode === 'upload') {
    if (!zipPath) fail('缺少 --zip（上传模式必须指定发布包路径）');
    if (!path.isAbsolute(zipPath) && !fs.existsSync(zipPath)) {
      const local = path.resolve(zipPath);
      if (fs.existsSync(local)) args.zip = local;
    }
  }

  if (args.dryRun) {
    console.log('[dry-run] 模式:', mode);
    console.log('[dry-run] itemId:', itemId);
    console.log('[dry-run] zip:', zipPath || '(未指定)');
    console.log('[dry-run] target:', args.target || 'default');
    console.log('[dry-run] deployPercentage:', args.deployPercentage || '(未设置)');
    console.log('[dry-run] token来源:',
      args.token || process.env.WEBSTORE_ACCESS_TOKEN ? 'access token' :
      process.env.GOOGLE_APPLICATION_CREDENTIALS ? 'service account' :
      (process.env.WEBSTORE_CLIENT_ID && process.env.WEBSTORE_CLIENT_SECRET && process.env.WEBSTORE_REFRESH_TOKEN) ? 'refresh token' : '缺失');
    return;
  }

  try {
    const token = await getAccessToken(args, process.env);
    if (mode === 'status') {
      const st = await getItemStatus(itemId, token);
      console.log('商品状态:');
      console.log(JSON.stringify(st, null, 2));
      return;
    }
    if (mode === 'upload' || mode === 'both') {
      const up = await uploadItem(itemId, zipPath, token);
      console.log('上传成功:', up.id, '| state:', up.uploadState);
      if (up.itemError && up.itemError.length) console.warn('上传警告:', JSON.stringify(up.itemError));
      if (mode === 'upload') return;
    }
    const pub = await publishItem(itemId, token, args.target, args.deployPercentage);
    console.log('发布请求已提交:');
    console.log(JSON.stringify(pub, null, 2));
    if (pub.itemError && pub.itemError.length) {
      console.warn('发布警告:', JSON.stringify(pub.itemError));
    }
  } catch (err) {
    fail(err && err.message ? err.message : String(err));
  }
})();
