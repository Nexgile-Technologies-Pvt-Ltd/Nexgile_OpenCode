/**
 * What a chat in the cloud asks its person before it changes something on their computer (CLI-7, docs/desktop/share-a-folder.md).
 *
 * - A change of a file (`computer_write`) asks in the chat in every mode but Bypass permissions, and not again in this chat after "Always allow", but in Plan. Where the person
 *   chose so, the computer asks as well.
 * - A command (`computer_run`) asks at the computer, each time and in every mode, so the chat does not ask for the same once more. The rules for commands that hold
 *   for this chat hold for it as for a command of its own.
 */
import type { PermissionMode } from '../mode-types.ts';
import type { PermissionRemember } from './permission-remember.ts';

/** What "Always allow" on a change remembers for the session. */
export const COMPUTER_WRITE_KEY = 'computer:write';
const SHOWN_CHARS = 2_000;

const bareName = (toolName: string): string => (toolName.startsWith('mcp__session__') ? toolName.slice('mcp__session__'.length) : toolName);
export const isComputerWrite = (toolName: string): boolean => bareName(toolName) === 'computer_write';
/** The command, for the rules about commands. */
export function computerCommand(toolName: string, input: Record<string, unknown>): string | null {
  return bareName(toolName) === 'computer_run' && typeof input.command === 'string' ? input.command : null;
}
/** A tool of the own computer whose question, if any, was decided here. */
export const isDecidedForComputer = (toolName: string): boolean => bareName(toolName) === 'computer_run' || isComputerWrite(toolName);

export interface ComputerApprovalPrompt {
  promptType: 'file_write';
  description: string;
  command: string;
  remember: PermissionRemember;
}

/** The question before a change, or null when it runs without one. */
export function computerApprovalPrompt(toolName: string, input: Record<string, unknown>, permissionMode: PermissionMode, isWhitelisted: (key: string) => boolean): ComputerApprovalPrompt | null {
  if (!isComputerWrite(toolName) || permissionMode === 'allow-all' || (permissionMode !== 'safe' && isWhitelisted(COMPUTER_WRITE_KEY))) return null;
  const path = typeof input.path === 'string' ? input.path : '';
  const computer = typeof input.computer === 'string' && input.computer.trim() ? ` (${input.computer.trim()})` : '';
  const content = typeof input.content === 'string' ? input.content : null;
  const what = content === null ? `from the workspace: ${typeof input.from_file === 'string' ? input.from_file : ''}`
    : content.length > SHOWN_CHARS ? `${content.slice(0, SHOWN_CHARS)}\n… (${content.length} characters)` : content;
  return { promptType: 'file_write', description: `Write a file on your computer${computer}: ${path}`, command: `${path}\n${what}`, remember: { kind: 'command', key: COMPUTER_WRITE_KEY } };
}
