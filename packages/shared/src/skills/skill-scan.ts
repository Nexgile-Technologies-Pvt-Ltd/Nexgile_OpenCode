/**
 * The install scan a marketplace skill gets before it is installed or updated
 * (SKL-04, #181). Browser-safe: the renderer's scan card reads these.
 *
 * Shapes ported from the Coding Agent's `packages/types/src/skill-scan.ts`
 * (f23a485). The findings come from OpenCode's own security scanner (#66,
 * `security-scan/`): its Critical and High findings count as High, Medium as
 * Medium, Low and Info as Low.
 *
 * Everything a finding carries was read from the package, so it is data: every
 * surface renders it as plain text.
 */

import type { SkillsPolicyScanLevel } from './skills-policy.ts';

export const SKILL_SCAN_SEVERITIES = ['high', 'medium', 'low'] as const;
export type SkillScanSeverity = (typeof SKILL_SCAN_SEVERITIES)[number];

/** Longest `match` a finding carries */
export const SKILL_SCAN_MATCH_MAX_CHARS = 200;

export interface SkillScanFinding {
  severity: SkillScanSeverity;
  /** The rule, e.g. `shell.pipe-to-shell` */
  ruleId: string;
  /** What found it: `nexgile-security-scan` */
  source: string;
  /** Relative to the skill folder, forward slashes */
  file: string;
  /** 1-based; 0 when the finding is about the whole file */
  line: number;
  /** The matched text, hidden characters made visible, at most 200 characters */
  match: string;
  /** One line on why it matters */
  reason: string;
  /** On an update: not found in the installed version's scan */
  isNew?: boolean;
}

export interface SkillScanSummary {
  version: 1;
  scannedAt: number;
  durationMs: number;
  /** Files read, and their total size in bytes */
  files: number;
  bytes: number;
  /** Every finding, by severity */
  counts: { high: number; medium: number; low: number };
  /** Highest severity first, then by file and line */
  findings: SkillScanFinding[];
  /** More findings than `findings` holds */
  truncated?: boolean;
  /** A short key per finding, so an update can mark what is new since this scan */
  keys?: string[];
  /** The `scanBeforeInstall` level in force when it ran */
  policy?: SkillsPolicyScanLevel;
}

/** What the scan lets an install or update do */
export type SkillScanGate =
  | { kind: 'clear' }
  /** High findings: Install waits for "I have read these findings and want to install it anyway" */
  | { kind: 'needs-acceptance'; high: number }
  /** High findings under `block-high`: refused, with no tick offered */
  | { kind: 'blocked'; high: number };

/** The gate a summary sets under a level: one rule for the host and the app */
export function skillScanGate(summary: SkillScanSummary | undefined, level: SkillsPolicyScanLevel): SkillScanGate {
  const high = summary?.counts.high ?? 0;
  if (level === 'off' || high === 0) return { kind: 'clear' };
  return level === 'block-high' ? { kind: 'blocked', high } : { kind: 'needs-acceptance', high };
}

/** Whether the scan lets Install go ahead (the tick counts only under `warn`) */
export function skillScanAllows(summary: SkillScanSummary | undefined, level: SkillsPolicyScanLevel | undefined, accepted: boolean): boolean {
  const gate = skillScanGate(summary, level ?? summary?.policy ?? 'warn');
  return gate.kind === 'clear' || (gate.kind === 'needs-acceptance' && accepted);
}

/** Progress of one scan, for the progress line beside Cancel */
export interface SkillScanProgress {
  /** `download`: fetching the files; `rules`: the security scan, file by file */
  phase: 'download' | 'rules';
  done: number;
  total: number;
}

/** The push a running preview, install or update sends with its `requestId` */
export interface SkillScanProgressEvent {
  requestId: string;
  progress: SkillScanProgress;
}
