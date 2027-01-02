/**
 * THR-08 (issue #149): the coordinator's cards in the project chat: **Suggested threads**, the
 * **Plan** for a big ask, and **Decision** cards, as the Coding Agent's `suggestedThreads.ts`,
 * `planCard.ts` and `decisionCard.ts` decide them.
 *
 * A card is the coordinator's; what happens on it is the person's, recorded as `decision` entries
 * of the chat (with the time they acted). These rules read a card's decisions, order a plan, and
 * word what the coordinator and a thread read about a choice.
 *
 * Pure and browser-safe: the project page draws the cards from the same rules.
 */

import { setupCardChatLine } from './setup.ts'
import type { ThreadWorksOn } from './machines.ts'
import type { DecisionOption, PlannedThread, ProjectChatEntry } from './types.ts'

export type SuggestedThreadsCard = Extract<ProjectChatEntry, { kind: 'suggested_threads' }>
export type PlanCard = Extract<ProjectChatEntry, { kind: 'plan_card' }>
export type DecisionCard = Extract<ProjectChatEntry, { kind: 'decision_card' }>
export type CardDecision = Extract<ProjectChatEntry, { kind: 'decision' }>
/** THR-03: the coordinator's Project instructions card and folder removal card. */
export type InstructionsCard = Extract<ProjectChatEntry, { kind: 'instructions_card' }>
export type FolderRemovalCard = Extract<ProjectChatEntry, { kind: 'folder_removal_card' }>
/** THR-24: the coordinator's Setup recommendations card. */
export type SetupCard = Extract<ProjectChatEntry, { kind: 'setup_card' }>
export type ProjectCard = SuggestedThreadsCard | PlanCard | DecisionCard | InstructionsCard | FolderRemovalCard | SetupCard

/** What the person did on a card, from the project page. */
export type CardAction =
  /** MCH-2: `worksOn`: where the person lets it work, else as its suggestion or the workstream says; with **Start all** by its key. */
  | { action: 'start'; key: string; worksOn?: ThreadWorksOn }
  | { action: 'start_all'; worksOn?: Record<string, ThreadWorksOn> }
  | { action: 'start_plan'; threads?: PlannedThread[] }
  | { action: 'edit_plan'; threads: PlannedThread[] }
  | { action: 'choose'; option: number }
  | { action: 'save' }
  | { action: 'remove' }
  | { action: 'dismiss' }
  /** THR-17: **Start** on an attempts card. */
  | { action: 'start_attempts' }
  /** THR-24: **Update setup** on a Setup recommendations card, with the rows left on. */
  | { action: 'update_setup'; selected: string[] }

/** The most threads one card holds. */
export const CARD_THREADS_MAX = 12

/**
 * A safety limit, not a split rule: more threads than one card holds, started for one message, are
 * a plan. How many threads an ask makes is the coordinator's judgement of the request.
 */
export const PLAN_THREADS_OVER = CARD_THREADS_MAX

/** Whether a chat entry is one of the coordinator's cards. */
export function isProjectCard(entry: ProjectChatEntry): entry is ProjectCard {
  return entry.kind === 'suggested_threads' || entry.kind === 'plan_card' || entry.kind === 'decision_card'
    || entry.kind === 'instructions_card' || entry.kind === 'folder_removal_card' || entry.kind === 'setup_card'
}

/** Every card's decisions, in the order they were made, by card id. */
export function cardDecisions(chat: readonly ProjectChatEntry[]): Map<string, CardDecision[]> {
  const out = new Map<string, CardDecision[]>()
  for (const entry of chat) {
    if (entry.kind !== 'decision') continue
    const list = out.get(entry.cardId) ?? []
    list.push(entry)
    out.set(entry.cardId, list)
  }
  return out
}

/** Where a Suggested threads card stands: which suggestions started (and as which threads), and whether it was dismissed. */
export interface SuggestionsStatus {
  started: Map<string, { at: string; threadIds: string[] }>
  dismissed?: { at: string }
  /** The keys not started yet (none once dismissed). */
  left: string[]
}

export function suggestionsStatus(card: SuggestedThreadsCard, decisions: readonly CardDecision[] = []): SuggestionsStatus {
  const started = new Map<string, { at: string; threadIds: string[] }>()
  let dismissed: { at: string } | undefined
  for (const d of decisions) {
    if (d.action === 'start' && d.itemKey && !started.has(d.itemKey)) started.set(d.itemKey, { at: d.at, threadIds: d.threadIds ?? [] })
    if (d.action === 'dismiss' && !dismissed) dismissed = { at: d.at }
  }
  const left = dismissed ? [] : card.threads.map(th => th.key).filter(key => !started.has(key))
  return { started, ...(dismissed ? { dismissed } : {}), left }
}

/** The decision that ended a Plan or Decision card (started, chosen or dismissed), if any: a card is decided once. */
export function cardOutcome(decisions: readonly CardDecision[] = []): CardDecision | undefined {
  return decisions.find(d => d.action === 'start_plan' || d.action === 'choose' || d.action === 'dismiss' || d.action === 'save' || d.action === 'remove' || d.action === 'update_setup')
}

/**
 * A plan's threads as they stand now: as the person last left them with **Done editing**
 * (`edit_plan`), else as the coordinator posted them. What the card shows and what starts.
 */
export function planThreadsNow(card: PlanCard, decisions: readonly CardDecision[] = []): PlannedThread[] {
  for (let i = decisions.length - 1; i >= 0; i--) {
    const d = decisions[i]!
    if (d.action === 'edit_plan' && d.threads?.length) return d.threads
  }
  return card.threads
}

/** Whether the person edited a plan (Done editing) since the coordinator posted it. */
export function planEdited(decisions: readonly CardDecision[] = []): boolean {
  return decisions.some(d => d.action === 'edit_plan')
}

/** The keys on a card used twice, a wait on a key the card lacks, or a thread waiting for itself, in words; else null. */
export function cardThreadsProblem(threads: readonly PlannedThread[]): string | null {
  if (threads.length === 0) return 'The card has no threads.'
  if (threads.length > CARD_THREADS_MAX) return `A card holds at most ${CARD_THREADS_MAX} threads.`
  const keys = new Set<string>()
  for (const th of threads) {
    if (keys.has(th.key)) return `The key "${th.key}" is used twice.`
    keys.add(th.key)
  }
  for (const th of threads) {
    for (const key of th.waitsFor ?? []) {
      if (key === th.key) return `"${th.title}" waits for itself.`
      if (!keys.has(key)) return `"${th.title}" waits for "${key}", which is no thread on the card.`
    }
  }
  return null
}

/**
 * A plan's threads in the order they can start: each after the ones it waits for, otherwise as
 * the card lists them. Throws, in words, at a problem (`cardThreadsProblem`) or waits in a circle.
 */
export function planOrder<T extends PlannedThread>(threads: readonly T[]): T[] {
  const problem = cardThreadsProblem(threads)
  if (problem) throw new Error(problem)
  const out: T[] = []
  const placed = new Set<string>()
  const rest = [...threads]
  while (rest.length > 0) {
    const index = rest.findIndex(th => (th.waitsFor ?? []).every(key => placed.has(key)))
    if (index < 0) throw new Error(`These threads wait for each other in a circle: ${rest.map(th => `"${th.title}"`).join(', ')}.`)
    const [next] = rest.splice(index, 1)
    out.push(next!)
    placed.add(next!.key)
  }
  return out
}

/**
 * A plan as the person left it on the card (Edit): titles, tasks and Done when lines trimmed, blank
 * lines dropped, a wait on a thread taken off dropped. Undefined when it cannot start as it stands:
 * no thread left, or one with no title or no task.
 */
export function startablePlan(threads: readonly PlannedThread[]): PlannedThread[] | undefined {
  const keys = new Set(threads.map(th => th.key))
  const plan = threads.map((th): PlannedThread => {
    const waitsFor = (th.waitsFor ?? []).filter(key => keys.has(key) && key !== th.key)
    const doneWhen = (th.doneWhen ?? []).map(line => line.trim()).filter(Boolean)
    return {
      key: th.key,
      title: th.title.replace(/\s+/g, ' ').trim(),
      task: th.task.trim(),
      ...(waitsFor.length ? { waitsFor } : {}),
      ...(doneWhen.length ? { doneWhen } : {}),
      ...(th.branchWords ? { branchWords: th.branchWords } : {}),
      ...(th.mode ? { mode: th.mode } : {}),
      ...(th.budgetUsd ? { budgetUsd: th.budgetUsd } : {}),
      ...(th.worksOn ? { worksOn: th.worksOn } : {}),
      ...(th.files?.length ? { files: th.files } : {}),
    }
  })
  if (plan.length === 0 || plan.some(th => !th.title || !th.task)) return undefined
  return plan
}

/** A "(recommended)" written at the end of a label: the card marks the recommended option itself. */
const RECOMMENDED_MARK = /\s*[([]\s*recommended\s*[)\]]\s*$/i

/** An option's label without a "(recommended)" the coordinator wrote into it. */
export function unmarkedOptionLabel(label: string): string {
  return label.replace(RECOMMENDED_MARK, '') || label
}

/** The coordinator's note about the person's choice on its Decision card: data, never the person's words. */
export function cardDecidedEventText(card: DecisionCard, decision: CardDecision, relayed: boolean): string {
  const lines = [`Your question (card ${card.id}): "${card.question}"`]
  const option = decision.option === undefined ? undefined : card.options[decision.option]
  if (decision.action === 'choose' && option) {
    lines.push(`The person chose option ${decision.option! + 1}: "${option.label}"${decision.option === card.recommended ? ' (the one you recommended)' : ''}.`)
  } else {
    lines.push('The person dismissed it without choosing. Do not ask it again unless they bring it up.')
  }
  if (decision.text) lines.push(`What they typed with it: "${decision.text}"`)
  if (card.threadId) {
    lines.push(relayed
      ? `It was asked for thread ${card.threadId}, and the choice was sent to it: do not send it again.`
      : `It was asked for thread ${card.threadId}, which was not told.`)
  }
  return lines.join('\n')
}

/** What the thread a choice was asked for reads. */
export function threadDecisionText(card: Pick<DecisionCard, 'question'>, option: DecisionOption, text?: string): string {
  const lines = [`The person answered the question put to them for you, "${card.question}": "${option.label}". ${option.consequence}`.trim()]
  if (text) lines.push(`They added: "${text}"`)
  return lines.join('\n')
}

/** A card as one line of the coordinator's recent chat: what it holds and what the person did on it. */
export function cardChatLine(card: ProjectCard, decisions: readonly CardDecision[] = []): string {
  switch (card.kind) {
    case 'suggested_threads': {
      const status = suggestionsStatus(card, decisions)
      const rows = card.threads.map(th => {
        const started = status.started.get(th.key)
        const state = started ? `started${started.threadIds.length ? ` as ${started.threadIds.join(', ')}` : ''}` : status.dismissed ? 'dismissed' : 'not started'
        return `“${th.title}” (key=${th.key}) ${state}`
      })
      return `your Suggested threads card (id=${card.id}): ${rows.join('; ')}${status.dismissed ? '. The person dismissed the card.' : ''}`
    }
    case 'plan_card': {
      const outcome = cardOutcome(decisions)
      const threads = planThreadsNow(card, decisions)
      const state = !outcome ? 'waiting for the person to Start' : outcome.action === 'dismiss' ? 'dismissed by the person' : `started by the person${outcome.threadIds?.length ? ` as ${outcome.threadIds.join(', ')}` : ''}`
      const edited = planEdited(decisions)
        ? `; the person edited it, and it now reads: ${threads.map(th => `“${th.title}” (key=${th.key}${th.waitsFor?.length ? `, waits for ${th.waitsFor.join(', ')}` : ''})`).join('; ')}`
        : ''
      return `your plan card (id=${card.id}), ${threads.length} threads, ${state}: ${card.summary}${edited}`
    }
    case 'decision_card': {
      const outcome = cardOutcome(decisions)
      const option = outcome?.action === 'choose' && outcome.option !== undefined ? card.options[outcome.option] : undefined
      const state = option ? `the person chose "${option.label}"` : outcome ? 'the person dismissed it' : 'not answered yet'
      return `your decision card (id=${card.id})${card.threadId ? ` for thread ${card.threadId}` : ''}: "${card.question}", ${state}`
    }
    case 'instructions_card': {
      const outcome = cardOutcome(decisions)
      const state = outcome?.action === 'save' ? 'saved by the person' : outcome ? 'dismissed by the person (the instructions stayed as they were)' : 'waiting for the person to Save'
      return `your Project instructions card (id=${card.id}): ${card.why || 'a new text'}, ${state}`
    }
    case 'folder_removal_card': {
      const outcome = cardOutcome(decisions)
      const state = outcome?.action === 'remove' ? 'removed by the person' : outcome ? 'dismissed by the person (the folder stays)' : 'waiting for the person to Remove'
      return `your card to remove the folder ${card.folder} (id=${card.id}), ${state}`
    }
    case 'setup_card':
      return setupCardChatLine(card, decisions)
  }
}

/** THR-03: the coordinator's note about what the person did on its instructions or folder card: data, never their words. */
export function settingCardDecidedEventText(card: InstructionsCard | FolderRemovalCard, decision: CardDecision): string {
  if (card.kind === 'instructions_card') {
    return decision.action === 'save'
      ? `The person saved your Project instructions card (card ${card.id}): the project instructions are now its text. New threads get them; threads already working keep theirs.`
      : `The person dismissed your Project instructions card (card ${card.id}): the instructions stay as they were. Do not post it again unless they ask.`
  }
  return decision.action === 'remove'
    ? `The person removed the folder ${card.folder} from the project (card ${card.id}). No thread was stopped; new work is no longer offered it.`
    : `The person kept the folder ${card.folder} (card ${card.id} dismissed). Do not ask again unless they bring it up.`
}

/**
 * THR-03: whether the person named `folder` in their own words: its full path, or its `~` form,
 * appears in `text` as a path of its own (not inside a longer one). `home` is the person's home folder.
 */
export function personNamedFolder(text: string, folder: string, home: string): boolean {
  const trim = (p: string) => p.replace(/[\\/]+$/, '')
  const full = trim(folder)
  const forms = new Set([full])
  if (home && (full === trim(home) || full.startsWith(`${trim(home)}/`) || full.startsWith(`${trim(home)}\\`))) forms.add(`~${full.slice(trim(home).length)}`)
  for (const form of forms) {
    if (!form) continue
    let from = 0
    for (;;) {
      const at = text.indexOf(form, from)
      if (at < 0) break
      const before = at === 0 ? '' : text[at - 1]!
      const after = text.slice(at + form.length)
      const endsWell = /^[\\/]?(?:$|[\s"'`)]|[.,;:!?](?:$|[\s"'`)]))/.test(after)
      if ((before === '' || /[\s"'`(]/.test(before)) && endsWell) return true
      from = at + 1
    }
  }
  return false
}
