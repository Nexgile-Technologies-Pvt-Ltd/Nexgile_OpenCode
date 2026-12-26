/**
 * Artifact tool handlers (ART-13, #246): create_artifact / update_artifact /
 * read_artifact / list_artifacts / delete_artifact / write_artifact_data.
 *
 * Every write goes through the injected `ctx.artifacts` callbacks (the server's
 * ArtifactService), bound to the invoking session: provenance comes from that
 * session, never from tool input. This package stays dependency-free of
 * @nexgile/shared (same rule as pages).
 */

import type {
  SessionToolContext,
  ArtifactToolType,
  ArtifactDataToolPatch,
  ArtifactRowToolOp,
} from '../context.ts';
import { ARTIFACT_TOOL_TYPES } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { successResponse, errorResponse } from '../response.ts';

const ARTIFACTS_UNAVAILABLE = 'Artifact tools are not available in this context.';

/** A model may send an id as a number or an object; only non-empty text is one. */
function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function toError(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

const json = (value: unknown) => successResponse(JSON.stringify(value, null, 2));

/** A write's result: its JSON, with the render check's pictures (ART-20) as images after it, never in the text. */
function writeResponse(result: { images?: Array<{ data: string; mimeType: string }> }): ToolResult {
  const { images, ...rest } = result;
  const response = json(rest);
  return images && images.length > 0 ? { ...response, images } : response;
}

// ============================================================
// create_artifact
// ============================================================

export interface CreateArtifactArgs {
  type: ArtifactToolType;
  name?: string;
  description?: string;
  icon?: string;
  content?: string;
  src?: string;
  language?: string;
  /** html or app, without content: a designed template's source (ART-54) or a starter app's TSX (ART-72) comes back. */
  template?: string;
  /** html only, without content: a design style's card comes back (ART-54). */
  style?: string;
}

export async function handleCreateArtifact(ctx: SessionToolContext, args: CreateArtifactArgs): Promise<ToolResult> {
  if (!ctx.artifacts) return errorResponse(ARTIFACTS_UNAVAILABLE);
  if (!ARTIFACT_TOOL_TYPES.includes(args.type)) {
    return errorResponse(`type must be one of ${ARTIFACT_TOOL_TYPES.join(', ')}.`);
  }

  // A file of the kit is read as a template is: models give the name the app guide says (`kit:app/nexgile-ui.d.ts`) as src too.
  const kitFile = args.src !== undefined && /^\s*kit:/i.test(args.src) ? args.src : undefined;
  // With only a type (no content and no src): nothing is made; the type's guide comes back.
  if (args.content === undefined && (args.src === undefined || kitFile !== undefined)) {
    const template = kitFile ?? args.template;
    try {
      const request = {
        ...(template !== undefined ? { template } : {}),
        ...(args.style !== undefined ? { style: args.style } : {}),
      };
      const guide = await ctx.artifacts.quickstart(args.type, request);
      const given = (['name', 'description', 'icon'] as const).filter((field) => args[field] !== undefined);
      // The guide itself says nothing was made and how to call again.
      const note = given.length > 0 ? `Nothing was made: give content (or src) to make the artifact.\n\n` : '';
      return successResponse(note + guide);
    } catch (error) {
      if (template !== undefined || args.style !== undefined) return errorResponse(toError(error));
      return errorResponse(`Failed to read the ${args.type} guide: ${toError(error)}`);
    }
  }
  if (args.content !== undefined && args.src !== undefined) {
    return errorResponse('Give either content or src, not both.');
  }
  for (const field of ['name', 'description', 'icon'] as const) {
    if (typeof args[field] !== 'string' || !args[field]!.trim()) {
      return errorResponse(`${field} is required: ${field === 'name' ? '2 to 4 words' : field === 'description' ? 'one sentence' : 'one generic word, such as "chart"'}.`);
    }
  }

  try {
    const result = await ctx.artifacts.create({
      type: args.type,
      name: args.name!,
      description: args.description!,
      icon: args.icon!,
      ...(args.content !== undefined ? { content: args.content } : {}),
      ...(args.src !== undefined ? { src: args.src } : {}),
      ...(args.language ? { language: args.language } : {}),
    });
    return writeResponse(result);
  } catch (error) {
    return errorResponse(`create_artifact refused: ${toError(error)}`);
  }
}

// ============================================================
// update_artifact
// ============================================================

export interface UpdateArtifactArgs {
  id: string;
  base: number;
  content?: string;
  edits?: Array<{ old: string; new: string; slide?: string }>;
  changeNote: string;
  unanswered?: string[];
}

export async function handleUpdateArtifact(ctx: SessionToolContext, args: UpdateArtifactArgs): Promise<ToolResult> {
  if (!ctx.artifacts) return errorResponse(ARTIFACTS_UNAVAILABLE);
  if (!hasText(args.id)) return errorResponse('id is required: the artifact\'s id as text, as create_artifact or list_artifacts returned it.');
  if (!Number.isInteger(args.base) || args.base < 1) return errorResponse('base is required: the version you read (read_artifact returns it).');
  if ((args.content === undefined) === (args.edits === undefined)) {
    return errorResponse('Give either content (the whole new version) or edits ({old, new} pairs), not both or neither. Prefer edits for small changes.');
  }
  if (typeof args.changeNote !== 'string' || !args.changeNote.trim()) {
    return errorResponse('changeNote is required: one line on what changed.');
  }

  try {
    const result = await ctx.artifacts.update({
      id: args.id,
      base: args.base,
      ...(args.content !== undefined ? { content: args.content } : {}),
      ...(args.edits !== undefined ? { edits: args.edits } : {}),
      changeNote: args.changeNote,
      ...(Array.isArray(args.unanswered) && args.unanswered.length ? { unanswered: args.unanswered.filter((ref) => typeof ref === 'string').slice(0, 50) } : {}),
    });
    if ('stale_base' in result) {
      return errorResponse(
        `stale_base: version ${result.base} is not the current version of "${result.id}"; version ${result.currentVersion} is. Nothing was written. ` +
        `Apply your change to the content below and call update_artifact again with base ${result.currentVersion}.\n\n` +
        `--- version ${result.currentVersion} ---\n${result.content}`,
      );
    }
    return writeResponse(result);
  } catch (error) {
    return errorResponse(`update_artifact refused: ${toError(error)}`);
  }
}

// ============================================================
// read_artifact
// ============================================================

export interface ReadArtifactArgs {
  id: string;
  version?: number;
}

export async function handleReadArtifact(ctx: SessionToolContext, args: ReadArtifactArgs): Promise<ToolResult> {
  if (!ctx.artifacts) return errorResponse(ARTIFACTS_UNAVAILABLE);
  if (!hasText(args.id)) return errorResponse('id is required: the artifact\'s id as text, as create_artifact or list_artifacts returned it.');
  try {
    const read = await ctx.artifacts.read(args.id, args.version);
    return successResponse(
      `${JSON.stringify({ artifact: read.artifact, version: read.version, ...(read.untrusted ? { untrusted: read.untrusted } : {}) }, null, 2)}\n\n` +
      `To change it, call update_artifact with base ${read.version.n}${read.version.n !== read.artifact.currentVersion ? ` (note: the current version is ${read.artifact.currentVersion})` : ''}.\n\n` +
      `--- content of version ${read.version.n} ---\n${read.content}` +
      (read.cells !== undefined
        ? `\n\n--- cells of version ${read.version.n}, as the person sees them ---\n${read.cells}\n\n` +
          'Edit a sheet by cell: edits [{"old": "cells.B3", "new": "1200"}] (new is what a person types: a number, text, 12%, =SUM(B2:B10); "" clears it; "Budget!cells.B3" for another sheet).'
        : '') +
      (read.board !== undefined
        ? `\n\n--- the board of version ${read.version.n} ---\n${read.board}\n\n` +
          'Edit a whiteboard by id: edits [{"old": "nodes.s3.text", "new": "Ship on Friday"}] sets one field; {"old": "nodes.s7", "new": "<node JSON>"} replaces or adds a node (no x/y: placed where it overlaps nothing); "" removes it with its edges; "edges.e2" the same for an edge; {"old": "layout", "new": "LR"} lays it out again. Keep the person\'s positions otherwise.'
        : '') +
      (read.artifact.type === 'slides'
        ? '\n\nEdit one slide by its id: edits [{"slide": "slide-2", "old": "Highlights", "new": "What we shipped"}] (a slide\'s own "id", else slide-<n> counting from 1); old is matched only inside that slide.'
        : '') +
      (read.artifact.type === 'design'
        ? '\n\nEdit a design by frame id: edits [{"old": "frames.post-2.elements[name=headline].fontSize", "new": "96"}] sets one value; {"old": "frames.post-2", "new": "<frame JSON>"} replaces or adds a frame; "" removes it. Only the frames you name change.'
        : ''),
    );
  } catch (error) {
    return errorResponse(`read_artifact failed: ${toError(error)}`);
  }
}

// ============================================================
// list_artifacts
// ============================================================

export interface ListArtifactsArgs {
  projectId?: string;
  threadId?: string;
  type?: ArtifactToolType;
  query?: string;
}

export async function handleListArtifacts(ctx: SessionToolContext, args: ListArtifactsArgs): Promise<ToolResult> {
  if (!ctx.artifacts) return errorResponse(ARTIFACTS_UNAVAILABLE);
  try {
    const artifacts = await ctx.artifacts.list({
      ...(args.projectId ? { projectId: args.projectId } : {}),
      ...(args.threadId ? { threadId: args.threadId } : {}),
      ...(args.type ? { type: args.type } : {}),
      ...(args.query ? { query: args.query } : {}),
    });
    return json({ total: artifacts.length, artifacts });
  } catch (error) {
    return errorResponse(`list_artifacts failed: ${toError(error)}`);
  }
}

// ============================================================
// delete_artifact
// ============================================================

export interface DeleteArtifactArgs {
  id: string;
}

export async function handleDeleteArtifact(ctx: SessionToolContext, args: DeleteArtifactArgs): Promise<ToolResult> {
  if (!ctx.artifacts) return errorResponse(ARTIFACTS_UNAVAILABLE);
  if (!hasText(args.id)) return errorResponse('id is required: the artifact\'s id as text, as create_artifact or list_artifacts returned it.');
  try {
    const result = await ctx.artifacts.delete(args.id);
    return result.deleted ? successResponse(result.message) : errorResponse(result.message);
  } catch (error) {
    return errorResponse(`delete_artifact failed: ${toError(error)}`);
  }
}

// ============================================================
// export_artifact (ART-36)
// ============================================================

export interface ExportArtifactArgs {
  id: string;
  format: string;
  destination: 'library' | 'folder';
  path?: string;
  version?: number;
}

export async function handleExportArtifact(ctx: SessionToolContext, args: ExportArtifactArgs): Promise<ToolResult> {
  if (!ctx.artifacts?.export) return errorResponse(ARTIFACTS_UNAVAILABLE);
  if (!hasText(args.id)) return errorResponse('id is required: the artifact\'s id as text, as create_artifact or list_artifacts returned it.');
  if (args.destination !== 'library' && args.destination !== 'folder') return errorResponse('destination is "library" or "folder".');
  if (args.destination === 'folder' && !hasText(args.path)) return errorResponse('path is required for the folder destination: an absolute path of an existing folder.');
  try {
    const result = await ctx.artifacts.export({
      id: args.id,
      format: args.format,
      destination: args.destination,
      ...(args.path ? { path: args.path } : {}),
      ...(typeof args.version === 'number' ? { version: args.version } : {}),
    });
    const where = result.destination === 'library' ? "the project's Library" : 'the folder';
    const lines = result.files.map((file) => `- ${file.name}${file.path ? ` (${file.path})` : ''}, ${file.sizeBytes} bytes`);
    return successResponse(`Exported "${result.name}" version ${result.version} as ${result.format} into ${where}:\n${lines.join('\n')}`);
  } catch (error) {
    return errorResponse(`export_artifact failed: ${toError(error)}`);
  }
}

// ============================================================
// write_artifact_data
// ============================================================

export interface WriteArtifactDataArgs extends ArtifactDataToolPatch {
  id: string;
}

export async function handleWriteArtifactData(ctx: SessionToolContext, args: WriteArtifactDataArgs): Promise<ToolResult> {
  if (!ctx.artifacts) return errorResponse(ARTIFACTS_UNAVAILABLE);
  if (!hasText(args.id)) return errorResponse('id is required: the artifact\'s id as text, as create_artifact or list_artifacts returned it.');
  const { id, ...patch } = args;
  if (!patch.set && !patch.delete && !patch.appendSeries && !patch.pruneSeries) {
    return errorResponse('Give at least one of set, delete, appendSeries or pruneSeries.');
  }
  try {
    const result = await ctx.artifacts.writeData(id, patch);
    return json({ id, ...result });
  } catch (error) {
    return errorResponse(`write_artifact_data failed: ${toError(error)}`);
  }
}

// ============================================================
// read_rows / write_rows (ART-46)
// ============================================================

export interface ReadRowsArgs {
  id: string;
  collection?: string;
}

export async function handleReadRows(ctx: SessionToolContext, args: ReadRowsArgs): Promise<ToolResult> {
  if (!ctx.artifacts) return errorResponse(ARTIFACTS_UNAVAILABLE);
  if (!hasText(args.id)) return errorResponse('id is required: the artifact\'s id as text, as create_artifact or list_artifacts returned it.');
  try {
    return json(await ctx.artifacts.readRows(args.id, (hasText(args.collection) ? args.collection.trim() : undefined)));
  } catch (error) {
    return errorResponse(`read_rows failed: ${toError(error)}`);
  }
}

export interface WriteRowsArgs {
  id: string;
  ops: ArtifactRowToolOp[];
}

export async function handleWriteRows(ctx: SessionToolContext, args: WriteRowsArgs): Promise<ToolResult> {
  if (!ctx.artifacts) return errorResponse(ARTIFACTS_UNAVAILABLE);
  if (!hasText(args.id)) return errorResponse('id is required: the artifact\'s id as text, as create_artifact or list_artifacts returned it.');
  if (!Array.isArray(args.ops) || args.ops.length === 0) return errorResponse('Give at least one op in ops.');
  try {
    const written = await ctx.artifacts.writeRows(args.id, args.ops);
    return json({ id: args.id, ...written });
  } catch (error) {
    const text = toError(error);
    return errorResponse(`write_rows failed: ${text}${text.includes('Nothing was written') ? '' : ' Nothing was written.'}`);
  }
}
