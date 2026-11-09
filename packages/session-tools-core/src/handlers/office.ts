/**
 * Office add-in tools — office_list_documents / office_get_context / office_excel /
 * office_powerpoint.
 *
 * The Nexgile add-ins for Excel and PowerPoint connect to the desktop app's local Office bridge,
 * share what is selected in their document, and run commands the agent sends with Office.js.
 * Everything here goes through ctx.office (the bridge), so this package stays dependency-free.
 */

import type { SessionToolContext, OfficeHost } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { successResponse, errorResponse } from '../response.ts';

const OFFICE_UNAVAILABLE =
  'Office add-ins are not set up. Ask the user to turn them on in Settings → Office add-ins, install the Nexgile add-in in Excel or PowerPoint, and connect it with the pairing code shown there.';

function toError(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

export const EXCEL_ACTIONS = ['list_sheets', 'read_range', 'write_range', 'format_range', 'add_sheet', 'create_chart', 'select_range'] as const;
export const POWERPOINT_ACTIONS = ['read_slides', 'add_slide', 'set_shape_text', 'insert_text', 'insert_table', 'delete_slide', 'select_slide', 'insert_pptx'] as const;

export type ExcelAction = (typeof EXCEL_ACTIONS)[number];
export type PowerPointAction = (typeof POWERPOINT_ACTIONS)[number];

// ============================================================
// office_list_documents / office_get_context
// ============================================================

export async function handleOfficeListDocuments(ctx: SessionToolContext): Promise<ToolResult> {
  if (!ctx.office) return errorResponse(OFFICE_UNAVAILABLE);
  try {
    const documents = await ctx.office.listDocuments();
    if (documents.length === 0) {
      return successResponse(JSON.stringify({ total: 0, documents: [], hint: 'No document is connected. The user opens the Nexgile add-in from the Home tab in Excel or PowerPoint and enters the pairing code from Settings → Office add-ins.' }, null, 2));
    }
    return successResponse(JSON.stringify({ total: documents.length, documents }, null, 2));
  } catch (error) {
    return errorResponse(`Failed to list Office documents: ${toError(error)}`);
  }
}

export interface OfficeGetContextArgs {
  documentId?: string;
}

export async function handleOfficeGetContext(ctx: SessionToolContext, args: OfficeGetContextArgs): Promise<ToolResult> {
  if (!ctx.office) return errorResponse(OFFICE_UNAVAILABLE);
  try {
    const result = await ctx.office.getContext(args.documentId?.trim() || undefined);
    return successResponse(JSON.stringify(result, null, 2));
  } catch (error) {
    return errorResponse(`Failed to read Office context: ${toError(error)}`);
  }
}

// ============================================================
// office_excel / office_powerpoint
// ============================================================

type Args = Record<string, unknown> & { documentId?: string; action: string };

/** The fields each action needs; checked here so the agent gets a clear error before a round trip. */
const REQUIRED: Record<string, string[]> = {
  read_range: ['address'],
  write_range: ['address'],
  format_range: ['address'],
  add_sheet: ['name'],
  create_chart: ['address'],
  select_range: ['address'],
  set_shape_text: ['slideIndex', 'shapeId', 'text'],
  insert_text: ['text'],
  insert_table: ['values'],
  delete_slide: ['slideIndex'],
  select_slide: ['slideIndex'],
  insert_pptx: ['path'],
};

function missingFields(args: Args): string[] {
  return (REQUIRED[args.action] ?? []).filter(field => args[field] === undefined || args[field] === null || args[field] === '');
}

async function runOfficeAction(ctx: SessionToolContext, host: OfficeHost, args: Args, allowed: readonly string[]): Promise<ToolResult> {
  if (!ctx.office) return errorResponse(OFFICE_UNAVAILABLE);
  if (!allowed.includes(args.action)) {
    return errorResponse(`Unknown action "${args.action}". Use one of: ${allowed.join(', ')}.`);
  }
  const missing = missingFields(args);
  if (missing.length > 0) return errorResponse(`${args.action} needs: ${missing.join(', ')}.`);
  if (args.action === 'write_range' && args.values === undefined && args.formulas === undefined) {
    return errorResponse('write_range needs "values" or "formulas" (a 2-D array, one inner array per row).');
  }

  const { documentId, action, ...params } = args;
  try {
    const result = await ctx.office.runAction({ documentId: documentId?.trim() || undefined, host, action, params });
    return successResponse(JSON.stringify(result, null, 2));
  } catch (error) {
    return errorResponse(`${host === 'excel' ? 'Excel' : 'PowerPoint'} ${action} failed: ${toError(error)}`);
  }
}

export function handleOfficeExcel(ctx: SessionToolContext, args: Args): Promise<ToolResult> {
  return runOfficeAction(ctx, 'excel', args, EXCEL_ACTIONS);
}

export function handleOfficePowerPoint(ctx: SessionToolContext, args: Args): Promise<ToolResult> {
  return runOfficeAction(ctx, 'powerpoint', args, POWERPOINT_ACTIONS);
}
