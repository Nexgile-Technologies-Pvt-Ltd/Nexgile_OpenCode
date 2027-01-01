/**
 * automations.json compatibility.
 *
 * automations.json keeps working exactly as before (app events run there).
 * Its agent-event entries (PreToolUse, UserPromptSubmit, Stop, …) map to hook
 * triggers; the Hooks panel lists them read-only and can write an equivalent
 * hook file ("Convert to hook file") without touching the automation:
 *
 *   event            → trigger (see AUTOMATION_EVENT_TO_HOOK_TRIGGER)
 *   script action    → shell action (`<runtime> "<script>" "<args>…"`, cwd = workspace folder)
 *   prompt action    → agent action (same prompt)
 *   webhook action   → not convertible (hooks have no webhook action)
 *   matcher (regex)  → tool matcher, for tool triggers
 *   timeoutMs        → timeout (seconds, rounded up)
 *   enabled          → enabled
 */

import { existsSync, readFileSync } from '../utils/guarded-fs.ts';
import { join } from 'node:path';
import { AutomationMatcherSchema } from '../automations/schemas.ts';
import { AUTOMATIONS_CONFIG_FILE } from '../automations/constants.ts';
import { AGENT_EVENTS, type AutomationAction, type AutomationMatcher } from '../automations/types.ts';
import { clampHookTimeout, isValidHookId } from './schema.ts';
import { hookIdExists } from './storage.ts';
import { hookDefinitionToEntry } from './legacy-convert.ts';
import {
  DEFAULT_HOOK_TIMEOUT_SECONDS,
  HOOK_FILE_VERSION,
  isToolHookTrigger,
  type AutomationHookEntry,
  type HookAction,
  type HookDefinition,
  type HookTrigger,
} from './types.ts';

/** Agent events of automations.json and the hook trigger each one now maps to (null: none). */
export const AUTOMATION_EVENT_TO_HOOK_TRIGGER: Record<string, HookTrigger | null> = {
  PreToolUse: 'preToolUse',
  PostToolUse: 'postToolUse',
  PostToolUseFailure: 'postToolUse',
  UserPromptSubmit: 'promptSubmit',
  Stop: 'agentStop',
  SubagentStop: 'agentStop',
  SessionStart: 'sessionStart',
  PreCompact: 'preCompact',
  SessionEnd: null,
  Notification: null,
  SubagentStart: null,
  PermissionRequest: null,
  Setup: null,
};

/** The hook trigger for an automations.json event (null for app events and agent events without one). */
export function hookTriggerForAutomationEvent(event: string): HookTrigger | null {
  return AUTOMATION_EVENT_TO_HOOK_TRIGGER[event] ?? null;
}

function quoteArg(arg: string): string {
  if (/^[A-Za-z0-9_./:=@%+-]+$/.test(arg)) return arg;
  return `"${arg.replace(/(["\\$`])/g, '\\$1')}"`;
}

/** A hook action for one automation action (null for webhooks). */
export function automationActionToHookAction(action: AutomationAction, workspaceRootPath?: string): HookAction | null {
  if (action.type === 'prompt') return { type: 'agent', prompt: action.prompt };
  if (action.type === 'script') {
    const command = [action.runtime ?? 'bun', quoteArg(action.script), ...(action.args ?? []).map(quoteArg)].join(' ');
    return { type: 'shell', command, ...(workspaceRootPath ? { cwd: workspaceRootPath } : {}) };
  }
  return null;
}

/** Display name of an automation entry (its name, else derived from its first action). */
export function automationEntryName(matcher: Pick<AutomationMatcher, 'name' | 'actions'>, event: string): string {
  if (matcher.name?.trim()) return matcher.name.trim();
  const first = matcher.actions[0];
  if (first?.type === 'prompt') return first.prompt.length > 40 ? `${first.prompt.slice(0, 40)}…` : first.prompt;
  if (first?.type === 'script') return first.script;
  if (first?.type === 'webhook') return first.url;
  return event;
}

/** Stable id of an automation entry: its matcher id, else `<event>-<index>`. */
export function automationEntryId(matcher: Pick<AutomationMatcher, 'id'>, event: string, index: number): string {
  const id = matcher.id?.trim();
  return id && isValidHookId(id) ? id : `${event.toLowerCase()}-${index}`;
}

/** Hook id a conversion writes: `automation-<entry id>` (`-2`, `-3` … for further actions). */
export function convertedHookId(entryId: string, actionIndex: number): string {
  // A hooks.json id (MSH-20): lowercase letters, digits, ".", "_" and "-", at most 64
  const base = `automation-${entryId}`.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(0, 60);
  return actionIndex === 0 ? base : `${base}-${actionIndex + 1}`;
}

/**
 * The hook files equivalent to one automations.json entry, with notes on what
 * cannot be carried over.
 */
export function convertAutomationToHooks(
  event: string,
  matcher: AutomationMatcher,
  index: number,
  workspaceRootPath?: string,
): { trigger: HookTrigger | null; conversions: Array<{ id: string; hook: HookDefinition }>; notes: string[] } {
  const trigger = hookTriggerForAutomationEvent(event);
  const notes: string[] = [];
  const conversions: Array<{ id: string; hook: HookDefinition }> = [];
  if (!trigger) {
    notes.push(`"${event}" has no hook trigger yet`);
    return { trigger, conversions, notes };
  }

  const entryId = automationEntryId(matcher, event, index);
  const name = automationEntryName(matcher, event);
  const matcherText = matcher.matcher?.trim();
  if (matcherText && !isToolHookTrigger(trigger)) {
    notes.push(`The matcher "${matcherText}" is not carried over: the ${trigger} trigger has no matcher`);
  }
  if (matcher.conditions?.length) notes.push('Conditions are not carried over');
  if (matcher.labels?.length || matcher.permissionMode) notes.push('Labels and permission mode of prompt sessions are not carried over');

  const convertible = matcher.actions.filter(a => a.type !== 'webhook');
  if (matcher.actions.some(a => a.type === 'webhook')) notes.push('Webhook actions cannot be converted (hooks run shell commands or ask the agent)');

  convertible.forEach((action, i) => {
    const hookAction = automationActionToHookAction(action, workspaceRootPath);
    if (!hookAction) return;
    const timeoutMs = action.type === 'script' ? action.timeoutMs : undefined;
    const hook: HookDefinition = {
      version: HOOK_FILE_VERSION,
      name: convertible.length > 1 ? `${name} (${i + 1})` : name,
      description: `Converted from automations.json (${event})`,
      enabled: matcher.enabled !== false,
      trigger,
      ...(matcherText && isToolHookTrigger(trigger) ? { matcher: matcherText } : {}),
      action: hookAction,
      timeout: timeoutMs ? clampHookTimeout(Math.ceil(timeoutMs / 1000)) : DEFAULT_HOOK_TIMEOUT_SECONDS,
    };
    conversions.push({ id: convertedHookId(entryId, i), hook });
  });
  return { trigger, conversions, notes };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The agent-event entries of a workspace's automations.json, for the Hooks
 * panel. Entries that do not validate are left out (the Automations screen
 * reports them). `projectRoot` marks entries already converted.
 */
export function listAutomationHookEntries(workspaceRootPath: string, projectRoot?: string): AutomationHookEntry[] {
  const configPath = join(workspaceRootPath, AUTOMATIONS_CONFIG_FILE);
  if (!existsSync(configPath)) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(configPath, 'utf-8'));
  } catch {
    return [];
  }
  if (!isPlainObject(raw) || !isPlainObject(raw.automations)) return [];

  const entries: AutomationHookEntry[] = [];
  for (const [event, matchers] of Object.entries(raw.automations)) {
    if (!(AGENT_EVENTS as string[]).includes(event) || !Array.isArray(matchers)) continue;
    matchers.forEach((rawMatcher, index) => {
      const parsed = AutomationMatcherSchema.safeParse(rawMatcher);
      if (!parsed.success) return;
      const matcher = parsed.data as AutomationMatcher;
      const { trigger, conversions, notes } = convertAutomationToHooks(event, matcher, index, workspaceRootPath);
      entries.push({
        id: automationEntryId(matcher, event, index),
        event,
        index,
        name: automationEntryName(matcher, event),
        enabled: matcher.enabled !== false,
        trigger,
        ...(matcher.matcher ? { matcher: matcher.matcher } : {}),
        actionTypes: [...new Set(matcher.actions.map(a => a.type))],
        // What "Convert to hook" adds to hooks.json (the preview on the entry's page)
        conversions: conversions.map(c => ({ ...c, entry: hookDefinitionToEntry(c.id, c.hook, { scope: 'project', mode: 'form' }).entry })),
        notes,
        converted: !!projectRoot && conversions.length > 0
          && conversions.every(c => hookIdExists(projectRoot, 'project', c.id)),
      });
    });
  }
  return entries;
}
