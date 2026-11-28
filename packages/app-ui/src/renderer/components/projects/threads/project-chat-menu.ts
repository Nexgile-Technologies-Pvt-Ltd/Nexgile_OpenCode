/**
 * The project chat's `/` menu (`ProjectChatComposer`): its own commands (`PROJECT_COMMANDS`) and
 * then the folder's command files, with the words each shows.
 */

import type { SlashInvocation } from '@nexgile/shared/plugins/types'
import { projectCommandMatches, projectCommandNamed, type ProjectCommand } from '@nexgile/shared/threads/project-commands'

/** Each built-in's line in the `/` menu: what it does, and what to write after it. */
export const PROJECT_COMMAND_TEXT: Record<ProjectCommand['name'], { description: string; hint?: string }> = {
  btw: { description: 'threads.side.command', hint: 'threads.side.commandHint' },
  goal: { description: 'threads.commands.goal', hint: 'threads.commands.goalHint' },
  batch: { description: 'threads.commands.batch', hint: 'threads.commands.batchHint' },
  context: { description: 'threads.commands.context' },
  model: { description: 'threads.commands.model' },
  effort: { description: 'threads.commands.effort' },
  instructions: { description: 'threads.commands.instructions' },
  memory: { description: 'threads.commands.memory' },
  usage: { description: 'threads.commands.usage' },
  config: { description: 'threads.commands.config' },
  environment: { description: 'threads.commands.environment' },
  mcp: { description: 'threads.commands.mcp' },
  skills: { description: 'threads.commands.skills' },
  approvals: { description: 'threads.commands.approvals' },
  notifications: { description: 'threads.commands.notifications' },
  threads: { description: 'threads.commands.threads' },
  library: { description: 'threads.commands.library' },
  schedule: { description: 'threads.commands.schedule' },
  rename: { description: 'threads.commands.rename' },
  pause: { description: 'threads.commands.pause' },
  plugin: { description: 'threads.commands.plugin' },
  feedback: { description: 'threads.commands.feedback' },
}

/**
 * The command files the `/` menu offers for what is typed: only while the message is `/` and the
 * start of a name (no space yet), the used ones whose name starts with it, then those containing it.
 */
export function commandMatches(text: string, commands: readonly SlashInvocation[]): SlashInvocation[] | null {
  const typed = /^\/([\w.-]*)$/.exec(text)
  if (!typed) return null
  const query = typed[1]!.toLowerCase()
  const usable = commands.filter(c => c.kind === 'file' && !c.commandFile?.unused)
  const starts = usable.filter(c => c.name.toLowerCase().startsWith(query))
  const contains = usable.filter(c => !starts.includes(c) && c.name.toLowerCase().includes(query))
  return [...starts, ...contains]
}

/** A row of the `/` menu: one of the project chat's own commands, or one of the folder's command files. */
export type ProjectChatMenuItem =
  | { kind: 'project'; name: string; command: ProjectCommand }
  | { kind: 'file'; name: string; invocation: SlashInvocation }

/**
 * What the `/` menu lists for what is typed: the project chat's own commands (only those the
 * chat can run: `/btw` needs its side pane, the rest a handler) and the command files, but not
 * one named like a built-in (the built-in wins).
 */
export function projectChatMenu(text: string, invocations: readonly SlashInvocation[], runs: { sideQuestions: boolean; commands: boolean }): ProjectChatMenuItem[] | null {
  const own = projectCommandMatches(text)
  if (!own) return null
  const query = text.slice(1).toLowerCase()
  const offered = own
    .filter(command => (command.name === 'btw' ? runs.sideQuestions : runs.commands))
    .map((command): ProjectChatMenuItem => ({ kind: 'project', name: command.name, command }))
  const files = (commandMatches(text, invocations) ?? [])
    .filter(file => !projectCommandNamed(file.name))
    .map((invocation): ProjectChatMenuItem => ({ kind: 'file', name: invocation.name, invocation }))
  // Names starting with what is typed come first, built-ins then files; then those only
  // containing it (so `/au` offers the folder's `/audit` before `/pause`)
  const starts = (item: ProjectChatMenuItem) => item.name.toLowerCase().startsWith(query)
  return [...offered.filter(starts), ...files.filter(starts), ...offered.filter(i => !starts(i)), ...files.filter(i => !starts(i))]
}
