import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { SessionToolContext } from '../context.ts';
import { errorResponse, successResponse } from '../response.ts';
import type { ToolResult } from '../types.ts';
import { applyScriptIsolation } from '../runtime/script-isolation.ts';
import { isPathWithinDirectory } from '../runtime/path-security.ts';
import { resolveScriptRuntime } from '../runtime/resolve-script-runtime.ts';
import { createScriptRuntimeEnv, definedEnv } from '../runtime/sandbox-env.ts';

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
  const ext = args.language === 'python3' ? '.py' : '.js';
  const sandboxScriptDir = join(dataDir, '.sandbox-scripts');
  if (!existsSync(sandboxScriptDir)) {
    mkdirSync(sandboxScriptDir, { recursive: true });
  }
  const tempScript = join(sandboxScriptDir, `craft-sandbox-${ctx.sessionId}-${randomUUID()}${ext}`);

  writeFileSync(tempScript, args.script, { encoding: 'utf-8', flag: 'wx' });

  try {
    const runtime = resolveScriptRuntime(args.language);
    const runtimeArgs = [...runtime.argsPrefix, tempScript, ...resolvedInputs];

    const env = createScriptRuntimeEnv({
      language: args.language,
      dataDir,
    });

    // The host's own sandbox first (the cloud runner's), else one of this machine's
    const hosted = await ctx.launchScript?.({
      command: runtime.command,
      args: runtimeArgs,
      cwd: dataDir,
      env: definedEnv(env),
      readable: resolvedInputs,
    });
    const isolation = hosted
      ? { status: 'enforced' as const, backend: 'host' as const, command: hosted.command, args: hosted.args }
      : applyScriptIsolation(runtime.command, runtimeArgs, sessionDir);

    if (isolation.status !== 'enforced') {
      return errorResponse(
        'script_sandbox requires network isolation and filesystem isolation in all permission modes, but no supported isolation backend is available on this platform/runtime.'
      );
    }

    const startedAt = Date.now();
    const result = await new Promise<{ stdout: string; stderr: string; code: number | null; timedOut: boolean }>((resolvePromise, reject) => {
      const child = spawn(isolation.command, isolation.args, {
        cwd: dataDir,
        env: hosted?.env ?? env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';
      let timedOut = false;

      // A script need not read what it gets: its end is no error of this process
      child.stdin.on('error', () => {});
      if (typeof args.stdin === 'string') {
        child.stdin.write(args.stdin);
      }
      child.stdin.end();

      const killTimer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, timeoutMs);

      child.stdout.setEncoding('utf8').on('data', (text: string) => {
        stdout += text;
      });

      child.stderr.setEncoding('utf8').on('data', (text: string) => {
        stderr += text;
      });

      child.on('close', (code) => {
        clearTimeout(killTimer);
        resolvePromise({ stdout, stderr, code, timedOut });
      });

      child.on('error', (err) => {
        clearTimeout(killTimer);
        reject(err);
      });
    });

    const durationMs = Date.now() - startedAt;
    const stdout = truncateOutput(result.stdout);
    const stderr = truncateOutput(result.stderr);

    const lines: string[] = [
      `exitCode: ${result.code ?? 'null'}`,
      `durationMs: ${durationMs}`,
      `timedOut: ${result.timedOut}`,
      'isolationPolicy: required-in-all-modes',
      `runtime: ${runtime.command} (source: ${runtime.source})`,
      `networkIsolation: ${isolation.status}`,
      `filesystemIsolation: ${isolation.status}`,
      `isolationBackend: ${isolation.backend}`,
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
    try {
      unlinkSync(tempScript);
    } catch {
      // ignore cleanup errors
    }
  }
}
