/**
 * `/workflow-run` — start a workflow (a task.yaml) from a chat message:
 *
 *   /workflow-run <workflow-id> key="value" key2="value two" flag=true
 *
 * Values may be bare (`key=value`), double- or single-quoted; inside quotes a backslash escapes
 * the next character (`\"`, `\\`). The params are checked against the workflow's declared
 * `params` (resolveWorkflowParams): unknown names, missing params without a default and values
 * that do not fit the declared type are errors reported back to the user.
 */
import type { TaskSpec } from './schema.ts';

export const WORKFLOW_RUN_COMMAND = '/workflow-run';

const COMMAND_RE = /^\/workflow-run(?=\s|$)/;

/** True when a message is a `/workflow-run` command (leading whitespace ignored). */
export function isWorkflowRunCommand(message: string): boolean {
  return COMMAND_RE.test(message.trimStart());
}

export type ParsedWorkflowRunCommand =
  | { ok: true; workflowId: string; params: Record<string, string> }
  | { ok: false; error: string };

/** Split the argument string into tokens, honouring quotes and escapes. */
function tokenize(input: string): { tokens: string[]; error?: string } {
  const tokens: string[] = [];
  let current = '';
  let inToken = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quote) {
      if (ch === '\\' && i + 1 < input.length) {
        current += input[++i];
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (inToken) tokens.push(current);
      current = '';
      inToken = false;
      continue;
    }
    current += ch;
    inToken = true;
  }
  if (quote) return { tokens, error: `Unterminated ${quote === '"' ? 'double' : 'single'} quote` };
  if (inToken) tokens.push(current);
  return { tokens };
}

/**
 * Parse a `/workflow-run` message. The first argument is the workflow id; every other argument
 * is `key=value`. A repeated key keeps its last value.
 */
export function parseWorkflowRunCommand(message: string): ParsedWorkflowRunCommand {
  const text = message.trim();
  if (!COMMAND_RE.test(text)) return { ok: false, error: `Not a ${WORKFLOW_RUN_COMMAND} command` };
  const rest = text.slice(WORKFLOW_RUN_COMMAND.length);
  // Split the id off first so a quoted key=value never becomes the id.
  const { tokens, error } = tokenize(rest);
  if (error) return { ok: false, error };
  const [workflowId, ...args] = tokens;
  if (!workflowId) {
    return { ok: false, error: `Name the workflow to run: ${WORKFLOW_RUN_COMMAND} <workflow-id> key="value"` };
  }
  if (workflowId.includes('=')) {
    return { ok: false, error: `The first argument must be the workflow id, not "${workflowId}"` };
  }
  const params: Record<string, string> = {};
  for (const arg of args) {
    const eq = arg.indexOf('=');
    if (eq <= 0) return { ok: false, error: `Expected key="value", got "${arg}"` };
    const key = arg.slice(0, eq);
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) return { ok: false, error: `Invalid param name "${key}"` };
    params[key] = arg.slice(eq + 1);
  }
  return { ok: true, workflowId, params };
}

/**
 * Check user-supplied (string) params against a workflow's declared params and convert them to
 * their declared types. Params without a value fall back to their `default`; a param with neither
 * is required.
 */
export function resolveWorkflowParams(
  spec: Pick<TaskSpec, 'params'>,
  provided: Record<string, unknown>,
): { params: Record<string, unknown>; errors: string[] } {
  const declared = spec.params ?? [];
  const errors: string[] = [];
  const params: Record<string, unknown> = {};
  const names = new Set(declared.map((p) => p.name));
  for (const key of Object.keys(provided)) {
    if (!names.has(key)) {
      errors.push(
        names.size
          ? `Unknown param "${key}" (this workflow takes: ${[...names].join(', ')})`
          : `Unknown param "${key}" (this workflow takes no params)`,
      );
    }
  }
  for (const p of declared) {
    const raw = provided[p.name];
    if (raw === undefined || raw === '') {
      if (p.default !== undefined) params[p.name] = p.default;
      else errors.push(`Missing required param "${p.name}"`);
      continue;
    }
    if (typeof raw !== 'string') {
      params[p.name] = raw;
      continue;
    }
    switch (p.type ?? 'string') {
      case 'number': {
        const n = Number(raw);
        if (raw.trim() === '' || !Number.isFinite(n)) errors.push(`Param "${p.name}" must be a number, got "${raw}"`);
        else params[p.name] = n;
        break;
      }
      case 'boolean': {
        const v = raw.trim().toLowerCase();
        if (['true', 'yes', '1', 'on'].includes(v)) params[p.name] = true;
        else if (['false', 'no', '0', 'off'].includes(v)) params[p.name] = false;
        else errors.push(`Param "${p.name}" must be true or false, got "${raw}"`);
        break;
      }
      case 'enum':
        if (p.enum && !p.enum.includes(raw)) errors.push(`Param "${p.name}" must be one of ${p.enum.join(', ')}, got "${raw}"`);
        else params[p.name] = raw;
        break;
      case 'json':
        try {
          params[p.name] = JSON.parse(raw);
        } catch {
          errors.push(`Param "${p.name}" must be valid JSON`);
        }
        break;
      default:
        if (p.enum && !p.enum.includes(raw)) errors.push(`Param "${p.name}" must be one of ${p.enum.join(', ')}, got "${raw}"`);
        else params[p.name] = raw;
    }
  }
  return { params, errors };
}
