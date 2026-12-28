/**
 * Self-contained CommonJS worker bootstrap executed via `ELECTRON_RUN_AS_NODE=1`.
 * Keeps third-party plug-in code isolated from Relay's main process and communicates
 * over newline-delimited JSON on stdin/stdout.
 */
export const PLUGIN_WORKER_SCRIPT = String.raw`
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');

const sendRaw = process.stdout.write.bind(process.stdout);
function send(msg) {
  try {
    sendRaw(JSON.stringify(msg) + '\n');
  } catch {
    // Host pipe closed
  }
}

let hostReqSeq = 0;
const pendingHost = new Map();

function callHost(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++hostReqSeq;
    const timer = setTimeout(() => {
      pendingHost.delete(id);
      reject(new Error('Host RPC timed out: ' + method));
    }, 10000);
    pendingHost.set(id, { resolve, reject, timer });
    send({ type: 'rpc', id, method, params });
  });
}

function logFromConsole(level, args) {
  const text = args.map((v) => {
    if (typeof v === 'string') return v;
    try { return JSON.stringify(v); } catch { return String(v); }
  }).join(' ');
  send({ type: 'event', event: 'log', level, message: text });
}

console.log = (...args) => logFromConsole('info', args);
console.info = (...args) => logFromConsole('info', args);
console.warn = (...args) => logFromConsole('warn', args);
console.error = (...args) => logFromConsole('error', args);

let pluginMod = null;
let relayApi = null;

function requirePerm(perms, perm, apiName) {
  if (!perms.has(perm)) {
    throw new Error('Plug-in lacks "' + perm + '" permission required for ' + apiName);
  }
}

function buildRelayApi(pluginId, permissions) {
  const perms = new Set(Array.isArray(permissions) ? permissions : []);
  return {
    pluginId,
    permissions: [...perms],
    log(message, level = 'info') {
      send({ type: 'event', event: 'log', level: String(level), message: String(message ?? '') });
    },
    async notify(title, message) {
      requirePerm(perms, 'notifications', 'relay.notify');
      return callHost('notify', { title: String(title ?? ''), message: String(message ?? '') });
    },
    async emitTrigger(triggerId, payload = {}) {
      requirePerm(perms, 'triggers', 'relay.emitTrigger');
      return callHost('emitTrigger', { triggerId: String(triggerId ?? ''), payload });
    },
    async runRule(ruleIdOrName) {
      requirePerm(perms, 'rules', 'relay.runRule');
      return callHost('runRule', { ruleIdOrName: String(ruleIdOrName ?? '') });
    },
    storage: {
      async get(key) {
        requirePerm(perms, 'storage', 'relay.storage.get');
        return callHost('storageGet', { key: String(key ?? '') });
      },
      async set(key, value) {
        requirePerm(perms, 'storage', 'relay.storage.set');
        return callHost('storageSet', { key: String(key ?? ''), value });
      },
      async delete(key) {
        requirePerm(perms, 'storage', 'relay.storage.delete');
        return callHost('storageDelete', { key: String(key ?? '') });
      }
    },
    http: {
      async request(url, options = {}) {
        requirePerm(perms, 'network', 'relay.http.request');
        const res = await fetch(String(url), options);
        const text = await res.text();
        let json = null;
        try { json = JSON.parse(text); } catch { /* plain text response */ }
        return { ok: res.ok, status: res.status, text, json };
      },
      get(url, headers) {
        return this.request(url, { method: 'GET', headers });
      },
      post(url, body, headers = {}) {
        const isObj = body !== null && typeof body === 'object';
        const mergedHeaders = isObj
          ? { 'content-type': 'application/json', ...headers }
          : headers;
        return this.request(url, {
          method: 'POST',
          headers: mergedHeaders,
          body: isObj ? JSON.stringify(body) : String(body ?? '')
        });
      }
    },
    exec(command, args = [], options = {}) {
      requirePerm(perms, 'shell', 'relay.exec');
      return new Promise((resolve, reject) => {
        const child = spawn(String(command), Array.isArray(args) ? args.map(String) : [], {
          cwd: options.cwd ? String(options.cwd) : undefined,
          shell: false,
          windowsHide: true
        });
        let stdout = '';
        let stderr = '';
        const timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(100, Math.min(60000, options.timeoutMs)) : 15000;
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error('relay.exec timed out after ' + timeoutMs + 'ms'));
        }, timeoutMs);
        child.stdout.on('data', (chunk) => { stdout = (stdout + chunk.toString('utf8')).slice(-65536); });
        child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString('utf8')).slice(-65536); });
        child.once('error', (err) => { clearTimeout(timer); reject(err); });
        child.once('exit', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }); });
      });
    }
  };
}

function normalizeResult(value) {
  if (value === undefined || value === null) return { ok: true };
  if (typeof value === 'boolean') return { ok: value };
  if (typeof value === 'string') return { ok: true, message: value };
  if (typeof value === 'object') {
    const ok = 'ok' in value ? Boolean(value.ok) : true;
    const message = typeof value.message === 'string' ? value.message : undefined;
    const data = 'data' in value ? value.data : undefined;
    return { ok, message, data };
  }
  return { ok: true, data: value };
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'rpcResult') {
    const pending = pendingHost.get(msg.id);
    if (!pending) return;
    pendingHost.delete(msg.id);
    clearTimeout(pending.timer);
    if (msg.error) pending.reject(new Error(msg.error));
    else pending.resolve(msg.result);
    return;
  }
  if (msg.type === 'init') {
    try {
      const resolved = path.resolve(String(msg.entryPath));
      if (!fs.existsSync(resolved)) throw new Error('Plug-in entry file not found');
      delete require.cache[resolved];
      pluginMod = require(resolved);
      relayApi = buildRelayApi(msg.pluginId, msg.permissions);
      if (pluginMod && typeof pluginMod.onLoad === 'function') {
        await pluginMod.onLoad(relayApi);
      }
      send({ type: 'initResult', ok: true });
    } catch (err) {
      send({ type: 'initResult', ok: false, error: err && err.message ? err.message : String(err) });
    }
    return;
  }
  if (msg.type === 'invoke') {
    try {
      if (!pluginMod || !relayApi) throw new Error('Plug-in is not initialized');
      let fn = null;
      if (msg.kind === 'action') {
        fn = pluginMod.actions && typeof pluginMod.actions[msg.targetId] === 'function'
          ? pluginMod.actions[msg.targetId]
          : (typeof pluginMod === 'function' && msg.targetId === 'default' ? pluginMod : null);
        if (!fn) throw new Error('Action "' + msg.targetId + '" is not exported by this plug-in');
        const result = await fn(msg.params || {}, relayApi, msg.context || {});
        send({ type: 'invokeResult', id: msg.id, result: normalizeResult(result) });
      } else {
        fn = pluginMod.commands && typeof pluginMod.commands[msg.targetId] === 'function'
          ? pluginMod.commands[msg.targetId]
          : null;
        if (!fn) throw new Error('Command "' + msg.targetId + '" is not exported by this plug-in');
        const result = await fn(relayApi, msg.params || {});
        send({ type: 'invokeResult', id: msg.id, result: normalizeResult(result) });
      }
    } catch (err) {
      send({
        type: 'invokeResult',
        id: msg.id,
        result: { ok: false, message: err && err.message ? err.message : String(err) }
      });
    }
    return;
  }
  if (msg.type === 'shutdown') {
    try {
      if (pluginMod && typeof pluginMod.onUnload === 'function' && relayApi) {
        await Promise.race([
          Promise.resolve(pluginMod.onUnload(relayApi)),
          new Promise((resolve) => setTimeout(resolve, 1500))
        ]);
      }
    } catch {
      // Ignore errors on unload
    }
    process.exit(0);
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const parsed = JSON.parse(trimmed);
    void handleMessage(parsed);
  } catch {
    // Ignore malformed line
  }
});
rl.on('close', () => process.exit(0));
`
