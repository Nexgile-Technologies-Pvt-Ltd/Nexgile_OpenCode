/**
 * Runtime settings, abort/steer, restart and shutting down the subprocess.
 *
 * Part of PiAgent, split out of pi-agent.ts (issue #90). Functions that take
 * `this: PiAgent` are the bodies of PiAgent methods; the class delegates to them.
 */

import type { BackendRuntimeUpdate } from '../backend/types.ts'
import { AbortReason, type PendingSteer, type RedirectMetadata } from '../backend/types.ts'
import { midTurnMessagesText } from '../core/mid-turn-messages.ts'
import { approveCoveredPermissions } from '../core/permission-manager.ts'
import { getBackendRuntime } from '../backend/internal/driver-types.ts'
import { unregisterSessionScopedToolCallbacks } from '../session-scoped-tools.ts'
import type { PiAgent } from '../pi-agent.ts'

// ============================================================
// Permission Handling
// ============================================================

/**
 * Respond to a pending permission request.
 * Permission checking now happens in the main process, so this resolves locally.
 */
export function respondToPermission(this: PiAgent, requestId: string, allowed: boolean, alwaysAllow?: boolean): string[] {
  const pending = this.pendingPermissions.get(requestId);
  if (!pending) return [];
  this.pendingPermissions.delete(requestId);
  pending.resolve(allowed);
  // "Always Allow": remember exactly what the permission check computed (see permission-remember.ts),
  // and approve the other waiting prompts it covers
  if (alwaysAllow && allowed && pending.remember) {
    this.permissionManager.remember(pending.remember);
    return approveCoveredPermissions(this.pendingPermissions, this.permissionManager);
  }
  return [];
}

// ============================================================
// Model Forwarding
// ============================================================

export async function updateRuntimeConfig(this: PiAgent, update: BackendRuntimeUpdate): Promise<boolean> {
  const previousModel = this.getModel();
  const previousRuntime = getBackendRuntime(this.config);

  // In the cloud the subprocess reaches the provider only through its key grant, and the grant knows the address the
  // subprocess was started with. With a new one it needs a new grant, so the session starts a new subprocess.
  if (this.subprocess && this.keyGrant && update.runtime && update.runtime.baseUrl !== previousRuntime.baseUrl) {
    this.debug('Runtime config not updated in place: the address changed, and the key grant is for the old one');
    return false;
  }

  this.config = {
    ...this.config,
    providerType: update.providerType ?? this.config.providerType,
    authType: update.authType ?? this.config.authType,
    model: update.model,
    runtime: {
      ...previousRuntime,
      ...(update.runtime ?? {}),
    },
  };
  this._model = update.model;

  if (!this.subprocess) {
    this.debug(`Runtime config updated locally (no subprocess): ${previousModel} → ${update.model}`);
    return true;
  }

  const updated = await this.requestRuntimeConfigUpdate({
    ...update,
    providerType: this.config.providerType,
    authType: this.config.authType,
    runtime: getBackendRuntime(this.config),
  });
  this.debug(`Runtime config refreshed in subprocess: ${previousModel} → ${update.model}`);
  return updated;
}

export async function abort(this: PiAgent, reason?: string): Promise<void> {
  this.stops++;
  this.cancelPendingCompactions();
  // Fire Stop hook event (fire-and-forget)
  this.emitAutomationEvent('Stop', { hook_event_name: 'Stop' });

  // Deny all pending permissions
  for (const [, pending] of this.pendingPermissions) {
    pending.resolve(false);
  }
  this.pendingPermissions.clear();
  this.turnAbort.abort();

  // Send abort to subprocess
  this.send({ type: 'abort' });
  this.eventQueue.complete();

  // Clear bridge cache for this interrupted turn.
  this.preToolMetadataByCallId.clear();
}

export function forceAbort(this: PiAgent, reason: AbortReason): void {
  this.stops++;
  this.cancelPendingCompactions();
  // Fire Stop hook event (fire-and-forget)
  this.emitAutomationEvent('Stop', { hook_event_name: 'Stop' });

  this.abortReason = reason;
  this._isProcessing = false;
  this.agentRunActive = false;

  // Reject all pending permissions
  for (const [, pending] of this.pendingPermissions) {
    pending.resolve(false);
  }
  this.pendingPermissions.clear();
  this.turnAbort.abort();

  // Reject all pending tool executions
  for (const [, pending] of this.pendingToolExecutions) {
    pending.reject(new Error(`Force aborted: ${reason}`));
  }
  this.pendingToolExecutions.clear();

  // Signal turn complete to wake up any waiting consumers
  this.eventQueue.complete();

  // Drop any held overflow/auto-retry recovery state. On abort the SDK
  // cancels an in-flight retry backoff (auto_retry_end "Retry cancelled")
  // and emits no further agent_end, so a stale hold would leak into the
  // next turn and keep its queue open.
  this.adapter.resetRecoveryState();

  // Clear bridge cache for aborted turn.
  this.preToolMetadataByCallId.clear();

  // For PlanSubmitted and AuthRequest, just interrupt the turn: the result of the tool that asked
  // ends it in the subprocess too (`waitsForPerson` in tool-calls.ts), and stays in its history
  if (reason === AbortReason.PlanSubmitted || reason === AbortReason.AuthRequest) {
    return;
  }

  // For other reasons, send abort to subprocess
  this.send({ type: 'abort' });
}

export function redirect(this: PiAgent, message: string, metadata?: RedirectMetadata): boolean {
  if (this.isCompactionInFlight()) {
    // A manual /compact owns this turn: no agent loop is running to consume a
    // steer, so it would vanish (OSS #1058). Refuse without aborting the
    // compaction; the session layer queues the message for replay.
    this.debug('Steer refused during manual compaction; message must be queued');
    return false;
  }
  if (!this._isProcessing || !this.subprocess) {
    // Not streaming or no subprocess — fall back to abort
    this.forceAbort(AbortReason.Redirect);
    return false;
  }
  this.debug(`Steering mid-stream: ${message.length} characters`);
  // Worded so the agent answers it and carries on with its task, as Claude Code does
  const text = midTurnMessagesText([{ message, ...(metadata?.sender ? { sender: metadata.sender } : {}), ...(metadata?.note ? { note: metadata.note } : {}) }]);
  this.send({ type: 'steer', message: text });
  // Kept until the model reads it, so a Stop before then can hand it back (takePendingSteers)
  this.steers.sent({
    message,
    text,
    ...(metadata?.messageId ? { messageId: metadata.messageId } : {}),
    ...(metadata?.sender ? { sender: metadata.sender } : {}),
    ...(metadata?.note ? { note: metadata.note } : {}),
  });
  return true;
}

/**
 * The steers the model has not read yet, oldest first, for the host to take back. The subprocess
 * is told to drop exactly those from the Pi SDK's queue: an abort leaves the queue as it is, and
 * the SDK would otherwise deliver them with the next prompt.
 */
export function takePendingSteers(this: PiAgent): PendingSteer[] {
  const taken = this.steers.take();
  if (taken.length === 0) return [];
  this.send({ type: 'drop_steers', texts: taken.map(steer => steer.text) });
  return taken.map(({ text: _text, ...steer }) => steer);
}

export function destroy(this: PiAgent): void {
  this.isEnded = true;
  this.stopConfigWatcher();

  // Unregister session-scoped tool callbacks
  if (this.config.session?.id) {
    unregisterSessionScopedToolCallbacks(this.config.session.id);
  }

  this._sessionToolContext = null;
  // Pool clients are owned by the main process — don't close them here.
  this.killSubprocess();
  this.debug('PiAgent destroyed');
}

export async function disposeForRestart(this: PiAgent): Promise<void> {
  this.isEnded = true;
  this.stopConfigWatcher();

  if (this.config.session?.id) {
    unregisterSessionScopedToolCallbacks(this.config.session.id);
  }

  this._sessionToolContext = null;
  await this.killSubprocessGracefully();
  this.debug('PiAgent disposed for restart');
}

/** A process that reported ready and that no turn, question or setting waits for. */
export function hasIdleProcess(this: PiAgent): boolean {
  if (!this.subprocess || this.subprocessStarting) return false;
  if (this._isProcessing || this.agentRunActive || this.pendingPermissions.size > 0) return false;
  return [
    this.pendingToolExecutions,
    this.pendingMiniCompletions,
    this.pendingLlmQueries,
    this.pendingEnsureSessionReady,
    this.pendingCompactions,
    this.pendingAutoCompactionToggles,
    this.pendingRuntimeConfigUpdates,
  ].every(waiting => waiting.size === 0);
}

/** Called while no turn runs, so its exit is nobody's error. The next turn starts a process that goes on with the conversation. */
export async function endIdleProcess(this: PiAgent): Promise<void> {
  if (this.hasIdleProcess()) await this.killSubprocessGracefully();
}

/**
 * Gracefully stop the subprocess and wait briefly for the child to exit.
 * Used before an idle runtime restart so we don't leave transient children behind.
 */
export async function killSubprocessGracefully(this: PiAgent, timeoutMs = 2_000): Promise<void> {
  this.cancelPendingCompactions();
  this.rejectAllPendingEphemeral(new Error('Pi subprocess stopped'));

  const child = this.subprocess;
  if (!child) {
    this.killSubprocess();
    return;
  }

  const pid = child.pid;
  const waitForExit = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
    if (child.exitCode !== null || child.signalCode) {
      resolve({ code: child.exitCode, signal: child.signalCode });
      return;
    }
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });

  try {
    this.send({ type: 'shutdown' });
  } catch {
    // stdin may already be closed
  }

  child.kill('SIGTERM');
  let result = await Promise.race([
    waitForExit,
    new Promise<null>(resolve => setTimeout(() => resolve(null), timeoutMs)),
  ]);

  if (!result && this.subprocess === child) {
    this.debug(`Pi subprocess ${pid ?? '(unknown pid)'} did not exit after ${timeoutMs}ms; sending SIGKILL`);
    child.kill('SIGKILL');
    result = await Promise.race([
      waitForExit,
      new Promise<null>(resolve => setTimeout(() => resolve(null), 1_000)),
    ]);
  }

  if (this.stdoutLines) {
    this.stdoutLines.close();
    this.stdoutLines = null;
  }
  if (this.subprocess === child) {
    this.subprocess = null;
  }
  this.subprocessReadyReject?.(new Error('Pi subprocess stopped'));
  this.subprocessReady = null;
  this.subprocessReadyResolve = null;
  this.subprocessReadyReject = null;
  this.preToolMetadataByCallId.clear();
  this.adapter.resetRecoveryState();

  if (result) {
    this.debug(`Pi subprocess ${pid ?? '(unknown pid)'} stopped for restart: code=${result.code}, signal=${result.signal}`);
  } else {
    this.debug(`Pi subprocess ${pid ?? '(unknown pid)'} stop timed out after SIGKILL`);
  }
}

/**
 * The subprocess's tools and its sandbox work in the folder it was started in. When the chat's folder was changed since
 * (Work in Folder, a chat moved to a thread's worktree or back), end it before the next turn: the turn starts one in the
 * new folder, which goes on with the conversation. Called while no turn runs, so its exit is nobody's error.
 */
export async function leaveFormerFolder(this: PiAgent): Promise<void> {
  this.debug(`Working directory changed from ${this.subprocessCwd}: the next turn starts a new Pi subprocess`);
  await this.killSubprocessGracefully();
}

/** So long a process that was told to end may take before it is killed. */
const KILL_AFTER_MS = 5_000;

export function killSubprocess(this: PiAgent): void {
  this.cancelPendingCompactions();
  this.rejectAllPendingEphemeral(new Error('Pi subprocess stopped'));

  if (this.stdoutLines) {
    this.stdoutLines.close();
    this.stdoutLines = null;
  }

  if (this.subprocess) {
    // Try graceful shutdown first
    try {
      this.send({ type: 'shutdown' });
    } catch {
      // stdin may already be closed
    }
    const child = this.subprocess;
    child.kill('SIGTERM');
    // It cleans up on SIGTERM; one that hangs does not get to it
    const hangs = setTimeout(() => { if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL'); }, KILL_AFTER_MS);
    hangs.unref?.();
    this.subprocess = null;
  }

  this.subprocessReadyReject?.(new Error('Pi subprocess stopped'));
  this.subprocessReady = null;
  this.subprocessReadyResolve = null;
  this.subprocessReadyReject = null;
  this.preToolMetadataByCallId.clear();

  // Clear any in-flight overflow/auto-retry recovery state so a stale
  // fallback timer doesn't fire on a torn-down adapter.
  this.adapter.resetRecoveryState();
}
