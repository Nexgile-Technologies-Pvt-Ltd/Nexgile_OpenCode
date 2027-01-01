/**
 * The system-prompt section of a session's mode (MSH-01): the mode's role definition
 * and its custom instructions, as the Coding Agent composes them
 * (`src/core/prompts/system.ts`: role first, then "Mode-specific Instructions").
 *
 * Claude records the system prompt once per SDK session, so a mode picked after the
 * conversation started reaches the model as a one-time notice on the next message
 * (`getModeSwitchNotice`), like an agent switch.
 */

import { ours } from '../message-rules/own-texts.ts';
import { modeAllowsBrowser } from './browser-modes.ts';
import type { ModeConfig } from './types.ts';
import { modeAllowsBrowserTools, modeGroupNames } from './tool-groups.ts';

/**
 * The modes' instructions name the Coding Agent's tools; these are this app's.
 * Kept short: it only maps names, the instructions themselves are unchanged.
 */
export const MODE_TOOL_NAMES_NOTE =
  'Tool names in the mode instructions are those of the Nexgile Coding Agent. Here: read_file is Read, search_files and codebase_search are Grep, list_files is Glob, write_to_file is Write, apply_diff and apply_patch are Edit (Write for a new file), execute_command is Bash, update_todo_list is TodoWrite (or update_todo_list itself where you have a tool of that name), attempt_completion is this app\'s attempt_completion tool when you are a sub-task another chat delegated to (it is offered to you then) and otherwise ending your reply with the result, and browser_navigate, browser_snapshot, browser_take_screenshot and the other browser_* tools are browser_tool (this app\'s built-in browser). switch_mode, plan_exit, ask_followup_question, ask_questions, new_task, new_parallel_tasks and message_task are this app\'s tools of the same names (new_task and new_parallel_tasks run sub-tasks as child chats of this one and answer with their results; message_task sends one of them a follow-up). Where an instruction names a tool this app does not have, do what it is for with the tools you have, or ask the user with ask_followup_question.';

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
  // No browser in the modes that neither test nor build UI (Coding Agent `BROWSERLESS_MODES`)
  const hasBrowser = modeAllowsBrowser(mode.slug);
  if (!allowed) return hasBrowser ? 'use MCP sources and the browser' : 'use MCP sources, not the browser';
  if (allowed.length === 0) return 'no MCP sources or browser';
  const browser = hasBrowser && modeAllowsBrowserTools(mode)
    ? ' (playwright is also the built-in browser)'
    : ', not the browser';
  return `MCP sources only from the servers ${allowed.join(', ')}${browser}`;
}

function modeBody(mode: ModeConfig, extras?: ModePromptExtras): string {
  const lines = [mode.roleDefinition.trim(), '', toolGroupsLine(mode)];
  const editGroup = mode.groups.find(group => Array.isArray(group) && group[0] === 'edit');
  if (Array.isArray(editGroup) && editGroup[1]?.fileRegex) {
    const { description, fileRegex, folder } = editGroup[1];
    lines.push(folder === 'session'
      ? `File edits are limited to this session's own folder (given each turn in <session_folder>), never the person's folder: ${description ?? fileRegex} (pattern ${fileRegex}, relative to that folder).`
      : `File edits are limited to: ${description ?? fileRegex} (pattern ${fileRegex}).`);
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

/** Display names of the other tools a mode can be read from (Coding Agent `CONFIG_ECOSYSTEM_LABELS`). */
export const MODE_ORIGIN_LABELS: Readonly<Record<string, string>> = {
  claude: 'Claude Code',
  cursor: 'Cursor',
  kiro: 'Kiro',
  windsurf: 'Windsurf / Devin',
  copilot: 'GitHub Copilot',
  roo: 'Roo Code / Zoo Code',
  cline: 'Cline',
  kilo: 'Kilo Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  junie: 'Junie',
};

/**
 * The MODES section of the system prompt (Coding Agent `getModesSection`,
 * `src/core/prompts/sections/modes.ts`): every mode the session can switch to or delegate to,
 * with what it is for, so `switch_mode`, `new_task` and the Orchestrator pick from the real list.
 * `modes` is the session's whole list (built-in modes with their changed texts, then custom modes).
 */
export function getModesListSection(modes: readonly ModeConfig[]): string {
  const lines = modes.map((mode) => {
    const description = mode.whenToUse && mode.whenToUse.trim() !== ''
      ? mode.whenToUse.replace(/\n/g, '\n    ')
      : mode.roleDefinition.split('.')[0];
    return `  * "${mode.name}" mode (${mode.slug}) - ${description}`;
  });
  return `====\n\nMODES\n\n- These are the currently available modes:\n${lines.join('\n')}`;
}

/** What a mode is for, in a sentence: its `whenToUse`'s first, else its role's, at most 200 characters. */
function oneSentence(mode: ModeConfig): string {
  const text = (mode.whenToUse?.trim() || mode.roleDefinition).split('\n')[0]!.trim();
  const sentence = text.split(/(?<=\.)\s/)[0]!.replace(/\.$/, '');
  return sentence.length > 200 ? `${sentence.slice(0, 199)}…` : sentence;
}

/** Never a thread's mode: the coordinator itself, and Greenfield's (Coding Agent `NOT_A_THREAD_MODE`). */
const NOT_A_THREAD_MODE = new Set(['coordinator', 'greenfield']);

/**
 * The Threads coordinator's list of the modes a thread can run in (Coding Agent
 * `getThreadModesSection`): the coordinator has no `switch_mode` or `new_task`, but
 * `start_thread` takes a mode, and without a list it never picks one it was not told of.
 */
export function getThreadModesSection(modes: readonly ModeConfig[]): string {
  const usable = modes.filter(mode => !NOT_A_THREAD_MODE.has(mode.slug));
  const builtIn = usable.filter(mode => !mode.source);
  const added = usable.filter(mode => mode.source);
  const from = (mode: ModeConfig) => {
    const tool = mode.origin ? MODE_ORIGIN_LABELS[mode.origin] : undefined;
    return tool ? `, read from ${tool}'s files` : '';
  };
  // which of ours can be used here differs, and the names are ours all the same (the rules for messages, CTL-13)
  const builtInLine = ours(`- Built in: ${builtIn.map(mode => `"${mode.name}" (${mode.slug})`).join(', ')}`);
  return `====

THREAD MODES

Each mode below is a mode a thread can run in here, those read from another tool's files (its agents or modes) included. Leave start_thread's mode out for ordinary work: the thread runs in "code". When the person asks for one of these modes, or for an agent by its name, pass its slug as start_thread's mode, rather than starting the thread in "code" and describing the agent in the task.

${builtInLine}${
    added.length > 0
      ? `\n- The person's own, and those read from other tools' files:\n${added.map(mode => `  * "${mode.name}" (${mode.slug}${from(mode)}) - ${oneSentence(mode)}`).join('\n')}`
      : ''
  }`;
}
