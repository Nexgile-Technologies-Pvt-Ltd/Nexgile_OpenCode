/**
 * Somebody talks with an agent of a draft (CHT-6, docs/agents/try-a-draft.md). A message is a try like every other: a run of its own, which reaches
 * only what is marked for tests, and whose questions the person who tries it answers. And it is a message of a conversation like every other: the
 * same check of the words, the same memory, the same limits of the agent, and the same stop.
 *
 * All messages of one chat stand in one conversation of the area, with one case. It belongs to a made-up person, so no employee finds it, and it is
 * deleted with the case. The draft can be another one with each message: whoever builds an agent changes a sentence and goes on talking.
 *
 * What the person has changed by hand in the sheets beside it comes with the next message, because Studio reaches the Runtime only with an order (TLK-1,
 * docs/agents/sheets.md#in-studio). Each change is a version of its own before the message is answered, and goes through the same checks as in the Console.
 */
import { type ConnectionChoices, usualFor } from '../connection-choices/index.ts'
import { type ChatAgent, chatAgentOf } from '@nexgile/agent-spec/chats'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { StudioLinkFile, TryChat, TrySheetChange } from '@nexgile/agent-spec/studio-link'
import { type BudgetDesk, OverBudget } from '../budgets/index.ts'
import { pause } from '../clock/index.ts'
import { harmDesk, type HarmDesk } from '../content-checks/index.ts'
import type { Clock, ContentChecks, Json } from '../contracts/index.ts'
import { checkMessage, heldBy, type SaidFile, saidOf, Sheets, TalkTexts, tooMany, wrongText } from '../conversations/index.ts'
import { checkedWorkflow, inputOfTurn } from '../interpreter/index.ts'
import { playedPerson, whoOf } from '../people/index.ts'
import { newCaseKey, wrapCaseKey } from '../record/case-keys.ts'
import { readCaseKey, type RuntimeKeys } from '../record/index.ts'
import {
  addConversation, addRun, addStart, addTryCase, addTurn, type ConversationRow, findConversationOfRun, forgetHiddenValues, getConversation, getRun, giveFilesToRun, goOnInTry, holdConversation, holdTurnOfRun,
  isAnswering, isTryCase, markStartsGiven, setCaseKey, sha256, stopTurns, type Store,
} from '../store/index.ts'
import type { OpenSheet } from '../sheets/types.ts'
import { OrderFailed } from '../studio-link/orders.ts'
import { type Draft, writeWithDraft } from './drafts.ts'
import { bringFiles, type FetchKept, type TryFiles } from './given-files.ts'

/** Whoever stops an answer sends the next message at once, and the answer needs a moment to end. */
const ENDS_WITHIN_MS = 10_000
const LOOK_MS = 100

export interface TalkOptions {
  store: Store
  keys: RuntimeKeys
  content: Pick<ContentChecks, 'check'>
  /** What the area says to whoever writes that they want to hurt somebody. Left out: the words that hold without settings. */
  harm?: HarmDesk
  files: TryFiles
  clock: Clock
  budgets?: BudgetDesk
  /** `TriesOptions.choices` */
  choices?(areaId: string): ConnectionChoices
}

export interface MessageOfTry {
  areaId: string
  runId: string
  workflow: string
  draft: Draft
  chat: TryChat
  fetch: FetchKept
  at: Date
  /** So long after the program that watches it went, the try ends. */
  leftMs: number
  keepMs: number
  startedBy: { kind: 'api'; id: string }
}

const refuse = (message: string): OrderFailed => new OrderFailed('input_refused', message)
const GONE = 'The messages before this one are not kept here any more. Start a new chat.'

/** The agent of this workflow, when people can talk with it. */
function agentOf(pkg: AgentPackage, workflow: string): ChatAgent {
  const id = chatAgentOf(workflow)!
  const agent = Object.hasOwn(pkg.agents, id) ? pkg.agents[id]! : null
  if (!agent) throw new OrderFailed('package_refused', `The draft has no agent "${id}".`)
  if (!agent.chat) throw refuse(`Nobody can talk with the agent "${id}": its file has no part "chat". Add it, and say there who may talk with it.`)
  return agent as ChatAgent
}

export class TryTalks {
  private readonly texts: TalkTexts
  private readonly sheets: Sheets

  constructor(private readonly options: TalkOptions) {
    this.texts = new TalkTexts(options.store.objects)
    this.sheets = new Sheets({ ...options, texts: this.texts })
  }

  /** Writes the message down with the run that answers it. The run has to be given to the engine then. */
  async send({ areaId, runId, workflow, draft, chat, fetch, at, leftMs, keepMs, startedBy }: MessageOfTry): Promise<{ caseId: string }> {
    const { store, keys, budgets } = this.options
    const { pkg } = draft
    const agent = agentOf(pkg, workflow)
    const { max_turns: most } = agent.chat
    const openTo = agent.chat.open_to.map(whoOf)
    if (!chat.as.roles.some((role) => openTo.includes(role))) throw refuse(`The agent "${agent.id}" talks with ${openTo.map((role) => `"${role}"`).join(', ')} only, and nobody of them writes here.`)
    const wrong = wrongText(chat.text, chat.files?.length ?? 0)
    if (wrong) throw refuse(wrong.message)
    const person = playedPerson(chat.as.roles, chat.as)
    const before = chat.after === undefined ? null : await this.before(areaId, chat.after, { package: pkg.manifest.name, agent: agent.id, person: person.id })
    const caseId = before?.row.caseId ?? Bun.randomUUIDv7()
    if ((before?.row.turns ?? 0) >= most) throw refuse(tooMany(most).message)

    const files = await this.filesOf(areaId, chat.files ?? [], fetch)
    const { open, changes = [] } = chat.sheets ?? {}
    const checked = await checkMessage(this.options, { areaId, caseId, release: draft.digest, text: chat.text, files, agent: agent.id, ...(before && open && { sheet: open }) })
    // of a case that did not come into being, nothing stays
    const forget = async (): Promise<void> => {
      if (!before && checked.hides) await store.inArea(areaId, (tx) => forgetHiddenValues(tx, caseId), 'tries.forget')
    }
    if ('refusal' in checked) {
      await forget()
      throw refuse(checked.refusal.message)
    }
    const connections = usualFor(this.options.choices?.(areaId), pkg, { part: 'agents', id: agent.id })
    const caseKey = before?.caseKey ?? newCaseKey()
    const sheet = before && (await this.takeSheets(areaId, before.row, { open: checked.sheet, changes }, { release: draft.digest, agent: agent.id }))
    const { sheet: _, ...words } = checked
    const said = await this.texts.closeSaid({ areaId, runId }, caseKey, saidOf({ ...words, ...(sheet && { sheet }) }))
    const deadlineAt = new Date(at.getTime() + checkedWorkflow(pkg, workflow).deadlineMs)
    const until = new Date(at.getTime() + leftMs)
    const conversation = before?.row.id ?? Bun.randomUUIDv7()
    await writeWithDraft({ store, ...(budgets && { budgets }) }, { areaId, runId, draft, people: [person], at }, async (tx, releaseId) => {
      const held = before && (await holdConversation(tx, conversation))
      if (before && held?.state !== 'open') throw refuse(GONE)
      // two programs that got the same order: the message is there already
      if (await getRun(tx, runId)) return
      const turn = (held?.turns ?? 0) + 1
      if (turn > most) throw refuse(tooMany(most).message)
      const name = pkg.manifest.name
      if (held) await goOnInTry(tx, { caseId, runId, until })
      else {
        if (!(await addTryCase(tx, { package: name, workflow, key: `try ${runId}`, caseId, runId, until, at }))) return
        await setCaseKey(tx, caseId, wrapCaseKey(keys, { areaId, caseId }, caseKey))
      }
      const input = await store.keep(areaId, `runs/${runId}`, inputOfTurn({ conversation, turn, first: held?.firstRunId ?? runId, said: sha256(said), ...(files.length > 0 && { files: files.map(({ id }) => id) }) }))
      await addRun(tx, { id: runId, caseId, releaseId, package: name, workflow, state: 'queued', startedBy, isTest: true, input, connections, at, deadlineAt })
      // it says for whom the run works. This program gives the run to the engine itself: whoever looks for starts that nobody has given does not know that it is a try
      await addStart(tx, { runId, triggerId: null, forPerson: person.id, accessKey: null, content: checked.note as unknown as Json, at, waits: false })
      await markStartsGiven(tx, [runId], at)
      await giveFilesToRun(tx, files.map(({ id }, index) => ({ id, field: `files.${index + 1}` })), { runId, caseId })
      if (!held) await addConversation(tx, { id: conversation, personId: person.id, package: name, agent: agent.id, caseId, firstRunId: runId, releaseId, title: null, beginKey: null, keepMs, at })
      const isNewer = held !== null && held.releaseId !== releaseId
      // nobody sends it a second time under this name: the number of the order is that of the run
      await addTurn(tx, { conversationId: conversation, number: turn, runId, key: `try ${runId}`, body: 'try', said, at, isNewer }, isNewer ? { id: releaseId, keepMs } : undefined)
      // the person who tries it sits there: it does not wait in a line
      const may = await budgets?.enter(tx, { runId, pkg, workflow, personId: null, accessKey: null, at, until: deadlineAt }, { mayWait: false })
      if (may?.kind === 'refused') throw new OverBudget(may.stop)
    }).catch(async (error: unknown) => {
      await forget()
      throw error
    })
    return { caseId }
  }

  /** Keeps what the person has changed by hand, and gives the sheet that they have open: with a change to it, that is the version which came of it. */
  private async takeSheets(areaId: string, row: ConversationRow, { open, changes }: { open: OpenSheet | undefined; changes: ReadonlyArray<{ sheet: number; change: TrySheetChange }> }, { release, agent }: { release: string; agent: string }): Promise<OpenSheet | undefined> {
    const { content, harm = harmDesk() } = this.options
    const made = await this.sheets.changeBefore(areaId, row, changes.map(({ sheet, change: { title, text, cells, ...of } }) => ({ sheet, change: { ...of, ...(title !== undefined && { title }), ...(text !== undefined && { text }), ...(cells && { cells }) } })), async (value) => {
      const { value: read, ...note } = await content.check({ areaId, caseId: row.caseId, release, place: 'input', value, about: { agent } })
      return heldBy(harm, areaId, note, JSON.stringify(value)) ?? { value: read }
    })
    if ('kind' in made) throw refuse(`What you have changed by hand was not taken, and so the message was not sent. ${made.message}`)
    if (!open) return undefined
    const version = made.findLast((one) => one.sheet === open.sheet && one.asked === open.version)?.version ?? open.version
    return this.sheets.looks(areaId, row, { ...open, version }, async (text) => text)
  }

  /** The person has stopped the answer. What is written of it stays, and the next message hears that it was stopped. Gives whether somebody ends the run, with what it has cost. */
  async stop({ areaId, runId }: { areaId: string; runId: string }): Promise<boolean> {
    const { store, clock } = this.options
    const stopped = await store.inArea(areaId, async (tx) => {
      const held = await holdTurnOfRun(tx, runId)
      return held ? stopTurns(tx, held.conversationId, { turn: held.number, at: clock.now() }) : []
    }, 'tries.stop')
    if (!stopped.some(({ isWritten }) => isWritten)) return false
    return this.until(async () => (await store.inArea(areaId, (tx) => getRun(tx, runId), 'tries.stopped'))?.endedAt != null, 2_000)
  }

  /** The conversation to which the message before belongs, when nobody writes an answer in it. */
  private async before(areaId: string, runId: string, is: { package: string; agent: string; person: string }): Promise<{ row: ConversationRow; caseKey: Uint8Array }> {
    const { store, keys } = this.options
    const found = await store.inArea(areaId, async (tx) => {
      const of = await findConversationOfRun(tx, runId)
      const row = of && (await getConversation(tx, of.id))
      if (!row || !(await isTryCase(tx, row.caseId))) return null
      return { row, caseKey: await readCaseKey(keys, tx, { areaId, caseId: row.caseId }) }
    }, 'tries.before')
    if (!found?.caseKey || found.row.state !== 'open') throw refuse(GONE)
    const { row, caseKey } = found
    if (row.package !== is.package || row.agent !== is.agent || row.personId !== is.person) throw refuse('The messages before this one belong to another agent, or somebody else wrote them. Start a new chat.')
    if (!(await this.until(async () => !(await store.inArea(areaId, (tx) => isAnswering(tx, row.id), 'tries.answering')), ENDS_WITHIN_MS))) throw refuse('The answer before this message is still being written. Send it again when it is there.')
    return { row, caseKey }
  }

  private async until(isSo: () => Promise<boolean>, mostMs: number): Promise<boolean> {
    for (let waited = 0; ; waited += LOOK_MS) {
      if (await isSo()) return true
      if (waited >= mostMs) return false
      await pause(this.options.clock, LOOK_MS)
    }
  }

  private async filesOf(areaId: string, given: ReadonlyArray<Omit<StudioLinkFile, 'path'>>, fetch: FetchKept): Promise<SaidFile[]> {
    if (given.length === 0) return []
    if (!this.options.files.isOn(areaId)) throw refuse(`The settings of the area "${areaId}" do not take files yet, so none can come with a message.`)
    return (await bringFiles(this.options.files, areaId, given, fetch)).map(({ id, name, type, size }) => ({ id, name, type, size }))
  }
}
