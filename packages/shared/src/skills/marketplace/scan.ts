/**
 * The marketplace's install scan (SKL-04, #181). Node-only.
 *
 * Runs OpenCode's security scanner (#66, `security-scan/scanner.ts`) over the
 * files an install or update would write (the pinned preview folder) and
 * shapes the report as the Coding Agent's scan summary (`skill-scan.ts`), so
 * the app can show the reference scan card. The finding keys and the
 * new-since-installed marking follow the reference's `scan/scanPackage.ts`
 * (f23a485).
 */

import { createHash } from 'crypto';
import { lstatSync, readdirSync } from '../../utils/guarded-fs.ts';
import { join } from 'path';
import { scanPackage } from '../../security-scan/scanner.ts';
import type { ScanSeverity } from '../../security-scan/types.ts';
import {
  SKILL_SCAN_MATCH_MAX_CHARS,
  type SkillScanFinding,
  type SkillScanProgress,
  type SkillScanSeverity,
  type SkillScanSummary,
} from '../skill-scan.ts';
import type { SkillsPolicyScanLevel } from '../skills-policy.ts';

/** What found it, as the card's rule line says */
export const SKILL_SCAN_SOURCE = 'nexgile-security-scan';

const SEVERITY_OF: Record<ScanSeverity, SkillScanSeverity> = {
  critical: 'high',
  high: 'high',
  medium: 'medium',
  low: 'low',
  info: 'low',
};

/** A short key for a finding: same rule, file and match = the same finding */
export function findingKey(finding: Pick<SkillScanFinding, 'ruleId' | 'file' | 'match'>): string {
  return createHash('sha256')
    .update(`${finding.ruleId}\0${finding.file}\0${finding.match.replace(/\s+/g, ' ').trim()}`)
    .digest('hex')
    .slice(0, 16);
}

/** Files under `dir` (what the progress line counts against) */
function countFiles(dir: string): number {
  let count = 0;
  const walk = (abs: string) => {
    let entries: string[];
    try {
      entries = readdirSync(abs);
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(abs, entry);
      try {
        const stat = lstatSync(path);
        if (stat.isDirectory()) walk(path);
        else count++;
      } catch {
        // Gone meanwhile
      }
    }
  };
  walk(dir);
  return count;
}

export class SkillScanCancelled extends Error {
  constructor() {
    super('The scan was cancelled.');
    this.name = 'SkillScanCancelled';
  }
}

export interface SkillScanOptions {
  signal?: AbortSignal;
  onProgress?: (progress: SkillScanProgress) => void;
  now?: () => number;
}

/**
 * Scan a skill folder. Resolves to the summary with every finding's key (kept
 * in the install marker); `shownScan` drops them for the app.
 */
export async function scanSkillFolder(dir: string, name: string, level: SkillsPolicyScanLevel, opts: SkillScanOptions = {}): Promise<SkillScanSummary> {
  const now = opts.now ?? Date.now;
  const started = now();
  if (opts.signal?.aborted) throw new SkillScanCancelled();
  const total = countFiles(dir);
  let done = 0;
  opts.onProgress?.({ phase: 'rules', done, total });
  // Let a Cancel that is already on its way arrive first
  await new Promise(resolve => setImmediate(resolve));
  if (opts.signal?.aborted) throw new SkillScanCancelled();
  const report = scanPackage(dir, {
    kind: 'skill',
    name,
    onFile: () => {
      done++;
      opts.onProgress?.({ phase: 'rules', done, total: Math.max(total, done) });
    },
  });
  if (opts.signal?.aborted) throw new SkillScanCancelled();
  const findings: SkillScanFinding[] = report.findings.map(finding => ({
    severity: SEVERITY_OF[finding.severity],
    ruleId: finding.rule,
    source: SKILL_SCAN_SOURCE,
    file: finding.file,
    line: finding.line ?? 0,
    match: (finding.excerpt ?? '').slice(0, SKILL_SCAN_MATCH_MAX_CHARS),
    reason: finding.message,
  }));
  const counts = { high: 0, medium: 0, low: 0 };
  for (const [severity, count] of Object.entries(report.counts) as Array<[ScanSeverity, number]>) {
    counts[SEVERITY_OF[severity]] += count;
  }
  opts.onProgress?.({ phase: 'rules', done: Math.max(total, done), total: Math.max(total, done) });
  return {
    version: 1,
    scannedAt: report.scannedAt,
    durationMs: Math.max(0, now() - started),
    files: report.fileCount,
    bytes: report.totalBytes,
    counts,
    findings,
    ...(report.truncated ? { truncated: true } : {}),
    keys: findings.map(findingKey),
    policy: level,
  };
}

/** Mark the findings an installed version's scan did not have ('unknown': all of them) */
export function markNewFindings(summary: SkillScanSummary, baseline: readonly string[] | 'unknown'): SkillScanSummary {
  const known = baseline === 'unknown' ? undefined : new Set(baseline);
  return {
    ...summary,
    findings: summary.findings.map(finding => {
      const { isNew: _isNew, ...rest } = finding;
      return !known || !known.has(findingKey(finding)) ? { ...rest, isNew: true } : rest;
    }),
  };
}

/** What the install marker keeps: the keys, no `isNew` */
export function storedScan(summary: SkillScanSummary): SkillScanSummary {
  return { ...summary, findings: summary.findings.map(({ isNew: _isNew, ...finding }) => finding) };
}

/** What the app gets: no keys */
export function shownScan(summary: SkillScanSummary): SkillScanSummary {
  const { keys: _keys, ...shown } = summary;
  return shown;
}

/** A summary read back from a marker, or undefined */
export function parseStoredScan(value: unknown): SkillScanSummary | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const scan = value as Partial<SkillScanSummary>;
  if (scan.version !== 1 || !scan.counts || !Array.isArray(scan.findings)) return undefined;
  if (typeof scan.counts.high !== 'number' || typeof scan.counts.medium !== 'number' || typeof scan.counts.low !== 'number') return undefined;
  return scan as SkillScanSummary;
}
