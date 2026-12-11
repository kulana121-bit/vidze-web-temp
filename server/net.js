/*
 * VidZe web — HTTP transport with optional egress-proxy support.
 *
 * Node's global fetch ignores HTTPS_PROXY. That matters twice over: a user
 * behind a corporate proxy would see every request fail, and so would any
 * sandbox that can only leave through one. So when a proxy is configured this
 * installs a fetch-compatible shim that CONNECTs through it; otherwise the
 * native fetch is left alone and nothing here is on the hot path.
 *
 * Zero dependencies on purpose: the whole app runs on a bare Node install.
 */
'use strict';

const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');
const net = require('node:net');
const { Readable } = require('node:stream');

const PROXY_URL = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || '';
const NO_PROXY = (process.env.NO_PROXY || process.env.no_proxy || '').split(',').map((s) => s.trim()).filter(Boolean);

function bypassed(host) {
  return NO_PROXY.some((n) => n && (host === n || host.endsWith('.' + n.replace(/^\./, ''))));
}

/** Open a raw TCP socket to host:port, tunnelling through the proxy when one is set. */
function tunnel(proxy, host, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const target = `${host}:${port}`;
    const headers = { host: target, 'proxy-connection': 'keep-alive' };
    if (proxy.username) {
      const cred = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password || '')}`;
      headers['proxy-authorization'] = 'Basic ' + Buffer.from(cred).toString('base64');
    }
    const req = http.request({
      host: proxy.hostname,
      port: proxy.port || 80,
      method: 'CONNECT',
      path: target,
      headers,
      timeout: timeoutMs,
    });
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`proxy CONNECT ${target} → ${res.statusCode}`));
        return;
      }
      socket.setTimeout(0);
      resolve(socket);
    });
    req.on('timeout', () => req.destroy(new Error('proxy CONNECT timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function proxiedFetch(input, init = {}) {
  const urlStr = typeof input === 'string' ? input : input.url || String(input);
  const url = new URL(urlStr);
  const isHttps = url.protocol === 'https:';
  const port = Number(url.port) || (isHttps ? 443 : 80);
  const proxy = new URL(PROXY_URL);
  const timeoutMs = 25_000;

  const useProxy = PROXY_URL && !bypassed(url.hostname);
  let socket = null;
  if (useProxy) {
    socket = await tunnel(proxy, url.hostname, port, timeoutMs);
    if (isHttps) {
      const raw = socket;
      socket = await new Promise((resolve, reject) => {
        const s = tls.connect({ socket: raw, servername: url.hostname, ALPNProtocols: ['http/1.1'] }, () => resolve(s));
        s.on('error', reject);
      });
    }
  }

  const headers = {};
  for (const [k, v] of Object.entries(init.headers || {})) if (v !== undefined) headers[k] = v;
  headers.host = url.hostname;
  headers['accept-encoding'] = headers['accept-encoding'] || 'identity';

  const body = init.body == null ? undefined : typeof init.body === 'string' ? init.body : String(init.body);
  if (body !== undefined) headers['content-length'] = Buffer.byteLength(body);

  return new Promise((resolve, reject) => {
    // A tunnelled HTTPS socket is already encrypted, so it is driven by the
    // plain http client through a one-shot agent: that is the whole trick of a
    // CONNECT tunnel. A custom agent (not options.createConnection) is what
    // actually stops Node from resolving the hostname itself.
    const agent = useProxy ? new http.Agent({ keepAlive: false, maxSockets: 1 }) : undefined;
    if (agent) agent.createConnection = () => socket;

    const options = {
      method: init.method || 'GET',
      path: url.pathname + url.search,
      headers,
      host: url.hostname,
      port,
      agent,
    };

    const onAbort = () => {
      req.destroy(new Error('aborted'));
      if (socket) socket.destroy();
    };
    if (init.signal) {
      if (init.signal.aborted) return reject(new Error('aborted'));
      init.signal.addEventListener('abort', onAbort, { once: true });
    }

    // A tunnelled HTTPS socket is already encrypted, so it is driven by the
    // plain http client — see the agent above.
    const transport = useProxy ? http : isHttps ? https : http;
    const req = transport.request(options, (res) => {
      if (init.signal) init.signal.removeEventListener('abort', onAbort);
      const stream = Readable.toWeb(res);
      resolve(new Response(stream, { status: res.statusCode, statusText: res.statusMessage, headers: res.headers }));
    });
    req.on('error', (e) => {
      if (init.signal) init.signal.removeEventListener('abort', onAbort);
      reject(e);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`timeout ${url.hostname}`)));
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const nativeFetch = globalThis.fetch;
let installed = false;

function install() {
  if (installed) return;
  installed = true;
  if (!PROXY_URL) return;
  globalThis.fetch = (input, init) => {
    const urlStr = typeof input === 'string' ? input : input.url || String(input);
    try {
      const u = new URL(urlStr);
      if (!/^https?:$/.test(u.protocol) || bypassed(u.hostname)) return nativeFetch(input, init);
    } catch {
      return nativeFetch(input, init);
    }
    return proxiedFetch(input, init);
  };
}

module.exports = { install, proxiedFetch, PROXY_URL, usingProxy: !!PROXY_URL };
