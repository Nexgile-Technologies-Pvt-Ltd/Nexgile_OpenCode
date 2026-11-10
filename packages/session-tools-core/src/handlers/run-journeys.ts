/**
 * `run_journeys` (BRW-09): rerun saved end-to-end journeys (Playwright tests in the e2e folder)
 * per environment and return the pass/fail grid with page health. The backend runs them with the
 * project's own Playwright Test.
 */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export interface RunJourneysToolArgs {
  files: string[];
  environments?: string[] | null;
  devices?: Array<'desktop' | 'phone' | 'tablet'> | null;
  browsers?: Array<'chromium' | 'firefox' | 'webkit'> | null;
  base_url?: string | null;
  update_baselines?: boolean | null;
  not_checked?: Array<{ what: string; why: string; detail?: string | null }> | null;
}

export async function handleRunJourneys(ctx: SessionToolContext, args: RunJourneysToolArgs): Promise<ToolResult> {
  if (!ctx.runJourneys) return errorResponse('run_journeys is not available in this context.');
  const files = Array.isArray(args.files) ? args.files.filter((f): f is string => typeof f === 'string' && f.trim().length > 0) : [];
  if (files.length === 0) return errorResponse('Name at least one saved journey file in files (for example e2e/sign-in.spec.ts).');
  try {
    const result = await ctx.runJourneys({ ...args, files });
    if (!result.ok) return errorResponse(result.error);
    const response = successResponse(result.text);
    return result.images?.length ? { ...response, images: result.images } : response;
  } catch (error) {
    return errorResponse(`The rerun failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
