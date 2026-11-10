/**
 * `security_scan` (MSH-08): the scan `/security-review` calls once it has gathered the diff. The
 * backend runs the app's rules over the changed files and keeps the findings on changed lines;
 * the result comes back wrapped in `<untrusted_scanner_output>`.
 */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export interface SecurityScanToolArgs {
  scope: string;
  base?: string | null;
  commit?: string | null;
}

/** null, blank and the string "null" all mean "not given" */
function given(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && text !== 'null' ? text : null;
}

export async function handleSecurityScan(ctx: SessionToolContext, args: SecurityScanToolArgs): Promise<ToolResult> {
  if (!ctx.securityScan) return errorResponse('security_scan is not available in this context.');
  const scope = typeof args.scope === 'string' ? args.scope.trim() : '';
  if (!scope) return errorResponse('Give the scope to scan: uncommitted, staged, unpushed, branch or commit.');
  try {
    const result = await ctx.securityScan({ scope, base: given(args.base), commit: given(args.commit) });
    return result.ok ? successResponse(result.text) : errorResponse(result.error);
  } catch (error) {
    return errorResponse(`The scan failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
