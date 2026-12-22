'use strict';
/*
 * 访问 Google API 的极简 HTTP 客户端（零依赖）
 *
 * 为什么要单独写：本机 Node 不走系统代理，直连 googleapis.com 会 ETIMEDOUT，
 * 而 Chrome Web Store 的上传/发布/查状态全在 googleapis.com 上。
 * 这里读 HTTP(S)_PROXY / AFF_PROXY，用 CONNECT 隧道把 https 请求送进代理。
 */
const http = require('http');
const https = require('https');
const tls = require('tls');
const { URL } = require('url');

function getProxyUrl() {
  const raw = process.env.AFF_PROXY || process.env.HTTPS_PROXY || process.env.https_proxy ||
    process.env.HTTP_PROXY || process.env.http_proxy || '';
  if (!raw) return '';
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.toString();
  } catch (e) {
    return '';
  }
}

function openTunnel(proxyUrl, hostname, port) {
  return new Promise(function(resolve, reject) {
    const proxy = new URL(proxyUrl);
    const isHttpsProxy = proxy.protocol === 'https:';
    const lib = isHttpsProxy ? https : http;
    const target = hostname + ':' + port;
    const req = lib.request({
      host: proxy.hostname,
      port: proxy.port || (isHttpsProxy ? 443 : 80),
      method: 'CONNECT',
      path: target,
      headers: { Host: target },
      timeout: 30000,
    });
    req.on('connect', function(res, socket) {
      if (res.statusCode !== 200) {
        reject(new Error('代理 CONNECT 失败 HTTP ' + res.statusCode + '（' + proxyUrl + '）'));
        return;
      }
      resolve(socket);
    });
    req.on('error', reject);
    req.on('timeout', function() { req.destroy(new Error('代理连接超时（' + proxyUrl + '）')); });
    req.end();
  });
}

function startTls(socket, hostname) {
  return new Promise(function(resolve, reject) {
    const t = tls.connect({ socket: socket, servername: hostname });
    t.once('secureConnect', function() { resolve(t); });
    t.once('error', reject);
  });
}

async function request(method, url, headers, body) {
  const parsed = new URL(url);
  const isHttps = parsed.protocol === 'https:';
  const lib = isHttps ? https : http;
  const options = {
    method: method,
    hostname: parsed.hostname,
    port: parsed.port || (isHttps ? 443 : 80),
    path: parsed.pathname + parsed.search,
    headers: headers || {},
  };
  const proxyUrl = isHttps ? getProxyUrl() : '';
  if (proxyUrl) {
    const rawSocket = await openTunnel(proxyUrl, parsed.hostname, Number(parsed.port || 443));
    const tlsSocket = await startTls(rawSocket, parsed.hostname);
    // Node 22 里 https.request 的 createConnection 选项在 agent:false 下不生效，
    // 必须挂在一个 agent 实例上才会复用这条隧道
    const agent = new https.Agent({ keepAlive: false });
    agent.createConnection = function(_opts, cb) { cb(null, tlsSocket); };
    options.agent = agent;
  }
  return new Promise(function(resolve, reject) {
    const req = lib.request(options, function(res) {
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

module.exports = { request: request, getProxyUrl: getProxyUrl };
