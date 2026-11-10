/**
 * MSH-08 `security_scan`: the scan of one diff scope keeps only the findings on changed lines.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  callLimitResult,
  formatSecurityScanResult,
  parseChangedLines,
  runDiffSecurityScan,
  type SecurityScanResult,
} from '../diff-scan.ts';

const AWS_KEY = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
const dirs: string[] = [];

function write(root: string, file: string, content: string): void {
  mkdirSync(join(root, file, '..'), { recursive: true });
  writeFileSync(join(root, file), content);
}

function git(root: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf-8' }).trim();
}

/** A repo whose first commit already has a key on line 1 (not part of any later diff) */
function repo(): string {
  const root = mkdtempSync(join(tmpdir(), 'diff-scan-'));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  write(root, 'src/old.ts', `export const old = "${AWS_KEY}"\nexport const a = 1\n`);
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'first');
  return root;
}

function ok(result: ReturnType<typeof runDiffSecurityScan>): SecurityScanResult {
  if ('error' in result) throw new Error(result.error);
  return result;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('parseChangedLines', () => {
  it('reads the new-side lines of each hunk', () => {
    const diff = '+++ b/a.ts\n@@ -1,0 +2,3 @@\n+x\n@@ -9 +12 @@\n+y\n+++ /dev/null\n@@ -1 +0,0 @@\n';
    expect([...parseChangedLines(diff).get('a.ts')!]).toEqual([2, 3, 4, 12]);
    expect(parseChangedLines(diff).size).toBe(1);
  });
});

describe('runDiffSecurityScan', () => {
  it('staged: lists the finding on the changed line and counts the old one as outside the diff', () => {
    const root = repo();
    write(root, 'src/old.ts', `export const old = "${AWS_KEY}"\nexport const a = 2\nexport const k = "${AWS_KEY}"\n`);
    git(root, 'add', '.');
    const result = ok(runDiffSecurityScan(root, { scope: 'staged' }));
    expect(result.status).toBe('ok');
    expect(result.scanners).toEqual([{ name: 'Nexgile rules', status: 'ok', findings: 1 }]);
    expect(result.findings.map(f => [f.path, f.line, f.rule, f.severity])).toEqual([['src/old.ts', 3, 'secret.aws-access-key', 'critical']]);
    expect(result.omitted.outsideDiff).toBe(1);
  });

  it('uncommitted: scans untracked files whole, and staged leaves them out', () => {
    const root = repo();
    write(root, 'src/new.ts', `export const n = "${AWS_KEY}"\n`);
    expect(ok(runDiffSecurityScan(root, { scope: 'uncommitted' })).findings.map(f => f.path)).toEqual(['src/new.ts']);
    expect(ok(runDiffSecurityScan(root, { scope: 'staged' })).findings).toEqual([]);
  });

  it('commit and branch need object IDs, and refs starting with "-" are refused', () => {
    const root = repo();
    const base = git(root, 'rev-parse', 'HEAD');
    write(root, 'src/c.ts', `export const c = "${AWS_KEY}"\n`);
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'second');
    const head = git(root, 'rev-parse', 'HEAD');
    expect(ok(runDiffSecurityScan(root, { scope: 'commit', commit: head })).findings.map(f => f.path)).toEqual(['src/c.ts']);
    expect(ok(runDiffSecurityScan(root, { scope: 'branch', base })).findings.map(f => f.path)).toEqual(['src/c.ts']);
    expect(runDiffSecurityScan(root, { scope: 'commit', commit: '--output=x' })).toEqual({ error: expect.stringContaining('starts with "-"') });
    expect(runDiffSecurityScan(root, { scope: 'branch' })).toEqual({ error: expect.stringContaining('needs base') });
    expect(runDiffSecurityScan(root, { scope: 'commit', commit: 'main' })).toEqual({ error: expect.stringContaining('not a commit object ID') });
    expect(runDiffSecurityScan(root, { scope: 'unpushed' })).toEqual({ error: expect.stringContaining('no upstream') });
  });

  it('is degraded outside a git repository', () => {
    const root = mkdtempSync(join(tmpdir(), 'diff-scan-'));
    dirs.push(root);
    expect(ok(runDiffSecurityScan(root, { scope: 'staged' }))).toMatchObject({ status: 'degraded', degradedReason: 'not_a_git_repo' });
  });

  it('wraps the result as untrusted scanner output and reports the call limit', () => {
    const text = formatSecurityScanResult(callLimitResult('staged', 4));
    expect(text).toStartWith('<untrusted_scanner_output>\n');
    expect(text).toContain('"status": "call_limit_reached"');
    expect(text).toContain('already run security_scan 4 times');
    expect(formatSecurityScanResult({ error: 'nope' })).toBe('nope');
  });
});
