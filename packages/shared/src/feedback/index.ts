/**
 * In-app feedback (issue #89, CW-23).
 *
 * The user writes feedback from the "Send feedback" button. Every submission is
 * saved on this computer under `<config dir>/feedback/user/`, and, when a
 * feedback endpoint is set (`NEXGILE_FEEDBACK_URL`, or `feedbackUrl` in
 * config.json), it is also POSTed there as JSON.
 */

import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export type FeedbackCategory = 'bug' | 'idea' | 'other';

export const FEEDBACK_CATEGORIES: readonly FeedbackCategory[] = ['bug', 'idea', 'other'];

/** Longest message accepted, in characters. */
export const MAX_FEEDBACK_LENGTH = 10_000;

/** What the user typed in the feedback dialog. */
export interface FeedbackInput {
  category: FeedbackCategory;
  message: string;
  /** Attach the diagnostics below (app version, OS, open chat). */
  includeDiagnostics: boolean;
  /** The chat open when feedback was sent, if any. */
  sessionId?: string;
  workspaceId?: string;
}

/** Facts about the app the desktop process fills in. Never includes chat content. */
export interface FeedbackDiagnostics {
  appVersion: string;
  platform: string;
  arch: string;
  osVersion?: string;
  electronVersion?: string;
  locale?: string;
  sessionId?: string;
  workspaceId?: string;
}

/** One saved or sent piece of feedback. */
export interface FeedbackRecord {
  id: string;
  /** Always 'user' (the agent's `send_developer_feedback` tool writes its own records). */
  source: 'user';
  createdAt: string;
  category: FeedbackCategory;
  message: string;
  diagnostics?: FeedbackDiagnostics;
}

export interface FeedbackSubmitResult {
  id: string;
  /** Where the copy on this computer was written. */
  filePath: string;
  /** True when the feedback endpoint accepted it. */
  delivered: boolean;
  /** Why delivery failed, when an endpoint is set and it did not accept the feedback. */
  deliveryError?: string;
}

export function isFeedbackCategory(value: unknown): value is FeedbackCategory {
  return typeof value === 'string' && (FEEDBACK_CATEGORIES as readonly string[]).includes(value);
}

/** Check and normalise what the renderer sent. Throws with a readable message when it is not usable. */
export function validateFeedbackInput(input: unknown): FeedbackInput {
  if (!input || typeof input !== 'object') throw new Error('Feedback is missing');
  const raw = input as Record<string, unknown>;
  if (!isFeedbackCategory(raw.category)) throw new Error(`Unknown feedback type: ${String(raw.category)}`);
  const message = typeof raw.message === 'string' ? raw.message.trim() : '';
  if (!message) throw new Error('Feedback message cannot be empty');
  if (message.length > MAX_FEEDBACK_LENGTH) throw new Error(`Feedback is longer than ${MAX_FEEDBACK_LENGTH} characters`);
  return {
    category: raw.category,
    message,
    includeDiagnostics: raw.includeDiagnostics !== false,
    sessionId: typeof raw.sessionId === 'string' && raw.sessionId ? raw.sessionId : undefined,
    workspaceId: typeof raw.workspaceId === 'string' && raw.workspaceId ? raw.workspaceId : undefined,
  };
}

/** Build the record: diagnostics only when the user agreed to include them. */
export function createFeedbackRecord(
  input: FeedbackInput,
  diagnostics: Omit<FeedbackDiagnostics, 'sessionId' | 'workspaceId'>,
  now: Date = new Date(),
): FeedbackRecord {
  const id = `fb_user_${now.getTime()}_${randomBytes(3).toString('hex')}`;
  return {
    id,
    source: 'user',
    createdAt: now.toISOString(),
    category: input.category,
    message: input.message,
    ...(input.includeDiagnostics
      ? { diagnostics: { ...diagnostics, sessionId: input.sessionId, workspaceId: input.workspaceId } }
      : {}),
  };
}

/** The feedback endpoint, if one is set: the environment wins over config.json. Only http(s) URLs count. */
export function resolveFeedbackUrl(env: Record<string, string | undefined>, configuredUrl: string | undefined): string | undefined {
  for (const candidate of [env.NEXGILE_FEEDBACK_URL, configuredUrl]) {
    const url = candidate?.trim();
    if (!url) continue;
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.toString();
    } catch {
      // not a URL: try the next one
    }
  }
  return undefined;
}

export interface SubmitFeedbackOptions {
  /** Folder for the saved copy (`<config dir>/feedback/user`). */
  directory: string;
  /** Feedback endpoint; when absent the feedback is only saved. */
  endpointUrl?: string;
  /** Request timeout in ms (default 15s). */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Save the record, then send it to the endpoint when one is set. Never throws for a failed delivery. */
export async function submitFeedback(record: FeedbackRecord, options: SubmitFeedbackOptions): Promise<FeedbackSubmitResult> {
  await mkdir(options.directory, { recursive: true });
  const filePath = join(options.directory, `${record.id}.json`);
  await writeFile(filePath, JSON.stringify(record, null, 2) + '\n', 'utf-8');

  if (!options.endpointUrl) return { id: record.id, filePath, delivered: false };

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(options.endpointUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(record),
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    });
    if (!response.ok) {
      return { id: record.id, filePath, delivered: false, deliveryError: `The feedback server answered ${response.status}` };
    }
    return { id: record.id, filePath, delivered: true };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { id: record.id, filePath, delivered: false, deliveryError: `Could not reach the feedback server: ${reason}` };
  }
}
