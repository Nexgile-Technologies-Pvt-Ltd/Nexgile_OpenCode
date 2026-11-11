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
 * Usage: <runtime> bridge.cjs <socket> <port> <file> [args...]
 */
export const BRIDGE_SCRIPT_SOURCE = String.raw`'use strict';
const net = require('net');
const os = require('os');
const { spawn } = require('child_process');
const [socketPath, port, file, ...args] = process.argv.slice(2);
const env = Object.assign({}, process.env);
if (env.NEXGILE_SANDBOX_STRIP_RUN_AS_NODE === '1') delete env.ELECTRON_RUN_AS_NODE;
delete env.NEXGILE_SANDBOX_STRIP_RUN_AS_NODE;
const server = net.createServer((client) => {
  const upstream = net.connect(socketPath);
  client.pipe(upstream);
  upstream.pipe(client);
  client.on('error', () => upstream.destroy());
  upstream.on('error', () => client.destroy());
});
server.on('error', (error) => {
  process.stderr.write('[nexgile sandbox] network bridge failed: ' + error.message + '\n');
  process.exit(126);
});
server.listen(Number(port), '127.0.0.1', () => {
  const child = spawn(file, args, { stdio: 'inherit', env });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => { try { child.kill(signal); } catch (_) {} });
  }
  child.on('error', (error) => {
    process.stderr.write('[nexgile sandbox] ' + error.message + '\n');
    process.exit(127);
  });
  child.on('exit', (code, signal) => {
    process.exit(code !== null ? code : 128 + ((os.constants.signals && os.constants.signals[signal]) || 1));
  });
});
`;
