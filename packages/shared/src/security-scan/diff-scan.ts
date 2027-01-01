/**
 * `security_scan` (MSH-08): the scan `/security-review` calls once per review, as the Coding
 * Agent's tool of that name does. It reads the change set of one review scope with git, runs the
 * app's own rules (`code-scan.ts`) over the changed files on disk, and keeps only the findings on
 * the lines the change touched. Findings elsewhere in those files are counted under
 * `omitted.outsideDiff` and not listed: pre-existing issues are out of a review's scope.
 *
 * The result has the reference's shape (`scanners`, `findings`, `approximate`, `skipped`,
 * `suppressed`, `omitted`, `status` / `degradedReason`), so the ported `/security-review` prompt
 * reads it as written. Only one scanner runs here: "Nexgile rules" (pattern rules for secrets,
 * injection, unsafe deserialization, disabled TLS checks and the install scanner's credential and
 * shell rules). No external scanner is listed, because none ran.
 *
 * Node-only (runs git, reads files).
 */

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { programOnPath } from '@nexgile/session-tools-core/program-on-path';
import { gitProgramOf, gitRestsText } from '../git/own-programs.ts';
import { scanCodeText } from './code-scan.ts';
import { SCAN_SEVERITIES, type ScanSeverity } from './types.ts';
import { readProjectBytes } from '../agent/core/project-files.ts';

export { SECURITY_SCAN_MAX_CALLS_PER_TASK } from '../slash-commands/reference/security-scan-limits.ts';

export const SECURITY_SCAN_SCOPES = ['staged', 'unpushed', 'uncommitted', 'branch', 'commit'] as const;
export type SecurityScanScope = typeof SECURITY_SCAN_SCOPES[number];

export interface SecurityScanArgs {
  scope: SecurityScanScope;
  /** Merge-base object ID (branch, and unpushed without an upstream) */
  base?: string | null;
  /** Commit object ID (commit scope) */
  commit?: string | null;
}

/** The name the one scanner is reported under */
export const NEXGILE_RULES_SCANNER = 'Nexgile rules';

/** Files larger than this are not read by the scanner */
const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Findings listed at most (most severe first) */
const MAX_FINDINGS = 200;
const GIT_TIMEOUT_MS = 20_000;

export interface SecurityScanFindingOut {
  scanner: string;
  rule: string;
  severity: ScanSeverity;
  path: string;
  line: number;
  message: string;
  excerpt?: string;
}

export interface SecurityScanResult {
  status: 'ok' | 'degraded' | 'call_limit_reached';
  degradedReason?: 'not_a_git_repo' | 'folder_not_trusted' | 'no_scanners';
  detail?: string;
  scope: SecurityScanScope;
  scanners: Array<{ name: string; status: 'ok' | 'skipped' | 'failed'; findings: number; detail?: string; incomplete?: boolean }>;
  findings: SecurityScanFindingOut[];
  /** Files whose content on disk is not the reviewed version */
  approximate: string[];
  /** Changed files the scanner did not read, with why */
  skipped: Array<{ path: string; reason: 'deleted' | 'binary' | 'too_large' | 'symlink' | 'unreadable'; detail?: string }>;
  skippedCount: number;
  /** Findings an ignore comment silenced (none: the app's rules have no ignore comments) */
  suppressed: SecurityScanFindingOut[];
  omitted: { outsideDiff: number; overLimit: number };
}

/** An error the model is told to act on (refused ref, no upstream…) */
export interface SecurityScanError {
  error: string;
}

/** Ask git; null when it fails */
export type GitRunner = (args: string[]) => string | null;

export function createGitRunner(cwd: string): GitRunner {
  return (args) => {
    if (gitProgramOf(cwd, args)) return null;
    try {
      return execFileSync(programOnPath('git'), ['-c', 'core.quotepath=false', ...args], {
        cwd,
        encoding: 'utf-8',
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      return null;
    }
  };
}

/** New-side line numbers each file's diff touches (from `git diff -U0`); `null` set = every line (a new file) */
export function parseChangedLines(diff: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  let current: Set<number> | null = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      const target = line.slice(4).trim();
      if (target === '/dev/null') {
        current = null;
        continue;
      }
      const path = target.replace(/^"?b\//, '').replace(/"$/, '');
      current = out.get(path) ?? new Set<number>();
      out.set(path, current);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk && current) {
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      for (let i = 0; i < count; i++) current.add(start + i);
    }
  }
  return out;
}

/** Files a `git diff --name-status` lists as deleted */
function deletedFiles(nameStatus: string): string[] {
  return nameStatus.split('\n').map(l => l.split('\t')).filter(p => p[0]?.startsWith('D') && p[1]).map(p => p[1]!);
}

const OBJECT_ID = /^[0-9a-f]{7,64}$/i;

function refusedRef(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.startsWith('-')) return `the ref "${value}" starts with "-" and was refused`;
  return null;
}

/** The change set of one scope: changed lines per file, deleted files, files read from disk only approximately */
function changeSet(git: GitRunner, root: string, args: SecurityScanArgs): SecurityScanError | {
  changed: Map<string, Set<number>>;
  deleted: string[];
  approximate: string[];
  /** Read this blob instead of the disk (commit scope at HEAD reads the disk) */
} {
  const refused = refusedRef(args.base) ?? refusedRef(args.commit);
  if (refused) return { error: `${refused}. Validate the target as the prompt says and call security_scan again, or continue without scanner findings.` };
  const untracked = () => (git(['ls-files', '--others', '--exclude-standard']) ?? '').split('\n').map(s => s.trim()).filter(Boolean);
  const addWhole = (changed: Map<string, Set<number>>, files: string[]) => {
    for (const file of files) changed.set(file, new Set([Number.POSITIVE_INFINITY]));
  };
  switch (args.scope) {
    case 'staged': {
      const diff = git(['diff', '--cached', '-U0', '--no-color', '--no-ext-diff']);
      if (diff === null) return { error: 'git diff --cached failed. Continue without scanner findings.' };
      const changed = parseChangedLines(diff);
      const unstaged = new Set((git(['diff', '--name-only']) ?? '').split('\n').map(s => s.trim()).filter(Boolean));
      return { changed, deleted: deletedFiles(git(['diff', '--cached', '--name-status']) ?? ''), approximate: [...changed.keys()].filter(f => unstaged.has(f)) };
    }
    case 'uncommitted': {
      const hasHead = git(['rev-parse', '--verify', '--quiet', 'HEAD']) !== null;
      const diff = git(hasHead ? ['diff', 'HEAD', '-U0', '--no-color', '--no-ext-diff'] : ['diff', '--cached', '-U0', '--no-color', '--no-ext-diff']);
      if (diff === null) return { error: 'git diff HEAD failed. Continue without scanner findings.' };
      const changed = parseChangedLines(diff);
      addWhole(changed, untracked());
      return { changed, deleted: deletedFiles(git(hasHead ? ['diff', 'HEAD', '--name-status'] : ['diff', '--cached', '--name-status']) ?? ''), approximate: [] };
    }
    case 'unpushed': {
      let range: string;
      if (args.base) {
        if (!OBJECT_ID.test(args.base)) return { error: `base "${args.base}" is not an object ID. Pass the merge-base object ID git merge-base printed.` };
        range = `${args.base}..HEAD`;
      } else {
        if (git(['rev-parse', '--verify', '--quiet', '@{u}']) === null) {
          return { error: 'This branch has no upstream tracking ref. Resolve the default base, run git merge-base HEAD "<base>", and call security_scan again with base set to the object ID it printed.' };
        }
        range = '@{u}..HEAD';
      }
      const diff = git(['diff', range, '-U0', '--no-color', '--no-ext-diff']);
      if (diff === null) return { error: `git diff ${range} failed. Continue without scanner findings.` };
      const changed = parseChangedLines(diff);
      const dirty = new Set((git(['diff', 'HEAD', '--name-only']) ?? '').split('\n').map(s => s.trim()).filter(Boolean));
      return { changed, deleted: deletedFiles(git(['diff', range, '--name-status']) ?? ''), approximate: [...changed.keys()].filter(f => dirty.has(f)) };
    }
    case 'branch': {
      if (!args.base) return { error: 'The branch scope needs base: the object ID git merge-base HEAD "<base>" printed.' };
      if (!OBJECT_ID.test(args.base) || git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${args.base}^{commit}`]) === null) {
        return { error: `base "${args.base}" is not a commit object ID. Pass the merge-base object ID git merge-base printed.` };
      }
      const diff = git(['diff', args.base, '-U0', '--no-color', '--no-ext-diff']);
      if (diff === null) return { error: `git diff ${args.base} failed. Continue without scanner findings.` };
      const changed = parseChangedLines(diff);
      addWhole(changed, untracked());
      return { changed, deleted: deletedFiles(git(['diff', args.base, '--name-status']) ?? ''), approximate: [] };
    }
    case 'commit': {
      if (!args.commit) return { error: 'The commit scope needs commit: the object ID git rev-parse printed.' };
      if (!OBJECT_ID.test(args.commit) || git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${args.commit}^{commit}`]) === null) {
        return { error: `commit "${args.commit}" is not a commit object ID. Pass the object ID git rev-parse printed.` };
      }
      const parents = (git(['rev-list', '--parents', '-n', '1', args.commit]) ?? '').trim().split(/\s+/).slice(1);
      if (parents.length > 1) return { error: 'This is a merge commit; the scanners do not read merge commits. Continue without scanner findings.' };
      const diff = git(['show', '--format=', '-U0', '--no-color', '--no-ext-diff', args.commit]);
      if (diff === null) return { error: `git show ${args.commit} failed. Continue without scanner findings.` };
      const changed = parseChangedLines(diff);
      const head = (git(['rev-parse', 'HEAD']) ?? '').trim();
      const atHead = head.toLowerCase().startsWith(args.commit.toLowerCase()) || args.commit.toLowerCase().startsWith(head.toLowerCase());
      const dirty = new Set((git(['diff', 'HEAD', '--name-only']) ?? '').split('\n').map(s => s.trim()).filter(Boolean));
      return {
        changed,
        deleted: deletedFiles(git(['show', '--format=', '--name-status', args.commit]) ?? ''),
        approximate: [...changed.keys()].filter(f => !atHead || dirty.has(f)),
      };
    }
  }
}

/** Run the scan of one scope. Returns the result, or an error the model should act on. */
export function runDiffSecurityScan(root: string, args: SecurityScanArgs, git: GitRunner = createGitRunner(root)): SecurityScanResult | SecurityScanError {
  if (!(SECURITY_SCAN_SCOPES as readonly string[]).includes(args.scope)) {
    return { error: `Unknown scope "${String(args.scope)}". Use one of: ${SECURITY_SCAN_SCOPES.join(', ')}. A pull request is not scanned: it is not checked out.` };
  }
  const inside = git(['rev-parse', '--is-inside-work-tree']);
  const withoutChanges = (degradedReason: NonNullable<SecurityScanResult['degradedReason']>, detail: string): SecurityScanResult => ({
    status: 'degraded', degradedReason, detail,
    scope: args.scope, scanners: [], findings: [], approximate: [], skipped: [], skippedCount: 0, suppressed: [], omitted: { outsideDiff: 0, overLimit: 0 },
  });
  if (inside === null || inside.trim() !== 'true') return withoutChanges('not_a_git_repo', 'The project folder is not a git repository, so there is no change set to scan.');
  const program = gitProgramOf(root);
  if (program) return withoutChanges('folder_not_trusted', gitRestsText(program));
  const set = changeSet(git, root, args);
  if ('error' in set) return set;

  const findings: SecurityScanFindingOut[] = [];
  const skipped: SecurityScanResult['skipped'] = set.deleted.map(path => ({ path, reason: 'deleted' as const }));
  let outsideDiff = 0;
  for (const [file, lines] of set.changed) {
    if (set.deleted.includes(file)) continue;
    const full = join(root, file);
    let text: string;
    try {
      if (!existsSync(full)) { skipped.push({ path: file, reason: 'deleted' }); continue; }
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) { skipped.push({ path: file, reason: 'symlink', detail: file }); continue; }
      if (stat.size > MAX_FILE_BYTES) { skipped.push({ path: file, reason: 'too_large' }); continue; }
      const buffer = readProjectBytes(full);
      if (buffer.includes(0)) { skipped.push({ path: file, reason: 'binary' }); continue; }
      text = buffer.toString('utf-8');
    } catch {
      skipped.push({ path: file, reason: 'unreadable' });
      continue;
    }
    const whole = lines.has(Number.POSITIVE_INFINITY);
    for (const finding of scanCodeText(text, file)) {
      if (whole || lines.has(finding.line)) {
        findings.push({ scanner: NEXGILE_RULES_SCANNER, rule: finding.rule, severity: finding.severity, path: file, line: finding.line, message: finding.message, ...(finding.excerpt ? { excerpt: finding.excerpt } : {}) });
      } else {
        outsideDiff++;
      }
    }
  }
  const rank = (s: ScanSeverity) => SCAN_SEVERITIES.indexOf(s);
  findings.sort((a, b) => rank(a.severity) - rank(b.severity) || a.path.localeCompare(b.path) || a.line - b.line);
  const listed = findings.slice(0, MAX_FINDINGS);
  return {
    status: 'ok',
    scope: args.scope,
    scanners: [{ name: NEXGILE_RULES_SCANNER, status: 'ok', findings: findings.length }],
    findings: listed,
    approximate: set.approximate,
    skipped,
    skippedCount: skipped.length,
    suppressed: [],
    omitted: { outsideDiff, overLimit: findings.length - listed.length },
  };
}

/** The result once a `/security-review` run has used its scans: nothing is scanned */
export function callLimitResult(scope: SecurityScanScope, count: number): SecurityScanResult {
  return {
    status: 'call_limit_reached',
    detail: `This task has already run security_scan ${count} times, the most one task may. Nothing was scanned: report the findings still open from the last scan, and say the re-scan limit was reached.`,
    scope, scanners: [], findings: [], approximate: [], skipped: [], skippedCount: 0, suppressed: [], omitted: { outsideDiff: 0, overLimit: 0 },
  };
}

/** The tool result as the model reads it: the scan inside the untrusted envelope the prompt names */
export function formatSecurityScanResult(result: SecurityScanResult | SecurityScanError): string {
  if ('error' in result) return result.error;
  return `<untrusted_scanner_output>\n${JSON.stringify(result, null, 2)}\n</untrusted_scanner_output>`;
}
