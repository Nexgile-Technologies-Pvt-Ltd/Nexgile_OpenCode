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
 *
 * RUN-09's egress gateway (apps/cloud-runner/src/egress-gateway.ts) also uses
 * `checkAddress` (the proxy resolves an allowed name itself, checks every
 * address and connects to one it checked), `limits` and `stats()`.
 *
 * RUN-06's cloud browser uses `authorize` (only a client that knows the
 * listener's secret is served: the runner's browser proxy, and the gateway's
 * `browse` listener) and `onUpstreamRefused` (the gateway's answer when it
 * refuses a connection the browser proxy chained to it, so the browser can
 * name the host and the reason).
 *
 * RUN-17's port router uses `route`: the browser proxy reaches the workspace's dev servers (`localhost`,
 * `127.0.0.1` and `[::1]` on any port) over a stream into their sandbox, never over the network. A plain HTTP
 * request is relayed over that stream (`http-relay.ts`), a CONNECT piped through it. MCH-12's systems of the company's
 * network are such a route too (`systems.ts`): one that is not open for the workspace goes the ordinary way instead,
 * with a sentence for the person when that way is refused (`EgressPortRouteOther`, `NOTE_HEADER`).
 *
 * MCH-9: on a customer's own machine the gateway uses `checkedUpstream`, the proxy of that company.
 */

import http from 'http';
import net from 'net';
import type { Duplex } from 'stream';
import { lookup as dnsLookup } from 'dns/promises';
import { existsSync, unlinkSync } from 'fs';
import { relayHttpOverStream } from './http-relay.ts';

export interface EgressDecision {
  host: string;
  port: number;
  allowed: boolean;
  /**
   * Why it was refused: `unauthorized` (`authorize` said no), `not_allowed` or a reason of its own (isAllowed
   * said no), `limit` (over `limits`), `unresolved` (the name has no address), or the reason `checkAddress`
   * gave. Absent when allowed.
   */
  reason?: string;
  /** What `isAllowed` said about it to the person. */
  note?: string;
  /** The address the proxy checked and connects to (only with `checkAddress`). */
  address?: string;
  /** `connect` (CONNECT tunnel) or `http` (plain HTTP request). */
  kind?: 'connect' | 'http';
}

/** A connection that went out, once it ended (bytes from the client up, and back down). */
export interface EgressClosed {
  host: string;
  port: number;
  kind: 'connect' | 'http';
  bytesUp: number;
  bytesDown: number;
  ms: number;
  /** Closed for being idle longer than `limits.idleTimeoutMs`. */
  idle: boolean;
}

/** The upstream proxy refused a connection this proxy let through, or could not be reached. */
export interface EgressUpstreamRefusal {
  host: string;
  port: number;
  kind: 'connect' | 'http';
  /** The upstream's status (403, 502, 503...); null when the upstream did not answer at all. */
  status: number | null;
  /** The upstream's `X-Nexgile-Egress-Reason` (`not_allowed`, `private_address`...); null when it gave none. */
  reason: string | null;
}

export interface EgressLimits {
  /** Connections out at once (CONNECT tunnels and plain HTTP requests); beyond it 503, reason `limit`. */
  maxOpen?: number;
  /** New connections out in any one second; beyond it 503, reason `limit`. */
  maxNewPerSecond?: number;
  /** A tunnel or request with no data either way for this long is closed. */
  idleTimeoutMs?: number;
  /** Clock for the per-second count (tests). */
  now?(): number;
}

export interface EgressProxyOptions {
  /**
   * Whether the client may use the proxy at all, from its request (its `Proxy-Authorization`). Checked
   * first: a refused client gets 407 and its request is not looked at further (no name is resolved).
   */
  authorize?(req: http.IncomingMessage): boolean;
  /**
   * Whether a connection to host:port may go out: false refuses it as `not_allowed`, a text for that reason, and `{ note }` as
   * `not_allowed` with a sentence for whoever asked. `req`: the client's request, which says who asks (its `Proxy-Authorization`).
   */
  isAllowed(host: string, port: number, req: http.IncomingMessage): boolean | string | { note: string };
  /**
   * When set, the proxy resolves an allowed name itself (`lookup`) and calls this for every address:
   * the reason to refuse it, or null. One refused address refuses the connection, and the proxy then
   * connects to an address it checked, never resolving again, so the name cannot change its answer in
   * between. No upstream proxy is used then, but for `checkedUpstream`.
   */
  checkAddress?(address: string, host: string, port: number): string | null;
  /**
   * MCH-9: with `checkAddress`, the proxy of a company through which every host is reached that `noProxy` does not name. A
   * name that has an address here is checked as ever. One that has none is for the company's proxy to resolve: in such a
   * network often nobody else knows the names of the internet. `isNear`: an address of the company's own network, which is
   * reached without its proxy.
   */
  checkedUpstream?: { url: string; noProxy: string | null; isNear(address: string): boolean };
  /** Name resolution for `checkAddress`. Default: the system resolver (getaddrinfo), every address. */
  lookup?(host: string): Promise<Array<{ address: string; family: number }>>;
  limits?: EgressLimits;
  /** Upstream HTTP proxy URL (http:// only). Default: from HTTPS_PROXY / HTTP_PROXY of this process. */
  upstream?: string | null;
  /** NO_PROXY list for the upstream. Default: NO_PROXY of this process. */
  noProxy?: string | null;
  onDecision?(decision: EgressDecision): void;
  onClosed?(closed: EgressClosed): void;
  /** The upstream refused a connection (an answer other than 200 to CONNECT, or a refusal page for plain HTTP), or was not reached. */
  onUpstreamRefused?(refusal: EgressUpstreamRefusal): void;
  /** RUN-17: targets reached over a stream of the caller's, not the network (`limits` still apply, but for `isUncounted`). */
  route?: EgressPortRoute;
}

/** RUN-17: a request for a target `EgressPortRoute.matches` took. */
export interface EgressPortRouteTarget {
  host: string;
  port: number;
  kind: 'connect' | 'http';
  /** The client's request: its headers (`Proxy-Authorization`, `Origin`, `Referer`) say who asks. */
  req: http.IncomingMessage;
}

/** RUN-17: what the proxy answers, as it is, when a route gives no stream (the "nothing listens" page). */
export interface EgressPortRouteAnswer {
  status: number;
  /** For `onDecision` (`no_listener`, `origin`...). Sent to the client only with `note`. */
  reason: string;
  contentType: string;
  body: string;
  /** A sentence for the person who runs the command (`NOTE_HEADER`); null: only the reason is sent. */
  note?: string | null;
}

/** MCH-12: the route does not take it after all. It goes the ordinary way, and when that is refused, `note` says why. */
export interface EgressPortRouteOther {
  ordinary: true;
  note: string | null;
}

/** RUN-17: targets the proxy reaches itself, not through the network (the cloud runner's dev servers). */
export interface EgressPortRoute {
  /** Whether host:port is this route's: checked after `authorize`, in place of `isAllowed` and `checkAddress`. */
  matches(host: string, port: number): boolean;
  /** MCH-11: `limits` do not count its targets, so what the others have open never holds them up. */
  isUncounted?: boolean;
  /** A stream to the target, or the answer to give instead. A throw is answered 502. */
  open(target: EgressPortRouteTarget): Promise<Duplex | EgressPortRouteAnswer | EgressPortRouteOther>;
}

export interface EgressStats {
  /** Connections out now. */
  open: number;
  bytesUp: number;
  bytesDown: number;
}

export type EgressListen = { socketPath: string } | { port: number; host?: string };

export interface EgressProxy {
  /** Socket path, or `127.0.0.1:<port>`. */
  readonly address: string;
  readonly port: number | null;
  stats(): EgressStats;
  /** Closes the CONNECT tunnels to targets that are not allowed any more (RDY-6: the list of a hosted Runtime changes while it works). How many. */
  closeTunnels(isAllowed: (host: string, port: number) => boolean): number;
  close(): Promise<void>;
}

export const BLOCKED_HEADER = 'X-Nexgile-Sandbox';
/** Says why a request was refused (the decision's `reason`). */
export const REASON_HEADER = 'X-Nexgile-Egress-Reason';
/**
 * A sentence for the person who runs the command, in percent-encoding: most programs keep the body of a refused
 * CONNECT to themselves, so the sandbox's bridge prints this one on the command's error output (`bridge-script.ts`).
 */
export const NOTE_HEADER = 'X-Nexgile-Egress-Note';
const noteHeader = (note: string | null | undefined): Record<string, string> => (note ? { [NOTE_HEADER]: encodeURIComponent(note) } : {});
const answerNote = (answer: EgressPortRouteAnswer): Record<string, string> => (answer.note === undefined ? {} : { [REASON_HEADER]: answer.reason, ...noteHeader(answer.note) });
const headerLines = (headers: Record<string, string>): string => Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join('');

/** The sentence in an answer's header, or null. */
export function noteOf(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

const BLOCKED_BODY = 'Blocked by the Nexgile sandbox network policy: this host is not on the allow-list.\n';
const LIMIT_BODY = 'Too many connections through the Nexgile network policy at once; try again shortly.\n';
const UNAUTHORIZED_BODY = 'This proxy serves only the clients it was set up for.\n';
const LOOKUP_TIMEOUT_MS = 5000;

function refusalBody(host: string, reason: string, note?: string | null): string {
  if (note && reason !== 'unauthorized' && reason !== 'limit') return `${note}\n`;
  if (reason === 'unauthorized') return UNAUTHORIZED_BODY;
  if (reason === 'not_allowed') return BLOCKED_BODY;
  if (reason === 'limit') return LIMIT_BODY;
  if (reason === 'unresolved') return `${host} could not be resolved.\n`;
  if (reason === 'machine_list') return `Blocked by the network list of this machine: its administrator does not allow ${host}.\n`;
  return `Blocked by the Nexgile network policy: ${host} resolves to an address that may not be reached (${reason}).\n`;
}

function refusalStatus(reason: string): { code: number; text: string } {
  if (reason === 'unauthorized') return { code: 407, text: 'Proxy Authentication Required' };
  if (reason === 'limit') return { code: 503, text: 'Service Unavailable' };
  if (reason === 'unresolved') return { code: 502, text: 'Bad Gateway' };
  return { code: 403, text: 'Forbidden' };
}

/**
 * The answer to a CONNECT the upstream proxy refused or that never reached it. A refusal (403, or 503 at its
 * connection limit) is passed on with the upstream's reason, as a plain HTTP request's answer already is, so a
 * command learns what the network gateway decided (RUN-16: a sandboxed command's traffic goes through this proxy
 * and then the gateway); anything else, a 407 meant for this proxy among them, is a 502.
 */
function upstreamConnectFailure(error: Error, note: string | null): string {
  const refused = error instanceof UpstreamRefusedError && (error.status === 403 || error.status === 503) ? error : null;
  const status = refused ? refusalStatus(refused.status === 503 ? 'limit' : 'not_allowed') : { code: 502, text: 'Bad Gateway' };
  const reason = refused?.reason && /^[a-z_]{1,40}$/.test(refused.reason) ? `${REASON_HEADER}: ${refused.reason}\r\n` : '';
  return `HTTP/1.1 ${status.code} ${status.text}\r\n${refused ? `${BLOCKED_HEADER}: upstream\r\n${reason}` : ''}${headerLines(noteHeader(note))}Content-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\n${note ?? error.message}\n`;
}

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

/** The upstream proxy answered CONNECT with something other than 200 (`status`), or was not reached (null). */
class UpstreamRefusedError extends Error {
  constructor(message: string, readonly status: number | null, readonly reason: string | null) {
    super(message);
  }
}

/** The value of one header in a raw response head, or null. */
function headerOf(head: string, name: string): string | null {
  const wanted = name.toLowerCase();
  for (const line of head.split('\r\n').slice(1)) {
    const colon = line.indexOf(':');
    if (colon > 0 && line.slice(0, colon).trim().toLowerCase() === wanted) return line.slice(colon + 1).trim() || null;
  }
  return null;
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
    let answered = false;
    socket.once('error', (error) => {
      if (answered) return;
      reject(new UpstreamRefusedError(`Upstream proxy not reached for ${authority}: ${(error as NodeJS.ErrnoException).code ?? error.message}`, null, null));
    });
    // An upstream that hangs up without answering refuses the tunnel too
    socket.once('close', () => {
      if (answered) return;
      answered = true;
      reject(new UpstreamRefusedError(`Upstream proxy closed the connection for ${authority} without answering`, null, null));
    });
    socket.once('connect', () => {
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${upstream.auth ? `Proxy-Authorization: ${upstream.auth}\r\n` : ''}\r\n`);
    });
    let buffered = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      const end = buffered.indexOf('\r\n\r\n');
      if (end === -1) return;
      socket.off('data', onData);
      answered = true;
      const head = buffered.subarray(0, end).toString('latin1');
      const status = Number(head.split(' ')[1]);
      if (status !== 200) {
        socket.destroy();
        reject(new UpstreamRefusedError(`Upstream proxy refused CONNECT ${authority}: ${status}`, Number.isFinite(status) ? status : null, headerOf(head, REASON_HEADER)));
        return;
      }
      const rest = buffered.subarray(end + 4);
      if (rest.length) socket.unshift(rest);
      resolve(socket);
    };
    socket.on('data', onData);
  });
}

/** Connect to the first of `addresses` that answers (each one already checked). */
function connectFirst(addresses: string[], port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const attempt = (index: number, lastError?: Error) => {
      const address = addresses[index];
      if (address === undefined) {
        reject(lastError ?? new Error('no address to connect to'));
        return;
      }
      const socket = net.connect(port, address);
      socket.once('connect', () => {
        socket.removeAllListeners('error');
        resolve(socket);
      });
      socket.once('error', (error) => attempt(index + 1, error));
    };
    attempt(0);
  });
}

/** How long an address may take to take a connection before the next one is tried (`firstThatAnswers`). */
const ADDRESS_ANSWERS_WITHIN_MS = 2000;

/**
 * The address a plain HTTP request goes to, of those that were checked: the first that takes a connection. A name often
 * has an address of each kind, and only one leads anywhere: on a Mac `localhost` is `::1` first, and a development
 * server listens on 127.0.0.1 alone. When none answers it is the first, and its error is what the client hears.
 */
async function firstThatAnswers(addresses: string[], port: number): Promise<string> {
  for (const address of addresses) {
    const answers = await new Promise<boolean>((resolve) => {
      const socket = net.connect(port, address);
      const end = (isThere: boolean) => {
        clearTimeout(timer);
        socket.destroy();
        resolve(isThere);
      };
      const timer = setTimeout(() => end(false), ADDRESS_ANSWERS_WITHIN_MS);
      socket.once('connect', () => end(true));
      socket.on('error', () => end(false));
    });
    if (answers) return address;
  }
  return addresses[0]!;
}

/** Calls `onIdle` once nothing has called `touch` for `ms` (Bun's socket.setTimeout is not used: it did not fire on CONNECT sockets). */
function idleTimer(ms: number | undefined, onIdle: () => void): { touch(): void; stop(): void } {
  if (!ms) return { touch: () => {}, stop: () => {} };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const touch = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(onIdle, ms);
  };
  touch();
  return { touch, stop: () => { if (timer) clearTimeout(timer); } };
}

type Opened = Duplex | EgressPortRouteAnswer | EgressPortRouteOther;

function isRouteAnswer(value: Opened): value is EgressPortRouteAnswer {
  return typeof (value as Duplex).pipe !== 'function' && typeof (value as EgressPortRouteAnswer).status === 'number';
}

function isOther(value: Opened): value is EgressPortRouteOther {
  return typeof (value as Duplex).pipe !== 'function' && (value as EgressPortRouteOther).ordinary === true;
}

const ROUTE_FAILED: EgressPortRouteAnswer = { status: 502, reason: 'route_failed', contentType: 'text/plain; charset=utf-8', body: 'The target could not be reached.\n' };

function statusText(code: number): string {
  return http.STATUS_CODES[code] ?? 'Error';
}

type Admission =
  | { ok: true; addresses: string[] | null; release(): void }
  | { ok: false; reason: string; note?: string };

export async function startEgressProxy(listen: EgressListen, options: EgressProxyOptions): Promise<EgressProxy> {
  const checking = typeof options.checkAddress === 'function';
  const { checkedUpstream } = options;
  const upstream = checking ? parseUpstream(checkedUpstream?.url) : parseUpstream(options.upstream !== undefined
    ? options.upstream
    : process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy);
  const httpUpstream = checking || options.upstream !== undefined
    ? upstream
    : parseUpstream(process.env.HTTP_PROXY || process.env.http_proxy) ?? upstream;
  const noProxy = checking ? checkedUpstream?.noProxy : options.noProxy !== undefined ? options.noProxy : (process.env.NO_PROXY || process.env.no_proxy);
  const sockets = new Set<Duplex>();
  const limits = options.limits ?? {};
  const now = limits.now ?? Date.now;
  // RFC 6761, 6.3: a name below `localhost` is this machine, and nobody asks a server for it. Whether that address is allowed is another question
  const lookup = options.lookup ?? (async (host: string) => (host.endsWith('.localhost') ? [{ address: '127.0.0.1', family: 4 }] : dnsLookup(host, { all: true, verbatim: true })));
  const recent: number[] = [];
  const totals: EgressStats = { open: 0, bytesUp: 0, bytesDown: 0 };
  const tunnels = new Map<() => void, { host: string; port: number }>();

  const report = (decision: EgressDecision) => {
    try {
      options.onDecision?.(decision);
    } catch {
      // a logging hook never breaks a connection
    }
  };
  const reportUpstream = (refusal: EgressUpstreamRefusal) => {
    try {
      options.onUpstreamRefused?.(refusal);
    } catch {
      // as above
    }
  };
  const authorized = (req: http.IncomingMessage): boolean => {
    if (!options.authorize) return true;
    try {
      return options.authorize(req) === true;
    } catch {
      return false;
    }
  };
  /** The reason to refuse it, or null. */
  const refusedByList = (host: string, port: number, req: http.IncomingMessage): { reason: string; note?: string } | null => {
    try {
      const answer = options.isAllowed(host, port, req);
      if (answer === true) return null;
      return typeof answer === 'object' ? { reason: 'not_allowed', note: answer.note } : { reason: answer || 'not_allowed' };
    } catch {
      return { reason: 'not_allowed' };
    }
  };

  /** The allow-list, then the limits, then (with checkAddress) the addresses; one decision either way. */
  const admit = async (req: http.IncomingMessage, host: string, port: number, kind: 'connect' | 'http', routed = false): Promise<Admission> => {
    const refuse = (reason: string, address?: string, note?: string): Admission => {
      report({ host, port, allowed: false, reason, kind, ...(note ? { note } : {}), ...(address ? { address } : {}) });
      return { ok: false, reason, ...(note ? { note } : {}) };
    };
    const refused = routed ? null : refusedByList(host, port, req);
    if (refused) return refuse(refused.reason, undefined, refused.note);
    if (routed && options.route!.isUncounted) {
      report({ host, port, allowed: true, kind });
      return { ok: true, addresses: null, release: () => {} };
    }
    const at = now();
    while (recent.length && recent[0]! <= at - 1000) recent.shift();
    if ((limits.maxOpen !== undefined && totals.open >= limits.maxOpen)
      || (limits.maxNewPerSecond !== undefined && recent.length >= limits.maxNewPerSecond)) {
      return refuse('limit');
    }
    recent.push(at);
    totals.open += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      totals.open -= 1;
    };
    if (!checking || routed) {
      report({ host, port, allowed: true, kind });
      return { ok: true, addresses: null, release };
    }
    let found: Array<{ address: string; family: number }>;
    try {
      let timer: ReturnType<typeof setTimeout> | undefined;
      found = await Promise.race([
        lookup(host),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('lookup timed out')), LOOKUP_TIMEOUT_MS); }),
      ]).finally(() => clearTimeout(timer));
    } catch {
      found = [];
    }
    const addresses = [...new Set(found.map(entry => entry.address))];
    const goesUpstream = upstreamFor(host) !== null && !(addresses.length && addresses.every(address => checkedUpstream!.isNear(address)));
    if (!addresses.length && !goesUpstream) {
      release();
      return refuse('unresolved');
    }
    for (const address of addresses) {
      let reason: string | null;
      try {
        reason = options.checkAddress!(address, host, port);
      } catch {
        reason = 'check_failed';
      }
      if (reason) {
        release();
        return refuse(reason, address);
      }
    }
    report({ host, port, allowed: true, kind, ...(goesUpstream ? {} : { address: addresses[0]! }) });
    return { ok: true, addresses: goesUpstream ? null : addresses, release };
  };

  /** RUN-17: whether the route takes host:port (a throw: it does not). */
  const routed = (host: string, port: number): boolean => {
    if (!options.route) return false;
    try {
      return options.route.matches(host, port) === true;
    } catch {
      return false;
    }
  };
  const openRoute = async (target: EgressPortRouteTarget): Promise<Opened> => {
    try {
      return await options.route!.open(target);
    } catch {
      return ROUTE_FAILED;
    }
  };

  const upstreamFor = (host: string) => (upstream && !bypassesUpstream(host, noProxy) ? upstream : null);
  const httpUpstreamFor = (host: string) => (httpUpstream && !bypassesUpstream(host, noProxy) ? httpUpstream : null);

  /** A plain HTTP request that goes out over the network. `note`: what is said when it may not. */
  const serveHttp = (req: http.IncomingMessage, res: http.ServerResponse, target: URL, host: string, port: number, note: string | null) => {
    void admit(req, host, port, 'http').then(async (admission) => {
      if (!admission.ok) {
        const words = admission.note ?? note;
        res.writeHead(refusalStatus(admission.reason).code, {
          'Content-Type': 'text/plain; charset=utf-8', [BLOCKED_HEADER]: 'blocked', [REASON_HEADER]: admission.reason, ...noteHeader(words),
        }).end(refusalBody(host, admission.reason, words));
        return;
      }
      // One kind of address: the first, as it is. Both kinds: a request cannot fall back to the other on its way, as a tunnel does
      const checked = admission.addresses;
      const address = checked && new Set(checked.map(net.isIP)).size > 1 ? await firstThatAnswers(checked, port) : checked?.[0];
      if (res.destroyed) {
        admission.release();
        return;
      }
      const started = now();
      let bytesUp = 0;
      let bytesDown = 0;
      let idle = false;
      let closed = false;
      const idleness = idleTimer(limits.idleTimeoutMs, () => {
        idle = true;
        forward.destroy(new Error('idle'));
        res.destroy();
        finish();
      });
      const finish = () => {
        if (closed) return;
        closed = true;
        tunnels.delete(finish);
        idleness.stop();
        admission.release();
        try {
          options.onClosed?.({ host, port, kind: 'http', bytesUp, bytesDown, ms: now() - started, idle });
        } catch {
          // ignore
        }
      };
      const via = admission.addresses ? null : httpUpstreamFor(host);
      const headers = { ...req.headers };
      delete headers['proxy-connection'];
      delete headers['proxy-authorization'];
      // With checkAddress: the Host header names the host that was checked, so a request cannot reach another
      // site served from the same address (a CDN) by naming it in Host
      if (checking) headers.host = target.host;
      if (via?.auth) headers['proxy-authorization'] = via.auth;
      const forward = http.request({
        // With checkAddress: the address that was checked (the Host header is the checked host, above)
        host: address ?? (via ? via.host : host),
        port: via ? via.port : port,
        method: req.method,
        path: via ? target.href : `${target.pathname}${target.search}`,
        headers,
      }, (upstreamRes) => {
        if (via && upstreamRes.headers[BLOCKED_HEADER.toLowerCase()] === 'blocked') {
          const reason = upstreamRes.headers[REASON_HEADER.toLowerCase()];
          reportUpstream({ host, port, kind: 'http', status: upstreamRes.statusCode ?? null, reason: typeof reason === 'string' && reason ? reason : null });
          if (note && reason !== 'limit') {
            upstreamRes.resume();
            res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', [BLOCKED_HEADER]: 'blocked', [REASON_HEADER]: String(reason ?? 'not_allowed'), ...noteHeader(note) });
            res.end(refusalBody(host, 'not_allowed', note));
            finish();
            return;
          }
        }
        // Only this proxy speaks to the person who runs the command
        delete upstreamRes.headers[NOTE_HEADER.toLowerCase()];
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.on('data', (chunk: Buffer) => {
          idleness.touch();
          bytesDown += chunk.length;
          totals.bytesDown += chunk.length;
        });
        upstreamRes.pipe(res);
        upstreamRes.on('end', finish);
        // A connection that breaks in the middle of an answer has no 'end': the client has to see the break, or it waits
        // for the rest until the idle limit (a chat whose model server went away stayed "working" for minutes)
        upstreamRes.on('error', () => res.destroy());
        upstreamRes.on('close', () => {
          if (!upstreamRes.complete) res.destroy();
        });
      });
      forward.on('error', (error) => {
        // A reset in the middle of an answer comes here: the client sees the break too, and nothing of the
        // proxy's own is written into the answer
        if (res.headersSent) {
          res.destroy();
          finish();
          return;
        }
        // Ended below because the client left: the upstream refused nothing, and nobody waits for a 502
        if (clientLeft) {
          finish();
          return;
        }
        if (via) reportUpstream({ host, port, kind: 'http', status: null, reason: null });
        res.writeHead(502, { 'Content-Type': 'text/plain' });
        res.end(`Upstream error: ${error.message}\n`);
        finish();
      });
      let clientLeft = false;
      res.on('close', () => {
        // The client went away before the answer was whole (Stop in a chat): the server need not go on with it
        if (!res.writableFinished) {
          clientLeft = true;
          forward.destroy();
        }
        finish();
      });
      req.on('data', (chunk: Buffer) => {
        idleness.touch();
        bytesUp += chunk.length;
        totals.bytesUp += chunk.length;
      });
      req.pipe(forward);
    });
  };

  /** RUN-17: a plain HTTP request the route takes, relayed over its stream. */
  const serveRoutedHttp = async (req: http.IncomingMessage, res: http.ServerResponse, target: URL, host: string, port: number) => {
    const admission = await admit(req, host, port, 'http', true);
    if (!admission.ok) {
      res.writeHead(refusalStatus(admission.reason).code, {
        'Content-Type': 'text/plain', [BLOCKED_HEADER]: 'blocked', [REASON_HEADER]: admission.reason,
      }).end(refusalBody(host, admission.reason));
      return;
    }
    const opened = await openRoute({ host, port, kind: 'http', req });
    if (isOther(opened)) {
      admission.release();
      if (!res.destroyed) serveHttp(req, res, target, host, port, opened.note);
      return;
    }
    if (isRouteAnswer(opened)) {
      admission.release();
      report({ host, port, allowed: false, reason: opened.reason, kind: 'http' });
      if (res.destroyed) return;
      res.writeHead(opened.status, { 'Content-Type': opened.contentType, 'Cache-Control': 'no-store', ...answerNote(opened), 'Content-Length': Buffer.byteLength(opened.body) });
      res.end(opened.body);
      return;
    }
    const started = now();
    sockets.add(opened);
    opened.once('close', () => sockets.delete(opened));
    let idle = false;
    const idleness = idleTimer(limits.idleTimeoutMs, () => {
      idle = true;
      opened.destroy();
      res.destroy();
    });
    const relayed = await relayHttpOverStream(req, res, opened, {
      path: `${target.pathname}${target.search}`,
      onActivity: () => idleness.touch(),
      mapHead: (_status, { [NOTE_HEADER.toLowerCase()]: _note, ...headers }) => headers,
      failedText: 'The server closed the connection without answering.',
    });
    idleness.stop();
    admission.release();
    totals.bytesUp += relayed.bytesUp;
    totals.bytesDown += relayed.bytesDown;
    try {
      options.onClosed?.({ host, port, kind: 'http', bytesUp: relayed.bytesUp, bytesDown: relayed.bytesDown, ms: now() - started, idle });
    } catch {
      // ignore
    }
  };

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
    if (!authorized(req)) {
      report({ host, port, allowed: false, reason: 'unauthorized', kind: 'http' });
      res.writeHead(407, {
        'Content-Type': 'text/plain', 'Proxy-Authenticate': 'Basic realm="nexgile"', [BLOCKED_HEADER]: 'blocked', [REASON_HEADER]: 'unauthorized',
      }).end(UNAUTHORIZED_BODY);
      return;
    }
    if (routed(host, port)) {
      void serveRoutedHttp(req, res, target, host, port);
      return;
    }
    serveHttp(req, res, target, host, port, null);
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
    if (!authorized(req)) {
      report({ host: target.host, port: target.port, allowed: false, reason: 'unauthorized', kind: 'connect' });
      clientSocket.end(`HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="nexgile"\r\n${BLOCKED_HEADER}: blocked\r\n${REASON_HEADER}: unauthorized\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(UNAUTHORIZED_BODY)}\r\nConnection: close\r\n\r\n${UNAUTHORIZED_BODY}`);
      return;
    }
    const connect = async (isRouted: boolean, note: string | null): Promise<void> => {
      const admission = await admit(req, target.host, target.port, 'connect', isRouted);
      if (!admission.ok) {
        const status = refusalStatus(admission.reason);
        const words = admission.note ?? note;
        const body = refusalBody(target.host, admission.reason, words);
        clientSocket.end(`HTTP/1.1 ${status.code} ${status.text}\r\n${BLOCKED_HEADER}: blocked\r\n${REASON_HEADER}: ${admission.reason}\r\n${headerLines(noteHeader(words))}Content-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
        return;
      }
      if (clientSocket.destroyed) {
        admission.release();
        return;
      }
      const started = now();
      if (isRouted) {
        // RUN-17: the route's stream stands for the connection out
        const opened = await openRoute({ host: target.host, port: target.port, kind: 'connect', req });
        if (isOther(opened)) {
          admission.release();
          return connect(false, opened.note);
        }
        if (isRouteAnswer(opened)) {
          admission.release();
          report({ host: target.host, port: target.port, allowed: false, reason: opened.reason, kind: 'connect' });
          clientSocket.end(`HTTP/1.1 ${opened.status} ${statusText(opened.status)}\r\n${headerLines(answerNote(opened))}Content-Type: ${opened.contentType}\r\nCache-Control: no-store\r\nContent-Length: ${Buffer.byteLength(opened.body)}\r\nConnection: close\r\n\r\n${opened.body}`);
          return;
        }
        tunnel(opened, admission, target, started);
        return;
      }
      const opening = admission.addresses
        ? connectFirst(admission.addresses, target.port)
        : openTunnel(target.host, target.port, upstreamFor(target.host));
      opening.then((remote) => tunnel(remote, admission, target, started)).catch((error: Error) => {
        admission.release();
        if (error instanceof UpstreamRefusedError) reportUpstream({ host: target.host, port: target.port, kind: 'connect', status: error.status, reason: error.reason });
        clientSocket.end(upstreamConnectFailure(error, note));
      });
    };
    void connect(routed(target.host, target.port), null);

    /** Pipes the client and `remote` both ways until either ends or the tunnel is idle. */
    function tunnel(remote: Duplex, admission: Extract<Admission, { ok: true }>, target: { host: string; port: number }, started: number) {
      let bytesUp = 0;
      let bytesDown = 0;
      let idle = false;
      let closed = false;
      const idleness = idleTimer(limits.idleTimeoutMs, () => {
        idle = true;
        finish();
      });
      const finish = () => {
        if (closed) return;
        closed = true;
        idleness.stop();
        admission.release();
        remote.destroy();
        clientSocket.destroy();
        try {
          options.onClosed?.({ host: target.host, port: target.port, kind: 'connect', bytesUp, bytesDown, ms: now() - started, idle });
        } catch {
          // ignore
        }
      };
      sockets.add(remote);
      tunnels.set(finish, { host: target.host, port: target.port });
      remote.on('close', () => { sockets.delete(remote); finish(); });
      remote.on('error', () => finish());
      clientSocket.on('close', finish);
      if (clientSocket.destroyed) {
        finish();
        return;
      }
      clientSocket.on('data', (chunk: Buffer) => {
        idleness.touch();
        bytesUp += chunk.length;
        totals.bytesUp += chunk.length;
      });
      remote.on('data', (chunk: Buffer) => {
        idleness.touch();
        bytesDown += chunk.length;
        totals.bytesDown += chunk.length;
      });
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) {
        bytesUp += head.length;
        totals.bytesUp += head.length;
        remote.write(head);
      }
      remote.pipe(clientSocket);
      clientSocket.pipe(remote);
    }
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
    stats: () => ({ ...totals }),
    closeTunnels: (isAllowed) => {
      const over = [...tunnels].filter(([, { host, port }]) => !isAllowed(host, port));
      for (const [finish] of over) finish();
      return over.length;
    },
    close: () => new Promise<void>((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
      if ('socketPath' in listen) {
        try { unlinkSync(listen.socketPath); } catch { /* gone */ }
      }
    }),
  };
}
