/**
 * Scan of a project's own code for `/security-review` (MSH-08).
 *
 * Local patterns only (no network, nothing runs): secrets in the code, injection-prone calls,
 * disabled TLS checks, weak hashes and the like, plus the install scanner's credential,
 * exfiltration and dangerous-shell rules. A hit is a lead for the agent to check, not a verdict.
 *
 * Node-only (reads files).
 */

import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { scanText } from './scanner.ts';
import { SCAN_SEVERITIES, type ScanSeverity } from './types.ts';

export interface CodeRule {
  id: string;
  severity: ScanSeverity;
  message: string;
  pattern: RegExp;
  /** Source files only (not Markdown, JSON or other config) */
  codeOnly?: boolean;
}

export interface CodeScanFinding {
  rule: string;
  severity: ScanSeverity;
  /** Relative to the scanned root, with forward slashes */
  file: string;
  line: number;
  message: string;
  excerpt: string;
}

export interface CodeScanResult {
  fileCount: number;
  /** Most severe first, at most `maxFindings` */
  findings: CodeScanFinding[];
  /** Findings left out by the cap */
  omitted: number;
  /** The file limit was reached before the walk ended */
  truncated: boolean;
}

export interface CodeScanOptions {
  /** Scan only these files (relative to the root), e.g. a change set */
  files?: readonly string[];
  maxFiles?: number;
  maxFindings?: number;
}

export const CODE_RULES: readonly CodeRule[] = [
  { id: 'secret.aws-access-key', severity: 'critical', message: 'AWS access key in the code', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'secret.private-key', severity: 'critical', message: 'Private key in the code', pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/ },
  { id: 'secret.api-token', severity: 'high', message: 'API token in the code', pattern: /\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}|[sr]k_live_[0-9A-Za-z]{20,}|gh[pousr]_[A-Za-z0-9]{36,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35})\b/ },
  { id: 'secret.hardcoded-password', severity: 'medium', message: 'Hard-coded password or secret', pattern: /\b(?:password|passwd|pwd|secret|api_?key|access_?token|auth_?token)\s*[:=]\s*['"][^'"\s$<{]{6,}['"]/i },
  { id: 'code.shell-injection', severity: 'high', message: 'Shell command built from variables (command injection)', pattern: /\b(?:exec|execSync|spawnSync|spawn)\s*\(\s*`[^`]*\$\{|\bshell\s*=\s*True\b|\bos\.system\s*\(|\bos\.popen\s*\(/, codeOnly: true },
  { id: 'code.sql-concatenation', severity: 'high', message: 'SQL built by string concatenation or interpolation (SQL injection)', pattern: /\b(?:SELECT\s[^\n]{0,80}?\sFROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b[^\n]{0,120}?(?:\$\{|["'`]\s*\+\s*[A-Za-z_]|\{[A-Za-z_]\w*\}|%s["']\s*%)/, codeOnly: true },
  { id: 'code.eval', severity: 'medium', message: 'Dynamic code execution (eval / new Function)', pattern: /(?<![\w.])eval\s*\(|\bnew\s+Function\s*\(/, codeOnly: true },
  { id: 'code.unsafe-deserialization', severity: 'high', message: 'Unsafe deserialization of possibly untrusted data', pattern: /\bpickle\.loads?\s*\(|\byaml\.load\s*\((?![^)]*SafeLoader)|\bunserialize\s*\(|\bMarshal\.load\b/, codeOnly: true },
  { id: 'code.html-injection', severity: 'medium', message: 'HTML written from code (cross-site scripting risk)', pattern: /\.innerHTML\s*=(?!=)|\bdangerouslySetInnerHTML\b|\bdocument\.write\s*\(/, codeOnly: true },
  { id: 'code.tls-disabled', severity: 'high', message: 'TLS certificate checks turned off', pattern: /\brejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|\bverify\s*=\s*False\b|\bInsecureSkipVerify\s*:\s*true/ },
  { id: 'code.weak-hash', severity: 'low', message: 'Weak hash (MD5 or SHA-1); not for passwords or signatures', pattern: /\bcreateHash\(\s*['"](?:md5|sha1)['"]|\bhashlib\.(?:md5|sha1)\s*\(|MessageDigest\.getInstance\(\s*"(?:MD5|SHA-?1)"/i, codeOnly: true },
];

/** Install-scanner categories that also matter in a project's code */
const INSTALL_RULE_CATEGORIES = new Set(['credentials', 'exfiltration', 'dangerous-shell', 'reverse-shell']);

const SKIPPED_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'out', '.next', '.nuxt', 'coverage', 'vendor', 'target', '__pycache__', '.venv', 'venv', '.turbo', '.cache', 'release', 'bower_components']);
const SKIPPED_FILES = new Set(['package-lock.json', 'bun.lock', 'bun.lockb', 'yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock', 'poetry.lock', 'composer.lock', 'Gemfile.lock', 'go.sum']);
const CODE_EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts', '.py', '.rb', '.php', '.go', '.rs', '.java', '.kt', '.kts', '.scala', '.cs', '.c', '.cc', '.cpp', '.h', '.hpp', '.swift', '.m', '.sh', '.bash', '.zsh', '.ps1', '.pl', '.lua', '.vue', '.svelte', '.astro', '.html', '.htm', '.sql', '.dart', '.ex', '.exs', '.erl', '.clj', '.groovy', '.r']);
const CONFIG_EXTENSIONS = new Set(['.json', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.env', '.properties', '.xml', '.tf', '.tfvars', '.md', '.txt', '.dockerfile', '.gradle']);
const CONFIG_NAMES = new Set(['Dockerfile', 'Makefile', '.env', '.npmrc', '.pypirc', 'docker-compose.yml', 'Procfile']);

const MAX_FILE_BYTES = 512 * 1024;
const DEFAULT_MAX_FILES = 3000;
const DEFAULT_MAX_FINDINGS = 60;
const MAX_MATCHES_PER_RULE_PER_FILE = 3;

function isScannable(name: string): boolean {
  if (SKIPPED_FILES.has(name) || /\.min\.(?:js|css)$/.test(name) || name.endsWith('.map')) return false;
  const ext = extname(name).toLowerCase();
  return CODE_EXTENSIONS.has(ext) || CONFIG_EXTENSIONS.has(ext) || CONFIG_NAMES.has(name) || name.startsWith('.env');
}

function isCodeFile(name: string): boolean {
  return CODE_EXTENSIONS.has(extname(name).toLowerCase());
}

function walk(root: string, maxFiles: number): { files: string[]; truncated: boolean } {
  const files: string[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) stack.push(full);
      } else if (entry.isFile() && isScannable(entry.name)) {
        if (files.length >= maxFiles) return { files, truncated: true };
        files.push(full);
      }
    }
  }
  return { files, truncated: false };
}

function readText(path: string): string | null {
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
    const fd = openSync(path, 'r');
    try {
      const probe = Buffer.alloc(Math.min(stat.size, 8192));
      readSync(fd, probe, 0, probe.length, 0);
      if (probe.includes(0)) return null;
    } finally {
      closeSync(fd);
    }
    return readFileSync(path, 'utf-8');
  } catch {
    return null;
  }
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function lineOf(starts: number[], index: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function excerpt(text: string, starts: number[], line: number): string {
  const start = starts[line - 1] ?? 0;
  const end = starts[line] ?? text.length;
  const value = text.slice(start, end).trim().replace(/\s+/g, ' ');
  return value.length > 160 ? `${value.slice(0, 157)}...` : value;
}

const GLOBAL_CODE_RULES = CODE_RULES.map(rule => ({ rule, regex: new RegExp(rule.pattern.source, `${rule.pattern.flags.replace('g', '')}g`) }));

/** Run the code rules (and the install scanner's credential and shell rules) on one file's text */
export function scanCodeText(text: string, file: string): CodeScanFinding[] {
  const findings: CodeScanFinding[] = [];
  const starts = lineStarts(text);
  const name = file.split('/').pop() ?? file;
  const code = isCodeFile(name);
  for (const { rule, regex } of GLOBAL_CODE_RULES) {
    if (rule.codeOnly && !code) continue;
    regex.lastIndex = 0;
    let count = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const line = lineOf(starts, match.index);
      findings.push({ rule: rule.id, severity: rule.severity, file, line, message: rule.message, excerpt: excerpt(text, starts, line) });
      if (++count >= MAX_MATCHES_PER_RULE_PER_FILE) break;
      if (regex.lastIndex === match.index) regex.lastIndex++;
    }
  }
  for (const finding of scanText(text, file)) {
    if (!(INSTALL_RULE_CATEGORIES as Set<string>).has(finding.category)) continue;
    findings.push({ rule: finding.rule, severity: finding.severity, file, line: finding.line ?? 1, message: finding.message, excerpt: finding.excerpt ?? '' });
  }
  // A line a specific secret rule caught (an AWS key, a private key, an API token) is not reported
  // again as a generic "hard-coded secret": a Stripe live key showed as HIGH and as MEDIUM on one line
  const specificSecretLines = new Set(findings.filter(f => f.rule.startsWith('secret.') && f.rule !== GENERIC_SECRET_RULE).map(f => f.line));
  return findings.filter(f => f.rule !== GENERIC_SECRET_RULE || !specificSecretLines.has(f.line));
}

const GENERIC_SECRET_RULE = 'secret.hardcoded-password';

function toPosix(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/');
}

/** Scan a project folder (or the listed files in it) for security leads */
export function scanProjectCode(root: string, options: CodeScanOptions = {}): CodeScanResult {
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxFindings = options.maxFindings ?? DEFAULT_MAX_FINDINGS;
  let paths: string[];
  let truncated = false;
  if (options.files) {
    paths = options.files
      .map(f => join(root, f))
      .filter(full => {
        const rel = relative(root, full);
        return !!rel && !rel.startsWith('..') && isScannable(rel.split(/[\\/]/).pop() ?? rel);
      });
    if (paths.length > maxFiles) {
      paths = paths.slice(0, maxFiles);
      truncated = true;
    }
  } else {
    ({ files: paths, truncated } = walk(root, maxFiles));
  }
  const all: CodeScanFinding[] = [];
  let fileCount = 0;
  for (const path of paths) {
    const text = readText(path);
    if (text === null) continue;
    fileCount++;
    all.push(...scanCodeText(text, toPosix(relative(root, path))));
  }
  const rank = (s: ScanSeverity) => SCAN_SEVERITIES.indexOf(s);
  all.sort((a, b) => rank(a.severity) - rank(b.severity) || a.file.localeCompare(b.file) || a.line - b.line);
  return { fileCount, findings: all.slice(0, maxFindings), omitted: Math.max(0, all.length - maxFindings), truncated };
}
