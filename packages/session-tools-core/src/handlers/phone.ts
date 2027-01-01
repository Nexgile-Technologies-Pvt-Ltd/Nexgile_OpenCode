/** `phone_tool` (MCH-8): the host has the workspace's phones and does what the command says. */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export interface PhoneToolArgs {
  command: string | string[];
  phone?: string;
}

export async function handlePhoneTool(ctx: SessionToolContext, args: PhoneToolArgs): Promise<ToolResult> {
  if (!ctx.usePhone) return errorResponse('phone_tool is not available in this context.');
  try {
    const result = await ctx.usePhone(args);
    const response = result.ok ? successResponse(result.text) : errorResponse(result.error);
    return result.ok && result.images?.length ? { ...response, images: result.images } : response;
  } catch (error) {
    return errorResponse(`phone_tool failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
