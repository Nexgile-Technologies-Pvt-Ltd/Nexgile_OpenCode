/**
 * THR-22: approvals from threads (issue #163), the pure, browser-safe part.
 *
 * A thread that asks the person to approve something (a command, an edit, a connector call its
 * permission settings do not allow) waits under **Needs you**. Its asks are kept on the thread
 * record (`ThreadRecord.asks`, from the session's pending permission prompts) so the Overview row
 * and the thread pane can say what it asks ("Approve: run `npm test`") and answer it:
 *
 * - **Approve**: this once.
 * - **Allow for this thread**: everything this thread asks until its chat stops (the turn ends,
 *   it is stopped or resolved). An admin (system password) prompt, a Supervised review and the
 *   always-ask class (permanent deletion, protected paths) still ask each time.
 * - **Deny**.
 *
 * Only the person answers: the coordinator and other threads never approve anything.
 *
 * **Thread approvals** (Project settings, THR-21) are what a project's threads may do without
 * asking: edit files inside their own folder, run the commands listed, push their own branch.
 * They work as permission rules (`agent/core/thread-approval-rules.ts`), so they approve an action
 * before Guarded mode screens it. Merging, force-pushing, deleting a branch and anything outside the
 * thread's folder are never covered (`threadCommandNeverCovered`).
 */

import { apiSourceOf } from '../sources/api-call.ts'
import { needsYouKeys } from './overview.ts'
import { openThreadQuestion, threadState } from './state.ts'
import type { ThreadAsk, ThreadRecord, ThreadReport } from './types.ts'

/** THR-22: the most answers a thread suggests on its question card. */
export const THREAD_QUESTION_SUGGESTIONS_MAX = 4

/**
 * THR-22: the question a thread waits on the person to answer: its latest report is blocked on one,
 * and it has not run, stopped or been resolved since. The card shows it with **Suggested answers**,
 * **Your answer** and **Send**; the answer reaches the thread as the person's next message.
 */
export function threadQuestionNow(thread: Pick<ThreadRecord, 'resolvedAt' | 'running' | 'stopped' | 'lastReport' | 'personSaid' | 'turnStart'>): NonNullable<ThreadReport['question']> | undefined {
  if (thread.resolvedAt || thread.running || thread.stopped) return undefined
  return openThreadQuestion(thread)
}

/** EVR-1: what a thread waits for, for the message about it on a person's phone. */
export interface ThreadWaitNow {
  /** Which wait it is: an answer to another one is not taken. */
  id: string
  /** Null for everything that is no question with words for an answer: a command to allow, a folder, a budget. */
  question: { text: string; suggestions: string[] } | null
}

/** EVR-1: what the thread waits for from the person now; null when it waits for nothing. */
export function threadWaitNow(thread: ThreadRecord): ThreadWaitNow | null {
  const asks = needsYouKeys(thread).filter(key => /^(ask|budget|wait|folder):/.test(key))
  if (asks.length === 0 && threadState(thread) !== 'needs_you') return null
  const question = threadQuestionNow(thread)
  // an ask for a command or a folder came later than the report with the question, and stands before it on the page too
  if (question && asks.length === 0) return { id: `question:${thread.lastReport!.at}`, question: { text: question.text, suggestions: [...(question.suggestions ?? [])] } }
  const other = thread.stopped ? `stopped:${thread.stopped.at}` : `setup:${thread.setup?.state ?? ''}`
  return { id: (asks.length > 0 ? asks.join('|') : other).slice(0, 200), question: null }
}

/** The answers a thread's ask takes. */
export const THREAD_ASK_ANSWERS = ['approve', 'allow_thread', 'deny'] as const
export type ThreadAskAnswer = (typeof THREAD_ASK_ANSWERS)[number]

/** The most asks a row lists; **and N more** opens the thread, whose pane lists every one. */
export const OVERVIEW_ASKS_SHOWN = 5

/** The longest command or path an ask's one line keeps. */
export const ASK_DETAIL_MAX = 200

function cut(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > ASK_DETAIL_MAX ? `${line.slice(0, ASK_DETAIL_MAX - 1)}…` : line
}

/** A call of an API source as a person reads it, `shop POST /refunds`: its tool has one name for every call. */
function apiCallWords(tool: string, command = ''): string | null {
  const source = apiSourceOf(tool)
  return source && command.trim() ? `${source} ${command.trim()}` : null
}

/** The values of an ask that stand beside its command: the command of an API's call names its method and its path already. */
export function valuesBeside<A extends { name: string; value: string }>(kind: string | undefined, command: string | undefined, values: readonly A[] = []): A[] {
  const isSaid = ({ name, value }: A): boolean => (name === 'method' || name === 'path') && value !== '' && !!command?.includes(value)
  return kind === 'api_mutation' ? values.filter((value) => !isSaid(value)) : [...values]
}

/** An ask's key and what it is about, uncut. */
function askWords(ask: ThreadAsk): { key: string; whole: string } {
  switch (ask.kind) {
    case 'bash':
    case 'skill_commands':
      return { key: 'threads.ask.line.run', whole: ask.command ?? ask.tool }
    case 'file_write':
      return { key: 'threads.ask.line.edit', whole: ask.command ?? ask.tool }
    case 'admin_approval':
      return { key: 'threads.ask.line.admin', whole: ask.command ?? ask.tool }
    case 'mcp_mutation':
      return { key: 'threads.ask.line.use', whole: ask.tool }
    case 'api_mutation':
      return { key: 'threads.ask.line.use', whole: apiCallWords(ask.tool, ask.command) ?? ask.tool }
    case 'supervised_review':
      return { key: 'threads.ask.line.review', whole: ask.description ?? ask.tool }
    default:
      return { key: 'threads.ask.line.other', whole: ask.description || ask.command || ask.tool }
  }
}

/**
 * What an ask says: an i18n key under `threads.ask.line.*`, what it is about in one line (`detail`,
 * for a list of threads), and the same as the agent sent it (`whole`). A card with an **Approve**
 * button shows `whole`: nobody approves the end of a command they cannot see.
 */
export function threadAskLine(ask: ThreadAsk): { key: string; detail: string; whole: string } {
  const { key, whole } = askWords(ask)
  return { key, detail: cut(whole), whole }
}

/**
 * Why an ask is made, in the words of the check that stopped the action ("Always asks (permanent
 * deletion) · Permanently deletes …/Trigger.java"), or undefined when its description only says the
 * tool and the command again. A card with an **Approve** button shows it: in a long command nobody
 * finds the one line that deletes something.
 */
export function threadAskReason(ask: ThreadAsk): string | undefined {
  const reason = approvalReason(ask.description ?? '', ask.tool, ask.command)
  return reason && reason !== askWords(ask).whole.trim() ? reason : undefined
}

/**
 * What an approval's description says beyond the tool and the command, which the card shows by themselves: a rule's
 * line ends with one of them ("Auto (pushes, …) · Execute: git push", "Always asks (…) · mcp__memory__read_graph").
 * Empty when it says nothing else.
 */
export function approvalReason(description: string, tool: string, command?: string): string {
  const said = description.trim()
  const api = apiCallWords(tool, command)
  const again = [
    ...(api ? [`API: ${api}`] : []),
    ...(command?.trim() ? [`Execute: ${command.trim()}`, `${tool}: ${command.trim()}`, command.trim()] : []),
    `MCP: ${tool.replace('mcp__', '').replace(/__/g, '/')}`,
    tool,
  ]
  for (const text of again) {
    if (said === text) return ''
    if (said.endsWith(` · ${text}`)) return said.slice(0, -(text.length + 3)).trim()
  }
  return said
}

/** Whether **Allow for this thread** may answer this ask (it never answers the always-ask kinds). */
export function askCoveredByAllowForThread(ask: Pick<ThreadAsk, 'kind' | 'alwaysAsk'>): boolean {
  // A folder's skill commands (SKL-07) are approved only by the person, on their own card
  // Computer use (an app on the person's own desktop) is approved app by app, by the person.
  // A rule for what goes to a model (CTL-13) asks about each text by itself.
  return ask.kind !== 'admin_approval' && ask.kind !== 'message_rule' && ask.kind !== 'supervised_review' && ask.kind !== 'skill_commands' && ask.kind !== 'computer_use' && !ask.alwaysAsk
}

/** Whether two lists of asks say the same (so a record is written only on a change). */
export function sameAsks(a: readonly ThreadAsk[] | undefined, b: readonly ThreadAsk[] | undefined): boolean {
  const x = a ?? []
  const y = b ?? []
  return x.length === y.length && x.every((ask, i) => ask.id === y[i]!.id)
}

// ─── Never covered ──────────────────────────────────────────────────────────

const GIT_OPTIONS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path'])

/** git's subcommand and its arguments, past git's own options (`git -C dir push …`). */
function gitSubcommand(argv: readonly string[]): { sub: string; args: string[] } | undefined {
  let i = 1
  while (i < argv.length) {
    const word = argv[i]!
    if (GIT_OPTIONS_WITH_VALUE.has(word)) {
      i += 2
      continue
    }
    if (word.startsWith('-')) {
      i++
      continue
    }
    return { sub: word, args: argv.slice(i + 1) }
  }
  return undefined
}

function basename(word: string): string {
  const slash = Math.max(word.lastIndexOf('/'), word.lastIndexOf('\\'))
  return slash >= 0 ? word.slice(slash + 1) : word
}

/**
 * Whether one command (its words) is what Thread approvals never covers, whatever the list says:
 * a merge (`git merge`, `git pull`, `gh pr merge`), a force-push, a push that deletes or names
 * another ref (`+ref`, `:ref`, `src:dst`, `--delete`, `--mirror`, `--prune`, `--all`, `--tags`),
 * or deleting a branch (`git branch -d/-D/--delete`).
 */
export function threadCommandNeverCovered(argv: readonly string[]): boolean {
  if (argv.length === 0) return false
  const tool = basename(argv[0]!)
  if (tool === 'gh') return argv[1] === 'pr' && argv[2] === 'merge'
  if (tool !== 'git') return false
  const git = gitSubcommand(argv)
  if (!git) return false
  const { sub, args } = git
  if (sub === 'merge' || sub === 'pull') return true
  if (sub === 'branch') return args.some(a => a === '-d' || a === '-D' || a === '--delete' || /^-[a-zA-Z]*[dD]/.test(a))
  if (sub !== 'push') return false
  for (const a of args) {
    if (a.startsWith('--force') || a === '--delete' || a === '--mirror' || a === '--prune' || a === '--all' || a === '--tags') return true
    if (/^-[a-zA-Z]*[fd]/.test(a)) return true
    if (!a.startsWith('-') && (a.startsWith('+') || a.includes(':'))) return true
  }
  return false
}

/** The exact commands **Push the thread's own branch** approves: a push of that branch to origin, alone. */
export function ownBranchPushCommands(branch: string): string[] {
  return [
    `git push origin ${branch}`,
    `git push -u origin ${branch}`,
    `git push --set-upstream origin ${branch}`,
  ]
}

/** HND-07: a thread's own branches, and the worktrees it has them in. */
export interface ThreadOwnBranches {
  branches: string[]
  worktrees: string[]
  /** DOR-9: a branch of a person that commits of `own` go onto, as the thread was started for. */
  onto?: { own: string; branch: string }
}

/**
 * DOR-9: the push of a thread whose commits go onto the branch of an open pull request. Both branches are named, so that it means the
 * same wherever it runs, and it is no push by force: a branch that moved on refuses it.
 */
export const pushOntoCommand = (own: string, branch: string): string => `git push origin ${own}:${branch}`

/** The ways to say that push: by the branch or by what is checked out, and the other branch by its short or its whole name. */
export function pushOntoCommands({ own, branch }: { own: string; branch: string }): string[] {
  return ['', '-u ', '--set-upstream '].flatMap(flag => [own, `refs/heads/${own}`, 'HEAD'].flatMap(from => [branch, `refs/heads/${branch}`].map(to => `git push ${flag}origin ${from}:${to}`)))
}

/**
 * HND-07: a thread's own branches: its branch and its branch in each more repository (THR-13),
 * never one named like the base it started from (`origin/main` is `main`), with the worktrees it
 * works in. Its landing push of one of these (`isOwnBranchPush` in `agent/core/guarded-mode.ts`)
 * is the only push auto mode still lets the reviewer decide, when no worktree's `origin` maps a
 * push elsewhere.
 */
export function threadOwnBranches(thread: Pick<ThreadRecord, 'branch' | 'base' | 'worktree' | 'repos' | 'landsOn'>): ThreadOwnBranches {
  const baseName = (base: string | undefined) => base?.replace(/^(?:refs\/remotes\/|refs\/heads\/)?(?:origin\/)?/, '')
  const own = [
    { branch: thread.branch, base: thread.base, worktree: thread.worktree },
    ...(thread.repos ?? []).map(repo => ({ branch: repo.branch, base: repo.base, worktree: repo.worktree })),
  ]
  return {
    branches: [...new Set(own.filter(({ branch, base }) => !!branch && branch !== baseName(base)).map(({ branch }) => branch!))],
    worktrees: [...new Set(own.map(({ worktree }) => worktree).filter((worktree): worktree is string => !!worktree))],
    ...(thread.landsOn && thread.branch ? { onto: { own: thread.branch, branch: thread.landsOn.branch } } : {}),
  }
}
