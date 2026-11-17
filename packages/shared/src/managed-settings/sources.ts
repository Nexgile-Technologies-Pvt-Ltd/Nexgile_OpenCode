/**
 * Readers for the places an organization puts managed settings (Node only).
 *
 * - macOS: a configuration profile (MDM) with a `com.nexgile.code` payload is
 *   written by the system to `/Library/Managed Preferences/com.nexgile.code.plist`
 *   (device) and `/Library/Managed Preferences/<user>/com.nexgile.code.plist`
 *   (user). Read with `plutil`, which handles binary and XML plists.
 * - Windows: Group Policy (the ADMX template in resources/policy/windows) writes
 *   `HKLM\SOFTWARE\Policies\Nexgile\NexgileCode` (computer) and the same key
 *   under HKCU (user). Read with `reg export`, which writes UTF-16 so every
 *   character survives (the text output of `reg query` uses the console code page).
 * - Linux: `/etc/nexgile/managed-settings.json`, deployed by configuration
 *   management (root-owned, not writable by users).
 *
 * `NEXGILE_MANAGED_SETTINGS_FILE` names one more JSON policy file on any
 * platform, with the lowest precedence: it can only fill keys the platform
 * policies leave unset, so it cannot be used to get around them. Tests and
 * admins trying a policy out use it.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join, posix } from 'node:path';
import type { ManagedSettingsSourceKind } from './types.ts';

export const MACOS_POLICY_DOMAIN = 'com.nexgile.code';
export const MACOS_MANAGED_PREFERENCES_DIR = '/Library/Managed Preferences';
export const WINDOWS_POLICY_KEY = 'SOFTWARE\\Policies\\Nexgile\\NexgileCode';
export const LINUX_POLICY_FILE = '/etc/nexgile/managed-settings.json';
export const MANAGED_SETTINGS_FILE_ENV = 'NEXGILE_MANAGED_SETTINGS_FILE';

/** Raw values read from one place, before validation. */
export interface RawPolicySource {
  kind: ManagedSettingsSourceKind;
  scope: 'machine' | 'user';
  location: string;
  /** Raw values, or undefined when nothing is configured there. */
  values?: Record<string, unknown>;
  /** Set when the place exists but could not be read. */
  error?: string;
}

/** What the readers need from the system; replaced in tests. */
export interface PolicyReaderDeps {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  username: () => string;
  exists: (path: string) => boolean;
  readText: (path: string) => string;
  readBuffer: (path: string) => Buffer;
  /** Run a program; throws with `status` on a non-zero exit. */
  run: (file: string, args: string[]) => Buffer;
  makeTempDir: () => string;
  removeDir: (path: string) => void;
}

export function defaultPolicyReaderDeps(): PolicyReaderDeps {
  return {
    platform: process.platform,
    env: process.env,
    username: () => {
      try { return userInfo().username; } catch { return process.env.USER ?? process.env.USERNAME ?? ''; }
    },
    exists: existsSync,
    readText: path => readFileSync(path, 'utf-8'),
    readBuffer: path => readFileSync(path),
    run: (file, args) => execFileSync(file, args, { timeout: 10_000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 }),
    makeTempDir: () => mkdtempSync(join(tmpdir(), 'nexgile-policy-')),
    removeDir: path => rmSync(path, { recursive: true, force: true }),
  };
}

function errorText(error: unknown): string {
  if (error && typeof error === 'object' && 'stderr' in error) {
    const stderr = (error as { stderr?: Buffer | string }).stderr;
    const text = Buffer.isBuffer(stderr) ? stderr.toString('utf-8') : stderr;
    if (text && text.trim()) return text.trim().split(/\r?\n/)[0]!;
  }
  return error instanceof Error ? error.message.split('\n')[0]! : String(error);
}

function readJsonPolicy(deps: PolicyReaderDeps, path: string, kind: ManagedSettingsSourceKind, scope: 'machine' | 'user'): RawPolicySource | null {
  if (!deps.exists(path)) return null;
  try {
    const parsed = JSON.parse(deps.readText(path).replace(/^\uFEFF/, '')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { kind, scope, location: path, error: 'The file does not hold a JSON object.' };
    }
    return { kind, scope, location: path, values: parsed as Record<string, unknown> };
  } catch (error) {
    return { kind, scope, location: path, error: `Could not read the file: ${errorText(error)}` };
  }
}

// ============================================================
// macOS
// ============================================================

export function macosPolicyPaths(username: string): { machine: string; user: string | null } {
  const file = `${MACOS_POLICY_DOMAIN}.plist`;
  // macOS paths, joined with `/` whichever machine builds them
  return {
    machine: posix.join(MACOS_MANAGED_PREFERENCES_DIR, file),
    user: username && !username.includes('/') ? posix.join(MACOS_MANAGED_PREFERENCES_DIR, username, file) : null,
  };
}

function readPlistPolicy(deps: PolicyReaderDeps, path: string, scope: 'machine' | 'user'): RawPolicySource | null {
  if (!deps.exists(path)) return null;
  try {
    const json = deps.run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path]).toString('utf-8');
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { kind: 'macos-mdm', scope, location: path, error: 'The managed preferences are not a dictionary.' };
    }
    // Keys macOS adds to every managed preferences file
    const values = { ...(parsed as Record<string, unknown>) };
    delete values.PayloadUUID;
    delete values.PayloadIdentifier;
    delete values.PayloadType;
    delete values.PayloadVersion;
    delete values.PayloadDisplayName;
    return { kind: 'macos-mdm', scope, location: path, values };
  } catch (error) {
    return { kind: 'macos-mdm', scope, location: path, error: `Could not read the managed preferences: ${errorText(error)}` };
  }
}

// ============================================================
// Windows
// ============================================================

/** A value of a `.reg` file, decoded. */
export type RegValue = string | string[] | number;

function decodeHexBytes(hex: string): Buffer {
  const bytes = hex.split(',').map(b => b.trim()).filter(Boolean).map(b => parseInt(b, 16));
  return Buffer.from(bytes);
}

function decodeUtf16Strings(buffer: Buffer): string[] {
  const text = buffer.toString('utf16le');
  const parts = text.split('\u0000');
  // REG_MULTI_SZ ends with two NULs: drop the empty tail
  while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
  return parts;
}

function parseRegString(raw: string): string | null {
  if (!raw.startsWith('"')) return null;
  let out = '';
  for (let i = 1; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === '\\' && i + 1 < raw.length) {
      out += raw[++i];
    } else if (ch === '"') {
      return out;
    } else {
      out += ch;
    }
  }
  return null;
}

function parseRegData(data: string): RegValue | null {
  if (data.startsWith('"')) return parseRegString(data);
  const dword = data.match(/^dword:([0-9a-fA-F]{1,8})$/);
  if (dword) return parseInt(dword[1]!, 16);
  const hex = data.match(/^hex(?:\(([0-9a-fA-F]+)\))?:(.*)$/);
  if (hex) {
    const type = hex[1] ? parseInt(hex[1], 16) : 3;
    const bytes = decodeHexBytes(hex[2]!);
    if (type === 1 || type === 2) return decodeUtf16Strings(bytes)[0] ?? ''; // REG_SZ / REG_EXPAND_SZ
    if (type === 7) return decodeUtf16Strings(bytes); // REG_MULTI_SZ
    if (type === 4 && bytes.length >= 4) return bytes.readUInt32LE(0); // REG_DWORD
    if (type === 0xb && bytes.length >= 8) return Number(bytes.readBigUInt64LE(0)); // REG_QWORD
    return null;
  }
  return null;
}

/** Parse the text of a `.reg` export: key path → value name → value (`@` = default value). */
export function parseRegExport(text: string): Map<string, Map<string, RegValue>> {
  const keys = new Map<string, Map<string, RegValue>>();
  let current: Map<string, RegValue> | null = null;
  // Join continuation lines (a trailing backslash continues hex data on the next line)
  const lines: string[] = [];
  let pending = '';
  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = pending ? pending + rawLine.trimStart() : rawLine;
    // Only hex data continues: a string value always ends with its closing quote
    if (line.endsWith('\\') && /=hex(\([0-9a-fA-F]+\))?:/.test(line)) {
      pending = line.slice(0, -1);
      continue;
    }
    pending = '';
    lines.push(line);
  }
  for (const line of lines) {
    const keyMatch = line.match(/^\[(.+)\]\s*$/);
    if (keyMatch) {
      current = new Map();
      keys.set(keyMatch[1]!, current);
      continue;
    }
    if (!current) continue;
    let name: string | null = null;
    let rest = '';
    if (line.startsWith('@=')) {
      name = '@';
      rest = line.slice(2);
    } else if (line.startsWith('"')) {
      // "Name"=data, with \\ and \" escapes in the name
      let i = 1;
      let parsed = '';
      for (; i < line.length; i++) {
        const ch = line[i]!;
        if (ch === '\\' && i + 1 < line.length) { parsed += line[++i]; continue; }
        if (ch === '"') break;
        parsed += ch;
      }
      if (line[i + 1] !== '=') continue;
      name = parsed;
      rest = line.slice(i + 2);
    }
    if (name === null) continue;
    const value = parseRegData(rest.trim());
    if (value !== null) current.set(name, value);
  }
  return keys;
}

/**
 * Raw policy values from a registry export: the policy key's own values by
 * name, and each direct subkey (a Group Policy list) as an object of its values.
 */
export function registryExportToValues(keys: Map<string, Map<string, RegValue>>, rootPath: string): Record<string, unknown> | undefined {
  const lower = rootPath.toLowerCase();
  let found = false;
  const values: Record<string, unknown> = {};
  for (const [path, entries] of keys) {
    const p = path.toLowerCase();
    if (p === lower) {
      found = true;
      for (const [name, value] of entries) {
        if (name === '@') continue;
        values[name] = typeof value === 'number' ? String(value) : value;
      }
    } else if (p.startsWith(`${lower}\\`)) {
      const rel = path.slice(rootPath.length + 1);
      if (rel.includes('\\')) continue;
      found = true;
      const list: Record<string, unknown> = {};
      for (const [name, value] of entries) {
        if (name === '@') continue;
        list[name] = typeof value === 'number' ? String(value) : value;
      }
      // A REG_MULTI_SZ value next to a list subkey of the same name: the subkey wins
      values[rel] = list;
    }
  }
  return found ? values : undefined;
}

function readRegistryPolicy(deps: PolicyReaderDeps, hive: 'HKLM' | 'HKCU'): RawPolicySource {
  const fullHive = hive === 'HKLM' ? 'HKEY_LOCAL_MACHINE' : 'HKEY_CURRENT_USER';
  const location = `${fullHive}\\${WINDOWS_POLICY_KEY}`;
  const scope = hive === 'HKLM' ? 'machine' : 'user';
  const systemRoot = deps.env.SystemRoot ?? deps.env.SYSTEMROOT ?? 'C:\\Windows';
  const regExe = join(systemRoot, 'System32', 'reg.exe');
  let dir: string | null = null;
  try {
    dir = deps.makeTempDir();
    const out = join(dir, 'policy.reg');
    try {
      deps.run(regExe, ['export', `${hive}\\${WINDOWS_POLICY_KEY}`, out, '/y', '/reg:64']);
    } catch (error) {
      // reg.exe exits with 1 when the key does not exist: nothing is configured
      const status = (error as { status?: number }).status;
      if (status === 1 && !deps.exists(out)) return { kind: 'windows-group-policy', scope, location };
      return { kind: 'windows-group-policy', scope, location, error: `Could not read the registry: ${errorText(error)}` };
    }
    if (!deps.exists(out)) return { kind: 'windows-group-policy', scope, location };
    const buffer = deps.readBuffer(out);
    // reg export writes UTF-16 LE with a BOM
    const text = buffer[0] === 0xff && buffer[1] === 0xfe ? buffer.subarray(2).toString('utf16le') : buffer.toString('utf-8');
    const values = registryExportToValues(parseRegExport(text), location);
    return { kind: 'windows-group-policy', scope, location, values };
  } catch (error) {
    return { kind: 'windows-group-policy', scope, location, error: `Could not read the registry: ${errorText(error)}` };
  } finally {
    if (dir) {
      try { deps.removeDir(dir); } catch { /* temp folder */ }
    }
  }
}

// ============================================================
// All sources
// ============================================================

/** Every configured policy source, highest precedence first. */
export function readPolicySources(deps: PolicyReaderDeps = defaultPolicyReaderDeps()): RawPolicySource[] {
  const sources: RawPolicySource[] = [];
  const push = (source: RawPolicySource | null) => {
    if (source && (source.values || source.error)) sources.push(source);
  };
  if (deps.platform === 'darwin') {
    const paths = macosPolicyPaths(deps.username());
    push(readPlistPolicy(deps, paths.machine, 'machine'));
    if (paths.user) push(readPlistPolicy(deps, paths.user, 'user'));
  } else if (deps.platform === 'win32') {
    push(readRegistryPolicy(deps, 'HKLM'));
    push(readRegistryPolicy(deps, 'HKCU'));
  } else {
    push(readJsonPolicy(deps, LINUX_POLICY_FILE, 'linux-policy-file', 'machine'));
  }
  const extra = deps.env[MANAGED_SETTINGS_FILE_ENV]?.trim();
  if (extra) {
    push(readJsonPolicy(deps, extra, 'policy-file', 'user') ?? { kind: 'policy-file', scope: 'user', location: extra, error: 'The file does not exist.' });
  }
  return sources;
}
