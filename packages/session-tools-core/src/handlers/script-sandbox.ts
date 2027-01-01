import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { SessionToolContext } from '../context.ts';
import { errorResponse, successResponse } from '../response.ts';
import type { ToolResult } from '../types.ts';
import { NO_PACKAGES, runAgentScript, startOfAgentScript, wantsPackage, type AgentScriptStart } from '../runtime/agent-script.ts';
import { isPathWithinDirectory } from '../runtime/path-security.ts';

export interface ScriptSandboxArgs {
  language: 'python3' | 'node' | 'bun';
  script: string;
  inputFiles?: string[];
  stdin?: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 5_000;
const MAX_TIMEOUT_MS = 15_000;
const MAX_OUTPUT_CHARS = 20_000;

function truncateOutput(text: string): { text: string; truncated: boolean } {
  if (text.length <= MAX_OUTPUT_CHARS) {
    return { text, truncated: false };
  }

  return {
    text: text.slice(0, MAX_OUTPUT_CHARS),
    truncated: true,
  };
}

export async function handleScriptSandbox(
  ctx: SessionToolContext,
  args: ScriptSandboxArgs
): Promise<ToolResult> {
  if (!ctx.sessionPath || !ctx.dataPath) {
    return errorResponse('script_sandbox requires sessionPath and dataPath in context.');
  }

  const sessionDir = ctx.sessionPath;
  const dataDir = ctx.dataPath;

  const inputFiles = args.inputFiles ?? [];
  const resolvedInputs: string[] = [];
  for (const inputFile of inputFiles) {
    const resolvedInput = resolve(sessionDir, inputFile);
    if (!isPathWithinDirectory(resolvedInput, sessionDir)) {
      return errorResponse(`inputFile must be within the session directory. Got: ${inputFile}`);
    }
    if (!existsSync(resolvedInput)) {
      return errorResponse(`input file not found: ${inputFile}`);
    }
    resolvedInputs.push(resolvedInput);
  }

  if (!existsSync(dataDir)) {
    mkdirSync(dataDir, { recursive: true });
  }

  const timeoutMs = Math.min(Math.max(args.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1), MAX_TIMEOUT_MS);
  let start: AgentScriptStart | null = null;
  try {
    start = await startOfAgentScript(ctx, { language: args.language, script: args.script, dataDir, inputs: resolvedInputs });
    if (!start) {
      return errorResponse(
        'script_sandbox requires network isolation and filesystem isolation in all permission modes, but no supported isolation backend is available on this platform/runtime.'
      );
    }

    const startedAt = Date.now();
    const result = await runAgentScript(start, { timeoutMs, stdin: args.stdin ?? '' });

    const durationMs = Date.now() - startedAt;
    const stdout = truncateOutput(result.stdout);
    const stderr = truncateOutput(result.stderr);

    const lines: string[] = [
      `exitCode: ${result.code ?? 'null'}`,
      `durationMs: ${durationMs}`,
      `timedOut: ${result.timedOut}`,
      'isolationPolicy: required-in-all-modes',
      `runtime: ${start.runtime.command} (source: ${start.runtime.source})`,
      'networkIsolation: enforced',
      'filesystemIsolation: enforced',
      `isolationBackend: ${start.backend}`,
      ...(result.code !== 0 && wantsPackage(result.stderr) ? ['', NO_PACKAGES] : []),
    ];

    if (stdout.text.length > 0) {
      lines.push('', 'stdout:', stdout.text);
      if (stdout.truncated) {
        lines.push(`\n[stdout truncated to ${MAX_OUTPUT_CHARS} characters]`);
      }
    }

    if (stderr.text.length > 0) {
      lines.push('', 'stderr:', stderr.text);
      if (stderr.truncated) {
        lines.push(`\n[stderr truncated to ${MAX_OUTPUT_CHARS} characters]`);
      }
    }

    if (result.code !== 0) {
      return errorResponse(lines.join('\n'));
    }

    return successResponse(lines.join('\n'));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return errorResponse(`Error running sandboxed script: ${msg}`);
  } finally {
    start?.release();
  }
}
