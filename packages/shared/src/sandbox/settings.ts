/**
 * Sandbox settings for agent commands (issue #11).
 *
 * Stored under `sandbox` in config.json. Every process that starts agent
 * commands (the main process for stdio MCP servers, the Pi subprocess for its
 * bash tool) reads them with `readSandboxSettings()` before each command, so a
 * change in Settings applies to the next command without restarting sessions.
 *
 * The network policy here is separate from the app-level HTTP proxy
 * (Settings > Network). When that proxy is set, allowed sandbox traffic is sent
 * through it.
 *
 * Forced mode (RUN-16): the cloud runner's image sets `NEXGILE_SANDBOX_REQUIRED=1`
 * (`infra/Dockerfile.runner`). Every reader then sees the sandbox on, required and
 * applied to local MCP servers, whatever config.json says, and a network never
 * wider than `limited` with the workspace's allow-list
 * (`NEXGILE_EGRESS_ALLOWED_DOMAINS`, which PLT-07 sets from RUN-09's list). A
 * change to those fields is refused (`SandboxSettingsLockedError`). The desktop
 * never sets the variable, so there the settings are the person's own.
 */

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { CONFIG_DIR } from '../config/paths.ts';
import { ownSystem } from './own-system.ts';

/** What sandboxed commands may reach on the network. */
export type SandboxNetworkMode = 'blocked' | 'limited' | 'open';

export interface SandboxSettings {
  /** Run agent shell commands in an isolated environment instead of on the host. */
  enabled: boolean;
  /** blocked: no network. limited: only `allowedDomains`. open: anything. */
  network: SandboxNetworkMode;
  /** Hosts sandboxed commands may reach in `limited` mode. `*.example.com` matches subdomains. */
  allowedDomains: string[];
  /** Also run local (stdio) MCP servers in the sandbox. */
  mcpServers: boolean;
  /** Refuse to run commands when no sandbox is available, instead of running them on the host. */
  requireSandbox: boolean;
}

/** Package registries and code hosts most builds need. Used when the user has not set a list. */
export const DEFAULT_ALLOWED_DOMAINS: readonly string[] = [
  'registry.npmjs.org',
  'registry.yarnpkg.com',
  'pypi.org',
  'files.pythonhosted.org',
  'crates.io',
  'static.crates.io',
  'index.crates.io',
  'proxy.golang.org',
  'sum.golang.org',
  'github.com',
  '*.githubusercontent.com',
];

/**
 * Off until the user turns it on: with it on, commands cannot change anything
 * outside the session's working directory, even when the user approves them.
 */
export const DEFAULT_SANDBOX_SETTINGS: SandboxSettings = {
  enabled: false,
  network: 'open',
  allowedDomains: [...DEFAULT_ALLOWED_DOMAINS],
  mcpServers: false,
  requireSandbox: false,
};

const HOST_LABEL = /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/;

/**
 * Turn what the user typed into a host pattern: lower case, no scheme, path or
 * port. Accepts `example.com`, `*.example.com`, IPv4 and bracket-free IPv6.
 * Returns null for anything else.
 */
export function normalizeDomainPattern(input: string): string | null {
  let value = input.trim().toLowerCase();
  if (!value) return null;
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  value = value.split(/[/?#]/, 1)[0] ?? '';
  if (value.includes('@')) return null;
  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    return end > 1 && /^[0-9a-f:.]+$/.test(value.slice(1, end)) ? value.slice(1, end) : null;
  }
  if ((value.match(/:/g) ?? []).length > 1) {
    return /^[0-9a-f:.]+$/.test(value) ? value : null;
  }
  value = value.replace(/:\d+$/, '').replace(/\.$/, '');
  const wildcard = value.startsWith('*.');
  const host = wildcard ? value.slice(2) : value;
  if (!host || host.length > 253) return null;
  const labels = host.split('.');
  if (!labels.every(label => HOST_LABEL.test(label))) return null;
  if (wildcard && labels.length < 2) return null;
  return wildcard ? `*.${host}` : host;
}

/** True when `host` matches one of the patterns (exact host, or `*.domain` for the domain and its subdomains). */
export function isHostAllowed(host: string, patterns: readonly string[]): boolean {
  const target = host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!target) return false;
  for (const pattern of patterns) {
    if (pattern.startsWith('*.')) {
      const base = pattern.slice(2);
      if (target === base || target.endsWith(`.${base}`)) return true;
    } else if (target === pattern) {
      return true;
    }
  }
  return false;
}

/** Fill in defaults and drop invalid values (the person's settings as stored, before any forced mode). */
export function normalizeSandboxSettings(raw: unknown): SandboxSettings {
  const input = raw && typeof raw === 'object' ? raw as Partial<Record<keyof SandboxSettings, unknown>> : {};
  const network: SandboxNetworkMode = input.network === 'blocked' || input.network === 'limited' || input.network === 'open'
    ? input.network
    : DEFAULT_SANDBOX_SETTINGS.network;
  const allowedDomains = Array.isArray(input.allowedDomains)
    ? [...new Set(input.allowedDomains.filter((d): d is string => typeof d === 'string').map(normalizeDomainPattern).filter((d): d is string => !!d))]
    : [...DEFAULT_SANDBOX_SETTINGS.allowedDomains];
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : DEFAULT_SANDBOX_SETTINGS.enabled,
    network,
    allowedDomains,
    mcpServers: typeof input.mcpServers === 'boolean' ? input.mcpServers : DEFAULT_SANDBOX_SETTINGS.mcpServers,
    requireSandbox: typeof input.requireSandbox === 'boolean' ? input.requireSandbox : DEFAULT_SANDBOX_SETTINGS.requireSandbox,
  };
}

/**
 * Read the sandbox settings straight from config.json, with no other side
 * effects (safe to call from the Pi subprocess before every command).
 */
export function readSandboxSettings(configFile: string = join(CONFIG_DIR, 'config.json'), env: NodeJS.ProcessEnv = process.env): SandboxSettings {
  let stored: unknown;
  try {
    if (existsSync(configFile)) stored = (JSON.parse(readFileSync(configFile, 'utf8')) as { sandbox?: unknown } | null)?.sandbox;
  } catch {
    stored = undefined;
  }
  return resolveSandboxSettings(stored, env);
}

// ============================================================================
// Forced mode (RUN-16): the cloud runner
// ============================================================================

/** Set to `1` by the cloud runner's image: the sandbox cannot be turned off. */
export const SANDBOX_REQUIRED_ENV = 'NEXGILE_SANDBOX_REQUIRED';

/**
 * Names the file every bash of a sandboxed command reads first (its `BASH_ENV`; the `CLAUDE_ENV_FILE` of the Claude
 * CLI's Bash tool). The cloud runner sets it, and no process outside a sandbox gets it as its own.
 */
export const SANDBOX_BASH_ENV_ENV = 'NEXGILE_SANDBOX_BASH_ENV';

/**
 * The folder of the X server's socket of the workspace's screen (MCH-7), set by the cloud runner in an image that has
 * one. A sandboxed command gets it read-only, and the variables below while the socket is in it: with the switch off a
 * program must not look for a screen (Java draws its pictures without one only when `DISPLAY` is not set).
 */
export const SANDBOX_SCREEN_ENV = 'NEXGILE_SANDBOX_SCREEN';

/** What a command needs to open its windows on that screen (`infra/runner/etc/commands.sh` sets the same). */
export function screenCommandEnv(home: string | undefined): Record<string, string> {
  return {
    DISPLAY: ':0',
    // Electron and Chromium cannot make their own sandbox inside this one
    ELECTRON_DISABLE_SANDBOX: '1',
    // GTK looks for a service of the desktop that is not here, and says so in every program's output
    NO_AT_BRIDGE: '1',
    // The Python of uv brings an X library that looks for the languages elsewhere, and drops every letter with an accent
    XLOCALEDIR: '/usr/share/X11/locale',
    // A program with windows keeps its settings, and Electron and LibreOffice end without a place for them. The home
    // folder's own `.config` is not a command's to write
    ...(home ? { XDG_CONFIG_HOME: `${home}/.local/config` } : {}),
  };
}

/**
 * The folder of Docker in the workspace (MCH-5), set by the cloud runner in an image that has it. A sandboxed command gets
 * it read-only: the engine's socket and the `docker` program are in it while the workspace has Docker, and `ports/` holds a
 * file for each open port of a container, on which the sandbox's bridge listens.
 */
export const SANDBOX_DOCKER_ENV = 'NEXGILE_SANDBOX_DOCKER';
/** In that folder. */
export const DOCKER_SOCKET_NAME = 'docker.sock';
export const DOCKER_PORTS_FOLDER = 'ports';
/** In the folder of the ports: `PORT <n>\n`, then the bytes of a connection to that port. */
export const DOCKER_PORTS_SOCKET = 'ports.sock';
/** Tells the bridge where the open ports of the workspace's containers are (MCH-5); set inside the sandbox only. */
export const SANDBOX_DOCKER_PORTS_ENV = 'NEXGILE_SANDBOX_DOCKER_PORTS';

/** What a command needs beside the socket at its usual place (`infra/runner/etc/commands.sh` sets the same). */
export function dockerCommandEnv(home: string | undefined): Record<string, string> {
  return {
    // A sign-in to a registry: `~/.docker` is hidden from commands, and what they write there is gone with the next
    ...(home ? { DOCKER_CONFIG: `${home}/.local/config/docker` } : {}),
    // The helper of Testcontainers that removes what a test left behind: where the socket is for a container, and that it
    // needs no rights of the machine's own (in the names of the libraries for Java, .NET, Go, Python and Node.js). The ports
    // of containers are on localhost; the libraries look elsewhere where a runner is a container itself (`/.dockerenv`)
    TESTCONTAINERS_HOST_OVERRIDE: 'localhost',
    TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE: '/var/run/docker.sock',
    TESTCONTAINERS_RYUK_CONTAINER_PRIVILEGED: 'false',
    TESTCONTAINERS_RYUK_PRIVILEGED: 'false',
  };
}

/**
 * The folder of the workspace's phones (MCH-8), set by the cloud runner. A sandboxed command gets it read-only: in `ports/` it holds a file for each port of
 * the phones (that of the Android Debug Bridge, and those that a test forwards), with the same socket as Docker's.
 */
export const SANDBOX_PHONES_ENV = 'NEXGILE_SANDBOX_PHONES';
/** Tells the bridge where these ports are; set inside the sandbox only. */
export const SANDBOX_PHONE_PORTS_ENV = 'NEXGILE_SANDBOX_PHONE_PORTS';

/** Where the commands have the Android tools, below the home folder: they add to it what a build needs. */
export const ANDROID_TOOLS_FOLDER = '.android/sdk';

/** What Android's build tools look for, once the licence is accepted (`infra/runner/etc/commands.sh` sets the same). */
export function phoneCommandEnv(home: string | undefined): Record<string, string> {
  return home ? { ANDROID_HOME: `${home}/${ANDROID_TOOLS_FOLDER}` } : {};
}

/**
 * The folder of the databases beside the workspace (MCH-6), set by the cloud runner. A sandboxed command gets it read-only, and the bridge inside
 * reads from it on which ports the databases answer and which variables programs look for. The bridge takes both variables out of the command's environment.
 */
export const SANDBOX_SERVICES_ENV = 'NEXGILE_SANDBOX_SERVICES';
/** The database that the command works with: each thread has its own (`sideDatabaseName`). */
export const SANDBOX_DATABASE_ENV = 'NEXGILE_SANDBOX_DATABASE';
/** The folder that the commands of a chat have as `/tmp`, for the `bwrap` of the cloud runner that the Claude program finds. */
export const SANDBOX_TEMP_ENV = 'NEXGILE_SANDBOX_TMP';
/** In that folder: a file for each open port, and the socket that says where its server is. */
export const SERVICES_PORTS_FOLDER = 'ports';
/** `PORT <n> <database>\n`; the answer is `AT <path of the server's socket>\n`, or `NO <kind> <why, in one line>\n`. The line stays open as long as the connection is used. */
export const SERVICES_PORTS_SOCKET = 'ports.sock';
/** In that folder: `{ "<name>": "<value>" }`, with `{database}` where the database is named. A command keeps a variable that it has already. */
export const SERVICES_VARIABLES_FILE = 'variables.json';

/** Comma-separated hosts the workspace may reach (RUN-09's allow-list, set by PLT-07). */
export const EGRESS_ALLOWED_DOMAINS_ENV = 'NEXGILE_EGRESS_ALLOWED_DOMAINS';
/** The fields forced mode fixes; a change to any of them is refused. */
export const LOCKED_SANDBOX_FIELDS = ['enabled', 'requireSandbox', 'mcpServers'] as const;

/** True in the cloud runner, where every agent command must run in the sandbox. */
export function isSandboxForced(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[SANDBOX_REQUIRED_ENV] === '1';
}

/** True where the machine is a workspace's own container: nobody's computer, and no Windows or Mac of a company either (MCH-11). */
export const isOwnContainer = (env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): boolean => isSandboxForced(env) && ownSystem(env, platform) === null;

/** The values forced mode fixes, or null when nothing is forced (the desktop). */
export function forcedSandboxSettings(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): Pick<SandboxSettings, typeof LOCKED_SANDBOX_FIELDS[number]> | null {
  if (!isSandboxForced(env)) return null;
  // Windows has none for its own programs (MCH-11): there the agent's account and the system's firewall hold them, and only trusted people get such a machine
  const has = ownSystem(env, platform) !== 'windows';
  return { enabled: has, requireSandbox: has, mcpServers: has };
}

/** `NEXGILE_EGRESS_ALLOWED_DOMAINS` as host patterns, or null when it is not set. */
export function egressAllowListFromEnv(env: NodeJS.ProcessEnv = process.env): string[] | null {
  const raw = env[EGRESS_ALLOWED_DOMAINS_ENV];
  if (raw === undefined) return null;
  return [...new Set(raw.split(',').map(normalizeDomainPattern).filter((d): d is string => !!d))];
}

/** One entry of `NEXGILE_EGRESS_ALLOWED_DOMAINS`: its host pattern and the port it names (null: none). */
export interface EgressLimitEntry {
  pattern: string;
  port: number | null;
}

/**
 * `NEXGILE_EGRESS_ALLOWED_DOMAINS` with the port each entry names (`host.docker.internal:4110` → port 4110), or null
 * when it is not set. RUN-09's gateway reads the same entries with their ports; `egressAllowListFromEnv` drops them.
 */
export function egressLimitEntriesFromEnv(env: NodeJS.ProcessEnv = process.env): EgressLimitEntry[] | null {
  const raw = env[EGRESS_ALLOWED_DOMAINS_ENV];
  if (raw === undefined) return null;
  const entries: EgressLimitEntry[] = [];
  for (const text of raw.split(',')) {
    const pattern = normalizeDomainPattern(text);
    if (!pattern) continue;
    const authority = text.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#]/, 1)[0] ?? '';
    const named = /^(?:\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(authority);
    const port = named ? Number(named[1]) : null;
    if (port !== null && (port < 1 || port > 65535)) continue;
    if (!entries.some(e => e.pattern === pattern && e.port === port)) entries.push({ pattern, port });
  }
  return entries;
}

/**
 * Whether forced mode lets `host:port` through the session's own proxy, by the ports of
 * `NEXGILE_EGRESS_ALLOWED_DOMAINS` (RUN-16, #474): a host that list names only with ports (`host.docker.internal:4110`)
 * may be reached on those ports alone. A host it also names without a port, a host it does not name (the host check
 * decides that), the desktop and a runner without the list are not limited here.
 */
export function egressPortAllowed(host: string, port: number, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!isSandboxForced(env)) return true;
  const entries = egressLimitEntriesFromEnv(env);
  if (!entries) return true;
  const matching = entries.filter(entry => isHostAllowed(host, [entry.pattern]));
  if (matching.length === 0 || matching.some(entry => entry.port === null)) return true;
  return matching.some(entry => entry.port === port);
}

/** True when every host `pattern` matches is also matched by one of `patterns`. */
function patternCovered(pattern: string, patterns: readonly string[]): boolean {
  if (!pattern.startsWith('*.')) return isHostAllowed(pattern, patterns);
  const base = pattern.slice(2);
  return patterns.some(p => p.startsWith('*.') && (base === p.slice(2) || base.endsWith(`.${p.slice(2)}`)));
}

/**
 * The hosts both lists allow, as patterns: each entry of one list that the
 * other covers (`api.github.com` from a person's `*.github.com` and a limit of
 * `api.github.com`, for example).
 */
export function intersectDomainPatterns(a: readonly string[], b: readonly string[]): string[] {
  return [...new Set([...a.filter(p => patternCovered(p, b)), ...b.filter(p => patternCovered(p, a))])];
}

/**
 * `settings` as forced mode leaves them: on, required and applied to MCP
 * servers; `open` becomes `limited` (`blocked` stays); and the allow-list is
 * the person's list within `NEXGILE_EGRESS_ALLOWED_DOMAINS`, or that list when
 * the person set none (`personList: false`). Unchanged when nothing is forced.
 */
export function applyForcedSandboxSettings(settings: SandboxSettings, env: NodeJS.ProcessEnv = process.env, personList = true): SandboxSettings {
  const forced = forcedSandboxSettings(env);
  if (!forced) return settings;
  const limit = egressAllowListFromEnv(env);
  const allowedDomains = !limit ? settings.allowedDomains : personList ? intersectDomainPatterns(settings.allowedDomains, limit) : limit;
  return { ...settings, ...forced, network: settings.network === 'blocked' ? 'blocked' : 'limited', allowedDomains };
}

/**
 * What the cloud adds to the settings it answers with (`sandbox:getSettings`, `sandbox:setSettings`): what is fixed
 * there, and what became of an allow-list of the person's own. The desktop answers the plain settings.
 */
export interface SandboxSettingsView extends SandboxSettings {
  /** True in the cloud: the sandbox cannot be turned off there. */
  locked?: boolean;
  /** The fields a change may not touch (empty when not locked). */
  lockedFields?: string[];
  /** True when the person stored an allow-list of their own; left out when commands get the workspace's whole list. */
  ownList?: boolean;
  /** With `ownList`: the entries of the person's list that the workspace's list does not allow, so they do nothing. */
  notInEffect?: string[];
}

/** A change of the settings. `allowedDomains: null` drops the person's own list: the default list, in the cloud the workspace's. */
export type SandboxSettingsPatch = Partial<Omit<SandboxSettings, 'allowedDomains'>> & { allowedDomains?: string[] | null };

/**
 * What forced mode makes of an allow-list the person stored: whether there is one (`own`), and which of its entries
 * the workspace's list (`NEXGILE_EGRESS_ALLOWED_DOMAINS`) does not allow at all, so that the page can say what a
 * Save left without effect instead of showing a shorter list without a word. Nothing is left out without forced mode
 * or without a workspace list.
 */
export function ownAllowListView(stored: unknown, env: NodeJS.ProcessEnv = process.env): { own: boolean; notInEffect: string[] } {
  const own = !!stored && typeof stored === 'object' && Array.isArray((stored as { allowedDomains?: unknown }).allowedDomains);
  const limit = isSandboxForced(env) ? egressAllowListFromEnv(env) : null;
  if (!own || !limit) return { own, notInEffect: [] };
  return { own, notInEffect: normalizeSandboxSettings(stored).allowedDomains.filter(entry => intersectDomainPatterns([entry], limit).length === 0) };
}

/** The settings commands get: the stored value normalized, then forced mode applied. */
export function resolveSandboxSettings(stored: unknown, env: NodeJS.ProcessEnv = process.env): SandboxSettings {
  const personList = !!stored && typeof stored === 'object' && Array.isArray((stored as { allowedDomains?: unknown }).allowedDomains);
  return applyForcedSandboxSettings(normalizeSandboxSettings(stored), env, personList);
}

export class SandboxSettingsLockedError extends Error {
  readonly fields: string[];
  constructor(fields: string[]) {
    super('The cloud always runs agent commands and local MCP servers in the sandbox: this cannot be changed here.');
    this.name = 'SandboxSettingsLockedError';
    this.fields = fields;
  }
}

/**
 * The locked fields a patch would change, in forced mode (empty when nothing is
 * forced, or when the patch only repeats the forced values). `network` and
 * `allowedDomains` are never locked: they are kept within the limits on read.
 */
export function lockedSandboxFieldsIn(patch: Partial<Record<keyof SandboxSettings, unknown>>, env: NodeJS.ProcessEnv = process.env): string[] {
  const forced = forcedSandboxSettings(env);
  if (!forced) return [];
  return LOCKED_SANDBOX_FIELDS.filter(field => field in patch && patch[field] !== forced[field]);
}
