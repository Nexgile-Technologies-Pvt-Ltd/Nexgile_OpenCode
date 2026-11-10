/**
 * The system-prompt section of a session's mode (MSH-01): the mode's role definition
 * and its custom instructions, as the Coding Agent composes them
 * (`src/core/prompts/system.ts`: role first, then "Mode-specific Instructions").
 *
 * Claude records the system prompt once per SDK session, so a mode picked after the
 * conversation started reaches the model as a one-time notice on the next message
 * (`getModeSwitchNotice`), like an agent switch.
 */

import type { ModeConfig } from './types.ts';
import { modeAllowsBrowserTools, modeGroupNames } from './tool-groups.ts';

/**
 * The modes' instructions name the Coding Agent's tools; these are this app's.
 * Kept short: it only maps names, the instructions themselves are unchanged.
 */
export const MODE_TOOL_NAMES_NOTE =
  'Tool names in the mode instructions are those of the Nexgile Coding Agent. Here: read_file is Read, search_files and codebase_search are Grep, list_files is Glob, write_to_file is Write, apply_diff and apply_patch are Edit (Write for a new file), execute_command is Bash, update_todo_list is TodoWrite, ask_followup_question and ask_questions are a question to the user in your reply (a suggestion that names a mode becomes switch_mode to that mode once the user picks it), attempt_completion is this app\'s attempt_completion tool when you are a sub-task another chat delegated to (it is offered to you then) and otherwise ending your reply with the result, and browser_navigate, browser_snapshot, browser_take_screenshot and the other browser_* tools are browser_tool (this app\'s built-in browser). switch_mode, plan_exit, new_task and new_parallel_tasks are this app\'s tools of the same names (new_task and new_parallel_tasks run sub-tasks as child chats of this one and answer with their results). Where an instruction names a tool this app does not have, do what it is for with the tools you have, or ask the user in your reply.';

/** What the app adds to a mode's instructions (the specs folder, the plan file). */
export interface ModePromptExtras {
  /** Custom Instructions for All Modes (MSH-05), before the mode's own instructions. */
  globalInstructions?: string;
  /** Extra lines after the mode's instructions, specific to this app and session. */
  appNotes?: readonly string[];
  /** The text of the mode's `rules-<slug>/` folders (MSH-06), after its own instructions. */
  modeRules?: string;
}

function escapeAttr(value: string): string {
  return value.replace(/[^\w .-]/g, '');
}

/** What the mode may do, in one line (so the model knows before it tries a refused tool). */
function toolGroupsLine(mode: ModeConfig): string {
  const groups = modeGroupNames(mode);
  const parts: string[] = [];
  parts.push(groups.has('read') ? 'read files' : 'no file reading');
  parts.push(groups.has('edit') ? 'edit files' : 'no file edits');
  parts.push(groups.has('command') ? 'run commands' : 'no commands');
  parts.push(groups.has('mcp') ? mcpPart(mode) : 'no MCP sources');
  return `Tools in this mode: ${parts.join(', ')}.`;
}

/** The mcp group's part of the line; a mode limited to some MCP servers names them (MCP-10). */
function mcpPart(mode: ModeConfig): string {
  const allowed = mode.allowedMcpServers;
  if (!allowed) return 'use MCP sources and the browser';
  if (allowed.length === 0) return 'no MCP sources or browser';
  const browser = modeAllowsBrowserTools(mode)
    ? ' (playwright is also the built-in browser)'
    : ', not the browser';
  return `MCP sources only from the servers ${allowed.join(', ')}${browser}`;
}

function modeBody(mode: ModeConfig, extras?: ModePromptExtras): string {
  const lines = [mode.roleDefinition.trim(), '', toolGroupsLine(mode)];
  const editGroup = mode.groups.find(group => Array.isArray(group) && group[0] === 'edit');
  if (Array.isArray(editGroup) && editGroup[1]?.fileRegex) {
    lines.push(`File edits are limited to: ${editGroup[1].description ?? editGroup[1].fileRegex} (pattern ${editGroup[1].fileRegex}).`);
  }
  if (extras?.globalInstructions?.trim()) {
    lines.push('', `Global Instructions:\n${extras.globalInstructions.trim()}`);
  }
  if (mode.customInstructions?.trim()) {
    lines.push('', `Mode-specific Instructions:\n${mode.customInstructions.trim()}`);
  }
  if (extras?.modeRules?.trim()) {
    lines.push('', `Rules:\n${extras.modeRules.trim()}`);
  }
  for (const note of extras?.appNotes ?? []) {
    if (note.trim()) lines.push('', note.trim());
  }
  lines.push('', MODE_TOOL_NAMES_NOTE);
  return lines.join('\n');
}

/** The `<mode>` section appended to the system prompt. */
export function getModePromptSection(mode: ModeConfig, extras?: ModePromptExtras): string {
  return `\n<mode slug="${escapeAttr(mode.slug)}" name="${escapeAttr(mode.name)}">\n${modeBody(mode, extras)}\n</mode>\n`;
}

/** The one-time notice for the first message after the session's mode changed. */
export function getModeSwitchNotice(mode: ModeConfig, extras?: ModePromptExtras): string {
  return `<mode_switch mode="${escapeAttr(mode.slug)}">\nThis session switched to ${mode.name} mode. From now on, work in this mode (it replaces the earlier mode's role, tools and instructions):\n${modeBody(mode, extras)}\n</mode_switch>`;
}
