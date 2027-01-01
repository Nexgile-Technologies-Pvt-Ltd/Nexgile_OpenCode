/**
 * PRQ-10 (#2324): a large change as a stack of pull requests. Each part is a thread whose branch stands on the branch of the part below, and whose
 * pull request goes into that branch, so that a reviewer reads one step at a time.
 *
 * - The order follows from the records alone: each part names the thread that it stands on (`stack.on`). Two threads that stand on the same one are
 *   two stacks with the same beginning.
 * - Once a part is merged, the next one is moved to where it went (`stack.landed`). A part of which nothing is left (`stack.isEmpty`) is passed over.
 * - Merging goes from below, each part only when it is ready; the app never begins that, a person does.
 *
 * Pure and browser-safe: `packages/server-core/src/threads/stacks.ts` does the work with Git.
 */
import { prBaseBranch, requestNumber, type RequestHost } from './pull-requests.ts'
import type { StackNews, StackSize } from './stack-place.ts'
import { threadState, type ThreadState } from './state.ts'
import type { ThreadRecord } from './types.ts'

export * from './stack-place.ts'

/** How the parts above are brought up to date when one below changed. */
export const STACK_UPDATES = ['merge', 'rebase'] as const
export type StackUpdate = (typeof STACK_UPDATES)[number]

/** What a person does with a stack that stands. */
export const STACK_ACTIONS = ['merge', 'stop_merging', 'take_along', 'go_without'] as const
export type StackAction = (typeof STACK_ACTIONS)[number]
export const isStackAction = (value: unknown): value is StackAction => (STACK_ACTIONS as readonly unknown[]).includes(value)

/** The most parts of one stack: nobody reads more steps than that. */
export const STACK_PARTS_MAX = 12

type Part = ThreadRecord

const isMerged = (part: Pick<Part, 'pr'>): boolean => part.pr?.state === 'merged'
const isOpen = (part: Pick<Part, 'pr'>): boolean => part.pr?.state === 'open' || part.pr?.state === 'draft'

/** A workstream's threads, also by their id already: whoever asks about many parts makes that once. */
type Threads = readonly Part[] | ReadonlyMap<string, Part>
const isById = (threads: Threads): threads is ReadonlyMap<string, Part> => !Array.isArray(threads)
const byIdOf = (threads: Threads): ReadonlyMap<string, Part> => (isById(threads) ? threads : new Map(threads.map(th => [th.id, th])))

// ─── The order ──────────────────────────────────────────────────────────────

/** The parts under `part`, from below, and then `part` itself. */
function downFrom(part: Part, byId: ReadonlyMap<string, Part>): Part[] {
  const out = [part]
  const seen = new Set([part.id])
  for (let on = part.stack?.on; on && !seen.has(on);) {
    const below = byId.get(on)
    if (!below) break
    seen.add(below.id)
    out.unshift(below)
    on = below.stack?.on
  }
  return out
}

/** Every stack of a workstream, each from below. One thread with nothing under or on it is none. */
export function stacksIn(threads: readonly Part[]): Part[][] {
  const byId = byIdOf(threads)
  const carries = new Set(threads.flatMap(th => (th.stack?.on ? [th.stack.on] : [])))
  return threads.filter(th => th.stack?.on && !carries.has(th.id)).map(top => downFrom(top, byId)).filter(parts => parts.length > 1)
}

/** The stacks that a thread is a part of: more than one where two stand on the same. */
export const stacksOf = (threadId: string, threads: readonly Part[]): Part[][] => stacksIn(threads).filter(parts => parts.some(th => th.id === threadId))

/** A stack up to this part, from below. */
export function partsUpTo(threadId: string, threads: readonly Part[]): Part[] {
  const byId = byIdOf(threads)
  const part = byId.get(threadId)
  return part ? downFrom(part, byId) : []
}

/** The parts that stand directly on a thread, in the order in which they were started. */
export const partsOn = (threadId: string, threads: readonly Part[]): Part[] => threads.filter(th => th.stack?.on === threadId && th.id !== threadId)

/** All parts of a workstream so that each one comes after the one that it stands on. */
export function partsFromBelow(threads: readonly Part[]): Part[] {
  const byId = byIdOf(threads)
  const out: Part[] = []
  const placed = new Set<string>()
  for (const part of threads) {
    if (!part.stack) continue
    for (const one of downFrom(part, byId)) {
      if (placed.has(one.id)) continue
      placed.add(one.id)
      out.push(one)
    }
  }
  return out
}

export interface StandsOn {
  /** The part below that still counts; absent: it stands directly on the branch that the stack goes into. */
  below?: Part
  /** That branch, as a base (`origin/main`); absent while nobody knows it. */
  base?: string
  /** The part that was merged there, and that this one is not past yet: one of which nothing is left went there before it. */
  merged?: Part
}

/** What a part stands on now: the part below, past those of which nothing is left, or the branch that the stack goes into. */
export function standsOn(part: Part, threads: Threads): StandsOn {
  const byId = byIdOf(threads)
  const seen = new Set<string>()
  for (let at = part; ;) {
    seen.add(at.id)
    if (at.stack?.landed) return { base: at.stack.landed.base, ...(at === part || !at.stack.on ? {} : { merged: byId.get(at.stack.on) }) }
    const below = at.stack?.on && !seen.has(at.stack.on) ? byId.get(at.stack.on) : undefined
    if (!below) return at.baseBranch || at.base ? { base: at.base ?? at.baseBranch! } : {}
    if (!below.stack?.isEmpty || isMerged(below)) return { below }
    at = below
  }
}

/** The branch that a part's pull request goes into, as its host knows it. */
export function wantedBase(part: Part, threads: Threads): string | undefined {
  const { below, base } = standsOn(part, threads)
  return below ? below.branch : base && prBaseBranch(base)
}

// ─── What waits for what ────────────────────────────────────────────────────

export const STACK_PART_STATES = [
  'merged', 'closed', 'empty', 'elsewhere', 'conflict', 'not_open', 'failing', 'changes', 'draft', 'below_closed', 'waits', 'moving', 'running', 'review', 'ready',
] as const
export type StackPartState = (typeof STACK_PART_STATES)[number]

export interface StackRow {
  thread: Part
  /** From 1, from below. */
  place: number
  state: StackPartState
  /** The place of the part that it waits for, with `waits` and `below_closed`. */
  waitsFor?: number
  /** With `not_open`: what its thread does. */
  threadState?: ThreadState
  size?: StackSize
}

function ownState(part: Part): StackPartState | undefined {
  const { pr, stack } = part
  if (pr?.state === 'merged') return 'merged'
  if (pr?.state === 'closed') return stack?.isClosedWithBase ? 'below_closed' : 'closed'
  if (stack?.isEmpty) return 'empty'
  if (stack?.elsewhere) return 'elsewhere'
  if (stack?.conflict?.files.length) return 'conflict'
  if (!pr) return 'not_open'
  if (pr.checks === 'failing') return 'failing'
  if (pr.review === 'changes_requested') return 'changes'
  return pr.state === 'draft' ? 'draft' : undefined
}

/** A stack as its card and the panel show it. */
export function stackRows(parts: readonly Part[], threads: Threads): StackRow[] {
  const byId = byIdOf(threads)
  const placeOf = new Map(parts.map((th, i) => [th.id, i + 1]))
  return parts.map((thread, i): StackRow => {
    const row = { thread, place: i + 1, ...(thread.stack?.size ? { size: thread.stack.size } : {}) }
    const own = ownState(thread)
    const { below, merged } = standsOn(thread, byId)
    if (own) return { ...row, state: own, ...(own === 'not_open' ? { threadState: threadState(thread) } : {}), ...(own === 'below_closed' && below && placeOf.has(below.id) ? { waitsFor: placeOf.get(below.id)! } : {}) }
    if (below) {
      const waitsFor = placeOf.get(below.id)
      if (below.pr?.state === 'closed') return { ...row, state: 'below_closed', ...(waitsFor ? { waitsFor } : {}) }
      if (!isMerged(below)) return { ...row, state: 'waits', ...(waitsFor ? { waitsFor } : {}) }
      return { ...row, state: 'moving' }
    }
    if (merged || thread.stack?.moving || thread.stack?.conflict) return { ...row, state: 'moving' }
    if (thread.pr!.mergeable === 'conflicting') return { ...row, state: 'conflict' }
    if (thread.pr!.checks === 'pending') return { ...row, state: 'running' }
    return { ...row, state: thread.pr!.review === 'review_required' ? 'review' : 'ready' }
  })
}

export type StackPlaceRow = StackRow & { of: number }

/** The place of every thread that is a part of a stack: of the first one, where it is in several. */
export function stackPlaces(threads: readonly Part[]): ReadonlyMap<string, StackPlaceRow> {
  const byId = byIdOf(threads)
  const out = new Map<string, StackPlaceRow>()
  for (const parts of stacksIn(threads)) for (const row of stackRows(parts, byId)) if (!out.has(row.thread.id)) out.set(row.thread.id, { ...row, of: parts.length })
  return out
}

/** The stack of every thread that is a part of one: the first, where it is in several. */
export function stackByPart(threads: readonly Part[]): ReadonlyMap<string, readonly Part[]> {
  const out = new Map<string, readonly Part[]>()
  for (const parts of stacksIn(threads)) for (const part of parts) if (!out.has(part.id)) out.set(part.id, parts)
  return out
}

/** The threads that a stack's card started, with what was under them before and what was put on them since; those that are gone are left out. */
export function partsOfStarted(ids: readonly string[], threads: readonly Part[], stacks: readonly Part[][] = stacksIn(threads)): Part[] {
  const own = new Set(ids)
  const count = (parts: readonly Part[]) => parts.filter(part => own.has(part.id)).length
  const [best] = stacks.filter(parts => count(parts) > 0).sort((a, b) => count(b) - count(a))
  return best ?? threads.filter(part => own.has(part.id))
}

/** A part that did not start, above one that was closed: a person says first how it goes on. */
export function waitsForStack(part: Part, threads: readonly Part[]): boolean {
  if (!part.stack?.on || part.branch || part.stack.moving || part.stack.landed) return false
  return standsOn(part, threads).below?.pr?.state === 'closed'
}

/** Why the pull request of a part may not be merged now, however ready it is; undefined when nothing of the stack speaks against it. */
export type StackHold = { why: 'below'; below: Part } | { why: 'moving' } | { why: 'conflict' } | { why: 'elsewhere'; branch: string }

export function stackHold(part: Part, threads: Threads): StackHold | undefined {
  if (!part.stack) return undefined
  if (part.stack.elsewhere) return { why: 'elsewhere', branch: part.stack.elsewhere }
  const { below, merged } = standsOn(part, threads)
  if (below && !isMerged(below)) return { why: 'below', below }
  if (below || merged || part.stack.moving) return { why: part.stack.conflict?.files.length ? 'conflict' : 'moving' }
  if (part.stack.conflict) return { why: 'conflict' }
  // one that stood on another and still goes there would be merged into that branch
  return part.stack.on && part.pr?.into && part.pr.into !== wantedBase(part, threads) ? { why: 'moving' } : undefined
}

/** The same in words, for whoever pressed a button that an older page still shows. */
export function stackHoldText(hold: StackHold): string {
  switch (hold.why) {
    case 'below': return `It stands on "${hold.below.title}", which is not merged yet. Merge that one first, or press Merge stack from below.`
    case 'moving': return 'The part below it was merged a moment ago, and it is being brought up to date. Try again in a minute.'
    case 'conflict': return 'It has a conflict with the part below it, which has to be resolved first.'
    case 'elsewhere': return `It goes into \`${hold.branch}\`, which is no part of its stack.`
  }
}

/** The parts that **Merge stack from below** merges: from the lowest one that is not merged, up to the first that has no pull request that could be. */
export function mergeableParts(parts: readonly Part[]): Part[] {
  const out: Part[] = []
  // below this one everything is decided: also one that was closed, and that the stack goes on without
  const decided = parts.findLastIndex(part => !!part.stack?.landed)
  for (const [i, part] of parts.entries()) {
    if (isMerged(part) || part.stack?.isEmpty || (part.pr?.state === 'closed' && i < decided)) continue
    if (!isOpen(part) || part.stack?.elsewhere) break
    out.push(part)
  }
  return out
}

/** Whether a person asked for a stack to be merged, and it goes on with that. */
export const isMerging = (parts: readonly Part[]): boolean => parts.some(part => isOpen(part) && part.pr!.mergeWhenReady === true)

// ─── The line in each pull request ──────────────────────────────────────────

const START = '<!-- nexgile-stack -->'
const END = '<!-- /nexgile-stack -->'

/** A title inside a line of Markdown: nothing in it becomes a link, a mention, a number of an issue or an element. */
const plain = (title: string): string => title.replace(/\s+/g, ' ').trim().replace(/[\\`*_{}[\]()<>#!|~&]/g, '\\$&').replace(/@/g, '@\u200b')

function linked(part: Part, self: string): string {
  const { pr } = part
  if (!pr) return plain(part.title)
  const name = requestNumber(pr.url, pr.number)
  if (part.id === self) return `**${name}**`
  const link = `[${name}](${pr.url})`
  return pr.state === 'merged' ? `${link} (merged)` : pr.state === 'closed' ? `${link} (closed)` : link
}

/** "Part 2 of 3: #220 → **#221** → #222", one line for each stack that the thread is in; empty for none. */
export function stackLines(threadId: string, threads: readonly Part[]): string[] {
  return stacksOf(threadId, threads).map(parts => {
    const place = parts.findIndex(th => th.id === threadId) + 1
    return `Part ${place} of ${parts.length}: ${parts.map(part => linked(part, threadId)).join(' → ')}`
  })
}

/** Whether a line of Markdown is part of an ordinary paragraph. */
const isProse = (line: string): boolean => !!line.trim() && !/^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~|<|\[[ xX]\])/.test(line) && !/^(?: {4}|\t)/.test(line)

/**
 * `body` with the section of the stack in place of the one that was there; without it when there are no lines. It stands at the end of what the text begins
 * with: the first paragraph, under the first heading where there is one. Words of people are never cut for it: where it does not fit, it is left out.
 */
export function withStackLines(body: string, lines: readonly string[], room = Number.POSITIVE_INFINITY): string {
  const start = body.indexOf(START)
  const end = body.indexOf(END)
  const without = start < 0 ? body.trimEnd() : `${body.slice(0, start).trimEnd()}\n\n${end > start ? body.slice(end + END.length).trimStart() : ''}`.trim()
  if (lines.length === 0) return without
  const section = `${START}\n${lines.join('\n\n')}\n${END}`
  const rows = without.split('\n')
  let at = rows.findIndex(row => !!row.trim())
  if (at < 0) return section.length <= room ? section : without
  if (/^#{1,6}\s/.test(rows[at]!)) at += 1
  while (at < rows.length && !rows[at]!.trim()) at += 1
  while (at < rows.length && isProse(rows[at]!)) at += 1
  const [before, after] = [rows.slice(0, at).join('\n').trimEnd(), rows.slice(at).join('\n').trim()]
  const text = [before, section, after].filter(Boolean).join('\n\n')
  return text.length <= room ? text : without
}

// ─── Words ──────────────────────────────────────────────────────────────────

/** The line of the chat in English: for the coordinator, and for an app that is older. */
export function stackNewsText(news: StackNews): string {
  const it = news.request ?? 'A part'
  const below = news.below ?? 'the part below'
  const onto = `\`${news.onto ?? 'its base'}\``
  switch (news.what) {
    case 'moved':
      return news.how === 'merge'
        ? `${below} was merged. ${it} goes into ${onto} now. Its difference shows only its own change.`
        : `${below} was merged with a ${news.how === 'rebase' ? 'rebase' : 'squash'}. ${it} was moved onto ${onto}. Its difference shows only its own change.`
    case 'updated': return `${below} changed, and ${it} ${(news.count ?? 1) > 1 ? 'were' : 'was'} brought up to date with it.`
    case 'conflict': return `${news.onto ? `${it} moves onto ${onto} and` : `${below} changed, and ${it}`} has a conflict with it in ${news.files?.join(', ') || 'some files'}. Its thread resolves it.`
    case 'closed_below': return `${below} was closed without being merged, and ${it} stands on it. A person decides: take its change along, or go on without it.`
    case 'empty': return `Nothing is left of ${it}: ${below} has all of it. It can be closed.`
    case 'elsewhere': return `${it} goes into ${onto}, which is no part of its stack. It is left alone.`
    case 'reopened': return `The branch of ${below} was deleted, which closed ${it}. It is open again.`
    case 'let_go': return news.how === 'without' ? `${it} goes on without the change of ${below}, into ${onto}.` : `${it} takes the change of ${below} along, into ${onto}.`
    case 'merging': return `${news.by ? `${news.by} asked` : 'A person asked'} for the stack to be merged from below: ${news.count ?? 0} pull requests, each when it is ready.`
    case 'merge_stopped': return 'The stack is not merged any further.'
  }
}

/** What a thread reads at its start about the stack that it is a part of. */
export function stackRules(part: Part, threads: readonly Part[], requests: 'agent' | RequestHost): string | undefined {
  const stack = stacksOf(part.id, threads)[0]
  if (!stack || !part.stack) return undefined
  const place = stack.findIndex(th => th.id === part.id) + 1
  const { below } = standsOn(part, threads)
  const line = (th: Part, i: number) => `  ${i + 1}. ${th.title.replace(/\s+/g, ' ')}${th.id === part.id ? ' (yours)' : th.pr ? ` (${requestNumber(th.pr.url, th.pr.number)})` : ''}`
  return [
    '## A stack of pull requests',
    `- Your work is part ${place} of ${stack.length} of one large change. Each part is a pull request of its own that stands on the part before it, so that people read one step at a time:`,
    ...stack.map(line),
    `- Do only your part. ${place < stack.length ? 'What belongs to a later part is done there: leave it out, also when that would be quick.' : 'The parts before yours are done.'} Your part has to build and pass its tests with what is below it.`,
    below
      ? `- Your branch stands on \`${below.branch ?? 'the branch below'}\`, and your pull request goes into that branch, not into the default branch. What is below is not yours: when something there is wrong, do not repair it in your part, say so in your report.`
      : '- Your part is the lowest: its pull request goes into the branch that the whole change goes into.',
    `- The person started this stack so that each part becomes a pull request: when your work is ready, ${requests === 'agent' ? 'push your branch and open it' : 'push your branch'} without asking first.${below && requests === 'agent' ? ` When GitHub says that the branch \`${below.branch ?? 'below'}\` is not there, open none into another branch: say so in your report.` : ''}`,
    `- The app writes into each pull request which part it is, keeps the parts above up to date when one below changes, and changes their base when one is merged. Do none of that yourself, and never rebase. When a push is refused because your branch has newer commits, the app or a person put them there: run \`git pull --no-rebase origin ${part.branch ?? '<your branch>'}\`, then push again.`,
    ...(part.stack.start ? ['- Your part is committed already: it was taken out of a large branch, and all parts together are that branch again. Read it, run its tests, and change no file, also when something in it could be better: say that in your report.'] : []),
  ].join('\n')
}

export interface StackTake {
  branch: string
  /** The part below, as people know it: `#220`. */
  below: string
  /** What is merged into the branch: a commit that its repository has, or a command in `$(…)` that makes it. */
  commit: string
  how: 'updated' | 'merged' | 'without'
  /** The files that conflict; empty: it is the thread's because pushes here are asked about first. */
  files: readonly string[]
  /** What has to be fetched first, on a machine of its own. */
  fetch?: string
}

/** What a thread is asked when the app could not bring its branch up to date by itself: somebody decides about a conflict, or about a push. */
export function stackTakeText({ branch, below, commit, how, files, fetch }: StackTake): string {
  const why = how === 'updated' ? `${below}, which your branch \`${branch}\` stands on, has changed`
    : how === 'merged' ? `${below}, which your branch \`${branch}\` stood on, was merged, and your branch goes onto what it was merged into`
      : `${below}, which your branch \`${branch}\` stood on, was closed, and the person wants your part to go on without its change`
  const keep = how === 'without' ? ' and nothing of the closed part comes back' : ''
  return [
    files.length > 0 ? `${why}. Bringing your branch up to date has a conflict in: ${files.join(', ')}.` : `${why}. Bring your branch up to date: it is one merge without a conflict.`,
    '',
    `${fetch ? `Run \`git pull --no-rebase origin ${branch}\` and \`git fetch origin ${fetch}\`, then \`git merge --no-edit ${commit}\`` : `Run \`git merge --no-edit ${commit}\``} in your worktree, exactly so${fetch ? '' : ': that commit is in your repository already'}. ${files.length > 0 ? `Resolve each conflict so that what both sides mean stays${keep}, run the checks that apply, and commit the merge. Then push` : 'Run the checks that apply, then push'} with \`git push origin ${branch}\`, as a command of its own. Never rebase or force-push, and change nothing else.`,
  ].join('\n')
}

/** Why a stack cannot be: threads that work in more than one repository have no one branch that the next part could stand on. */
export const ONE_REPOSITORY = 'A stack stays in one repository: a branch cannot stand on a branch of another one. Make a stack for each repository, and say in the text of each what it needs from the other.'

/** Why `part` cannot stand on `below`; undefined when it can. */
export function stackRefusal(below: Part, input: { folder: string; repositories?: number }, threads: readonly Part[]): string | undefined {
  if (below.repoFolders?.length || below.repos?.length || (input.repositories ?? 0) > 1) return ONE_REPOSITORY
  if (below.folder && input.folder && below.folder !== input.folder) return ONE_REPOSITORY
  if (below.isolation === 'folder' || below.mode === 'chat') return `"${below.title}" has no branch of its own that another thread could stand on.`
  if (below.pr?.state === 'merged') return `"${below.title}" is merged already: start an ordinary thread, which begins from there.`
  if (below.pr?.state === 'closed') return `The pull request of "${below.title}" was closed: nothing can stand on it.`
  if (below.noPullRequest) return `"${below.title}" ends without a pull request, so nothing can stand on it.`
  if (below.landsOn) return `"${below.title}" works on \`${below.landsOn.branch}\`, the branch of a pull request that is not its own. A stack stands only on branches of threads.`
  if (below.resolvedAt) return `"${below.title}" is resolved: reopen it first.`
  if (below.attempt) return `"${below.title}" is one of several attempts: keep one of them first.`
  if (Math.max(0, ...stacksOf(below.id, threads).map(parts => parts.findIndex(th => th.id === below.id) + 1)) >= STACK_PARTS_MAX) return `A stack has at most ${STACK_PARTS_MAX} parts.`
  return undefined
}
