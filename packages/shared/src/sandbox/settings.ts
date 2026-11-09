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
 */

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { CONFIG_DIR } from '../config/paths.ts';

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

/** Fill in defaults and drop invalid values. */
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
export function readSandboxSettings(configFile: string = join(CONFIG_DIR, 'config.json')): SandboxSettings {
  try {
    if (!existsSync(configFile)) return normalizeSandboxSettings(undefined);
    const parsed = JSON.parse(readFileSync(configFile, 'utf8')) as { sandbox?: unknown };
    return normalizeSandboxSettings(parsed?.sandbox);
  } catch {
    return normalizeSandboxSettings(undefined);
  }
}
