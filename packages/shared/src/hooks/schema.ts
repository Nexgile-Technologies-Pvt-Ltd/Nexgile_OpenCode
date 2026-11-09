/**
 * Hook file schema (zod), like automations/schemas.ts.
 *
 * Loading is lenient per file: a file that does not validate is reported with
 * readable messages and the others still load (see storage.ts). Unknown keys
 * are ignored so files written by a newer version (or by hand, Kiro-style)
 * still load.
 */

import { z } from 'zod';
import {
  DEFAULT_HOOK_TIMEOUT_SECONDS,
  HOOK_FILE_VERSION,
  HOOK_TOOL_CATEGORIES,
  HOOK_TRIGGERS,
  MAX_HOOK_TIMEOUT_SECONDS,
  MIN_HOOK_TIMEOUT_SECONDS,
  isHookTrigger,
  isToolHookTrigger,
  type HookDefinition,
  type HookTrigger,
} from './types.ts';

// ============================================================================
// Schemas
// ============================================================================

export const HookShellActionSchema = z.object({
  type: z.literal('shell'),
  command: z.string().trim().min(1, 'Shell command cannot be empty'),
  cwd: z.string().trim().min(1, 'cwd cannot be empty').optional(),
}).strict();

export const HookAgentActionSchema = z.object({
  type: z.literal('agent'),
  prompt: z.string().trim().min(1, 'Agent prompt cannot be empty'),
}).strict();

export const HookActionSchema = z.discriminatedUnion('type', [
  HookShellActionSchema,
  HookAgentActionSchema,
]);

export const HookMatcherSchema = z.union([
  z.string().trim().min(1, 'Matcher cannot be empty'),
  z.array(z.string().trim().min(1, 'Matcher entries cannot be empty')).min(1, 'Matcher list cannot be empty'),
]);

export const HookConfirmSchema = z.union([
  z.boolean(),
  z.object({
    message: z.string().optional(),
    options: z.array(z.object({
      label: z.string().trim().min(1, 'Option label cannot be empty'),
      value: z.string().trim().min(1, 'Option value cannot be empty'),
    }).strict()).min(1, 'Confirm options cannot be empty').optional(),
  }).strict(),
]);

export const HookFileSchema = z.object({
  version: z.number().int().min(1).optional(),
  name: z.string().trim().min(1, 'Name cannot be empty').optional(),
  description: z.string().optional(),
  enabled: z.boolean().optional(),
  trigger: z.enum(HOOK_TRIGGERS),
  matcher: HookMatcherSchema.optional(),
  action: HookActionSchema,
  timeout: z.number().positive('Timeout must be a positive number of seconds').optional(),
  confirm: HookConfirmSchema.optional(),
});

// ============================================================================
// Ids
// ============================================================================

/** File-name-safe hook ids: letters, digits, `.`, `_`, `-`; no leading dot. */
const HOOK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function isValidHookId(id: string): boolean {
  return HOOK_ID_PATTERN.test(id) && !id.endsWith('.json');
}

/** A hook id from a name ("Lint on save" → "lint-on-save"); "hook" when nothing usable is left. */
export function hookIdFromName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
  return slug || 'hook';
}

// ============================================================================
// Normalisation
// ============================================================================

export function clampHookTimeout(seconds: number | undefined): number {
  const requested = typeof seconds === 'number' && Number.isFinite(seconds) ? seconds : DEFAULT_HOOK_TIMEOUT_SECONDS;
  return Math.min(MAX_HOOK_TIMEOUT_SECONDS, Math.max(MIN_HOOK_TIMEOUT_SECONDS, requested));
}

/** The matcher as a list (empty = match everything). */
export function hookMatcherList(matcher: string | string[] | undefined): string[] {
  if (matcher === undefined) return [];
  return (Array.isArray(matcher) ? matcher : [matcher]).map(m => m.trim()).filter(Boolean);
}

/** Tool matchers that are not categories or `@mcp…` must be valid regexes. */
function toolMatcherIssues(trigger: HookTrigger, matcher: string | string[] | undefined): string[] {
  if (!isToolHookTrigger(trigger)) return [];
  const issues: string[] = [];
  for (const entry of hookMatcherList(matcher)) {
    if ((HOOK_TOOL_CATEGORIES as readonly string[]).includes(entry) || entry.startsWith('@mcp')) continue;
    try {
      new RegExp(entry);
    } catch {
      issues.push(`Matcher "${entry}" is not a tool category (${HOOK_TOOL_CATEGORIES.join(', ')}, @mcp, @mcp.<server>) or a valid regular expression`);
    }
  }
  return issues;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Readable messages for zod issues (an unknown trigger or action type names the value). */
function describeIssues(raw: unknown, issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>): string[] {
  const obj = isPlainObject(raw) ? raw : {};
  return issues.map((issue) => {
    const path = issue.path.map(String).join('.');
    if (path === 'trigger') {
      if (obj.trigger === undefined) return 'Missing "trigger"';
      return `Unknown trigger "${String(obj.trigger)}". Use one of: ${HOOK_TRIGGERS.join(', ')}`;
    }
    if (path === 'action') {
      if (obj.action === undefined) return 'Missing "action"';
      return '"action" must be an object with "type": "shell" or "agent"';
    }
    if (path === 'action.type') {
      const type = isPlainObject(obj.action) ? obj.action.type : undefined;
      return `Unknown action type "${String(type)}". Use "shell" (with "command") or "agent" (with "prompt")`;
    }
    return path ? `${path}: ${issue.message}` : issue.message;
  });
}

export type HookParseResult =
  | { ok: true; hook: HookDefinition }
  | { ok: false; messages: string[]; name?: string };

/**
 * Validate one hook file's JSON and apply defaults. `id` names the hook when
 * the file has no `name`.
 */
export function parseHookDefinition(raw: unknown, id: string): HookParseResult {
  const name = isPlainObject(raw) && typeof raw.name === 'string' ? raw.name : undefined;
  if (!isPlainObject(raw)) {
    return { ok: false, messages: ['A hook file must contain a JSON object'] };
  }
  if (typeof raw.version === 'number' && raw.version > HOOK_FILE_VERSION) {
    return { ok: false, name, messages: [`Unsupported hook file version ${raw.version} (this app reads version ${HOOK_FILE_VERSION})`] };
  }

  const parsed = HookFileSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, name, messages: describeIssues(raw, parsed.error.issues) };
  }
  const data = parsed.data;
  if (!isHookTrigger(data.trigger)) {
    return { ok: false, name, messages: [`Unknown trigger "${String(data.trigger)}"`] };
  }
  const matcherIssues = toolMatcherIssues(data.trigger, data.matcher);
  if (matcherIssues.length > 0) return { ok: false, name, messages: matcherIssues };

  const hook: HookDefinition = {
    version: data.version ?? HOOK_FILE_VERSION,
    name: data.name ?? id,
    ...(data.description !== undefined ? { description: data.description } : {}),
    enabled: data.enabled ?? true,
    trigger: data.trigger,
    ...(data.matcher !== undefined ? { matcher: data.matcher } : {}),
    action: data.action,
    timeout: clampHookTimeout(data.timeout),
    ...(data.confirm !== undefined ? { confirm: data.confirm } : {}),
  };
  return { ok: true, hook };
}

/** The JSON a writer saves: version first, defaults spelled out, optional fields only when set. */
export function serializeHookDefinition(hook: HookDefinition): string {
  const out: Record<string, unknown> = {
    version: hook.version ?? HOOK_FILE_VERSION,
    name: hook.name,
  };
  if (hook.description) out.description = hook.description;
  out.enabled = hook.enabled;
  out.trigger = hook.trigger;
  const matcher = hookMatcherList(hook.matcher);
  if (matcher.length === 1) out.matcher = matcher[0];
  else if (matcher.length > 1) out.matcher = matcher;
  out.action = hook.action.type === 'shell'
    ? { type: 'shell', command: hook.action.command, ...(hook.action.cwd ? { cwd: hook.action.cwd } : {}) }
    : { type: 'agent', prompt: hook.action.prompt };
  out.timeout = hook.timeout;
  if (hook.confirm !== undefined && hook.confirm !== false) out.confirm = hook.confirm;
  return JSON.stringify(out, null, 2) + '\n';
}
