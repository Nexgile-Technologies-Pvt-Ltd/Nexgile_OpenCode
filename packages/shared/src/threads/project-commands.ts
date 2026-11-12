/**
 * The project chat's own `/` commands (browser-safe; renderer `ProjectChatComposer`).
 *
 * The project chat talks to the coordinator, so the normal chat's commands (modes, `/compact`,
 * `/spec`, …) do not belong there. These do: each opens or changes something the project already
 * has, as Claude's project chat offers its own short list. Only `/batch` reaches the coordinator
 * (as the person's words), and `/goal <condition>` the server (which starts a thread that works
 * until the condition is met, as Claude Code's /goal does); every other one runs in the app and is
 * never sent. The project's
 * command files (`.nexgile/commands`, `.claude/commands`, …) follow these in the menu, and a file
 * named like one of these is not offered (the built-in one wins, as `/btw` always has).
 */

import { isGoalClearWord } from '../slash-commands/goal.ts'

/** What a command does with the words typed after it. */
export type ProjectCommandArguments = 'none' | 'optional' | 'required'

export interface ProjectCommand {
  /** Typed as `/name` (lower case). */
  name: ProjectCommandName
  /** `none`: runs as soon as it is picked; otherwise picking it types `/name ` for the words. */
  takes: ProjectCommandArguments
  /** Only `/batch`: sent to the coordinator as the person's message. */
  sends?: true
}

export const PROJECT_COMMAND_NAMES = [
  'btw',
  'goal',
  'batch',
  'context',
  'model',
  'effort',
  'instructions',
  'memory',
  'usage',
  'config',
  'environment',
  'mcp',
  'skills',
  'approvals',
  'notifications',
  'threads',
  'library',
  'schedule',
  'rename',
  'pause',
  'plugin',
  'feedback',
] as const

export type ProjectCommandName = (typeof PROJECT_COMMAND_NAMES)[number]

/** Every project command, in `/` menu order. */
export const PROJECT_COMMANDS: readonly ProjectCommand[] = [
  { name: 'btw', takes: 'optional' },
  { name: 'goal', takes: 'optional' },
  { name: 'batch', takes: 'required', sends: true },
  { name: 'context', takes: 'none' },
  { name: 'model', takes: 'none' },
  { name: 'effort', takes: 'none' },
  { name: 'instructions', takes: 'none' },
  { name: 'memory', takes: 'none' },
  { name: 'usage', takes: 'none' },
  { name: 'config', takes: 'none' },
  { name: 'environment', takes: 'none' },
  { name: 'mcp', takes: 'none' },
  { name: 'skills', takes: 'none' },
  { name: 'approvals', takes: 'none' },
  { name: 'notifications', takes: 'none' },
  { name: 'threads', takes: 'none' },
  { name: 'library', takes: 'none' },
  { name: 'schedule', takes: 'none' },
  { name: 'rename', takes: 'none' },
  { name: 'pause', takes: 'none' },
  { name: 'plugin', takes: 'none' },
  { name: 'feedback', takes: 'none' },
]

const BY_NAME = new Map<string, ProjectCommand>(PROJECT_COMMANDS.map(command => [command.name, command]))

/** The project command with this name (any case), if there is one. */
export function projectCommandNamed(name: string): ProjectCommand | undefined {
  return BY_NAME.get(name.toLowerCase())
}

/**
 * The commands the `/` menu offers for what is typed: only while the message is `/` and the start
 * of a name (no space yet); those whose name starts with it first, then those containing it.
 */
export function projectCommandMatches(text: string, commands: readonly ProjectCommand[] = PROJECT_COMMANDS): ProjectCommand[] | null {
  const typed = /^\/([\w.-]*)$/.exec(text)
  if (!typed) return null
  const query = typed[1]!.toLowerCase()
  const starts = commands.filter(command => command.name.startsWith(query))
  const contains = commands.filter(command => !starts.includes(command) && command.name.includes(query))
  return [...starts, ...contains]
}

/** A typed project command: `/name` then, after white space, its words (trimmed; empty when none). */
export interface ParsedProjectCommand {
  command: ProjectCommand
  args: string
}

/** The project command a message is, when it starts with one by its whole name; else undefined. */
export function parseProjectCommand(text: string): ParsedProjectCommand | undefined {
  const match = /^\s*\/([\w.-]+)(?:\s+([\s\S]*))?$/.exec(text)
  if (!match) return undefined
  const command = projectCommandNamed(match[1]!)
  if (!command) return undefined
  return { command, args: (match[2] ?? '').trim() }
}

/**
 * Whether a message is a project command the app runs itself, which must never reach the
 * coordinator (`/batch` does reach it; a `/name` that is no project command is the coordinator's,
 * such as a command file).
 */
export function isLocalProjectCommand(text: string): boolean {
  const parsed = parseProjectCommand(text)
  return !!parsed && !projectCommandSends(parsed)
}

/**
 * Whether a project command is sent rather than run in the app: `/batch` (to the coordinator), and
 * `/goal <condition>` (the server starts a goal thread for it, MSH-09).
 */
export function projectCommandSends(parsed: ParsedProjectCommand): boolean {
  return !!parsed.command.sends || (parsed.command.name === 'goal' && parseGoalCommand(parsed.args).kind === 'set')
}

/**
 * `/goal` with nothing shows the goals (the project's Goal line and its goal threads), `/goal clear`
 * (or Claude Code's stop, off, reset, none, cancel) clears the goal of its open goal threads, and
 * anything else is a condition a new thread works on until it is met.
 */
export type GoalCommand = { kind: 'show' } | { kind: 'clear' } | { kind: 'set'; goal: string }

export function parseGoalCommand(args: string): GoalCommand {
  const words = args.trim()
  if (!words) return { kind: 'show' }
  if (isGoalClearWord(words)) return { kind: 'clear' }
  return { kind: 'set', goal: words }
}

/**
 * How the coordinator reads `/batch <change>`: a plan of threads that run side by side, each in
 * its own worktree with its own pull request, posted for the person to start (never started at
 * once). It reaches the coordinator with the message, as a command file's text does
 * (`ProjectCoordinator.commandOf`), so its prompt (the Coding Agent's, kept word for word) is
 * unchanged.
 */
export const BATCH_COMMAND_RULE =
  'Plan the change described before this as several threads that run side by side, each in its own worktree on its own branch with its own pull request. Split it into independent parts as ROUTING says and post them with plan_threads (operation "post"), even when there are three or fewer, each with its Done when lines and the keys of the threads it waits for. Start nothing until the person starts the plan.'
