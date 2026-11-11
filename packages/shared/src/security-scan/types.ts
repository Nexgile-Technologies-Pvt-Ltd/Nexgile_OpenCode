/**
 * Security scan of plugins and skills on install (#66). Types are shared with
 * the renderer, which shows the findings in a review step before the install
 * completes.
 */

export type ScanSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

/** Severities from most to least serious */
export const SCAN_SEVERITIES: readonly ScanSeverity[] = ['critical', 'high', 'medium', 'low', 'info'];

export type ScanCategory =
  | 'prompt-injection'
  | 'hidden-text'
  | 'obfuscation'
  | 'exfiltration'
  | 'dangerous-shell'
  | 'credentials'
  | 'reverse-shell'
  | 'persistence'
  | 'mcp-server'
  | 'insecure-transport'
  | 'binary'
  | 'symlink'
  | 'large-file'
  | 'permissions'
  | 'hooks';

export interface ScanFinding {
  /** Rule id, e.g. "shell.pipe-to-shell" */
  rule: string;
  severity: ScanSeverity;
  category: ScanCategory;
  /** File relative to the scanned folder ('.' for the package itself) */
  file: string;
  /** 1-based line of the match, for text files */
  line?: number;
  message: string;
  /** The matching text, shortened, with hidden characters made visible */
  excerpt?: string;
}

/**
 * What happens with a scan:
 * - clean: nothing above "low"; the install goes straight through
 * - review: medium or high findings; the user confirms before it installs
 * - blocked: critical findings; installs only when the user overrides (and policy allows it)
 */
export type ScanVerdict = 'clean' | 'review' | 'blocked';

export interface SecurityScanReport {
  /** Version of the rules, so an old report can be told apart */
  scannerVersion: number;
  scannedAt: number;
  kind: 'plugin' | 'skill';
  name: string;
  fileCount: number;
  totalBytes: number;
  verdict: ScanVerdict;
  counts: Record<ScanSeverity, number>;
  /** Most serious first; capped (see `truncated`) */
  findings: ScanFinding[];
  truncated?: boolean;
  /** Hash of the scanned files: an "Install anyway" applies only to this exact content */
  contentHash: string;
}

/** Organization policy for scan results (managed-catalog.json `security`) */
export interface ScanPolicy {
  /** false: packages with critical findings cannot be installed, even with "Install anyway" (default true) */
  allowOverride: boolean;
}

/** How a scan decides an install */
export interface ScanDecision {
  /** The user has to look at the findings first */
  requiresReview: boolean;
  /** Critical findings */
  blocked: boolean;
  /** Whether "Install anyway" is possible */
  overrideAllowed: boolean;
}
