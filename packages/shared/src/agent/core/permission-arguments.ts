/**
 * What a permission card shows a tool is called with.
 *
 * A connector's or an API's tool carries what it would do in its arguments: the text of the message, the file to
 * write, the ticket to close. Its name alone does not say what the person approves.
 */

import type { PermissionArgument } from '@nexgile/core/types';
import type { PermissionRequestType } from '../backend/types.ts';

/** Characters of one argument a card carries; the card says how many it leaves out. */
export const PERMISSION_ARGUMENT_MAX_CHARS = 4_000;
/** Arguments a card carries; the last one says how many follow. */
const PERMISSION_ARGUMENTS_MAX = 40;

function argumentText(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value) ?? String(value);
}

/** The arguments of a connector's or an API's call, in the order of the call; undefined for every other prompt. */
export function permissionArguments(
  toolName: string,
  promptType: PermissionRequestType,
  input: unknown,
): PermissionArgument[] | undefined {
  if (promptType !== 'mcp_mutation' && promptType !== 'api_mutation') return undefined;
  if (!toolName.startsWith('mcp__') && !toolName.startsWith('api_')) return undefined;
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return undefined;
  // `_intent` and `_displayName` are this app's own notes on a call; the tool never sees them.
  const entries = Object.entries(input).filter(([name, value]) => name !== '_intent' && name !== '_displayName' && value !== undefined);
  if (entries.length === 0) return undefined;
  const shown = entries.slice(0, PERMISSION_ARGUMENTS_MAX).map(([name, value]): PermissionArgument => {
    const text = argumentText(value);
    const more = text.length - PERMISSION_ARGUMENT_MAX_CHARS;
    return more > 0 ? { name, value: text.slice(0, PERMISSION_ARGUMENT_MAX_CHARS), more } : { name, value: text };
  });
  const rest = entries.slice(PERMISSION_ARGUMENTS_MAX);
  if (rest.length > 0) {
    // One line for the rest: an argument that is not shown must not go unsaid.
    const names = rest.map(([name]) => name).join(', ');
    shown.push({ name: '…', value: names.slice(0, PERMISSION_ARGUMENT_MAX_CHARS), more: rest.reduce((sum, [, value]) => sum + argumentText(value).length, 0) });
  }
  return shown;
}
