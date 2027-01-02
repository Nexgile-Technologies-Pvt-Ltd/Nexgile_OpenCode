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
 * proxy through a sandbox. The line `LIST\n` asks which ports a command listens on inside (SHW-2): the answer is
 * `PORTS <n> <n>…\n`, from 1024 up, without its own. Any other first line, a longer one or none in time closes the
 * connection without connecting. At most 64 connections are open at once (the
 * next is closed at once), and a piped one idle for 10 minutes is closed. With `KEEP <n>\n` in place of `PORT <n>\n` it is
 * a connection of a person's own computer (CLI-4): it may be silent for hours, and one side may end while the other one
 * still speaks. The variable is removed from the command's environment.
 *
 * Variables set aside while the bridge's runtime started (`NEXGILE_SANDBOX_KEEP_<NAME>`, `EgressRoute.asideEnv`:
 * Node's `NODE_OPTIONS` and the like, when the cloud runner runs the bridge on Node.js) go back to their names
 * for the command.
 *
 * Systems of the company's network (MCH-12, `systems.ts`): `NEXGILE_SANDBOX_SYSTEMS_BRIDGE` names a file with
 * - `listeners`: a program finds a database by its ordinary name, which `/etc/hosts` leads to an address of the
 *   sandbox's own (127.77.x.x). The bridge listens there and passes each connection on with a `CONNECT` for the name.
 *   The file is read again while the command runs, so a terminal follows it. A port below 1024 cannot be listened on;
 * - `env` and `java`: variables that let programs trust the relays' certificates, unless the command has its own.
 * What the proxy says about a refused connection (`X-Nexgile-Egress-Note`) is printed on the command's error output,
 * since most programs keep the answer to a `CONNECT` to themselves; PostgreSQL's clients get it as the server's error.
 *
 * Docker in the workspace (MCH-5): `NEXGILE_SANDBOX_DOCKER_PORTS` names a folder with a file for each open port of a
 * container. The bridge listens on these ports of the sandbox and passes each connection on through `ports.sock` in that
 * folder, with the line `PORT <n>\n` and the answer `OK\n` as above. It follows the folder while the command runs. A port
 * that a program of the command has is left to it, and one below 1024 cannot be listened on.
 *
 * The workspace's phones (MCH-8): `NEXGILE_SANDBOX_PHONE_PORTS` names a folder of the same kind.
 *
 * The servers of the chat (`chat-ports.ts`): so does `NEXGILE_SANDBOX_CHAT_PORTS`. What listens here for one of them is nobody's own server, so the
 * inbound socket neither lists nor reaches it: two servers of a chat would lead a connection from one to the other and back for ever.
 *
 * Databases beside the workspace (MCH-6): `NEXGILE_SANDBOX_SERVICES` names a folder with the same list of ports, and `NEXGILE_SANDBOX_DATABASE` the
 * database that the command works with (`app` without it). `PORT <n> <database>\n` to `ports/ports.sock` is answered with `AT <path of the server's
 * socket>\n`: the bridge connects there itself, and keeps the line open as long as the program is connected. `NO <kind> <why>\n` is told in the words of
 * that server's protocol. A database has the port before a container has it. `variables.json` holds the variables in which programs look for an address,
 * with `{database}` for the name; the command keeps those that it has already.
 *
 * With a port instead of a socket (`bin/bwrap` in the folder of the systems) the bridge stands in front of the proxy
 * that the Claude CLI's own sandbox has there: it waits for that one, and sends the command to itself instead.
 *
 * Usage: <runtime> bridge.cjs <socket or port> <port> <file> [args...]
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
const systemsPath = env.NEXGILE_SANDBOX_SYSTEMS_BRIDGE || '';
delete env.NEXGILE_SANDBOX_SYSTEMS_BRIDGE;
delete env.NEXGILE_SANDBOX_SYSTEMS;
const dockerPorts = env.NEXGILE_SANDBOX_DOCKER_PORTS || '';
delete env.NEXGILE_SANDBOX_DOCKER_PORTS;
delete env.NEXGILE_SANDBOX_DOCKER;
const phonePorts = env.NEXGILE_SANDBOX_PHONE_PORTS || '';
delete env.NEXGILE_SANDBOX_PHONE_PORTS;
delete env.NEXGILE_SANDBOX_PHONES;
const chatPorts = env.NEXGILE_SANDBOX_CHAT_PORTS || '';
delete env.NEXGILE_SANDBOX_CHAT_PORTS;
delete env.NEXGILE_SANDBOX_CHATS_PORTS;
const services = env.NEXGILE_SANDBOX_SERVICES || '';
delete env.NEXGILE_SANDBOX_SERVICES;
const database = env.NEXGILE_SANDBOX_DATABASE || 'app';
delete env.NEXGILE_SANDBOX_DATABASE;
/** The port of the proxy that this one stands in front of; 0: the socket. */
const frontOf = /^[0-9]+$/.test(socketPath) ? Number(socketPath) : 0;
const FRONT_WAIT_MS = 10000;
const HEAD_MAX = 16384;
const LOOK_AGAIN_MS = 2000;
const SAY_AGAIN_MS = 10000;
const INBOUND_LINE_MAX = 32;
const INBOUND_LINE_MS = 1000;
/** Each kind has a limit of its own: a test that sends many at once to the server beside it takes none of the browser's. ASKS: the line is not there yet. */
const INBOUND_MAX_OPEN = { ASKS: 512, PORT: 64, KEEP: 512 };
const INBOUND_IDLE_MS = 600000;
function fail(what, error) {
  process.stderr.write('[nexgile sandbox] ' + what + ' failed: ' + error.message + '\n');
  process.exit(126);
}
/** The way out, once it is open; null: there is none. */
function connectOut(done) {
  if (!frontOf) { done(net.connect({ path: socketPath, allowHalfOpen: true })); return; }
  const until = Date.now() + FRONT_WAIT_MS;
  const attempt = () => {
    const out = net.connect({ port: frontOf, host: '127.0.0.1', allowHalfOpen: true });
    out.once('connect', () => { out.removeAllListeners('error'); done(out); });
    out.once('error', () => {
      out.destroy();
      if (Date.now() < until) setTimeout(attempt, 20); else done(null);
    });
  };
  attempt();
}
const said = new Map();
function say(text) {
  const now = Date.now();
  if (now - (said.get(text) || -SAY_AGAIN_MS) < SAY_AGAIN_MS) return;
  said.set(text, now);
  process.stderr.write(text + '\n');
}
/** The sentence for the person in the head of a refusal; ''. */
function noteIn(head) {
  const text = head.subarray(0, HEAD_MAX).toString('latin1');
  if (!/^HTTP\/1\.[01] [45]/.test(text)) return '';
  const match = /\r\nX-Nexgile-Egress-Note: ([^\r\n]+)/i.exec(text.split('\r\n\r\n')[0]);
  if (!match) return '';
  try { return decodeURIComponent(match[1]).replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').slice(0, 600); } catch (_) { return ''; }
}
function join(a, b) {
  a.pipe(b);
  b.pipe(a);
  a.on('error', () => b.destroy());
  b.on('error', () => a.destroy());
  a.on('close', () => { if (!b.writableEnded) b.destroy(); });
  b.on('close', () => { if (!a.writableEnded) a.destroy(); });
}
/** Refusals that no program has read yet: they are said at the latest when the command ends. */
const untold = new Set();
function refusePostgres(client, text) {
  let got = Buffer.alloc(0);
  let isTold = false;
  const one = { text };
  untold.add(one);
  const timer = setTimeout(() => client.destroy(), 5000);
  client.on('close', () => { clearTimeout(timer); if (untold.delete(one)) say(text); });
  client.on('end', () => client.end());
  if (client.readableEnded) client.end();
  client.on('data', (chunk) => {
    got = Buffer.concat([got, chunk]);
    while (got.length >= 8 && got.readInt32BE(0) === 8 && (got.readInt32BE(4) === 80877103 || got.readInt32BE(4) === 80877104)) {
      client.write('N');
      got = got.subarray(8);
    }
    if (got.length < 8 || isTold) return;
    isTold = true;
    untold.delete(one);
    const body = Buffer.from('SFATAL\0VFATAL\0C08006\0M' + text + '\0\0', 'utf8');
    const head = Buffer.alloc(5);
    head[0] = 69;
    head.writeInt32BE(body.length + 4, 1);
    client.end(Buffer.concat([head, body]));
  });
}
/** Why a database cannot be had, as its server would say it; at the latest when the command ends, on the error output. */
function refuseDatabase(client, kind, text) {
  if (kind === 'postgres') { refusePostgres(client, text); return; }
  const one = { text };
  untold.add(one);
  const timer = setTimeout(() => client.destroy(), 5000);
  client.on('close', () => { clearTimeout(timer); if (untold.delete(one)) say(text); });
  if (kind === 'mysql') {
    // This server speaks first: an error in place of its greeting (1105: an unknown one)
    const body = Buffer.concat([Buffer.from([0xff, 0x51, 0x04]), Buffer.from(text, 'utf8')]);
    untold.delete(one);
    client.resume();
    client.end(Buffer.concat([Buffer.from([body.length & 255, body.length >> 8, 0, 0]), body]));
    return;
  }
  client.once('data', () => { untold.delete(one); client.resume(); client.end('-ERR ' + text + '\r\n'); });
  client.on('end', () => client.end());
  // Whoever only looked whether somebody is there has left already
  if (client.readableEnded) client.end();
}
function serveDatabase(client, target) {
  client.on('error', () => client.destroy());
  const lease = net.connect({ path: services + '/ports/ports.sock' });
  let head = '';
  const gone = () => { lease.destroy(); client.destroy(); };
  const onData = (chunk) => {
    head += chunk.toString('utf8');
    const end = head.indexOf('\n');
    if (end === -1) { if (head.length > HEAD_MAX) gone(); return; }
    lease.removeListener('data', onData);
    if (client.destroyed) { gone(); return; }
    const no = /^NO ([a-z]+) (.*)$/.exec(head.slice(0, end));
    if (no) {
      client.removeListener('close', gone);
      lease.removeListener('close', gone);
      lease.destroy();
      refuseDatabase(client, no[1], no[2]);
      return;
    }
    const at = /^AT (\/.*)$/.exec(head.slice(0, end));
    if (!at) { gone(); return; }
    const out = net.connect({ path: at[1], allowHalfOpen: true });
    out.once('connect', () => join(client, out));
    out.on('error', gone);
    // The line may end with the runner, the server's own connection says whether it is over
    lease.removeListener('close', gone);
    lease.resume();
  };
  lease.on('error', gone);
  lease.on('close', gone);
  lease.on('data', onData);
  client.on('close', gone);
  lease.write('PORT ' + target + ' ' + database + '\n');
}
function startVariables() {
  if (!services) return;
  let all = {};
  try { all = JSON.parse(fs.readFileSync(services + '/variables.json', 'utf8')); } catch (_) {}
  for (const name of Object.keys(all)) if (env[name] === undefined) env[name] = String(all[name]).split('{database}').join(database);
}
function serveSystem(client, system) {
  client.on('error', () => client.destroy());
  const refuse = (text) => {
    if (client.destroyed) return;
    if (system.kind === 'postgres') { refusePostgres(client, text); return; }
    say(text);
    client.destroy();
  };
  const unreachable = system.host + ' cannot be reached: the way into the company\'s network is not ready. Try again in a moment.';
  connectOut((out) => {
    if (!out) { refuse(unreachable); return; }
    const authority = (system.host.indexOf(':') === -1 ? system.host : '[' + system.host + ']') + ':' + system.port;
    let head = Buffer.alloc(0);
    const gone = () => { out.destroy(); refuse(unreachable); };
    const left = () => out.destroy();
    const onData = (chunk) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf('\r\n\r\n');
      if (end === -1 && head.length < HEAD_MAX) return;
      out.pause();
      out.removeListener('data', onData);
      out.removeListener('error', gone);
      out.removeListener('end', gone);
      client.removeListener('close', left);
      if (end === -1 || !/^HTTP\/1\.[01] 200/.test(head.toString('latin1', 0, 12))) {
        out.on('error', () => {});
        out.destroy();
        refuse(noteIn(head) || unreachable);
        return;
      }
      if (client.destroyed) { out.destroy(); return; }
      if (head.length > end + 4) client.write(head.subarray(end + 4));
      join(client, out);
    };
    out.on('error', gone);
    out.on('end', gone);
    out.on('data', onData);
    client.on('close', left);
    out.write('CONNECT ' + authority + ' HTTP/1.1\r\nHost: ' + authority + '\r\n\r\n');
  });
}
const listening = new Map();
let systemsRead = '';
function readSystems() {
  if (!systemsPath) return null;
  try {
    const at = fs.statSync(systemsPath);
    const key = at.ino + ':' + at.mtimeMs + ':' + at.size;
    if (key === systemsRead) return null;
    const read = JSON.parse(fs.readFileSync(systemsPath, 'utf8'));
    systemsRead = key;
    return read;
  } catch (_) { return null; }
}
function listenFor(systems, done) {
  const wanted = new Map(systems.map((system) => [system.address + ' ' + system.port + ' ' + system.host, system]));
  for (const [key, old] of listening) if (!wanted.has(key)) { listening.delete(key); old.close(); }
  let open = 1;
  const one = () => { open -= 1; if (open === 0) done(); };
  for (const [key, system] of wanted) {
    if (listening.has(key)) continue;
    const at = net.createServer({ allowHalfOpen: true }, (client) => serveSystem(client, system));
    listening.set(key, at);
    open += 1;
    at.once('listening', () => { at.removeAllListeners('error'); at.on('error', () => {}); at.unref(); one(); });
    // A port that a program of the command has, or one below 1024
    at.once('error', () => { listening.delete(key); one(); });
    at.listen(system.port, system.address);
  }
  one();
}
function startSystems(done) {
  process.stderr.on('error', () => {});
  const systems = readSystems();
  if (systems) {
    const inherited = systems.inherited || {};
    for (const key of Object.keys(systems.env || {})) if (!env[key] || env[key] === inherited[key]) env[key] = systems.env[key];
    const java = env.JAVA_TOOL_OPTIONS || '';
    if (systems.java && java.indexOf('-Djavax.net.ssl.trustStore=') === -1) env.JAVA_TOOL_OPTIONS = (systems.java + ' ' + java).trim();
  }
  if (systemsPath) setInterval(() => { const next = readSystems(); if (next) listenFor(next.listeners || [], () => {}); }, LOOK_AGAIN_MS).unref();
  listenFor((systems && systems.listeners) || [], done);
}
/** A connection of the command to the port of a container, or of a phone. */
const servePublished = (folder) => (client, target) => {
  client.on('error', () => client.destroy());
  const out = net.connect({ path: folder + '/ports.sock', allowHalfOpen: true });
  let head = Buffer.alloc(0);
  const gone = () => { out.destroy(); client.destroy(); };
  const onData = (chunk) => {
    head = Buffer.concat([head, chunk]);
    if (head.length < 3) return;
    out.pause();
    out.removeListener('data', onData);
    out.removeListener('error', gone);
    out.removeListener('end', gone);
    client.removeListener('close', gone);
    if (head.toString('latin1', 0, 3) !== 'OK\n' || client.destroyed) { out.on('error', () => {}); gone(); return; }
    if (head.length > 3) client.write(head.subarray(3));
    join(client, out);
  };
  out.on('error', gone);
  out.on('end', gone);
  out.on('data', onData);
  client.on('close', gone);
  out.write('PORT ' + target + '\n');
};
const published = new Map();
/** Where open ports are listed, and who serves them; the first one that has a port keeps it. */
const portFolders = [];
if (services) portFolders.push({ folder: services + '/ports', serve: serveDatabase });
for (const folder of [phonePorts, dockerPorts, chatPorts]) if (folder) portFolders.push({ folder, serve: servePublished(folder), isOfChat: folder === chatPorts });
function readPorts(done) {
  const wanted = new Map();
  for (const from of portFolders) {
    let names = [];
    try { names = fs.readdirSync(from.folder); } catch (_) {}
    for (const name of names) {
      const target = /^[1-9][0-9]{0,4}$/.test(name) ? Number(name) : 0;
      if (target > 0 && target < 65536 && target !== Number(port) && !wanted.has(target)) wanted.set(target, from);
    }
  }
  let open = 1;
  const one = () => { open -= 1; if (open === 0) done(); };
  for (const [key, old] of published) if (!wanted.has(old.target)) { published.delete(key); old.server.close(); }
  for (const target of wanted.keys()) for (const host of ['127.0.0.1', '::1']) {
    const key = host + ' ' + target;
    const known = published.get(key);
    if (known) { known.from = wanted.get(target); continue; }
    const mine = { target, from: wanted.get(target), server: null, isOpen: false };
    const at = net.createServer({ allowHalfOpen: true }, (client) => mine.from.serve(client, target));
    mine.server = at;
    published.set(key, mine);
    open += 1;
    at.once('listening', () => { mine.isOpen = true; at.removeAllListeners('error'); at.on('error', () => {}); at.unref(); one(); });
    at.once('error', () => { published.delete(key); one(); });
    at.listen(target, host);
  }
  one();
}
function startPorts(done) {
  startVariables();
  if (portFolders.length === 0) { done(); return; }
  const again = () => readPorts(() => {});
  for (const { folder } of portFolders) try { const watcher = fs.watch(folder, again); watcher.on('error', () => {}); watcher.unref(); } catch (_) {}
  setInterval(again, LOOK_AGAIN_MS).unref();
  readPorts(done);
}
/** Whether this bridge listens there, for a server elsewhere in the chat. */
function isOfChat(host, target) {
  const one = published.get(host + ' ' + target);
  return one !== undefined && one.isOpen && one.from.isOfChat === true;
}
function connectInside(target, options, done) {
  const hosts = ['127.0.0.1', '::1'].filter((host) => !isOfChat(host, target));
  const attempt = (i) => {
    if (i >= hosts.length) { done(null); return; }
    const upstream = net.connect(Object.assign({ port: target, host: hosts[i] }, options));
    upstream.once('connect', () => { upstream.removeAllListeners('error'); done(upstream); });
    upstream.once('error', () => { upstream.destroy(); attempt(i + 1); });
  };
  attempt(0);
}
// A program that sends its answer and closes: what is not written yet still goes out (SHW-6). A client that goes takes
// its connection to the program with it at once.
function pipeInbound(client, upstream, rest) {
  let timer = null;
  const close = () => { clearTimeout(timer); client.destroy(); upstream.destroy(); };
  const touch = () => { clearTimeout(timer); timer = setTimeout(close, INBOUND_IDLE_MS); };
  touch();
  upstream.on('error', close);
  upstream.on('close', () => { if (!client.writableEnded) close(); });
  client.on('close', close);
  upstream.on('data', touch);
  client.on('data', touch);
  client.write('OK\n');
  if (rest.length) upstream.write(rest);
  upstream.pipe(client);
  client.pipe(upstream);
}
const LOOPBACKS = { '0100007F': '127.0.0.1', '00000000000000000000000001000000': '::1' };
// The kernel's own table of this network: state 0A is a socket that listens. Lower ports are not a command's.
function listeningPorts() {
  const found = new Set();
  for (const table of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let text = '';
    try { text = fs.readFileSync(table, 'latin1'); } catch (_) { continue; }
    for (const line of text.split('\n').slice(1)) {
      const parts = line.trim().split(/ +/);
      const [address, hex] = (parts[1] || '').split(':');
      const target = parts[3] === '0A' ? parseInt(hex, 16) : 0;
      if (target >= 1024 && target !== ownPort() && !isOfChat(LOOPBACKS[address], target)) found.add(target);
    }
  }
  return [...found].sort((a, b) => a - b).slice(0, 100);
}
function startInbound(done) {
  if (!inboundPath) { done(); return; }
  try { fs.unlinkSync(inboundPath); } catch (_) {}
  const open = { ASKS: 0, PORT: 0, KEEP: 0 };
  const inbound = net.createServer((client) => {
    client.on('error', () => client.destroy());
    let kind = '';
    /** False: there are as many as there may be. */
    const countAs = (next) => {
      if (kind) open[kind] -= 1;
      kind = next && open[next] < INBOUND_MAX_OPEN[next] ? next : '';
      if (kind) open[kind] += 1;
      return kind !== '';
    };
    if (!countAs('ASKS')) { client.destroy(); return; }
    client.on('close', () => countAs(''));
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
      const asked = buffered.subarray(0, end).toString('latin1');
      if (asked === 'LIST') { client.end(['PORTS'].concat(listeningPorts()).join(' ') + '\n'); return; }
      const match = /^(PORT|KEEP) (.*)$/.exec(asked);
      if (!match) { client.destroy(); return; }
      const isKept = match[1] === 'KEEP';
      const target = /^[0-9]{1,5}$/.test(match[2]) ? Number(match[2]) : 0;
      if (target < 1 || target > 65535 || target === ownPort()) { client.end('ERR\n'); return; }
      if (!countAs(match[1])) { client.destroy(); return; }
      const rest = buffered.subarray(end + 1);
      if (isKept) client.allowHalfOpen = true;
      connectInside(target, { allowHalfOpen: isKept }, (upstream) => {
        if (!upstream) { client.end('ERR\n'); return; }
        if (client.destroyed) { upstream.destroy(); return; }
        if (!isKept) { pipeInbound(client, upstream, rest); return; }
        client.write('OK\n');
        if (rest.length) upstream.write(rest);
        join(client, upstream);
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
if (frontOf) {
  const proxied = new RegExp('((?:localhost|127\\.0\\.0\\.1):|proxyport=)' + frontOf + '\\b', 'gi');
  for (const key of Object.keys(env)) {
    if (/PROXY_PORT$/.test(key) && env[key] === String(frontOf)) env[key] = port;
    else env[key] = env[key].replace(proxied, '$1' + port);
  }
}
function ownPort() {
  const address = server.address();
  return address && typeof address === 'object' ? address.port : -1;
}
function serve(client) {
  if (!frontOf && !systemsPath) {
    const upstream = net.connect(socketPath);
    client.pipe(upstream);
    upstream.pipe(client);
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    return;
  }
  client.on('error', () => client.destroy());
  connectOut((out) => {
    if (!out || client.destroyed) { client.destroy(); if (out) out.destroy(); return; }
    out.once('data', (chunk) => { const note = noteIn(chunk); if (note) say(note); });
    join(client, out);
  });
}
const server = net.createServer(serve);
server.on('error', (error) => fail('network bridge', error));
server.listen(Number(port), '127.0.0.1', () => startInbound(() => startSystems(() => startPorts(() => {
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
    for (const one of untold) say(one.text);
    process.exit(code !== null ? code : 128 + ((os.constants.signals && os.constants.signals[signal]) || 1));
  });
}))));
`;
