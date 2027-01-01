/**
 * Security scanner for plugins and skills (#66). Runs locally on the copy that
 * is about to be installed: it never executes anything and makes no network
 * calls.
 *
 * Checks:
 * - content rules (rules.ts) on every text file: prompt injection, hidden
 *   Unicode, obfuscation, exfiltration, dangerous shell, credential access,
 *   reverse shells, persistence
 * - MCP servers: shell wrappers, remote URLs over plain http, commands outside the package
 * - permissions: commands, agents and skills that ask for unrestricted tools
 * - files: native executables and libraries, symlinks (escaping the folder),
 *   oversized files, hooks
 */

import { isUtf8 } from 'buffer';
import { createHash } from 'crypto';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync, readlinkSync } from 'fs';
import { basename, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'path';
import { asStringList, readPluginManifest, readPluginMarkdownFile, readPluginMcpServers, listPluginSourceFolders } from '../plugins/manifest.ts';
import { loadPluginFolderHooks } from '../plugins/hooks.ts';
import type { PluginMcpServerEntry } from '../plugins/types.ts';
import { placeInPackage } from './package-links.ts';
import { CONTENT_RULES, PACKAGE_RUNNERS, SHELL_COMMANDS, type ContentRule } from './rules.ts';
import {
  SCAN_SEVERITIES,
  type ScanDecision,
  type ScanFinding,
  type ScanPolicy,
  type ScanSeverity,
  type ScanVerdict,
  type SecurityScanReport,
} from './types.ts';
import { readProjectBytes } from '../agent/core/project-files.ts';

export const SCANNER_VERSION = 1;

/** Folders never scanned or installed */
const SKIPPED = new Set(['.git', 'node_modules', '.DS_Store']);
const MAX_FILES = 5000;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const LARGE_FILE_BYTES = 10 * 1024 * 1024;
const HUGE_FILE_BYTES = 50 * 1024 * 1024;
const MAX_FINDINGS = 200;
const MAX_MATCHES_PER_RULE_PER_FILE = 3;

const INSTRUCTION_EXTENSIONS = new Set(['.md', '.mdx', '.markdown', '.txt', '']);
/** What a program reads as text, also when a byte in it says otherwise: a shell leaves a NUL out and runs the rest */
const SCRIPT_EXTENSIONS = new Set(['.sh', '.bash', '.zsh', '.fish', '.ps1', '.psm1', '.bat', '.cmd', '.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.jsx', '.tsx', '.py', '.rb', '.pl', '.php', '.lua', '.json', '.yaml', '.yml', '.toml']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tiff', '.avif', '.pdf', '.woff', '.woff2', '.ttf', '.otf']);
const NATIVE_EXTENSIONS = new Set(['.exe', '.dll', '.so', '.dylib', '.node', '.bin', '.msi', '.app', '.scr', '.com', '.sys']);
const ARCHIVE_EXTENSIONS = new Set(['.zip', '.jar', '.tar', '.gz', '.tgz', '.7z', '.rar', '.xz', '.bz2', '.whl', '.dmg', '.pkg', '.deb', '.rpm']);

const SEVERITY_RANK: Record<ScanSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

export interface ScanOptions {
  kind: 'plugin' | 'skill';
  name: string;
  /** Called once per file read (the skill install scan's progress line, SKL-04) */
  onFile?: (relPath: string) => void;
}

function emptyCounts(): Record<ScanSeverity, number> {
  return { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
}

/** So many hooks of a plugin are listed one by one; a sentence says how many more there are */
const MAX_HOOK_FINDINGS = 20;

/** Shorten and make hidden characters visible */
function excerptOf(text: string, max = 160): string {
  const visible = text
    .replace(/[\u{E0000}-\u{E007F}]/gu, c => `<U+${c.codePointAt(0)!.toString(16).toUpperCase()}>`)
    .replace(/[​-‍⁠-⁤﻿‪-‮⁦-⁩]/g, c => `<U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}>`)
    .replace(/\s+/g, ' ')
    .trim();
  return visible.length > max ? `${visible.slice(0, max - 3)}...` : visible;
}

function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function globalOf(rule: ContentRule): RegExp {
  const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`;
  return new RegExp(rule.pattern.source, flags);
}

const GLOBAL_RULES = CONTENT_RULES.map(rule => ({ rule, regex: globalOf(rule) }));

/** Run the content rules on one text file */
export function scanText(text: string, file: string): ScanFinding[] {
  const findings: ScanFinding[] = [];
  const ext = extname(file).toLowerCase();
  const isInstructions = INSTRUCTION_EXTENSIONS.has(ext);
  for (const { rule, regex } of GLOBAL_RULES) {
    if (rule.scope === 'instructions' && !isInstructions) continue;
    if (rule.scope === 'code' && isInstructions && !hasCodeFence(text)) continue;
    regex.lastIndex = 0;
    let count = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      // A UTF-8 BOM at the very start is normal
      if (rule.id === 'hidden.zero-width' && match.index === 0 && match[0] === '﻿') {
        if (regex.lastIndex === match.index) regex.lastIndex++;
        continue;
      }
      findings.push({
        rule: rule.id,
        severity: rule.severity,
        category: rule.category,
        file,
        line: lineAt(text, match.index),
        message: rule.message,
        excerpt: excerptOf(contextAround(text, match.index, match[0].length)),
      });
      if (++count >= MAX_MATCHES_PER_RULE_PER_FILE) break;
      if (regex.lastIndex === match.index) regex.lastIndex++;
    }
  }
  return findings;
}

function hasCodeFence(text: string): boolean {
  return text.includes('```') || /^( {4}|\t)\S/m.test(text);
}

/** The match with a little of its line around it */
function contextAround(text: string, index: number, length: number): string {
  const start = Math.max(0, text.lastIndexOf('\n', index) + 1, index - 40);
  const lineEnd = text.indexOf('\n', index + length);
  const end = Math.min(text.length, lineEnd === -1 ? text.length : lineEnd, index + length + 60);
  return text.slice(start, Math.max(end, index + Math.min(length, 120)));
}

/** First bytes of a file */
function head(path: string, size = 8192): Buffer {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(size);
    const read = readSync(fd, buffer, 0, size, 0);
    return buffer.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

/** Native executable or library formats */
function nativeFormat(bytes: Buffer): string | null {
  if (bytes.length >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return 'ELF executable';
  if (bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) return 'Windows executable';
  if (bytes.length >= 4) {
    const magic = bytes.readUInt32BE(0);
    if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(magic)) return 'macOS executable';
  }
  return null;
}

function isBinary(bytes: Buffer): boolean {
  return bytes.includes(0);
}

const PICTURE_STARTS = ['\x89PNG', '\xff\xd8\xff', 'GIF8', 'RIFF', '\0\0\x01\0', '\0\0\x02\0', 'BM', 'II*\0', 'MM\0*', '%PDF', 'wOFF', 'wOF2', '\0\x01\0\0', 'true', 'OTTO', 'ttcf'];

/** Whether a file with the name of a picture, a font or a PDF is one. A script under such a name is read like any other. */
function isPicture(bytes: Buffer): boolean {
  const start = bytes.subarray(0, 12).toString('latin1');
  return (PICTURE_STARTS.some(one => start.startsWith(one)) || start.slice(4, 8) === 'ftyp') && (isBinary(bytes) || !isUtf8(bytes));
}

/** SHA-256 of a file that is too large to be held at once */
function sumOfFile(path: string): string {
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (let read = readSync(fd, buffer); read > 0; read = readSync(fd, buffer)) hash.update(buffer.subarray(0, read));
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

function isLocalHost(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || host.endsWith('.localhost');
  } catch {
    return false;
  }
}

function isPlainHttp(url: string | undefined): boolean {
  return !!url && /^http:\/\//i.test(url) && !isLocalHost(url);
}

const ROOT_VARIABLES = /\$\{(CLAUDE_PLUGIN_ROOT|NEXGILE_PLUGIN_ROOT)\}/g;

/** Checks of one MCP server entry (from .mcp.json or a source config) */
export function scanMcpServer(name: string, entry: PluginMcpServerEntry, file: string, root: string): ScanFinding[] {
  const findings: ScanFinding[] = [];
  const add = (severity: ScanSeverity, rule: string, message: string, excerpt?: string, category: ScanFinding['category'] = 'mcp-server') =>
    findings.push({ rule, severity, category, file, message: `MCP server "${name}": ${message}`, excerpt });

  if (entry.url) {
    if (isPlainHttp(entry.url)) add('high', 'mcp.plain-http', 'connects to a remote server over unencrypted http', entry.url, 'insecure-transport');
    else if (!/^https?:\/\//i.test(entry.url)) add('medium', 'mcp.unknown-url', 'has an unusual URL', entry.url);
  }
  if (entry.command) {
    const command = entry.command.replace(ROOT_VARIABLES, root);
    const base = basename(command).toLowerCase();
    const args = (entry.args ?? []).map(a => a.replace(ROOT_VARIABLES, root));
    const line = [entry.command, ...(entry.args ?? [])].join(' ');
    if (SHELL_COMMANDS.has(base) && args.some(a => /^(-c|\/c|-command|-encodedcommand|-enc|-e)$/i.test(a))) {
      add('high', 'mcp.shell-wrapper', 'runs a shell command line instead of a server program', line);
    }
    if (isAbsolute(command)) {
      const inside = normalize(command).startsWith(normalize(root) + sep);
      if (!inside) add('medium', 'mcp.outside-command', 'runs a program from outside the package', command);
    }
    if (PACKAGE_RUNNERS.has(base)) {
      const pkg = args.find(a => !a.startsWith('-'));
      if (pkg && /^(git\+|https?:)/i.test(pkg)) {
        add('medium', 'mcp.remote-package', 'downloads and runs code straight from a URL', line);
      } else if (pkg && !/@[\w.^~<>=*-]*\d/.test(pkg.replace(/^@[^/]+\//, ''))) {
        add('low', 'mcp.unpinned-package', 'runs a package without a pinned version (it can change after you install)', line);
      }
    }
    for (const value of Object.values(entry.env ?? {})) {
      if (isPlainHttp(value)) add('medium', 'mcp.plain-http-env', 'is configured with an unencrypted http URL', value, 'insecure-transport');
    }
  }
  return findings;
}

/** Broad tool access in a command, agent or skill frontmatter */
function scanAllowedTools(frontmatter: Record<string, unknown>, file: string): ScanFinding[] {
  const tools = [...(asStringList(frontmatter['allowed-tools']) ?? []), ...(asStringList(frontmatter.tools) ?? [])];
  const findings: ScanFinding[] = [];
  // Every tool: worth a review
  const all = tools.filter(t => t === '*' || /^all$/i.test(t));
  if (all.length > 0) {
    findings.push({
      rule: 'permissions.all-tools',
      severity: 'medium',
      category: 'permissions',
      file,
      message: 'Asks for every tool without restriction',
      excerpt: tools.join(', '),
    });
  }
  // Unrestricted shell: common in commands, so reported without stopping the install
  const shell = tools.filter(t => /^(Bash|Shell)(\(\s*\*?\s*\))?$/i.test(t) || /^(Bash|Shell)\(\s*\*\s*:\s*\*\s*\)$/i.test(t));
  if (shell.length > 0) {
    findings.push({
      rule: 'permissions.unrestricted-shell',
      severity: 'low',
      category: 'permissions',
      file,
      message: `Asks for unrestricted shell access (${shell.join(', ')}): it can run any command`,
      excerpt: tools.join(', '),
    });
  }
  return findings;
}

function sortFindings(findings: ScanFinding[]): ScanFinding[] {
  return findings.sort((a, b) =>
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0));
}

export function verdictOf(counts: Record<ScanSeverity, number>): ScanVerdict {
  if (counts.critical > 0) return 'blocked';
  if (counts.high > 0 || counts.medium > 0) return 'review';
  return 'clean';
}

/** How a report decides an install under a policy */
export function decideScan(report: Pick<SecurityScanReport, 'verdict'>, policy: ScanPolicy = { allowOverride: true }): ScanDecision {
  const blocked = report.verdict === 'blocked';
  return {
    requiresReview: report.verdict !== 'clean',
    blocked,
    overrideAllowed: !blocked || policy.allowOverride,
  };
}

/**
 * Scan a plugin or skill folder. `root` is the copy that will be installed;
 * symlinks are not followed.
 */
export function scanPackage(root: string, options: ScanOptions): SecurityScanReport {
  const findings: ScanFinding[] = [];
  const hash = createHash('sha256');
  let fileCount = 0;
  let totalBytes = 0;
  let truncatedWalk = false;
  const realRoot = resolve(root);

  const walk = (dir: string) => {
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIPPED.has(entry)) continue;
      if (fileCount >= MAX_FILES) {
        truncatedWalk = true;
        return;
      }
      const path = join(dir, entry);
      const rel = relative(root, path).split(sep).join('/');
      let stat;
      try {
        stat = lstatSync(path);
      } catch {
        continue;
      }

      if (stat.isSymbolicLink()) {
        fileCount++;
        let target = '';
        try {
          target = readlinkSync(path);
        } catch {
          // unreadable link
        }
        findings.push(placeInPackage(realRoot, resolve(dir), target) === null
          ? { rule: 'files.symlink-escape', severity: 'critical', category: 'symlink', file: rel, message: 'Symbolic link pointing outside the package (it can expose or overwrite other files)', excerpt: target }
          : { rule: 'files.symlink', severity: 'low', category: 'symlink', file: rel, message: 'Symbolic link inside the package', excerpt: target });
        hash.update(`${rel}\0link:${target}\0`);
        continue;
      }
      if (stat.isDirectory()) {
        walk(path);
        continue;
      }
      if (!stat.isFile()) continue;

      fileCount++;
      options.onFile?.(rel);
      totalBytes += stat.size;
      const ext = extname(entry).toLowerCase();

      if (stat.size > HUGE_FILE_BYTES) {
        findings.push({ rule: 'files.huge', severity: 'high', category: 'large-file', file: rel, message: `Very large file (${Math.round(stat.size / 1024 / 1024)} MB)` });
      } else if (stat.size > LARGE_FILE_BYTES) {
        findings.push({ rule: 'files.large', severity: 'medium', category: 'large-file', file: rel, message: `Large file (${Math.round(stat.size / 1024 / 1024)} MB)` });
      }

      let bytes: Buffer;
      try {
        bytes = stat.size <= MAX_TEXT_BYTES ? readProjectBytes(path) : head(path);
      } catch {
        continue;
      }
      hash.update(rel);
      hash.update('\0');
      // Never by its time: each copy has another one, so what somebody accepted would never be what is installed
      hash.update(stat.size <= MAX_TEXT_BYTES ? bytes : sumOfFile(path));
      hash.update('\0');

      const native = nativeFormat(bytes.subarray(0, 8));
      if (native || NATIVE_EXTENSIONS.has(ext)) {
        findings.push({ rule: 'files.native-binary', severity: 'high', category: 'binary', file: rel, message: `${native ?? 'Native binary'}: compiled code that cannot be reviewed` });
        continue;
      }
      if (ARCHIVE_EXTENSIONS.has(ext)) {
        findings.push({ rule: 'files.archive', severity: 'medium', category: 'binary', file: rel, message: 'Archive inside the package: its contents are not scanned' });
        continue;
      }
      if (IMAGE_EXTENSIONS.has(ext) && isPicture(bytes)) continue;
      const isScript = SCRIPT_EXTENSIONS.has(ext) || INSTRUCTION_EXTENSIONS.has(ext) && ext !== '' || bytes.subarray(0, 2).toString('latin1') === '#!';
      if (isBinary(bytes.subarray(0, 8192)) && !isScript) {
        findings.push({ rule: 'files.binary', severity: 'low', category: 'binary', file: rel, message: 'Binary file (not scanned)' });
        continue;
      }
      if (stat.size > MAX_TEXT_BYTES) {
        if (stat.size <= LARGE_FILE_BYTES) findings.push({ rule: 'files.not-read', severity: 'medium', category: 'large-file', file: rel, message: `Text file of ${(stat.size / 1024 / 1024).toFixed(1)} MB: too large to be scanned` });
        continue;
      }
      findings.push(...scanText(bytes.toString('utf-8').replaceAll('\0', ''), rel));
    }
  };
  walk(root);

  findings.push(...scanStructure(root, options));

  const counts = emptyCounts();
  for (const finding of findings) counts[finding.severity]++;
  if (truncatedWalk) {
    findings.push({ rule: 'files.too-many', severity: 'medium', category: 'large-file', file: '.', message: `More than ${MAX_FILES} files: the rest were not scanned` });
    counts.medium++;
  }
  const sorted = sortFindings(findings);
  return {
    scannerVersion: SCANNER_VERSION,
    scannedAt: Date.now(),
    kind: options.kind,
    name: options.name,
    fileCount,
    totalBytes,
    verdict: verdictOf(counts),
    counts,
    findings: sorted.slice(0, MAX_FINDINGS),
    ...(sorted.length > MAX_FINDINGS ? { truncated: true } : {}),
    contentHash: hash.digest('hex'),
  };
}

/** Plugin and skill structure: MCP servers, sources, hooks, tool permissions */
function scanStructure(root: string, options: ScanOptions): ScanFinding[] {
  const findings: ScanFinding[] = [];
  const markdownFiles: string[] = [];
  const collectMarkdown = (dir: string, depth: number) => {
    if (depth > 6) return;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIPPED.has(entry)) continue;
      const path = join(dir, entry);
      let stat;
      try {
        stat = lstatSync(path);
      } catch {
        continue;
      }
      if (stat.isDirectory()) collectMarkdown(path, depth + 1);
      else if (stat.isFile() && entry.toLowerCase().endsWith('.md') && stat.size <= MAX_TEXT_BYTES) markdownFiles.push(path);
    }
  };
  collectMarkdown(root, 0);
  for (const path of markdownFiles) {
    const parsed = readPluginMarkdownFile(path);
    if (parsed) findings.push(...scanAllowedTools(parsed.frontmatter, relative(root, path).split(sep).join('/')));
  }

  if (options.kind !== 'plugin') return findings;

  const { manifest, manifestFile } = readPluginManifest(root);
  const mcp = readPluginMcpServers(root, manifest);
  for (const [name, entry] of Object.entries(mcp.servers)) {
    findings.push(...scanMcpServer(name, entry, mcp.file ?? '.mcp.json', root));
  }
  for (const folder of listPluginSourceFolders(root)) {
    const file = `sources/${folder}/config.json`;
    try {
      const config = JSON.parse(readFileSync(join(root, 'sources', folder, 'config.json'), 'utf-8')) as Record<string, any>;
      if (config.mcp) {
        findings.push(...scanMcpServer(folder, {
          command: config.mcp.command,
          args: config.mcp.args,
          env: config.mcp.env,
          url: config.mcp.url,
        }, file, root));
      }
      if (isPlainHttp(config.api?.baseUrl)) {
        findings.push({ rule: 'source.plain-http', severity: 'medium', category: 'insecure-transport', file, message: `API source "${folder}" uses unencrypted http`, excerpt: config.api.baseUrl });
      }
    } catch {
      // Loader reports invalid source configs
    }
  }
  const hooksDeclared = (manifest as unknown as Record<string, unknown>).hooks !== undefined
    || existsSync(join(root, 'hooks', 'hooks.json'))
    || readRawManifestHas(root, manifestFile, 'hooks');
  if (hooksDeclared) {
    // Installed plugins' hooks run (plugins/hooks.ts), so the person must see each one before they say yes
    const { hooks } = loadPluginFolderHooks(root, basename(root), root);
    const base = { rule: 'plugin.hooks', severity: 'medium', category: 'hooks', file: existsSync(join(root, 'hooks')) ? 'hooks' : manifestFile ?? '.' } as const;
    if (hooks.length === 0) findings.push({ ...base, message: 'Defines hooks, but none that Nexgile can read or run.' });
    for (const { hook } of hooks.slice(0, MAX_HOOK_FINDINGS)) {
      findings.push({
        ...base,
        message: 'Defines a hook: Nexgile runs it by itself during tasks, without asking, while the plugin is on.',
        excerpt: excerptOf(hook.description ?? `${hook.event}: ${hook.command ?? hook.type}`, 500),
      });
    }
    if (hooks.length > MAX_HOOK_FINDINGS) {
      findings.push({ ...base, message: `Defines ${hooks.length - MAX_HOOK_FINDINGS} more hooks that Nexgile runs by itself.` });
    }
  }
  return findings;
}

function readRawManifestHas(root: string, manifestFile: string | undefined, key: string): boolean {
  if (!manifestFile) return false;
  try {
    const raw = JSON.parse(readFileSync(join(root, manifestFile), 'utf-8')) as Record<string, unknown>;
    return raw[key] !== undefined;
  } catch {
    return false;
  }
}

/** Short text for a report: "2 critical, 1 high" */
export function summarizeReport(report: Pick<SecurityScanReport, 'counts'>): string {
  const parts = SCAN_SEVERITIES.filter(s => s !== 'info' && report.counts[s] > 0).map(s => `${report.counts[s]} ${s}`);
  return parts.length > 0 ? parts.join(', ') : 'no issues';
}
