/**
 * Per-session egress proxy for sandboxed commands (issue #11).
 *
 * In `limited` network mode a sandboxed command has no network of its own. Its
 * only way out is this HTTP proxy (reached through a Unix socket on Linux, or
 * a localhost port on macOS), which lets a connection through only when the
 * host is on the allow-list. It handles HTTPS (`CONNECT host:port`) and plain
 * HTTP (absolute-form requests).
 *
 * When the hosting process has an upstream proxy (the app-level proxy setting
 * or the environment's HTTPS_PROXY / HTTP_PROXY), allowed traffic is chained
 * through it.
 */

import http from 'http';
import net from 'net';
import { existsSync, unlinkSync } from 'fs';

export interface EgressDecision {
  host: string;
  port: number;
  allowed: boolean;
}

export interface EgressProxyOptions {
  /** Whether a connection to host:port may go out. */
  isAllowed(host: string, port: number): boolean;
  /** Upstream HTTP proxy URL (http:// only). Default: from HTTPS_PROXY / HTTP_PROXY of this process. */
  upstream?: string | null;
  /** NO_PROXY list for the upstream. Default: NO_PROXY of this process. */
  noProxy?: string | null;
  onDecision?(decision: EgressDecision): void;
}

export type EgressListen = { socketPath: string } | { port: number; host?: string };

export interface EgressProxy {
  /** Socket path, or `127.0.0.1:<port>`. */
  readonly address: string;
  readonly port: number | null;
  close(): Promise<void>;
}

export const BLOCKED_HEADER = 'X-Nexgile-Sandbox';
const BLOCKED_BODY = 'Blocked by the Nexgile sandbox network policy: this host is not on the allow-list.\n';

interface Upstream {
  host: string;
  port: number;
  auth: string | null;
}

function parseUpstream(url: string | null | undefined): Upstream | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.includes('://') ? url : `http://${url}`);
    if (parsed.protocol !== 'http:') return null;
    const auth = parsed.username
      ? `Basic ${Buffer.from(`${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`).toString('base64')}`
      : null;
    return { host: parsed.hostname.replace(/^\[|\]$/g, ''), port: Number(parsed.port) || 80, auth };
  } catch {
    return null;
  }
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4 || parts.some(p => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return null;
  return parts.reduce((acc, p) => (acc * 256) + Number(p), 0);
}

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '::1' || host.startsWith('127.');
}

/** NO_PROXY matching: names and suffixes, `*`, and IPv4 CIDR ranges. Loopback never goes upstream. */
export function bypassesUpstream(host: string, noProxy: string | null | undefined): boolean {
  const target = host.toLowerCase();
  if (isLoopback(target)) return true;
  if (!noProxy) return false;
  const targetIp = ipv4ToInt(target);
  for (const raw of noProxy.split(',')) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    const cidr = entry.match(/^(\d+\.\d+\.\d+\.\d+)\/(\d{1,2})$/);
    if (cidr) {
      const net = ipv4ToInt(cidr[1]!);
      const bits = Number(cidr[2]);
      if (targetIp !== null && net !== null && bits <= 32) {
        const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
        if (((targetIp & mask) >>> 0) === ((net & mask) >>> 0)) return true;
      }
      continue;
    }
    const base = entry.replace(/:\d+$/, '').replace(/^\*?\./, '');
    if (target === base || target.endsWith(`.${base}`)) return true;
  }
  return false;
}

function splitHostPort(authority: string, defaultPort: number): { host: string; port: number } | null {
  const match = authority.match(/^\[([^\]]+)\](?::(\d+))?$/) ?? authority.match(/^([^:]+)(?::(\d+))?$/);
  if (!match) return null;
  const port = match[2] ? Number(match[2]) : defaultPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host: match[1]!.toLowerCase(), port };
}

/** Open a raw TCP tunnel to host:port, through the upstream proxy when there is one. */
function openTunnel(host: string, port: number, upstream: Upstream | null): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    if (!upstream) {
      const socket = net.connect(port, host, () => resolve(socket));
      socket.once('error', reject);
      return;
    }
    const socket = net.connect(upstream.port, upstream.host);
    const authority = host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
    socket.once('error', reject);
    socket.once('connect', () => {
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${upstream.auth ? `Proxy-Authorization: ${upstream.auth}\r\n` : ''}\r\n`);
    });
    let buffered = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      const end = buffered.indexOf('\r\n\r\n');
      if (end === -1) return;
      socket.off('data', onData);
      const status = Number(buffered.subarray(0, end).toString('latin1').split(' ')[1]);
      if (status !== 200) {
        socket.destroy();
        reject(new Error(`Upstream proxy refused CONNECT ${authority}: ${status}`));
        return;
      }
      const rest = buffered.subarray(end + 4);
      if (rest.length) socket.unshift(rest);
      resolve(socket);
    };
    socket.on('data', onData);
  });
}

export async function startEgressProxy(listen: EgressListen, options: EgressProxyOptions): Promise<EgressProxy> {
  const upstream = parseUpstream(options.upstream !== undefined
    ? options.upstream
    : process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy);
  const httpUpstream = options.upstream !== undefined
    ? upstream
    : parseUpstream(process.env.HTTP_PROXY || process.env.http_proxy) ?? upstream;
  const noProxy = options.noProxy !== undefined ? options.noProxy : (process.env.NO_PROXY || process.env.no_proxy);
  const sockets = new Set<net.Socket>();

  const decide = (host: string, port: number): boolean => {
    let allowed = false;
    try {
      allowed = options.isAllowed(host, port);
    } catch {
      allowed = false;
    }
    options.onDecision?.({ host, port, allowed });
    return allowed;
  };
  const upstreamFor = (host: string) => (upstream && !bypassesUpstream(host, noProxy) ? upstream : null);
  const httpUpstreamFor = (host: string) => (httpUpstream && !bypassesUpstream(host, noProxy) ? httpUpstream : null);

  const server = http.createServer((req, res) => {
    // Plain HTTP through a proxy uses the absolute form: GET http://host/path
    let target: URL;
    try {
      target = new URL(req.url ?? '');
      if (target.protocol !== 'http:') throw new Error('unsupported');
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain' }).end('Bad proxy request\n');
      return;
    }
    const host = target.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const port = Number(target.port) || 80;
    if (!decide(host, port)) {
      res.writeHead(403, { 'Content-Type': 'text/plain', [BLOCKED_HEADER]: 'blocked' }).end(BLOCKED_BODY);
      return;
    }
    const via = httpUpstreamFor(host);
    const headers = { ...req.headers };
    delete headers['proxy-connection'];
    delete headers['proxy-authorization'];
    if (via?.auth) headers['proxy-authorization'] = via.auth;
    const forward = http.request({
      host: via ? via.host : host,
      port: via ? via.port : port,
      method: req.method,
      path: via ? target.href : `${target.pathname}${target.search}`,
      headers,
    }, (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    });
    forward.on('error', (error) => {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end(`Upstream error: ${error.message}\n`);
    });
    req.pipe(forward);
  });

  server.on('connect', (req, clientSocket: net.Socket, head: Buffer) => {
    sockets.add(clientSocket);
    clientSocket.on('close', () => sockets.delete(clientSocket));
    clientSocket.on('error', () => clientSocket.destroy());
    const target = splitHostPort(req.url ?? '', 443);
    if (!target) {
      clientSocket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    if (!decide(target.host, target.port)) {
      clientSocket.end(`HTTP/1.1 403 Forbidden\r\n${BLOCKED_HEADER}: blocked\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(BLOCKED_BODY)}\r\nConnection: close\r\n\r\n${BLOCKED_BODY}`);
      return;
    }
    openTunnel(target.host, target.port, upstreamFor(target.host)).then((remote) => {
      sockets.add(remote);
      remote.on('close', () => sockets.delete(remote));
      remote.on('error', () => clientSocket.destroy());
      clientSocket.on('close', () => remote.destroy());
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) remote.write(head);
      remote.pipe(clientSocket);
      clientSocket.pipe(remote);
    }).catch((error: Error) => {
      clientSocket.end(`HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\n${error.message}\n`);
    });
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  if ('socketPath' in listen && existsSync(listen.socketPath)) unlinkSync(listen.socketPath);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    if ('socketPath' in listen) server.listen(listen.socketPath, resolve);
    else server.listen(listen.port, listen.host ?? '127.0.0.1', resolve);
  });

  const addr = server.address();
  const port = addr && typeof addr === 'object' ? addr.port : null;
  return {
    address: 'socketPath' in listen ? listen.socketPath : `127.0.0.1:${port}`,
    port,
    close: () => new Promise<void>((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
      if ('socketPath' in listen) {
        try { unlinkSync(listen.socketPath); } catch { /* gone */ }
      }
    }),
  };
}
