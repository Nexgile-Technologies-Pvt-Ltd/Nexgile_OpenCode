/**
 * MCH-12 (#2337): the systems of the company's network (package servers, APIs, databases) in the sandboxes of a cloud
 * workspace's commands.
 *
 * The cloud runner asks the platform what is there for its workspace and keeps one folder for every sandbox of its
 * process tree (`NEXGILE_SANDBOX_SYSTEMS`; its writer is `apps/cloud-runner/src/inner-systems/`):
 *
 * - `list.json`: the names and ports, open or not. It is there only while there are any, and without it every sandbox
 *   is as it was. A session's egress proxy asks the runner about each connection to one of them.
 * - `door.sock`: where it asks. The runner answers `CONNECT host:port` with the connection to the system, or with why
 *   there is none. Commands do not see this socket: they reach a system through their session's proxy alone.
 * - `shared/`: what commands see, read-only. The certificates of the relays that a program has to trust, the names of
 *   the databases (`hosts`), and what the network bridge needs (`bridge.json`, see `bridge-script.ts`).
 * - `bin/bwrap`: puts the same into the sandbox that the Claude CLI makes itself (`claude-sdk.ts`).
 */
import { existsSync, readFileSync, realpathSync, statSync } from 'fs';
import net from 'net';
import { join } from 'path';
import type { Duplex } from 'stream';
import { NOTE_HEADER, noteOf, REASON_HEADER, type EgressPortRoute, type EgressPortRouteAnswer, type EgressPortRouteOther } from './egress-proxy.ts';

/** The folder, set by the cloud runner for its process tree. */
export const SANDBOX_SYSTEMS_ENV = 'NEXGILE_SANDBOX_SYSTEMS';
/** Tells the sandbox's bridge where its file is; set inside a sandbox only. */
export const SANDBOX_SYSTEMS_BRIDGE_ENV = 'NEXGILE_SANDBOX_SYSTEMS_BRIDGE';
/** Whose command asks: the session's id. The runner knows for whom it works. */
export const SYSTEMS_SESSION_HEADER = 'X-Nexgile-Session';
/** `REASON_HEADER` of an answer of the door: the name is not open for this workspace, or nobody offers it any more. */
export const SYSTEM_CLOSED = 'system_closed';
export const SYSTEM_UNKNOWN = 'system_unknown';

/** Where the files are in the folder. */
export function systemsFiles(folder: string) {
  const shared = join(folder, 'shared');
  return {
    list: join(folder, 'list.json'),
    door: join(folder, 'door.sock'),
    bin: join(folder, 'bin'),
    bwrap: join(folder, 'bin', 'bwrap'),
    shared,
    /** Every authority that programs trust anyway, and those of the relays. */
    bundle: join(shared, 'ca-bundle.crt'),
    /** Those of the relays alone. */
    authorities: join(shared, 'relays.pem'),
    /** All of them for Java. */
    java: join(shared, 'authorities.jks'),
    hosts: join(shared, 'hosts'),
    bridge: join(shared, 'bridge.json'),
    bridgeScript: join(shared, 'bridge.cjs'),
  } as const;
}

/** What `list.json` holds. */
export interface SystemsList {
  systems: { hosts: string[]; port: number }[];
}

/** What `shared/bridge.json` holds. */
export interface SystemsBridge {
  /** Databases and other systems that programs do not reach through a proxy: for each an address of the sandbox's own. */
  listeners: { address: string; port: number; host: string; kind: string }[];
  /** Variables that a command gets unless it has them. */
  env: Record<string, string>;
  /** What the runner's own process has for some of them. A command with the same value has it only from there, and gets ours, whose file holds that one too. */
  inherited: Record<string, string>;
  /** Added in front of the command's own `JAVA_TOOL_OPTIONS`, unless it names a trust store. */
  java: string;
}

/** Files of the folder that stand in place of the image's in a sandbox. */
export const SYSTEMS_OVERLAYS = { bundle: '/etc/ssl/certs/ca-certificates.crt', hosts: '/etc/hosts' } as const;

/** `host` as the list writes it: small letters, no dot at the end, IPv6 in its one short form. */
export function systemName(host: string): string {
  const name = host.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!name.includes(':')) return name;
  try {
    return new URL(`http://[${name}]`).hostname.slice(1, -1);
  } catch {
    return name;
  }
}

const NOT_READY = 'The way into the company\'s network is not ready. Try again in a moment.';
const failed = (note: string, status = 502, reason = 'system_failed'): EgressPortRouteAnswer => ({ status, reason, note, contentType: 'text/plain; charset=utf-8', body: `${note}\n` });
/** The runner answers sooner: the platform has a limit of its own for the relay. */
const DOOR_MS = 60_000;
const MAX_HEAD = 16 * 1024;

export class SandboxSystems {
  private read: { key: string; systems: Map<string, Set<number>> } | null = null;

  /** `hasFiles` false: the way alone, and nothing of the folder in the sandbox (`forSandbox`). */
  constructor(private readonly folder: string, private readonly session: string, private readonly hasFiles = true) {}

  static fromEnv(session: string, env: NodeJS.ProcessEnv = process.env, hasFiles = true): SandboxSystems | null {
    const folder = env[SANDBOX_SYSTEMS_ENV]?.trim();
    return folder ? new SandboxSystems(folder, session, hasFiles) : null;
  }

  /** The names and their ports; empty when there are none. Another list is another file, so a look at it is enough. */
  private systems(): ReadonlyMap<string, ReadonlySet<number>> {
    const file = systemsFiles(this.folder).list;
    try {
      const at = statSync(file, { bigint: true });
      const key = `${at.ino}:${at.mtimeNs}:${at.size}`;
      if (this.read?.key !== key) {
        const systems = new Map<string, Set<number>>();
        for (const { hosts, port } of (JSON.parse(readFileSync(file, 'utf8')) as SystemsList).systems) {
          for (const host of hosts) systems.set(systemName(host), (systems.get(systemName(host)) ?? new Set()).add(port));
        }
        this.read = { key, systems };
      }
    } catch {
      this.read = null;
    }
    return this.read?.systems ?? new Map();
  }

  /** What a sandbox gets while there are systems; null while there are none. */
  forSandbox(): { shared: string; bridge: string; overlays: { source: string; target: string }[] } | null {
    if (!this.hasFiles || this.systems().size === 0) return null;
    const files = systemsFiles(this.folder);
    if (!existsSync(files.bridge)) return null;
    return {
      shared: files.shared,
      bridge: files.bridge,
      overlays: [{ source: files.bundle, target: SYSTEMS_OVERLAYS.bundle }, { source: files.hosts, target: SYSTEMS_OVERLAYS.hosts }].flatMap(({ source, target }) => {
        try {
          // a link's own target: bubblewrap mounts on the file itself
          return statSync(source).isFile() ? [{ source, target: realpathSync(target) }] : [];
        } catch {
          return [];
        }
      }),
    };
  }

  /** For the session's egress proxy. */
  readonly route: EgressPortRoute = {
    matches: (host) => this.systems().has(systemName(host)),
    open: async ({ host, port }) => {
      const ports = this.systems().get(systemName(host));
      // The name is a system's, on another port
      if (!ports?.has(port)) return { ordinary: true, note: ports ? `${host} is offered on port ${[...ports].sort((a, b) => a - b).join(' and ')} of the company's network, not on port ${port}.` : null };
      return this.ask(systemName(host), port);
    },
  };

  /** One connection through the runner's door. */
  private ask(host: string, port: number): Promise<Duplex | EgressPortRouteAnswer | EgressPortRouteOther> {
    return new Promise((resolve) => {
      const socket = net.connect(systemsFiles(this.folder).door);
      let head = Buffer.alloc(0);
      let isDone = false;
      const finish = (answer: Duplex | EgressPortRouteAnswer | EgressPortRouteOther) => {
        if (isDone) return;
        isDone = true;
        clearTimeout(timer);
        socket.off('data', onData);
        if (answer !== socket) socket.destroy();
        resolve(answer);
      };
      const timer = setTimeout(() => finish(failed(`${host} did not answer.`, 504)), DOOR_MS);
      const onData = (chunk: Buffer) => {
        head = Buffer.concat([head, chunk]);
        const end = head.indexOf('\r\n\r\n');
        if (end === -1) return head.length > MAX_HEAD ? finish(failed(NOT_READY)) : undefined;
        const [first = '', ...lines] = head.subarray(0, end).toString('latin1').split('\r\n');
        const status = Number(first.split(' ')[1]);
        const header = (name: string) => lines.find((line) => line.toLowerCase().startsWith(`${name.toLowerCase()}:`))?.slice(name.length + 1).trim();
        if (status === 200) {
          const rest = head.subarray(end + 4);
          if (rest.length === 0) return finish(socket);
          // A system that speaks first (a mail server): nothing is lost until whoever gets the stream listens to it
          socket.pause();
          socket.off('data', onData);
          socket.unshift(rest);
          finish(socket);
          setImmediate(() => socket.resume());
          return;
        }
        const reason = header(REASON_HEADER) ?? 'system_failed';
        const note = noteOf(header(NOTE_HEADER));
        if (reason === SYSTEM_CLOSED || reason === SYSTEM_UNKNOWN) return finish({ ordinary: true, note });
        return finish(failed(note ?? NOT_READY, status || 502, /^[a-z_]{1,40}$/.test(reason) ? reason : undefined));
      };
      socket.on('data', onData);
      socket.on('error', () => finish(failed(NOT_READY)));
      socket.on('close', () => finish(failed(NOT_READY)));
      socket.once('connect', () => {
        const authority = host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
        socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${SYSTEMS_SESSION_HEADER}: ${this.session.replace(/[^\w:-]/g, '')}\r\n\r\n`);
      });
    });
  }
}
