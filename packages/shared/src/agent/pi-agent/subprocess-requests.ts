/**
 * One-off requests to the subprocess (session ready, compaction, runtime config) and their results, and subprocess exit.
 *
 * Part of PiAgent, split out of pi-agent.ts (issue #90). Functions that take
 * `this: PiAgent` are the bodies of PiAgent methods; the class delegates to them.
 */

import type { BackendRuntimeUpdate } from '../backend/types.ts'
import type { PiCompactResult } from '../backend/pi/protocol.ts'
import type { PiAgent } from '../pi-agent.ts'
import { AgentEndedAtStart, agentProcessEndedError } from '../errors.ts'
import { isSandboxForced } from '../../sandbox/settings.ts'

/**
 * Handle ensure_session_ready_result from subprocess.
 */
export function handleEnsureSessionReadyResult(this: PiAgent, msg: Record<string, unknown>): void {
  const id = msg.id as string;
  const sessionId = (msg.sessionId as string | null) ?? null;
  const pending = this.pendingEnsureSessionReady.get(id);
  if (!pending) return;

  this.pendingEnsureSessionReady.delete(id);
  if (sessionId && this.piSessionId !== sessionId) {
    this.piSessionId = sessionId;
    this.config.onSdkSessionIdUpdate?.(sessionId);
  }
  pending.resolve(sessionId);
}

/**
 * Handle compact_result from subprocess.
 */
export function handleCompactResult(this: PiAgent, msg: Record<string, unknown>): void {
  const id = msg.id as string;
  const success = Boolean(msg.success);
  const pending = this.pendingCompactions.get(id);
  if (!pending) return;

  this.pendingCompactions.delete(id);
  if (!success) {
    pending.reject(new Error(String(msg.errorMessage || 'Compaction failed')));
    return;
  }

  const raw = msg.result as Record<string, unknown> | undefined;
  if (!raw) {
    pending.reject(new Error('Compaction returned no result'));
    return;
  }

  pending.resolve({
    summary: String(raw.summary || ''),
    firstKeptEntryId: String(raw.firstKeptEntryId || ''),
    tokensBefore: Number(raw.tokensBefore || 0),
    estimatedTokensAfter: raw.estimatedTokensAfter as PiCompactResult['estimatedTokensAfter'],
    contextUsage: raw.contextUsage as PiCompactResult['contextUsage'],
    compactionSettings: raw.compactionSettings as PiCompactResult['compactionSettings'],
  });
}

/**
 * Handle set_auto_compaction_result from subprocess.
 */
export function handleSetAutoCompactionResult(this: PiAgent, msg: Record<string, unknown>): void {
  const id = msg.id as string;
  const success = Boolean(msg.success);
  const pending = this.pendingAutoCompactionToggles.get(id);
  if (!pending) return;

  this.pendingAutoCompactionToggles.delete(id);
  if (!success) {
    pending.reject(new Error(String(msg.errorMessage || 'Failed to set auto-compaction')));
    return;
  }

  pending.resolve(Boolean(msg.enabled));
}

/**
 * Handle update_runtime_config_result from subprocess.
 */
export function handleRuntimeConfigUpdateResult(this: PiAgent, msg: Record<string, unknown>): void {
  const id = msg.id as string;
  const success = Boolean(msg.success);
  const pending = this.pendingRuntimeConfigUpdates.get(id);
  if (!pending) return;

  this.pendingRuntimeConfigUpdates.delete(id);
  if (!success) {
    pending.reject(new Error(String(msg.errorMessage || 'Runtime config update failed')));
    return;
  }

  pending.resolve(Boolean(msg.updated ?? true));
}

/**
 * Handle subprocess exit.
 */
export function handleSubprocessExit(this: PiAgent, code: number | null, signal: string | null): void {
  this.debug(`Pi subprocess exited: code=${code}, signal=${signal}`);

  // Exited before it reported ready (a crash at startup): fail whoever waits for it now, with the
  // crash's own error, instead of leaving them to their timeouts (QA 2026-11-10 item 13: the
  // onboarding connection test showed only a raw request timeout).
  const readyReject = this.subprocessReadyReject;
  this.subprocess = null;
  this.stdoutLines = null;
  this.resetSubprocessErrorDedup();
  this.subprocessReady = null;
  this.subprocessReadyResolve = null;
  this.subprocessReadyReject = null;
  const agentError = agentProcessEndedError({ code, signal, lastError: stderrErrorLine(this.getRecentStderr()), inCloud: isSandboxForced() });
  if (readyReject) {
    const exitReason = signal ? `signal ${signal}` : `code ${code}`;
    const cause = stderrErrorLine(this.getRecentStderr());
    // The turn that waits for it tells the person, or starts it once more: not an event of the turn as well
    readyReject(new AgentEndedAtStart(`Pi subprocess exited before it was ready (${exitReason})${cause ? `: ${cause}` : ''}`, agentError));
  } else if (this._isProcessing) {
    // If we were processing, emit error + complete
    this.eventQueue.enqueue({ type: 'typed_error', error: agentError });
    this.eventQueue.complete();
  }

  // Reject utility calls and clear their deadline timers.
  const exitReason = signal ? `signal ${signal}` : `code ${code}`;
  this.rejectAllPendingEphemeral(
    new Error(`Pi subprocess exited unexpectedly (${exitReason})`),
  );

  // Reject pending ensure_session_ready requests
  for (const [, pending] of this.pendingEnsureSessionReady) {
    pending.reject(new Error(`Pi subprocess exited unexpectedly (${exitReason})`));
  }
  this.pendingEnsureSessionReady.clear();

  // Reject pending compact/toggle requests
  for (const [, pending] of this.pendingCompactions) {
    pending.reject(new Error(`Pi subprocess exited unexpectedly (${exitReason})`));
  }
  this.pendingCompactions.clear();

  for (const [, pending] of this.pendingAutoCompactionToggles) {
    pending.reject(new Error(`Pi subprocess exited unexpectedly (${exitReason})`));
  }
  this.pendingAutoCompactionToggles.clear();

  for (const [, pending] of this.pendingRuntimeConfigUpdates) {
    pending.reject(new Error(`Pi subprocess exited unexpectedly (${exitReason})`));
  }
  this.pendingRuntimeConfigUpdates.clear();

  // Reject all pending tool executions
  for (const [, pending] of this.pendingToolExecutions) {
    pending.reject(new Error('Pi subprocess exited'));
  }
  this.pendingToolExecutions.clear();

  // Drop any cached pre-tool metadata for the dead subprocess.
  this.preToolMetadataByCallId.clear();
}

/**
 * Ask subprocess to create/verify the primary session (without sending a prompt)
 * and return the active Pi session ID.
 */
export async function requestEnsureSessionReady(this: PiAgent): Promise<string | null> {
  await this.ensureSubprocess();

  const id = `ensure-ready-${++this.rpcIdCounter}`;
  const timeoutMs = 15_000;

  return new Promise<string | null>((resolve, reject) => {
    const timer = setTimeout(() => {
      this.pendingEnsureSessionReady.delete(id);
      reject(new Error(`ensure_session_ready timed out after ${Math.floor(timeoutMs / 1000)}s`));
    }, timeoutMs);

    this.pendingEnsureSessionReady.set(id, {
      resolve: (sessionId) => {
        clearTimeout(timer);
        resolve(sessionId);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });

    this.send({ type: 'ensure_session_ready', id });
  });
}

/**
 * Ask subprocess to compact the active session context.
 */
export async function requestCompact(this: PiAgent, customInstructions?: string): Promise<PiCompactResult> {
  const epoch = this.compactionEpoch;
  await this.ensureSubprocess();
  if (epoch !== this.compactionEpoch) throw new Error('Compaction aborted');

  const id = `compact-${++this.rpcIdCounter}`;
  const timeoutMs = this.compactTimeoutMs;

  return new Promise<PiCompactResult>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!this.pendingCompactions.has(id)) return;
      this.pendingCompactions.delete(id);
      // Cancel the work in the child as well (OSS #1060): the epoch bump turns a
      // late compact_result and the /compact continuation into no-ops, and
      // `abort` makes the subprocess call session.abort(), which cancels the
      // in-flight summarization instead of leaving it running behind a
      // rejected promise.
      this.compactionEpoch++;
      this.send({ type: 'abort' });
      reject(new Error(`Compaction timed out after ${Math.floor(timeoutMs / 1000)}s and was cancelled`));
    }, timeoutMs);

    this.pendingCompactions.set(id, {
      resolve: (result) => {
        clearTimeout(timer);
        resolve(result);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });

    this.send({ type: 'compact', id, customInstructions });
  });
}

/**
 * Ask subprocess to enable/disable auto-compaction.
 */
export async function requestSetAutoCompaction(this: PiAgent, enabled: boolean): Promise<boolean> {
  await this.ensureSubprocess();

  const id = `set-auto-compaction-${++this.rpcIdCounter}`;
  const timeoutMs = 15_000;

  return new Promise<boolean>((resolve, reject) => {
    const timer = setTimeout(() => {
      this.pendingAutoCompactionToggles.delete(id);
      reject(new Error(`set_auto_compaction timed out after ${Math.floor(timeoutMs / 1000)}s`));
    }, timeoutMs);

    this.pendingAutoCompactionToggles.set(id, {
      resolve: (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });

    this.send({ type: 'set_auto_compaction', id, enabled });
  });
}

/**
 * Ask subprocess to refresh runtime-affecting custom endpoint config in-place.
 */
export async function requestRuntimeConfigUpdate(this: PiAgent, update: BackendRuntimeUpdate): Promise<boolean> {
  if (!this.subprocess) return true;

  const id = `runtime-config-${++this.rpcIdCounter}`;
  const timeoutMs = 15_000;
  const runtime = update.runtime ?? {};

  return new Promise<boolean>((resolve, reject) => {
    const timer = setTimeout(() => {
      this.pendingRuntimeConfigUpdates.delete(id);
      reject(new Error(`update_runtime_config timed out after ${Math.floor(timeoutMs / 1000)}s`));
    }, timeoutMs);

    this.pendingRuntimeConfigUpdates.set(id, {
      resolve: (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });

    this.send({
      type: 'update_runtime_config',
      id,
      model: update.model,
      providerType: update.providerType,
      authType: update.authType,
      baseUrl: runtime.baseUrl,
      customEndpoint: runtime.customEndpoint,
      customModels: runtime.customModels,
    });
  });
}

/**
 * Ensure branched Pi sessions are backend-ready before first user message.
 * Called by SessionManager during branch creation to avoid creating
 * transcript-only branches without real Pi session context.
 */
export async function ensureBranchReady(this: PiAgent): Promise<void> {
  const isBranchedSession = !!this.config.session?.branchFromMessageId;
  if (!isBranchedSession) return;

  // Branched sessions must include parent session path metadata for Pi forking.
  if (!this.config.session?.branchFromSessionPath) {
    throw new Error('Pi branch preflight failed: missing branchFromSessionPath metadata');
  }

  const sessionId = await this.requestEnsureSessionReady();
  if (!sessionId) {
    throw new Error('Pi branch preflight failed: subprocess did not provide a session ID');
  }

  if (this.piSessionId !== sessionId) {
    this.piSessionId = sessionId;
    this.config.onSdkSessionIdUpdate?.(sessionId);
  }
}

/**
 * The line of a crashed subprocess's stderr that says what went wrong: the last line naming an
 * error (`TypeError: __require is not a function`), else the last line. Capped for display.
 */
export function stderrErrorLine(stderr: string): string | undefined {
  const lines = stderr.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length === 0) return undefined;
  const errorLine = [...lines].reverse().find(line => /\b\w*Error\b|\berror:/i.test(line) && !/^at\s/.test(line));
  const line = errorLine ?? lines[lines.length - 1]!;
  return line.length > 300 ? `${line.slice(0, 297)}...` : line;
}
