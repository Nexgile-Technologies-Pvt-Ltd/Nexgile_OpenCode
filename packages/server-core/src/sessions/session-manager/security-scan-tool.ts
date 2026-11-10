/**
 * `security_scan` session tool (MSH-08): the scan the ported `/security-review` prompt calls once
 * per review. It runs the app's rules over the session project's diff (`runDiffSecurityScan`) and
 * returns the result in `<untrusted_scanner_output>`. Each `/security-review` run may scan
 * `SECURITY_SCAN_MAX_CALLS_PER_TASK` times, which bounds `--until-clean`; a new run starts the
 * count again.
 */

import {
  SECURITY_SCAN_MAX_CALLS_PER_TASK,
  SECURITY_SCAN_SCOPES,
  callLimitResult,
  formatSecurityScanResult,
  runDiffSecurityScan,
  type SecurityScanScope,
} from '@nexgile/shared/security-scan/diff-scan'

const scansRun = new Map<string, number>()

/** A `/security-review` run starts: its scans count from zero */
export function resetSecurityScanCount(sessionId: string): void {
  scansRun.delete(sessionId)
}

export interface SecurityScanToolArgs {
  scope: string
  base?: string | null
  commit?: string | null
}

/** Run one scan for a session's agent; the text is the tool result */
export function runSecurityScanForAgent(sessionId: string, projectRoot: string, args: SecurityScanToolArgs): { ok: true; text: string } | { ok: false; error: string } {
  if (!(SECURITY_SCAN_SCOPES as readonly string[]).includes(args.scope)) {
    return { ok: false, error: `Unknown scope "${String(args.scope)}". Use one of: ${SECURITY_SCAN_SCOPES.join(', ')}.` }
  }
  const scope = args.scope as SecurityScanScope
  const used = scansRun.get(sessionId) ?? 0
  if (used >= SECURITY_SCAN_MAX_CALLS_PER_TASK) {
    return { ok: true, text: formatSecurityScanResult(callLimitResult(scope, SECURITY_SCAN_MAX_CALLS_PER_TASK)) }
  }
  const result = runDiffSecurityScan(projectRoot, { scope, base: args.base ?? null, commit: args.commit ?? null })
  if ('error' in result) return { ok: false, error: result.error }
  scansRun.set(sessionId, used + 1)
  return { ok: true, text: formatSecurityScanResult(result) }
}
