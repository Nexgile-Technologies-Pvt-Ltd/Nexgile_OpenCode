/**
 * Transform Data Handler
 *
 * Transforms data files using Python/Node/Bun scripts for
 * datatable/spreadsheet/html-preview blocks.
 *
 * Runs the script apart from everything else of the computer: it reads its input files, writes in the session's data folder
 * and has no network (`runtime/agent-script.ts`).
 */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { successResponse, errorResponse } from '../response.ts';
import { resolve } from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { NO_PACKAGES, runAgentScript, startOfAgentScript, wantsPackage, type AgentScriptStart } from '../runtime/agent-script.ts';
import { isPathWithinDirectory, isPathWithinDirectoryForCreation } from '../runtime/path-security.ts';

export interface TransformDataArgs {
  language: 'python3' | 'node' | 'bun';
  script: string;
  inputFiles: string[];
  outputFile: string;
}

const TRANSFORM_DATA_TIMEOUT_MS = 30_000;

/**
 * Handle the transform_data tool call.
 *
 * 1. Validates input/output file paths are within session boundaries
 * 2. Runs the script in a sandbox
 * 3. Returns absolute output path for use in datatable/html-preview blocks
 */
export async function handleTransformData(
  ctx: SessionToolContext,
  args: TransformDataArgs
): Promise<ToolResult> {
  if (!ctx.sessionPath || !ctx.dataPath) {
    return errorResponse('transform_data requires sessionPath and dataPath in context.');
  }

  const sessionDir = ctx.sessionPath;
  const dataDir = ctx.dataPath;

  // Validate outputFile doesn't escape data/ directory
  const resolvedOutput = resolve(dataDir, args.outputFile);
  if (!isPathWithinDirectoryForCreation(resolvedOutput, dataDir)) {
    return errorResponse(
      `outputFile must be within the session data directory. Got: ${args.outputFile}`
    );
  }

  // Resolve and validate input files.
  // Allowed directories: session dir (tool results) and skills dir (skill assets).
  const allowedInputDirs = [sessionDir];
  if (ctx.skillsPath) {
    allowedInputDirs.push(resolve(ctx.skillsPath));
  }

  const resolvedInputs: string[] = [];
  for (const inputFile of args.inputFiles) {
    // Try resolving relative to session dir first; if it's absolute, resolve() returns it as-is
    const resolvedInput = resolve(sessionDir, inputFile);
    const isAllowed = allowedInputDirs.some(dir => isPathWithinDirectory(resolvedInput, dir));
    if (!isAllowed) {
      return errorResponse(
        `inputFile must be within the session or skills directory. Got: ${inputFile}`
      );
    }
    if (!existsSync(resolvedInput)) {
      return errorResponse(`input file not found: ${inputFile}`);
    }
    resolvedInputs.push(resolvedInput);
  }

  // Ensure data directory exists
  if (!existsSync(dataDir)) {
    mkdirSync(dataDir, { recursive: true });
  }

  let start: AgentScriptStart | null = null;
  try {
    // Where nothing keeps it apart, the person was asked about it as about a command (`checkScriptCall` in packages/shared)
    start = await startOfAgentScript(ctx, { language: args.language, script: args.script, dataDir, inputs: resolvedInputs, output: resolvedOutput }, { plainly: true });
    if (!start) return errorResponse('The script could not be started.');
    const result = await runAgentScript(start, { timeoutMs: TRANSFORM_DATA_TIMEOUT_MS });
    if (result.timedOut) result.stderr = `Script timed out after ${TRANSFORM_DATA_TIMEOUT_MS / 1000}s and was killed`;

    if (result.code !== 0) {
      const errorOutput = result.stderr || result.stdout || 'Script exited with non-zero code';
      return errorResponse(
        `Script failed (exit code ${result.code}):\n${errorOutput.slice(0, 2000)}${wantsPackage(result.stderr) ? `\n\n${NO_PACKAGES}` : ''}`
      );
    }

    // Verify output file was created
    if (!existsSync(resolvedOutput)) {
      return errorResponse(
        `Script completed but output file was not created: ${args.outputFile}\n\nStdout: ${result.stdout.slice(0, 500)}`
      );
    }

    // A script can also leave a link there, to a file that it could not read itself
    if (!isPathWithinDirectory(resolvedOutput, dataDir)) {
      return errorResponse(`The output is a link to a file outside of the session data directory: ${args.outputFile}`);
    }

    // Return the absolute path for use in preview/table block "src" fields
    const lines = [`Output written to: ${resolvedOutput}`];
    lines.push(`Runtime: ${start.runtime.command} (source: ${start.runtime.source})`);
    lines.push(`\nUse this absolute path as the "src" value in your datatable, spreadsheet, html-preview, pdf-preview, or image-preview block.`);
    if (result.stdout.trim()) {
      lines.push(`\nStdout:\n${result.stdout.slice(0, 500)}`);
    }

    return successResponse(lines.join(''));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return errorResponse(`Error running script: ${msg}`);
  } finally {
    start?.release();
  }
}
