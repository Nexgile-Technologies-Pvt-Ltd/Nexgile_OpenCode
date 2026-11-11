import type { SessionToolContext, ProjectMemoryAppendInput, MemoryReadInput } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { successResponse, errorResponse } from '../response.ts';
import { checkMemoryWrite } from '../memory.ts';

export type ProjectMemoryAppendArgs = ProjectMemoryAppendInput;
export type MemoryReadArgs = MemoryReadInput;

/**
 * project_memory_append — add a dated note to the session's project MEMORY.md.
 * Append-only by design: sessions that rewrote the file from their start-of-session
 * snapshot dropped notes other sessions had added meanwhile. The file write lives
 * behind ctx.appendProjectMemory (projects storage in @nexgile/shared).
 *
 * The session's memory policy is checked on every call (not only when the tool list is
 * built): memory turned off or read-only mid-session, and notes with secrets or (unless
 * the user allows them) sensitive topics, are refused before anything is written.
 */
export async function handleProjectMemoryAppend(
  ctx: SessionToolContext,
  args: ProjectMemoryAppendArgs
): Promise<ToolResult> {
  if (!ctx.appendProjectMemory) {
    return errorResponse('project_memory_append is not available in this context.');
  }
  if (!args.note?.trim()) {
    return errorResponse('note is required.');
  }
  const policy = ctx.getMemoryPolicy?.();
  if (policy) {
    const check = checkMemoryWrite(args.note, policy, 'project');
    if (!check.allowed) return errorResponse(check.message);
  }

  try {
    const result = await ctx.appendProjectMemory(args);
    return successResponse(`Added to ${result.path} under "## ${result.heading}".`);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return errorResponse(`Failed to add the note: ${message}`);
  }
}

/** memory_read — the session's memories, fresh from disk (read-only). */
export async function handleMemoryRead(
  ctx: SessionToolContext,
  args: MemoryReadArgs
): Promise<ToolResult> {
  if (!ctx.readMemory) {
    return errorResponse('memory_read is not available in this context.');
  }
  if (ctx.getMemoryPolicy?.().mode === 'off') {
    return errorResponse('Memory is off for this session.');
  }
  try {
    const result = await ctx.readMemory({ scope: args?.scope ?? 'all' });
    return successResponse(result.text);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return errorResponse(`Failed to read memory: ${message}`);
  }
}
