/**
 * The network bridge that runs first inside a Linux sandbox in `limited` mode
 * (issue #11).
 *
 * The sandbox has its own empty network namespace, so the command cannot reach
 * anything. The bridge listens on 127.0.0.1:<port> inside that namespace and
 * forwards each connection to the session's egress proxy through a Unix socket
 * mounted into the sandbox. Then it starts the real command (with
 * HTTP(S)_PROXY pointing at the bridge) and exits with its exit code.
 *
 * Inbound (RUN-17): when `NEXGILE_SANDBOX_INBOUND_SOCKET` names a Unix socket
 * (a dev server's sandbox: bubblewrap sets it, and only for that sandbox), the
 * bridge also listens there, so the process outside that bound the socket's
 * folder (the runner's port router) can reach a port inside. Each connection
 * starts with one line, `PORT <n>\n` (n from 1 to 65535, the line 32 bytes at
 * most, sent within 1 s); the bridge connects inside to 127.0.0.1:<n>, else
 * [::1]:<n>, and answers `OK\n` and pipes both ways, or answers `ERR\n` and
 * closes. Its own proxy port is not the command's, so it answers `ERR\n` for
 * it without connecting (RUN-22): the browser never gets the runner's egress
 * proxy through a sandbox. Any other first line, a longer one or none in time closes the
 * connection without connecting. At most 64 connections are open at once (the
 * next is closed at once), and a piped one idle for 10 minutes is closed. The
 * variable is removed from the command's environment.
 *
 * Variables set aside while the bridge's runtime started (`NEXGILE_SANDBOX_KEEP_<NAME>`, `EgressRoute.asideEnv`:
 * Node's `NODE_OPTIONS` and the like, when the cloud runner runs the bridge on Node.js) go back to their names
 * for the command.
 *
 * Usage: <runtime> bridge.cjs <socket> <port> <file> [args...]
 */
export const BRIDGE_SCRIPT_SOURCE = String.raw`'use strict';
const net = require('net');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const [socketPath, port, file, ...args] = process.argv.slice(2);
const env = Object.assign({}, process.env);
if (env.NEXGILE_SANDBOX_STRIP_RUN_AS_NODE === '1') delete env.ELECTRON_RUN_AS_NODE;
delete env.NEXGILE_SANDBOX_STRIP_RUN_AS_NODE;
const inboundPath = env.NEXGILE_SANDBOX_INBOUND_SOCKET || '';
delete env.NEXGILE_SANDBOX_INBOUND_SOCKET;
const INBOUND_LINE_MAX = 32;
const INBOUND_LINE_MS = 1000;
const INBOUND_MAX_OPEN = 64;
const INBOUND_IDLE_MS = 600000;
function fail(what, error) {
  process.stderr.write('[nexgile sandbox] ' + what + ' failed: ' + error.message + '\n');
  process.exit(126);
}
function connectInside(target, done) {
  const hosts = ['127.0.0.1', '::1'];
  const attempt = (i) => {
    if (i >= hosts.length) { done(null); return; }
    const upstream = net.connect(target, hosts[i]);
    upstream.once('connect', () => { upstream.removeAllListeners('error'); done(upstream); });
    upstream.once('error', () => { upstream.destroy(); attempt(i + 1); });
  };
  attempt(0);
}
function pipeInbound(client, upstream, rest) {
  let timer = null;
  const close = () => { if (timer) clearTimeout(timer); client.destroy(); upstream.destroy(); };
  const touch = () => { if (timer) clearTimeout(timer); timer = setTimeout(close, INBOUND_IDLE_MS); };
  touch();
  upstream.on('error', close);
  upstream.on('close', close);
  client.on('close', close);
  upstream.on('data', touch);
  client.on('data', touch);
  client.write('OK\n');
  if (rest.length) upstream.write(rest);
  upstream.pipe(client);
  client.pipe(upstream);
}
function startInbound(done) {
  if (!inboundPath) { done(); return; }
  try { fs.unlinkSync(inboundPath); } catch (_) {}
  let open = 0;
  const inbound = net.createServer((client) => {
    client.on('error', () => client.destroy());
    if (open >= INBOUND_MAX_OPEN) { client.destroy(); return; }
    open += 1;
    let counted = true;
    client.on('close', () => { if (counted) { counted = false; open -= 1; } });
    let buffered = Buffer.alloc(0);
    const timer = setTimeout(() => client.destroy(), INBOUND_LINE_MS);
    const onData = (chunk) => {
      buffered = Buffer.concat([buffered, chunk]);
      const end = buffered.indexOf(10);
      if (end === -1 ? buffered.length >= INBOUND_LINE_MAX : end + 1 > INBOUND_LINE_MAX) {
        clearTimeout(timer);
        client.destroy();
        return;
      }
      if (end === -1) return;
      clearTimeout(timer);
      client.pause();
      client.removeListener('data', onData);
      const match = /^PORT (.*)$/.exec(buffered.subarray(0, end).toString('latin1'));
      if (!match) { client.destroy(); return; }
      const target = /^[0-9]{1,5}$/.test(match[1]) ? Number(match[1]) : 0;
      if (target < 1 || target > 65535 || target === ownPort()) { client.end('ERR\n'); return; }
      const rest = buffered.subarray(end + 1);
      connectInside(target, (upstream) => {
        if (!upstream) { client.end('ERR\n'); return; }
        if (client.destroyed) { upstream.destroy(); return; }
        pipeInbound(client, upstream, rest);
      });
    };
    client.on('data', onData);
  });
  inbound.on('error', (error) => fail('inbound bridge', error));
  inbound.listen(inboundPath, done);
}
function removeInbound() {
  if (inboundPath) { try { fs.unlinkSync(inboundPath); } catch (_) {} }
}
for (const key of Object.keys(env)) {
  if (key.indexOf('NEXGILE_SANDBOX_KEEP_') !== 0 || key.length === 21) continue;
  env[key.slice(21)] = env[key];
  delete env[key];
}
function ownPort() {
  const address = server.address();
  return address && typeof address === 'object' ? address.port : -1;
}
const server = net.createServer((client) => {
  const upstream = net.connect(socketPath);
  client.pipe(upstream);
  upstream.pipe(client);
  client.on('error', () => upstream.destroy());
  upstream.on('error', () => client.destroy());
});
server.on('error', (error) => fail('network bridge', error));
server.listen(Number(port), '127.0.0.1', () => startInbound(() => {
  const child = spawn(file, args, { stdio: 'inherit', env });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => { try { child.kill(signal); } catch (_) {} });
  }
  child.on('error', (error) => {
    removeInbound();
    process.stderr.write('[nexgile sandbox] ' + error.message + '\n');
    process.exit(127);
  });
  child.on('exit', (code, signal) => {
    removeInbound();
    process.exit(code !== null ? code : 128 + ((os.constants.signals && os.constants.signals[signal]) || 1));
  });
}));
`;
