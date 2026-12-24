/**
 * Mirror automations-history.jsonl entries into the Output panel's `hooks`
 * channel. Every prompt, webhook and script run of automations.json is
 * written through appendAutomationHistoryEntry, which calls this.
 */

import { appendOutputLog } from './store.ts';
import type { OutputLogLevel } from './types.ts';

interface HistoryLike {
  id?: unknown;
  ok?: unknown;
  sessionId?: unknown;
  threadId?: unknown;
  prompt?: unknown;
  error?: unknown;
  skipped?: unknown;
  webhook?: { method?: unknown; url?: unknown; statusCode?: unknown; durationMs?: unknown; attempts?: unknown; error?: unknown };
  script?: { script?: unknown; exitCode?: unknown; durationMs?: unknown; timedOut?: unknown; blocked?: unknown; skipped?: unknown; error?: unknown };
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** One readable line for a history entry, and its level. Exported for tests. */
export function describeAutomationHistoryEntry(entry: Record<string, unknown>): { level: OutputLogLevel; message: string } {
  const e = entry as HistoryLike;
  const ok = e.ok === true;

  if (e.webhook) {
    const w = e.webhook;
    const status = num(w.statusCode);
    const duration = num(w.durationMs);
    const attempts = num(w.attempts);
    const parts = [
      `Webhook ${str(w.method) ?? 'POST'} ${str(w.url) ?? ''}`.trim(),
      `→ ${status ? status : 'no response'}`,
      duration !== undefined ? `(${duration} ms${attempts && attempts > 1 ? `, ${attempts} attempts` : ''})` : '',
    ].filter(Boolean);
    const error = !ok && str(w.error) ? `: ${str(w.error)}` : '';
    return { level: ok ? 'info' : 'error', message: parts.join(' ') + error };
  }

  if (e.script) {
    const s = e.script;
    const duration = num(s.durationMs);
    let outcome: string;
    if (s.blocked) outcome = 'blocked';
    else if (s.skipped) outcome = 'skipped (previous run still going)';
    else if (s.timedOut) outcome = 'timed out';
    else outcome = `exited ${s.exitCode ?? 'without a code'}`;
    const parts = [
      `Script ${str(s.script) ?? ''}`.trim(),
      outcome,
      duration !== undefined ? `(${duration} ms)` : '',
    ].filter(Boolean);
    const error = !ok && str(s.error) ? `: ${str(s.error)}` : '';
    return { level: ok || s.skipped ? 'info' : 'error', message: parts.join(' ') + error };
  }

  // Prompt action
  if (str(e.skipped)) {
    return { level: 'info', message: `Prompt skipped: ${str(e.skipped)}` };
  }
  if (!ok) {
    return { level: 'error', message: `Prompt failed${str(e.error) ? `: ${str(e.error)}` : ''}` };
  }
  const prompt = str(e.prompt);
  const preview = prompt ? ` "${prompt.length > 120 ? `${prompt.slice(0, 120)}…` : prompt}"` : '';
  // A scheduled task of a workstream runs as a thread (THR-20): its entry names the thread, not a session
  const started = str(e.sessionId) ? `session ${str(e.sessionId)}` : str(e.threadId) ? `thread ${str(e.threadId)}` : 'session (unknown)';
  return { level: 'info', message: `Prompt started ${started}${preview}` };
}

/** Append one automations-history entry to the `hooks` channel. Never throws. */
export function logAutomationHistoryEntry(entry: Record<string, unknown>, workspaceLabel?: string): void {
  try {
    const { level, message } = describeAutomationHistoryEntry(entry);
    const id = str((entry as HistoryLike).id) ?? 'automation';
    appendOutputLog({
      channel: 'hooks',
      level,
      source: workspaceLabel ? `automation ${id} (${workspaceLabel})` : `automation ${id}`,
      message,
      ts: num((entry as { ts?: unknown }).ts),
    });
  } catch {
    // Never break history writes
  }
}
