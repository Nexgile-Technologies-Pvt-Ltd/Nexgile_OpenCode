/**
 * Settings → Hooks → Model for prompt hooks (MSH-17): prompt and verifier
 * hooks ask the task's own profile (its connection) by default, or a profile
 * the user picked. Asking another profile needs an agent on that connection,
 * which only the host can build, so the host installs the asker
 * (server-core: a temporary headless agent on the profile's connection).
 */

import { getHookModel, getHookProfile, getLlmConnection } from '../config/storage.ts';

export interface HookProfileRequest {
  /** The profile (LLM connection slug) to ask. */
  profile: string;
  systemPrompt: string;
  prompt: string;
  /** Ask the profile's fast (utility) model rather than its main model. */
  fast: boolean;
  maxTokens?: number;
  signal?: AbortSignal;
  /** How long the request may take, where a plain request's two minutes are too short. */
  timeoutMs?: number;
  /** Called with each piece of the answer's text as it comes in. */
  onText?: (delta: string) => void;
  /** The workspace the asking session belongs to. */
  workspaceRootPath?: string;
}

export type HookProfileAsker = (request: HookProfileRequest) => Promise<string>;

let asker: HookProfileAsker | null = null;

/** Installed by the host (server-core SessionManager); null removes it (tests). */
export function setHookProfileAsker(fn: HookProfileAsker | null): void {
  asker = fn;
}

export function getHookProfileAsker(): HookProfileAsker | null {
  return asker;
}

/**
 * The profile a prompt or verifier hook asks, when it is not the task's own:
 * a global hook's `apiConfigId` naming a profile wins, then the Settings →
 * Hooks choice. Undefined: ask the task's own connection.
 */
export function resolveHookProfile(hookModel: string | undefined, taskConnection: string | undefined): string | undefined {
  const named = hookModel && getLlmConnection(hookModel) ? hookModel : undefined;
  const profile = named ?? getHookProfile();
  return profile && profile !== taskConnection ? profile : undefined;
}

/** Whether hooks ask a profile's fast model (Settings → Hooks; the default) rather than its main one. */
export function hookAsksFastModel(): boolean {
  return getHookModel() !== 'session';
}
