/**
 * The look back at a chat (WIS-6, docs/cloud/look-back.md): the numbers from its record, the words and proposals, and what people decide about them.
 *
 * - The numbers are counted each time somebody looks, from the chat as it is. A model writes the words, for a small share of what the chat cost, and only where
 *   something went a detour or had to be corrected.
 * - A proposal does something when a person says yes to it. The change is kept with its undo before it is made, so a program that ended in between makes it at the
 *   next start, once.
 * - What somebody decided about a proposal holds for the workstream, or for the folder: nobody is asked the same twice.
 */
import { createHash } from 'node:crypto'
import {
  answerLimit,
  askFor,
  joinProposals,
  LOOK_BACK_LIMITS as L,
  lookAt,
  LookBackAnswerError,
  mostUsd,
  proposeFrom,
  readLookBackAnswer,
  readRecord,
  roomFor,
  without,
  type LookBackNumbers,
  type LookBackState,
  type LookBackTarget,
  type LookBackView,
  type OpenProposal,
  type Proposal,
  type WordsTrouble,
  type WorkstreamLookBack,
} from '@nexgile/shared/look-back'
import {
  canUndo,
  cleanForWords,
  finishTake,
  isThere,
  knownAt,
  offeredAt,
  planTake,
  readChatLook,
  readWorkspaceLook,
  targetOf,
  undoUntil,
  writeChatLook,
  writeWorkspaceLook,
  type LookBackDecision,
  type MadeLook,
  type TakePlace,
  type WorkspaceLook,
} from '@nexgile/shared/look-back/node'
import { hasNoPrice } from '@nexgile/shared/projects/usage'
import type { ChatInWorkspace, ChatToLookAt } from '../sessions/session-manager/look-back'

/** Whoever asks. `isOwner`: the workspace is theirs, or there is nobody else. */
export interface LookBackPerson {
  id: string | null
  isOwner: boolean
}

export interface WordsModel {
  /** US dollars per million tokens; null: nobody knows. */
  prices: { input: number; output: number } | null
  ask(question: { system: string; prompt: string; person: string | null; maxTokens: number; timeoutMs: number; signal: AbortSignal }): Promise<{ text: string; costUsd: number }>
}

/** What a person did, for the audit log: no words of the proposal. */
export interface LookBackAct {
  /** The same act has the same one, also when it is told twice. */
  key: string
  change: 'taken' | 'declined' | 'undone' | 'on_for_all' | 'off_for_all'
  target?: LookBackTarget
  sessionId?: string
  by?: string
}

export interface LookBackHost {
  chat(sessionId: string): Promise<ChatToLookAt | null>
  chats(workspaceId: string): ChatInWorkspace[]
  /** The thread that a chat belongs to: what its checks cost beside it, and whether its pull request was merged. */
  thread(chat: ChatInWorkspace): { checksUsd: number; isMerged: boolean } | null
  place(chat: ChatToLookAt): TakePlace
  /** What a change that is finished later needs. */
  services?(): TakePlace['services']
  /** Null: no model is set up. */
  model(): WordsModel | null
  changed(workspaceId: string, sessionId?: string): void
  /** The instructions of a workstream were written. */
  wrote?(workspaceId: string, target: LookBackTarget): void
  acted?(act: LookBackAct): void
  log?(fields: Record<string, unknown>): void
  now?(): number
}

export class LookBackError extends Error {}
export const DECIDED = 'Somebody decided this already.'
const GONE = 'This proposal is not there any more. Look at the page again.'

const errorName = (error: unknown): string => (error instanceof Error ? error.name : 'unknown')
const personKey = (person: LookBackPerson): string => person.id ?? 'me'

export class LookBack {
  private readonly asked = new Map<string, { controller: AbortController; done: Promise<void> }>()

  constructor(private readonly host: LookBackHost) {}

  private now(): number {
    return this.host.now?.() ?? Date.now()
  }

  // ── what people decided ───────────────────────────────────────────────────

  /** The workspace's file. A change that the program did not finish is finished first. */
  private open({ id, rootPath }: ChatInWorkspace['workspace']): WorkspaceLook {
    const look = readWorkspaceLook(rootPath)
    const left = look.decisions.filter(({ state }) => state === 'doing' || state === 'undoing')
    if (left.length === 0) return look
    for (const decision of left) {
      const isBack = decision.state === 'undoing'
      try {
        this.finish(look, decision, { id, rootPath }, decision.by)
      } catch (error) {
        // It cannot be done any more: a line that was not written is no decision, and one that cannot be taken out stays
        if (isBack) decision.state = 'done'
        else look.decisions = look.decisions.filter(one => one !== decision)
        this.host.log?.({ result: 'not_finished', target: decision.change?.to, error: errorName(error) })
      }
    }
    const kept = writeWorkspaceLook(rootPath, look, this.now())
    for (const decision of left) if (kept.decisions.some(({ id: is }) => is === decision.id)) this.tell(decision)
    return kept
  }

  /** Brings a decision to its end; the file is still to be written. */
  private finish(look: WorkspaceLook, decision: LookBackDecision, workspace: ChatInWorkspace['workspace'], by?: string): void {
    const { change, proposal } = decision
    const isBack = decision.state === 'undoing'
    if (change) {
      finishTake(change, isBack, { workspaceRoot: workspace.rootPath, services: this.host.services?.() }, by)
      if (change.to === 'ask') {
        const others = (look.asks[change.person] ?? []).filter(({ id }) => id !== change.id)
        look.asks[change.person] = isBack ? others : [...others, { id: change.id, text: proposal.text, ...(proposal.part ? { part: proposal.part } : {}) }].slice(-20)
      }
    }
    decision.state = isBack ? 'undone' : 'done'
  }

  private tell(decision: LookBackDecision): void {
    const { id, state, answer, sessionId, by } = decision
    const target = targetOfChange(decision)
    const what = state === 'undone' ? 'undone' : answer === 'taken' ? 'taken' : 'declined'
    this.host.acted?.({ key: `${id}:${what}`, change: what, sessionId, ...(target ? { target } : {}), ...(by ? { by } : {}) })
  }

  /** Where a proposal holds: what was said to it in one workstream says nothing about another one. */
  private static wheres(place: TakePlace, person: LookBackPerson): string[] {
    return ['workspace', 'account', `person:${personKey(person)}`, ...(place.project ? [`project:${place.project}`] : []), ...(place.folder ? [`folder:${place.folder}`] : [])]
  }
  private static whereOf(proposal: Proposal, place: TakePlace, person: LookBackPerson): string {
    switch (targetOf(proposal, place)) {
      case 'ask': return `person:${personKey(person)}`
      case 'skill': case 'service': return 'workspace'
      case 'memory': return place.project ? `project:${place.project}` : 'account'
      case 'workstream': return `project:${place.project}`
      default: return `folder:${place.folder}`
    }
  }

  /** What of these is still a question to this person: nobody decided it, it is not there already, and they may have it done. */
  private stillOpen(proposals: readonly Proposal[], place: TakePlace, person: LookBackPerson, look: WorkspaceLook, most: number = L.proposals): OpenProposal[] {
    const wheres = LookBack.wheres(place, person)
    const decided = look.decisions.filter(({ where }) => wheres.includes(where)).map(({ proposal }) => proposal)
    const able = proposals.filter(one => {
      const target = targetOf(one, place)
      // The account memory goes to every chat of the workspace: only its owner writes into it
      return target !== null && (target !== 'memory' || !!place.project || person.isOwner) && !isThere(one, place)
    })
    return able.length === 0 ? [] : without(able, [...decided, ...knownAt(place)], most).map(one => ({ ...one, target: targetOf(one, place)! }))
  }

  private takenOf(look: WorkspaceLook, holds: (decision: LookBackDecision) => boolean): LookBackView['taken'] {
    const now = this.now()
    return look.decisions.filter(one => one.answer === 'taken' && one.state === 'done' && !!one.change && canUndo(one, now) && holds(one))
      .map(({ id, at, proposal, change }) => ({ id, at, until: new Date(undoUntil(at)).toISOString(), proposal, target: targetOfChange({ proposal, change })! })).reverse()
  }

  // ── one chat ──────────────────────────────────────────────────────────────

  private read(chat: ChatToLookAt) {
    const thread = this.host.thread(chat)
    const around = { usd: chat.usd, openUsd: chat.openUsd, isWorking: chat.isWorking, isMerged: !!thread?.isMerged, now: this.now() }
    return { thread, numbers: lookAt(chat.messages, around), steps: readRecord(chat.messages, around).steps }
  }

  /** Null: there is no such chat in this workspace. */
  async view(workspaceId: string, sessionId: string, person: LookBackPerson): Promise<LookBackView | null> {
    const chat = await this.host.chat(sessionId)
    if (!chat || chat.workspace.id !== workspaceId) return null
    const { thread, numbers, steps } = this.read(chat)
    const place = this.host.place(chat)
    const look = this.open(chat.workspace)
    const { made } = this.lookOf(chat)
    const isFresh = !!made && made.last === (chat.messages.at(-1)?.id ?? '')
    const checks = thread?.checksUsd ?? 0
    const found = made && (isFresh || made.state === 'asking') ? made.proposals : [...made?.proposals ?? [], ...proposeFrom(steps, offeredAt(place))]
    return {
      sessionId,
      ...(chat.projectId ? { projectId: chat.projectId } : {}),
      numbers,
      cost: {
        chat: chat.usd, subtasks: chat.subtasksUsd, checks, total: chat.usd + chat.subtasksUsd + checks, aside: chat.asideUsd,
        hasNoPrice: hasNoPrice({ costUsd: chat.usd, inputTokens: chat.tokens.input, outputTokens: chat.tokens.output }),
      },
      isWorking: chat.isWorking,
      isMerged: !!thread?.isMerged,
      words: { state: made && (isFresh || made.state === 'asking') ? made.state : 'open', ...(made?.trouble && isFresh ? { trouble: made.trouble } : {}), good: made?.good ?? '', detour: made?.detour ?? '' },
      proposals: this.stillOpen(found, place, person, look),
      taken: this.takenOf(look, one => one.sessionId === sessionId && (!one.where.startsWith('person:') || one.where === `person:${personKey(person)}`)),
    }
  }

  /** The words that are kept of a chat. A question to a model that nobody waits for any more has ended. */
  private lookOf(chat: Pick<ChatInWorkspace, 'id' | 'path'>) {
    const look = readChatLook(chat.path)
    if (look.made?.state === 'asking' && !this.asked.has(chat.id)) {
      Object.assign(look.made, { state: 'failed', trouble: 'ended' } satisfies Partial<MadeLook>)
      writeChatLook(chat.path, look)
    }
    return look
  }

  /**
   * Looks back at a chat: writes the proposals of its record down, and asks a model for the words where there is something to say. Answers at once, as `view`.
   * A chat that works is not looked back at: it is not over. `payer`: whose use the question to the model is.
   */
  async make(workspaceId: string, sessionId: string, person: LookBackPerson, { payer = person.id, language, isAgain = false }: { payer?: string | null; language?: string; isAgain?: boolean } = {}): Promise<LookBackView | null> {
    const chat = await this.host.chat(sessionId)
    if (!chat || chat.workspace.id !== workspaceId) return null
    if (!chat.isWorking && !this.asked.has(sessionId)) this.begin(chat, person, payer, language, isAgain)
    return this.view(workspaceId, sessionId, person)
  }

  private begin(chat: ChatToLookAt, person: LookBackPerson, payer: string | null, language: string | undefined, isAgain: boolean): void {
    const look = this.lookOf(chat)
    const last = chat.messages.at(-1)?.id ?? ''
    const { numbers, steps } = this.read(chat)
    const before = look.made
    const isSame = before?.last === last
    if (isSame && !(isAgain && before.state === 'failed')) return
    const place = this.host.place(chat)
    const offered = offeredAt(place)
    const found = proposeFrom(steps, offered)
    const about = aboutOf(numbers, language)
    const made: MadeLook = { at: new Date(this.now()).toISOString(), last, about, state: 'plain', good: '', detour: '', proposals: found }
    const save = (more: Partial<MadeLook> = {}, usd = 0) => {
      Object.assign(made, more)
      writeChatLook(chat.path, { version: 1, made, usd: look.usd += usd })
    }
    // The chat went on without another detour: what was said about it still holds
    if (before?.about === about && (before.state === 'made' || before.state === 'plain')) return save({ state: before.state, good: before.good, detour: before.detour, proposals: before.proposals })
    if (steps.length < L.fewSteps || (numbers.detours.length === 0 && numbers.corrections.length === 0)) return save()
    const model = this.host.model()
    if (!model) return save({ state: 'none' })
    const clean = (text: string) => cleanForWords(text, chat.folder)
    const workspace = this.open(chat.workspace)
    const known = [...workspace.decisions.filter(({ where }) => LookBack.wheres(place, person).includes(where)).map(({ proposal }) => proposal), ...knownAt(place)]
    const room = roomFor({ usd: chat.usd, spentUsd: look.usd, prices: model.prices })
    const ask = room && askFor({ steps, numbers, offered, known: known.map(({ text }) => text), room, clean, ...(language ? { language } : {}) })
    if (!room || !ask) return save({ state: 'small' })
    save({ state: 'asking' })
    const maxTokens = answerLimit(room, ask)
    const controller = new AbortController()
    const done = (async () => {
      try {
        const answer = await model.ask({ system: ask.system, prompt: ask.prompt, person: payer, maxTokens, timeoutMs: ASK_TIMEOUT_MS, signal: controller.signal })
        try {
          const said = readLookBackAnswer(answer.text, { ask, steps, offered, clean })
          // The model's words are nearer to the chat than a line of the program that says the same
          save({ state: 'made', good: said.good, detour: said.detour, proposals: without([...said.proposals, ...found], [], KEPT) }, answer.costUsd)
        } catch (error) {
          save({ state: 'failed', trouble: error instanceof LookBackAnswerError ? 'shape' : 'away' }, answer.costUsd)
        }
        this.host.log?.({ result: made.state, usd: answer.costUsd, proposals: made.proposals.length })
      } catch (error) {
        const trouble = controller.signal.aborted ? 'ended' : troubleOf(error)
        // Its thoughts were paid too, and nobody says what they came to: the most that it can have been
        save({ state: 'failed', trouble }, trouble === 'thought' ? mostUsd(room, ask, maxTokens) : 0)
        this.host.log?.({ result: 'failed', trouble: made.trouble })
      } finally {
        this.asked.delete(chat.id)
        this.host.changed(chat.workspace.id, chat.id)
      }
    })().catch(error => this.host.log?.({ result: 'not_kept', error: errorName(error) }))
    this.asked.set(chat.id, { controller, done })
  }

  /** Every question to a model has ended; for tests and the end of the program. */
  async idle(): Promise<void> {
    await Promise.all([...this.asked.values()].map(({ done }) => done))
  }
  async stop(): Promise<void> {
    for (const { controller } of this.asked.values()) controller.abort()
    await this.idle()
  }

  // ── yes, no, and back ─────────────────────────────────────────────────────

  /**
   * A person says yes or no to a proposal of a chat. `target`: what they saw it go to, which their right was checked for. `text`: the words they saw; the
   * program's own lines are said in the reader's language.
   */
  async answer(workspaceId: string, sessionId: string, proposalId: string, { answer, target, text }: { answer: 'take' | 'no'; target: LookBackTarget; text?: string }, person: LookBackPerson): Promise<LookBackView | null> {
    const seen = await this.view(workspaceId, sessionId, person)
    const chat = seen && await this.host.chat(sessionId)
    if (!seen || !chat) return null
    const place = this.host.place(chat)
    const look = this.open(chat.workspace)
    const given = answer === 'take' ? 'taken' : 'no'
    const proposal = seen.proposals.find(({ id }) => id === proposalId)
    if (!proposal) {
      const before = look.decisions.findLast(one => one.proposal.id === proposalId && LookBack.wheres(place, person).includes(one.where))
      // Pressed twice, or in two windows: it was done once
      if (before && before.answer === given && before.state !== 'undone') return seen
      throw new LookBackError(before ? DECIDED : GONE)
    }
    if (proposal.target !== target) throw new LookBackError(GONE)
    const words = (text ?? '').replace(/\s*\n\s*/g, ' ').trim() || proposal.text
    if (words.length > L.proposalChars) throw new LookBackError(`A proposal has at most ${L.proposalChars} characters.`)
    const now = this.now()
    const change = given === 'taken' ? planTake(proposal, words, place, { person: personKey(person), now }) : undefined
    const { target: _, ...said } = proposal
    const decision: LookBackDecision = {
      id: createHash('sha256').update(`${sessionId}\n${proposalId}\n${now}\n${Math.random()}`).digest('hex').slice(0, 32),
      at: new Date(now).toISOString(), where: LookBack.whereOf(proposal, place, person), proposal: { ...said, text: words }, sessionId, answer: given,
      state: change ? 'doing' : 'done', ...(change ? { change } : {}), ...(person.id ? { by: person.id } : {}),
    }
    look.decisions.push(decision)
    if (change) {
      writeWorkspaceLook(chat.workspace.rootPath, look, now)
      try {
        this.finish(look, decision, chat.workspace, person.id ?? undefined)
      } catch (error) {
        writeWorkspaceLook(chat.workspace.rootPath, { ...look, decisions: look.decisions.filter(one => one !== decision) }, now)
        throw error
      }
    }
    writeWorkspaceLook(chat.workspace.rootPath, look, now)
    this.tell(decision)
    if (change) this.host.wrote?.(workspaceId, target)
    this.host.changed(workspaceId, sessionId)
    return this.view(workspaceId, sessionId, person)
  }

  /** What was taken over goes again; what came since then stays. A line beside a person's own box goes at any time, also by its own id. */
  undo(workspace: ChatInWorkspace['workspace'], decisionId: string, target: LookBackTarget, person: LookBackPerson): void {
    const look = this.open(workspace)
    const key = personKey(person)
    const line = target === 'ask' ? look.asks[key]?.find(({ id }) => id === decisionId) : undefined
    const decision = line
      ? look.decisions.findLast(({ proposal, where, answer, state }) => proposal.id === line.id && where === `person:${key}` && answer === 'taken' && state === 'done')
      : look.decisions.find(({ id }) => id === decisionId)
    if (line) {
      if (!decision) {
        look.asks[key] = look.asks[key]!.filter(one => one !== line)
        writeWorkspaceLook(workspace.rootPath, look, this.now())
        this.host.changed(workspace.id)
        return
      }
      decision.change ??= { to: 'ask', person: key, id: line.id }
    }
    if (!decision?.change || decision.answer !== 'taken' || (decision.where.startsWith('person:') && decision.where !== `person:${key}`)) throw new LookBackError('This can no longer be taken back.')
    if (decision.state === 'undone') return
    if (!line && !canUndo(decision, this.now())) throw new LookBackError('This can no longer be taken back.')
    if (targetOfChange(decision) !== target) throw new LookBackError(GONE)
    decision.state = 'undoing'
    if (person.id) decision.by = person.id
    writeWorkspaceLook(workspace.rootPath, look, this.now())
    try {
      this.finish(look, decision, workspace, person.id ?? undefined)
    } catch (error) {
      decision.state = 'done'
      writeWorkspaceLook(workspace.rootPath, look, this.now())
      throw error
    }
    writeWorkspaceLook(workspace.rootPath, look, this.now())
    this.tell(decision)
    this.host.wrote?.(workspace.id, target)
    this.host.changed(workspace.id, decision.sessionId)
  }

  // ── a workstream, and the workspace ───────────────────────────────────────

  /** The proposals of the chats of a workstream together, the most frequent first. `project`: its id and its slug. */
  async workstream(workspace: ChatInWorkspace['workspace'], project: { id: string; slug: string }, person: LookBackPerson): Promise<WorkstreamLookBack> {
    const chats = this.host.chats(workspace.id).filter(({ projectId }) => projectId === project.id)
    const look = this.open(workspace)
    const looked = chats.flatMap(chat => {
      try {
        const { made } = readChatLook(chat.path)
        return made ? [{ sessionId: chat.id, name: chat.name, proposals: made.proposals }] : []
      } catch {
        // One file that cannot be read says nothing about the others
        return []
      }
    })
    const names = new Map(looked.map(({ sessionId, name }) => [sessionId, name]))
    const joined = joinProposals(looked)
    const first = joined[0] && await this.host.chat(joined[0].from[0]!.sessionId)
    const open = new Map(first ? this.stillOpen(joined, this.host.place(first), person, look, MOST_JOINED).map(({ id, target }) => [id, target]) : [])
    return {
      projectId: project.id,
      chats: looked.length,
      proposals: joined.filter(({ id }) => open.has(id)).map(one => ({ ...one, target: open.get(one.id)!, from: one.from.slice(0, 20), names: Object.fromEntries(one.from.slice(0, 20).map(({ sessionId }) => [sessionId, names.get(sessionId) ?? ''])) })),
      taken: this.takenOf(look, ({ where }) => where === `project:${project.slug}`),
    }
  }

  state(workspace: ChatInWorkspace['workspace'], person: LookBackPerson): LookBackState {
    const { forAll, asks } = this.open(workspace)
    return { isForAll: !!forAll, asks: asks[personKey(person)] ?? [] }
  }

  setForAll(workspace: ChatInWorkspace['workspace'], isForAll: boolean, person: LookBackPerson): LookBackState {
    const look = this.open(workspace)
    if (!!look.forAll !== isForAll) {
      const at = new Date(this.now()).toISOString()
      if (isForAll) look.forAll = { at, ...(person.id ? { for: person.id } : {}) }
      else delete look.forAll
      writeWorkspaceLook(workspace.rootPath, look, this.now())
      this.host.acted?.({ key: `${workspace.id}:${at}`, change: isForAll ? 'on_for_all' : 'off_for_all', ...(person.id ? { by: person.id } : {}) })
      this.host.changed(workspace.id)
    }
    return this.state(workspace, person)
  }

  /** Who turned the look at every chat on; null: nobody did. */
  forAll(workspace: ChatInWorkspace['workspace']): { person: string | null } | null {
    const { forAll } = this.open(workspace)
    return forAll ? { person: forAll.for ?? null } : null
  }

  /** Whether a chat went on since it was looked back at. */
  isDue(chat: ChatInWorkspace): boolean {
    const { made } = this.lookOf(chat)
    return !made || Date.parse(made.at) < chat.lastMessageAt
  }
}

const ASK_TIMEOUT_MS = 60_000
/** Proposals that a chat keeps: more than are shown, for when the first ones are decided. */
const KEPT = 6
const MOST_JOINED = 50

const TARGET_OF = { workstream: 'workstream', folder: 'folder', memory: 'memory', file: 'rule', service: 'service', packages: 'packages', ask: 'ask' } as const satisfies Record<NonNullable<LookBackDecision['change']>['to'], LookBackTarget>
export const targetOfChange = ({ change, proposal }: Pick<LookBackDecision, 'change' | 'proposal'>): LookBackTarget | null =>
  !change ? null : change.to === 'file' ? (proposal.kind === 'skill' ? 'skill' : 'rule') : TARGET_OF[change.to]

/** What there was to say about a chat: the same is not asked twice. */
const aboutOf = ({ detours, corrections }: LookBackNumbers, language = ''): string =>
  createHash('sha1').update(JSON.stringify([detours.map(({ tool, text, times, step }) => [tool, text, times, step]), corrections.map(({ kind, step }) => [kind, step]), language])).digest('hex')

/** The model thought until its limit, and answered nothing. */
export class OnlyThoughtError extends Error {}

function troubleOf(error: unknown): WordsTrouble {
  if (error instanceof OnlyThoughtError) return 'thought'
  const said = error instanceof Error ? error.message : ''
  if (/\bis used up\b/.test(said)) return 'budget'
  if (/429|rate.?limit|overloaded|too many/i.test(said)) return 'busy'
  return /time.?out|timed out|abort/i.test(said) ? 'slow' : 'away'
}
