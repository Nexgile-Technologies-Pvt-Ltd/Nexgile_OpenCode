/**
 * THR-24 (#165): **Setup recommendations**, after the Coding Agent's `setupRecommendations.ts`. The
 * coordinator's card of what to set up for the project (`recommend_setup`): a folder, threads to
 * start, scheduled tasks, the setup and run commands and `.worktreeinclude` lines. Each row is on
 * until the person switches it off; **Update setup** applies the rows left on, in order (folder,
 * commands and lines, threads, scheduled tasks), and one that fails does not stop the others.
 * **Dismiss** applies nothing. The coordinator hears what came of it as a `setup_updated` event.
 *
 * Pure and browser-safe: the project page draws the card from the same rules.
 */

import type { CardDecision } from './cards.ts'
import type { ProjectChatEntry, SetupItem } from './types.ts'

export type SetupCard = Extract<ProjectChatEntry, { kind: 'setup_card' }>

/** The most rows one card holds. */
export { SETUP_RECOMMENDATIONS_MAX } from '../modes/prompts/coordinator-prompt.ts'

/** A command, at most. */
export const SETUP_COMMAND_MAX = 500

/** Lines one `.worktreeinclude` row adds, at most. */
export const WORKTREE_INCLUDE_LINES_MAX = 20

export const WORKTREE_INCLUDE = '.worktreeinclude'

/** The event the coordinator hears after Update setup. */
export const SETUP_UPDATED_EVENT = 'setup_updated'

/** A command that fetches a script and runs it straight away (`curl … | sh`, `iex (iwr …)` and the like). */
const DOWNLOAD_AND_RUN = [
  /\b(curl|wget|fetch|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^|]*\|\s*(sudo\s+)?(sh|bash|zsh|dash|ksh|fish|python3?|node|perl|ruby|iex|invoke-expression|pwsh|powershell)\b/i,
  /\b(sh|bash|zsh|dash|ksh)\b[^|;&]*(<\(|\$\(|`)\s*(curl|wget|fetch)\b/i,
  /\b(iex|invoke-expression)\b[\s(]*(\$\()?\s*\(?\s*(iwr|irm|invoke-webrequest|invoke-restmethod|new-object\s+(system\.)?net\.webclient)\b/i,
]

/** Why a setup or run command cannot go on the card, in words: one line, short, never one that downloads a script and runs it. */
export function setupCommandProblem(command: string): string | undefined {
  const text = command.trim()
  if (!text) return 'A setup or run command needs the command'
  if (/[\r\n]/.test(text)) return 'A setup or run command is one line'
  if (text.length > SETUP_COMMAND_MAX) return `A setup or run command is at most ${SETUP_COMMAND_MAX} characters`
  if (DOWNLOAD_AND_RUN.some(pattern => pattern.test(text))) return 'A setup or run command never downloads a script and runs it'
  return undefined
}

/** Why a `.worktreeinclude` line cannot go on the card, or undefined: a path inside the repository. */
export function worktreeIncludeLineProblem(line: string): string | undefined {
  const text = line.trim()
  if (/[\r\n]/.test(text)) return `"${text}" is more than one line`
  if (text.startsWith('/') || text.startsWith('~') || /^[a-zA-Z]:[\\/]/.test(text) || text.startsWith('\\\\')) return `"${text}" is not a path inside the repository`
  if (text.split(/[\\/]/).includes('..')) return `"${text}" leads out of the repository`
  return undefined
}

/** Where a Setup recommendations card stands: updated (with the rows kept and those that failed), dismissed, or waiting. */
export interface SetupStatus {
  decided?: CardDecision
  kept: Set<string>
  failed: Map<string, string>
}

export function setupStatus(decisions: readonly CardDecision[] = []): SetupStatus {
  const decided = decisions.find(d => d.action === 'update_setup' || d.action === 'dismiss')
  return {
    ...(decided ? { decided } : {}),
    kept: new Set(decided?.action === 'update_setup' ? decided.selected ?? [] : []),
    failed: new Map((decided?.failed ?? []).map(f => [f.key, f.reason])),
  }
}

/** What Update setup did, row by row. */
export interface SetupOutcome {
  folders: string[]
  commands: { kind: 'setup' | 'run'; command: string }[]
  includes: { file: string; added: string[] }[]
  threads: { threadId: string; title: string; state: string }[]
  schedules: { name: string; taskId?: string }[]
  failed: { key: string; label: string; reason: string }[]
  /** The rows the person switched off, by label. */
  off: string[]
}

/** The coordinator's note about Update setup: data, never the person's words. */
export function setupUpdatedEventText(card: Pick<SetupCard, 'id'>, outcome: SetupOutcome): string {
  const lines = [`The person clicked Update setup on your Setup recommendations (card ${card.id}).`]
  const list = (heading: string, rows: string[]) => {
    if (rows.length > 0) lines.push(heading, ...rows.map(row => `- ${row}`))
  }
  list('Folder added to the project:', outcome.folders)
  list('Setup saved (it shows in Workstream settings > Environment):', [
    ...outcome.commands.map(c => `${c.kind === 'run' ? 'Run command' : 'Setup command'}: ${c.command}`),
    ...outcome.includes.map(i => (i.added.length ? `Added to ${i.file}: ${i.added.join(', ')}` : `No line added to ${i.file}: it has them already`)),
  ])
  list('Threads started (do not start them again):', outcome.threads.map(th => `"${th.title}" (${th.threadId}), ${th.state}`))
  list('Scheduled tasks created (do not create them again):', outcome.schedules.map(s => `"${s.name}"${s.taskId ? ` (${s.taskId})` : ''}`))
  list('Could not be applied:', outcome.failed.map(f => `${f.label}: ${f.reason}`))
  list('Switched off by the person:', outcome.off)
  return lines.join('\n')
}

/** The coordinator's note when the person dismissed the card. */
export function setupDismissedEventText(card: Pick<SetupCard, 'id'>): string {
  return `The person dismissed your Setup recommendations (card ${card.id}): nothing was added or started. Do not post them again unless they ask.`
}

/** The card as one line of the coordinator's recent chat. */
export function setupCardChatLine(card: SetupCard, decisions: readonly CardDecision[] = []): string {
  const status = setupStatus(decisions)
  const state = !status.decided
    ? 'waiting for the person to Update setup'
    : status.decided.action === 'dismiss'
      ? 'dismissed by the person'
      : `updated by the person: kept ${[...status.kept].join(', ') || 'nothing'}${status.failed.size ? `; failed ${[...status.failed.keys()].join(', ')}` : ''}`
  return `your Setup recommendations card (id=${card.id}): ${card.items.map(item => `${item.label} (key=${item.key}, ${item.kind})`).join('; ')}, ${state}`
}

/** A row's words as its card shows them, under its label: the command, the lines, the thread's task or the task's schedule. */
export function setupItemSummary(item: SetupItem): string | undefined {
  if (item.detail) return item.detail
  if (item.command) return item.command
  if (item.lines?.length) return item.lines.join(', ')
  if (item.folder && item.kind === 'folder') return item.folder
  return undefined
}
