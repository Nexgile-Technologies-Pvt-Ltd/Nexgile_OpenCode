/** `look_at_3d_model` (SHW-8): the host draws the model from the sides that are asked for. */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export type ModelSideName = 'corner' | 'front' | 'back' | 'left' | 'right' | 'above' | 'below';

export interface LookAt3dModelToolArgs {
  path: string;
  sides?: ModelSideName[];
}

export async function handleLookAt3dModel(ctx: SessionToolContext, args: LookAt3dModelToolArgs): Promise<ToolResult> {
  if (!ctx.lookAt3dModel) return errorResponse('look_at_3d_model is not available in this context.');
  try {
    const result = await ctx.lookAt3dModel(args);
    if (!result.ok) return errorResponse(result.error);
    const response = successResponse(result.text);
    return result.images?.length ? { ...response, images: result.images } : response;
  } catch (error) {
    return errorResponse(`look_at_3d_model failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
