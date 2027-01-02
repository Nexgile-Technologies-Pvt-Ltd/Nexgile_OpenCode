/**
 * Conversations of people with agents (CHT-1): begin, send, read, name, end, delete. A message is a run like every other: it goes to the engine
 * by the same way as a start, and stops, budgets, the gateway, the content checks and the record hold for it because it is one.
 *
 * What makes it safe: the message, its run and what the run begins with are written in ONE transaction, and only then somebody gets an answer.
 */
import { choicesOfStart, choicesToSee, choose, isSameChoice, type RunConnections, saysWrong } from '../connection-choices/index.ts'
import { type ChatAgent, chatWorkflowId } from '@nexgile/agent-spec/chats'
import { languageOf } from '@nexgile/agent-spec/judges'
import { type AgentPackage, durationMs } from '@nexgile/agent-spec/schema'
import { type BudgetStop, isOwnOf, OverBudget, toldOf } from '../budgets/index.ts'
import { CALCULATED } from '../calculations/index.ts'
import { harmDesk } from '../content-checks/harm/desk.ts'
import type { ContentNote } from '../content-checks/note.ts'
import { signsIn } from '../content-checks/signs.ts'
import type { Json, JsonObject } from '../contracts/index.ts'
import { orLater } from '../engine/outage.ts'
import { CannotRun, type ChatTurn, inputOfTurn } from '../interpreter/index.ts'
import { keyedDigests } from '../ledger/keyed-digest.ts'
import { type SameInput, sameInput } from '../ledger/same-input.ts'
import { tellOfRefused } from '../people/harm.ts'
import { tellOfNotLetIn } from '../people/rules.ts'
import type { Letter } from '../person-requests/letters.ts'
import { newCaseKey, wrapCaseKey } from '../record/case-keys.ts'
import { addAreaEvent, CaseIsHeld, CaseIsOpen, cleanUp, deletePersonalData, ITS_TIME_IS_OVER, readCaseKey } from '../record/index.ts'
import { sizeOfPrivate } from '../record/private-part.ts'
import { unwrapUnlessLost } from '../record/run-record.ts'
import {
  addConversation, addRun, addStart, addTurn, type AreaActor, type AreaTx, type ConversationFilter, type ConversationRow, type ConversationToDelete, countTurns, emptyConversation, endConversation, findBegun, findTurnTool, foldTurn, forgetHiddenValues, getConversation, getRun, getTurn,
  getTurnOfRun, giveDangerReportsTo, giveFilesToRun, giveTurnTo, givePersonAsksTo, hasChangedSomething, holdArea, holdConversation, holdRelease, holdTurnOfRun, isAnswering, isCaseHeld, isNothingLeft, isTalkOutside, keepsAllAfterRestore, lacksPerson, listCaseKeys, listChatAgents, listConversations, listConversationsToDelete, listHeard, listMadeFiles, type ListedConversation, listOpenRunsOfCase, listOpenStops, listSaid, listTalkEvents, listTalkWords, listTurns, listWaitsFor, listTurnsToCancel, listTurnsToFold, listTurnTools, type ReadyChatAgent, releaseForNewRun,
  renameConversation, RUNTIME_FULL, setCaseKey, sha256, standingsOfTalks, startOfRun, stopTurns, takeCase, takeHeard, type TalkEventRow, type TalkWords, type TurnRow,
} from '../store/index.ts'
import { readStoppedForNow, talkWith } from '../stops/for-new.ts'
import { checkedStart } from '../triggers/checked-start.ts'
import { headersOfStart, hiddenHeader, isEmpty, type PassedOn } from '../triggers/passed-on.ts'
import type { OpenSheet } from '../sheets/types.ts'
import { runStart } from '../triggers/starts.ts'
import { digestOf, type Handed, handedIn, placesOf, saidFiles } from './handed.ts'
import { approvalPart, askedOfTurns, questionPart } from './asked.ts'
import { Eyes, wordsOf } from './eyes.ts'
import { FIND_AT_ONCE, FIND_FOR_MS, foundIn, wordsOfSearch } from './find.ts'
import { type CheckedMessage, checkMessage, heldBy, type HeldMessage, saidOf, tooMany, wrongText } from './message.ts'
import { fitHeard, type Heard, NOTHING_HEARD } from './heard.ts'
import { heldPart } from './held.ts'
import { problemOfAnswer, STOPPED } from './sentences.ts'
import { Sheets } from './sheets.ts'
import { shownOf } from './shown.ts'
import { signOf } from './signs.ts'
import { mayTryAgain, stateOf } from './states.ts'
import { NO_STEPS, toolParts } from './steps.ts'
import { type SaidBefore, type SaidFile, type SaidText, TalkTexts } from './texts.ts'
import { deleteOldMessages, deleteOldSummaries } from './old-messages.ts'
import { Summaries, TOO_LONG } from './summaries.ts'
import { refused, type Shown } from './talking.ts'
import { signsOnly, titleOf } from './title.ts'
import {
  type AnswerState, type BeginRequest, type ConversationsOptions, type ConversationView, LONGEST_TITLE, type MessagePart, type MessagesPage, type MessagesView, type MessageTaken, type MessageView, MOST_CHARACTERS, type SendRequest,
  type SheetChange, type SheetInTalk, type SheetSaved, type SummaryView, type TalkAgentView, type Talker, type TalkRefused, type TalkRequest, type TextReader, type UsedInTalk, type WholeConversation, type WholeSheetView, type WholeSummaryView,
} from './types.ts'

const DAY_MS = 86_400_000
/** Whoever opens a conversation again within this time does not ask another service again what was said there. */
const LOOKED_AT_MS = 15_000
/** A release may become active in the middle, or two of these come at the same moment. Then it begins anew. */
const MOST_TRIES = 5
/** In the record of a run whose message another run answers. */
const ANSWERED_ANEW = 'The release of today answers this message, as a new run:'
const PAGE = 50
/** Whoever writes an answer that was stopped ends its run within a second. After this time somebody else does. */
const STOP_WITHIN_MS = 10_000
/** A window that was cut off for longer reads the messages again. */
const EVENTS_FOR_MS = 10 * 60_000

/** Something changed between a look and the transaction. */
class Again extends Error {}

/** The release that answers, and what its file says about conversations. */
interface Answering {
  releaseId: string
  digest: string
  pkg: AgentPackage
  agent: ChatAgent
  deadlineMs: number
  keepMs: number
}

/** An answer, for a chat program. */
export interface AnswerForOthers {
  message: Extract<MessageView, { role: 'agent' }>
  /** The title of the agent. */
  agent: string
  /** The case of the conversation. */
  caseId: string
  /** Others may read it: the agent works in nobody's name. */
  isForAll: boolean
  /** It is for others too, and could not do something for that alone. Nothing was changed yet, so it can be asked once more for the person alone. */
  lacksPerson: boolean
}

export class Conversations {
  private readonly texts: TalkTexts
  private readonly same: SameInput
  private readonly nameDigests: ReturnType<typeof keyedDigests>
  private readonly summaries: Summaries
  private readonly sheets: Sheets

  constructor(private readonly options: ConversationsOptions) {
    this.texts = new TalkTexts(options.store.objects)
    this.same = sameInput(options.keys)
    this.nameDigests = keyedDigests(options.keys, 'names of messages: digest')
    this.summaries = new Summaries({ store: options.store, clock: options.clock, keys: options.keys, texts: this.texts, releases: options.releases })
    this.sheets = new Sheets({ store: options.store, clock: options.clock, keys: options.keys, texts: this.texts })
  }

  // --- Agents -----------------------------------------------------------------------------------------------------------------------------

  /** Those with which this person may talk. Null: all with which somebody may. */
  async agents(areaId: string, person: Talker | null, throughKey?: string): Promise<TalkAgentView[]> {
    const [all, stoppedNow] = await this.options.store.inArea(areaId, async (tx) => [await listChatAgents(tx), await readStoppedForNow(tx)] as const, 'conversations.agents')
    const open = all.filter((one) => one.releaseState === 'installed' && (person === null || isOpenTo(one, person)))
    const { recordDays } = this.options.settingsOf(areaId)
    return Promise.all(open.map(async ({ package: name, agent, title, description, releaseId, releaseDigest }) => {
      const pkg = await this.options.releases.load(areaId, releaseDigest)
      const chat = pkg?.agents[agent]?.chat
      const connections = pkg ? choicesToSee(choicesOfStart(this.options.choices?.(areaId) ?? {}, pkg, { part: 'agents', id: agent }), person ? { roles: person.roles, keys: throughKey === undefined ? [] : [throughKey] } : 'area') : []
      const keepMs = chat ? Math.min(durationMs(chat.keep)!, recordDays === null ? Infinity : recordDays * DAY_MS) : null
      return { package: name, agent, title, description, examples: chat?.examples ?? [], keepMs, connections, stopped: stoppedNow(talkWith({ agent, releaseId })) }
    }))
  }

  // --- Messages ---------------------------------------------------------------------------------------------------------------------------

  /** Begins a conversation with its first message. */
  begin(request: BeginRequest): Promise<MessageTaken | TalkRefused> {
    const names = this.namesOf(request)
    return this.untilDone(() => this.tryBegin(request, names))
  }

  /** Sends the next message. It waits while an earlier one is still being answered. */
  send(request: SendRequest): Promise<MessageTaken | TalkRefused> {
    const names = this.namesOf(request)
    return this.untilDone(() => this.trySend(request, names))
  }

  private async tryBegin(request: BeginRequest, names: readonly string[]): Promise<MessageTaken | TalkRefused> {
    const { store, clock, keys, releases } = this.options
    const { areaId, person, package: name, agent, text, before } = request
    const handed = await handedIn(this.options.files, request)
    const [begun, active] = await store.inArea(areaId, async (tx) => {
      const id = await findBegun(tx, person.id, names)
      const turn = id && (await getTurn(tx, id, { number: 1 }))
      return [id && { row: (await getConversation(tx, id))!, turn, connections: turn && request.connections ? ((await getRun(tx, turn.runId))?.connections ?? null) : null }, (await listChatAgents(tx, { package: name, agent }))[0]] as const
    }, 'conversations.look')
    // the same request again gets the first answer, whatever has become of the agent since then
    if (begun) return !begun.turn ? NO_SUCH_CONVERSATION : begun.row.package === name && begun.row.agent === agent && isSameChoice(request.connections ?? {}, begun.connections) ? this.sameAgain(begun.row.id, begun.turn, text, handed) : OTHER_MESSAGE
    if (!active || !isOpenTo(active, person)) return NO_SUCH_AGENT
    if (this.options.room?.hasRoom() === false) return RUNTIME_FULL
    if (active.releaseState !== 'installed') return RELEASE_REVOKED
    const wrong = handed.refusal ?? wrongText(text, handed.ids.length + (before?.length ?? 0))
    if (wrong) return wrong
    const brought = headersOfStart(this.options.passesOn?.(areaId) ?? [], request.headers)
    if ('wrong' in brought) return refused('header_wrong', brought.wrong.message)
    const passOn = isEmpty(brought.passOn) ? undefined : brought.passOn
    const answering = read(await releases.load(areaId, active.releaseDigest), agent, active.releaseId, active.releaseDigest)
    if (!answering) return RELEASE_UNUSABLE
    const choices = this.options.choices?.(areaId) ?? {}
    // in a chat program nobody can say it, so the area says it for all who write there, as for a start of the clock
    const ofChannel = request.channel === undefined ? undefined : `${name}.${agent}.${request.channel}`
    const chosen = choose(choices, answering.pkg, { part: 'agents', id: agent }, request.connections, { roles: person.roles, keys: request.throughKey === undefined ? [] : [request.throughKey] }, ofChannel)
    if ('wrong' in chosen) return refused('choice_wrong', ofChannel === undefined ? `This conversation has to say which connection it works with. ${saysWrong(chosen.wrong)}` : 'Nobody has said here with which connection this agent works when you write to it from here. An administrator of the area can do that.')
    const { connections } = chosen

    const at = clock.now()
    const [conversation, caseId, runId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const checked = await this.check(areaId, caseId, text, { release: answering.digest, files: saidFiles(handed), before, by: { person: person.id, agent }, passOn, isVisitor: request.isVisitor })
    // of a conversation that did not come into being, nothing stays
    const forget = async (...parts: Uint8Array[]): Promise<void> => {
      if (checked.hides) await store.inArea(areaId, (tx) => forgetHiddenValues(tx, caseId), 'conversations.forget')
      if (parts.some(isElsewhere)) await store.objects.deleteUnder(`${areaId}/runs/${runId}/`)
    }
    if ('refusal' in checked) {
      await forget()
      return checked.refusal
    }
    const { ownData, dangers, wanted } = this.options
    const letters = (): Letter[] => this.letterOf(checked.text, person.id, at, request)
    const [asks, hurts, days] = [ownData?.find(areaId, letters, { isOfColleague: !request.isVisitor, isTalk: true }) ?? [], dangers?.find(areaId, letters) ?? [], wanted?.find(areaId, letters) ?? []]
    const caseKey = newCaseKey()
    const place = { areaId, runId }
    const said = await this.texts.closeSaid(place, caseKey, saidOf(checked))
    const title = await this.texts.closeTitle(place, caseKey, titleOf(checked.text) || titleOf(checked.files.map((file) => file.name).join(', ')) || titleOf(checked.before[0]?.text ?? '') || signsOnly(checked.text))
    const workflow = chatWorkflowId(agent)
    const input = inputOfTurn({ conversation, turn: 1, first: runId, said: sha256(said), ...filesOf(handed) })
    const forPerson = request.seenBy === 'everyone' ? null : person.id
    const kept = await store.keep(areaId, `runs/${runId}`, input)
    await this.options.budgets?.ready(areaId)
    const written = await store.inArea(areaId, async (tx) => {
      const release = await releaseForNewRun(tx, name)
      if (release.kind === 'none' || release.release.id !== answering.releaseId || release.kind === 'revoked') throw new Again()
      await takeCase(tx, { package: name, workflow, key: conversation, caseId, runId, until: at, at })
      await setCaseKey(tx, caseId, wrapCaseKey(keys, { areaId, caseId }, caseKey))
      await this.addRunOf(tx, { runId, caseId, answering, workflow, person: person.id, forPerson, accessKey: request.throughKey, input: kept, passOn, connections, note: checked.note, at, isInLine: false })
      if (!(await giveFilesToRun(tx, placesOf(handed), { runId, caseId }))) throw new Again()
      if (!(await addConversation(tx, { id: conversation, personId: person.id, package: name, agent, caseId, firstRunId: runId, releaseId: answering.releaseId, title, beginKey: names[0]!, keepMs: keepMsOf(answering, request), at }))) throw new Again()
      await addTurn(tx, { conversationId: conversation, number: 1, runId, key: names[0]!, body: this.bodyOf(text, handed), said, at, isNewer: false, channel: request.channel, language: languageOf(text) })
      await request.alsoWrite?.(tx, { conversation, turn: 1, runId, sign: null })
      await ownData?.write(tx, { areaId, caseId, runId }, asks)
      await dangers?.write(tx, { areaId, caseId, runId }, hurts)
      await wanted?.write(tx, { areaId, caseId, runId }, days)
      const begins = await this.mayBegin(tx, { runId, answering, workflow, person: person.id, accessKey: request.throughKey, at }, false)
      await request.atLast?.(tx)
      return begins
    }, 'conversations.begin').catch(async (error: unknown) => {
      await forget(said, title)
      if (error instanceof OverBudget) return error
      throw error
    })
    if (written instanceof OverBudget) return this.overBudget(areaId, written.stop, person.id)
    if (!written) this.options.onWaits()
    else this.options.onReady(runStart({ areaId, runId, caseId, workflow, releaseDigest: answering.digest, startedBy: { kind: 'person', id: person.id }, forPerson, input, content: checked.note, createdAt: at, passOn, connections }))
    return { kind: 'taken', conversation, turn: 1, runId, isNew: true }
  }

  private async trySend(request: SendRequest, names: readonly string[]): Promise<MessageTaken | TalkRefused> {
    const { store, clock, keys } = this.options
    const { areaId, person, conversation, text } = request
    const handed = await handedIn(this.options.files, request)
    const found = await store.inArea(areaId, async (tx) => {
      const row = await getConversation(tx, conversation)
      if (!row || !isOf(row, person.id)) return null
      const isStopped = (await listOpenStops(tx)).some(({ covers, target }) => covers === 'release' && target === row.releaseId)
      return { row: { ...row, isStopped }, same: await getTurn(tx, conversation, { keys: names }), active: (await listChatAgents(tx, { package: row.package, agent: row.agent }))[0], caseKey: await readCaseKey(keys, tx, { areaId, caseId: row.caseId }), last: await getTurn(tx, conversation, { number: row.turns }), connections: (await getRun(tx, row.firstRunId))?.connections ?? null }
    }, 'conversations.look')
    if (!found) return NO_SUCH_CONVERSATION
    // each answer works with what the first one worked with
    const { row, same, active, caseKey, last, connections } = found
    if (same) return this.sameAgain(conversation, same, text, handed)
    if (row.state === 'ended') return ENDED
    if (!active || !isOpenTo(active, person)) return NO_MORE_TALKS
    if (this.options.room?.hasRoom() === false) return RUNTIME_FULL
    const wrong = handed.refusal ?? wrongText(text, handed.ids.length + (request.before?.length ?? 0))
    if (wrong) return wrong
    const brought = headersOfStart(this.options.passesOn?.(areaId) ?? [], request.headers)
    if ('wrong' in brought) return refused('header_wrong', brought.wrong.message)
    const passOn = isEmpty(brought.passOn) ? undefined : brought.passOn
    // its data is deleted, or nobody has the key any more
    if (caseKey === null) return UNREADABLE
    const at = clock.now()
    const answering = await this.answeringFor(areaId, row, active, at)
    if ('kind' in answering) return answering
    const most = answering.agent.chat.max_turns
    if (row.turns >= most) return tooMany(most)

    const { caseId } = row
    // others read this answer too, and what came from elsewhere may be for the person alone: it waits for a message that is
    if (request.seenBy !== 'everyone') await this.options.outside?.look(areaId, conversation)
    const heard = request.seenBy === 'everyone' ? NOTHING_HEARD : fitHeard(await this.heardIn(areaId, row, caseKey))
    const before = [...heard.before, ...(request.before ?? [])]
    const eyes = this.eyesOf(row, caseKey, areaId)
    const sheet = request.sheet && (await this.sheets.looks(areaId, row, request.sheet, (one) => eyes.read(one)))
    const checked = await this.check(areaId, caseId, text, { release: answering.digest, files: saidFiles(handed), before, sheet, by: { person: person.id, agent: row.agent }, passOn, isVisitor: request.isVisitor })
    if ('refusal' in checked) return checked.refusal
    const { ownData, dangers, wanted } = this.options
    const letters = (): Letter[] => this.letterOf(checked.text, person.id, at, request)
    const [asks, hurts, days] = [ownData?.find(areaId, letters, { isOfColleague: !request.isVisitor, isTalk: true }) ?? [], dangers?.find(areaId, letters) ?? [], wanted?.find(areaId, letters) ?? []]
    const looksAtWork = this.options.looksAtWork?.(areaId) ?? false
    const saidOfBefore = looksAtWork || request.isVisitor ? signOf(text, await this.answeredBefore(areaId, caseKey, last)) : null
    const sign = looksAtWork ? saidOfBefore : null
    const runId = Bun.randomUUIDv7()
    const said = await this.texts.closeSaid({ areaId, runId }, caseKey, saidOf(checked))
    const workflow = chatWorkflowId(row.agent)
    const forPerson = request.seenBy === 'everyone' ? null : person.id
    const isNewer = answering.releaseId !== row.releaseId
    await this.options.budgets?.ready(areaId)
    const written = await store.inArea(areaId, async (tx) => {
      const held = await holdConversation(tx, conversation)
      // it was deleted, ended or went on to another release a moment ago, or the same message was faster: the next try sees that
      if (!held || held.state !== 'open' || held.releaseId !== row.releaseId || (await getTurn(tx, conversation, { keys: names }))) throw new Again()
      if ((await holdRelease(tx, answering.releaseId))?.state !== 'installed') throw new Again()
      if (held.turns >= most) return null
      const turn = held.turns + 1
      const input = inputOfTurn({ conversation, turn, first: row.firstRunId, said: sha256(said), ...filesOf(handed) })
      const isInLine = await isAnswering(tx, conversation)
      await this.addRunOf(tx, { runId, caseId, answering, workflow, person: person.id, forPerson, accessKey: request.throughKey, input: await store.keep(areaId, `runs/${runId}`, input), passOn, connections, note: checked.note, at, isInLine })
      if (!(await giveFilesToRun(tx, placesOf(handed), { runId, caseId }))) throw new Again()
      await addTurn(tx, { conversationId: conversation, number: turn, runId, key: names[0]!, body: this.bodyOf(text, handed), said, at, isNewer, channel: request.channel, language: languageOf(text), sign }, isNewer ? { id: answering.releaseId, keepMs: keepMsOf(answering, request) } : undefined)
      if (!(await takeHeard(tx, conversation, heard.ids, turn))) throw new Again()
      await request.alsoWrite?.(tx, { conversation, turn, runId, sign: saidOfBefore })
      await ownData?.write(tx, { areaId, caseId, runId }, asks)
      await dangers?.write(tx, { areaId, caseId, runId }, hurts)
      await wanted?.write(tx, { areaId, caseId, runId }, days)
      const begins = await this.mayBegin(tx, { runId, answering, workflow, person: person.id, accessKey: request.throughKey, at }, isInLine)
      await request.atLast?.(tx)
      return { turn, input, begins }
    }, 'conversations.send').catch(async (error: unknown) => {
      if (isElsewhere(said)) await store.objects.deleteUnder(`${areaId}/runs/${runId}/`)
      if (error instanceof OverBudget) return error
      throw error
    })
    if (!written) return tooMany(most)
    if (written instanceof OverBudget) return this.overBudget(areaId, written.stop, person.id)
    const { turn, input, begins } = written
    if (!begins) this.options.onWaits()
    else this.options.onReady(runStart({ areaId, runId, caseId, workflow, releaseDigest: answering.digest, startedBy: { kind: 'person', id: person.id }, forPerson, input, content: checked.note, createdAt: at, passOn, connections }))
    return { kind: 'taken', conversation, turn, runId, isNew: true }
  }

  /** The last message and its answer. Null: there is no answer yet, or nobody can read them any more. */
  private async answeredBefore(areaId: string, key: Uint8Array, last: TurnRow | null): Promise<{ said: string; answer: string } | null> {
    if (!last?.answered) return null
    const place = { areaId, runId: last.runId }
    const [said, answer] = [await this.texts.openSaid(place, key, last.said), await this.texts.openAnswer(place, key, last.answered)]
    return said && answer && { said: said.text, answer: answer.text }
  }

  /** What came to it elsewhere, and no message has taken along. */
  private async heardIn(areaId: string, { id, firstRunId }: Pick<ConversationRow, 'id' | 'firstRunId'>, key: Uint8Array | null): Promise<Heard[]> {
    if (!this.options.outside) return []
    const rows = await this.options.store.inArea(areaId, (tx) => listHeard(tx, id), 'conversations.heard')
    return Promise.all(rows.map(async (row) => ({ id: row.id, said: await this.texts.openHeard({ areaId, runId: firstRunId }, key, row.body) })))
  }

  /** A visitor is one person, whatever they write. Somebody of the company can hand in what two customers have written. */
  private letterOf(text: string, person: string, at: Date, { isVisitor }: { isVisitor?: boolean }): Letter[] {
    return [{ text, at, by: 'page', sender: isVisitor ? person : null, name: null, contact: null }]
  }

  private async addRunOf(
    tx: AreaTx, { runId, caseId, answering: { releaseId, pkg, deadlineMs }, workflow, person, forPerson, accessKey, input, passOn, connections, note, at, isInLine }:
    { runId: string; caseId: string; answering: Answering; workflow: string; person: string; forPerson: string | null; accessKey?: string; input: Parameters<typeof addRun>[1]['input']; passOn?: PassedOn; connections: RunConnections | null; note: ContentNote | null; at: Date; isInLine: boolean },
  ): Promise<void> {
    await addRun(tx, { id: runId, caseId, releaseId, package: pkg.manifest.name, workflow, state: 'queued', startedBy: { kind: 'person', id: person }, isTest: this.options.isTest ?? false, input, passOn, connections, at, deadlineAt: new Date(at.getTime() + deadlineMs) })
    await addStart(tx, { runId, triggerId: null, forPerson, accessKey: accessKey ?? null, content: note as unknown as Json, at, waits: isInLine || (this.options.budgets?.stops(tx.area) ?? false) })
  }

  /** The last thing in the transaction, after everything else is written: the budgets of the area let it begin, or it waits. */
  private async mayBegin(tx: AreaTx, { runId, answering: { pkg, deadlineMs }, workflow, person, accessKey, at }: { runId: string; answering: Answering; workflow: string; person: string; accessKey?: string; at: Date }, isInLine: boolean): Promise<boolean> {
    const may = await this.options.budgets?.enter(tx, { runId, pkg, workflow, personId: person, accessKey: accessKey ?? null, at, until: new Date(at.getTime() + deadlineMs) }, { isInLine })
    if (may?.kind === 'refused') throw new OverBudget(may.stop)
    return may ? may.kind === 'begins' : !isInLine
  }

  /** Nothing of the message was written. */
  private async overBudget(areaId: string, stop: BudgetStop, personId: string): Promise<TalkRefused> {
    const budgets = this.options.budgets!
    await budgets.noteRefused(areaId, stop)
    const told = toldOf(stop, { timeZone: (await budgets.ready(areaId))!.timeZone, does: 'refused', isTheirs: isOwnOf(stop, { personId }) })
    return { ...refused('budget_over', told.message), stop: told }
  }

  /** The release that the conversation has, as long as it may, and after that the active one. That answers at once when somebody has stopped the other one or its agent, and has repaired it. */
  private async answeringFor(areaId: string, row: ConversationRow & { isStopped: boolean }, active: ReadyChatAgent, at: Date): Promise<Answering | TalkRefused> {
    const { releases, settingsOf } = this.options
    const isKept = row.releaseState === 'installed' && !row.movesOn && !row.isStopped && at.getTime() < row.releaseSince.getTime() + settingsOf(areaId).releaseDays * DAY_MS
    if (isKept || row.releaseId === active.releaseId) {
      const answering = row.releaseState === 'installed' ? read(await releases.load(areaId, row.releaseDigest), row.agent, row.releaseId, row.releaseDigest) : null
      if (answering) return answering
    }
    if (active.releaseState !== 'installed') return RELEASE_REVOKED
    return read(await releases.load(areaId, active.releaseDigest), row.agent, active.releaseId, active.releaseDigest) ?? RELEASE_UNUSABLE
  }

  /** `by`: it is a message, and not the name that somebody gives to a conversation. */
  private async check(areaId: string, caseId: string, said: string, { release, files, before, sheet, by, passOn = {}, isVisitor = false }: { release: string; files?: readonly SaidFile[]; before?: readonly SaidBefore[] | undefined; sheet?: OpenSheet | undefined; by?: { person: string; agent: string }; passOn?: PassedOn | undefined; isVisitor?: boolean | undefined }): Promise<CheckedMessage | HeldMessage> {
    const { store, clock, content, harm = harmDesk() } = this.options
    const checked = await checkMessage({ content, harm }, { areaId, caseId, release, text: said, ...(files && { files }), ...(before && { before }), ...(sheet && { sheet }), ...(by && { agent: by.agent }) })
    if ('refusal' in checked) {
      const { harms, note } = checked
      if (by && note) await store.inArea(areaId, (tx) => tellOfNotLetIn(tx, { agent: by.agent, package: null }, note, clock.now()), 'conversations.rules')
      if (by && harms.length > 0) await store.inArea(areaId, (tx) => tellOfRefused(tx, { from: { agent: by.agent }, by: by.person, harms, tells: harm.tells(areaId), at: clock.now() }), 'conversations.harm')
      return checked
    }
    if (isVisitor && checked.note?.verdict === 'ask') return { hides: checked.hides, harms: [], note: checked.note, refusal: NOT_LET_IN }
    const hidden = await hiddenHeader(content, { areaId, caseId, release }, passOn)
    return hidden ? { hides: true, harms: [], note: null, refusal: refused('header_wrong', hidden.message) } : checked
  }

  /** The names under which this message can stand in the database, that of the current key first. Without a name, it is another message each time. */
  private namesOf({ person, key }: TalkRequest): string[] {
    if (key !== undefined && (key === '' || key.length > 255)) throw new TypeError('The key of a message has between 1 and 255 characters')
    return this.nameDigests(sha256(key === undefined ? crypto.randomUUID() : `${person.id} ${key}`)).map(({ digest }) => digest)
  }

  /** Its plain digest would tell a short message to whoever tries all of them. */
  private bodyOf = (text: string, handed: Handed): string => this.same.write(digestOf(text, handed)!, true)

  private sameAgain(conversation: string, turn: TurnRow, text: string, handed: Handed): MessageTaken | TalkRefused {
    // of a conversation that is being deleted, nothing is left that could be compared
    if (turn.body === '') return NO_SUCH_CONVERSATION
    const digest = digestOf(text, handed)
    // when a file is not here any more, the name of the message counts alone
    if (digest !== null && !this.same.is(turn.body, digest)) return OTHER_MESSAGE
    return { kind: 'taken', conversation, turn: turn.number, runId: turn.runId, isNew: false }
  }

  private async untilDone(attempt: () => Promise<MessageTaken | TalkRefused>): Promise<MessageTaken | TalkRefused> {
    for (let tries = 1; ; tries++) {
      try {
        return await attempt()
      } catch (error) {
        if (!(error instanceof Again)) throw error
        if (tries === MOST_TRIES) return refused('busy', 'Something about this agent changes right now. Send the message again in a moment.')
      }
    }
  }

  /**
   * A message that waited at a stop is answered by the release of today, as a new run in the place of the one that waits (`../stops/moves.ts`). Nobody has answered it
   * yet, so whoever wrote it sees one message and one answer.
   *
   * - `as_it_began`: something was changed for it already, or no other release could answer. So the run that waits goes on.
   * - `later`: a budget does not let it begin now.
   *
   * A program that stops between the new run and the end of the old one: nobody waits for the old one any more, and the next call ends it.
   */
  async answerAnew(areaId: string, runId: string, reason: string): Promise<'anew' | 'as_it_began' | 'later'> {
    const { store, clock, keys, cancel } = this.options
    const end = () => cancel({ areaId, runId, parentRunId: null, reason: `${ANSWERED_ANEW} ${reason}`, goesOn: true })
    const found = await store.inArea(areaId, async (tx) => {
      const [run, start, turn] = [await getRun(tx, runId), await startOfRun(tx, runId), await getTurnOfRun(tx, runId)]
      if (!run || !start || !turn) return null
      const row = (await getConversation(tx, turn.conversationId))!
      const active = (await listChatAgents(tx, { package: row.package, agent: row.agent }))[0]
      return { run, start, turn, row, active, caseKey: await readCaseKey(keys, tx, { areaId, caseId: row.caseId }), hasChanged: await hasChangedSomething(tx, runId) }
    }, 'conversations.anew_look')
    if (!found) {
      await end()
      return 'anew'
    }
    const { run, start, turn, row, active, caseKey, hasChanged } = found
    if (hasChanged || turn.answered || turn.stoppedAt || row.state === 'deleting' || active?.releaseState !== 'installed' || active.releaseId === run.releaseId) return 'as_it_began'
    const said = await this.texts.openSaid({ areaId, runId }, caseKey, turn.said)
    const answering = read(await this.options.releases.load(areaId, active.releaseDigest), row.agent, active.releaseId, active.releaseDigest)
    if (!said || !caseKey || !answering) return 'as_it_began'

    const at = clock.now()
    const next = Bun.randomUUIDv7()
    const closed = await this.texts.closeSaid({ areaId, runId: next }, caseKey, said)
    const input = inputOfTurn({ ...((await store.load(areaId, run.input)) as unknown as ChatTurn), said: sha256(closed) })
    const { workflow, caseId, connections } = run
    const [passOn, forPerson, accessKey, note] = [run.passOn ?? undefined, start.forPerson, start.accessKey ?? undefined, start.content as unknown as ContentNote | null]
    await this.options.budgets?.ready(areaId)
    const begins = await store.inArea(areaId, async (tx) => {
      // the conversation before its turn, as everywhere
      if (!(await holdConversation(tx, row.id)) || (await holdRelease(tx, answering.releaseId))?.state !== 'installed') return null
      await this.addRunOf(tx, { runId: next, caseId, answering, workflow, person: row.personId, forPerson, accessKey, input: await store.keep(areaId, `runs/${next}`, input), passOn, connections, note, at, isInLine: false })
      if (!(await giveTurnTo(tx, { from: runId, to: next, said: closed, release: { id: answering.releaseId, keepMs: answering.keepMs }, at }))) throw new Again()
      await givePersonAsksTo(tx, { from: runId, to: next })
      await giveDangerReportsTo(tx, { from: runId, to: next })
      return this.mayBegin(tx, { runId: next, answering, workflow, person: row.personId, accessKey, at }, false)
    }, 'conversations.anew').catch((error: unknown) => {
      if (error instanceof OverBudget || error instanceof Again) return null
      throw error
    })
    if (begins === null) {
      if (isElsewhere(closed)) await store.objects.deleteUnder(`${areaId}/runs/${next}/`)
      return 'later'
    }
    await end()
    if (begins) this.options.onReady(runStart({ areaId, runId: next, caseId, workflow, releaseDigest: answering.digest, startedBy: { kind: 'person', id: row.personId }, forPerson, input, content: note, createdAt: at, passOn, connections }))
    else this.options.onWaits()
    return 'anew'
  }

  /** Lets the last message be answered once more, when its answer has failed. Twice is once. */
  async again(areaId: string, person: Talker, conversation: string): Promise<MessageTaken | TalkRefused> {
    const look = () => this.options.store.inArea(areaId, async (tx) => {
      const row = await getConversation(tx, conversation)
      if (!row || !isOf(row, person.id)) return null
      return { row, last: await getTurn(tx, conversation, { number: row.turns }), active: (await listChatAgents(tx, { package: row.package, agent: row.agent }))[0] }
    }, 'conversations.look')
    const found = await look()
    if (!found) return NO_SUCH_CONVERSATION
    const { row, last, active } = found
    if (row.state === 'ended') return ENDED
    if (!active || !isOpenTo(active, person)) return NO_MORE_TALKS
    // its record is deleted already, because its time was over
    if (!last) return NOT_FAILED
    const taken = (isNew: boolean): MessageTaken => ({ kind: 'taken', conversation, turn: last.number, runId: last.runId, isNew })
    if (last.endedAt === null) return last.answered === null ? taken(false) : NOT_FAILED
    if (stateOf(last) !== 'failed') return NOT_FAILED
    const going = await this.options.goOn(areaId, last.runId, { person: person.id, reason: 'The person who asked wants the answer to be tried again.' })
    if (going === 'goes_on' || going === 'goes_on_already') return taken(going === 'goes_on')
    return going === 'result_unknown' ? refused('result_unknown', problemOfAnswer('action_unknown').message) : NOT_AGAIN
  }

  /**
   * Stops the answers that are on their way, or with `turn` that one alone, also when it waits for a person. No word comes any more from now on, and
   * the next message can be sent at once. What the agent has begun to do in another system comes to its end there. Gives the turns whose answers
   * were stopped by this: none, when they had ended. Null: there is no such conversation.
   */
  async stop(areaId: string, personId: string, id: string, turn?: number): Promise<number[] | null> {
    const { store, clock, cancel, onWaits } = this.options
    const stopped = await store.inArea(areaId, async (tx) => {
      const held = await holdConversation(tx, id)
      return held && isOf(held, personId) ? stopTurns(tx, id, { ...(turn !== undefined && { turn }), at: clock.now() }) : null
    }, 'conversations.stop')
    if (!stopped) return null
    // whoever writes an answer ends it, and says what it has cost. The others are ended here, and when that fails now, by `endStopped`: for the
    // person they are stopped already
    for (const { runId, isWritten } of stopped) if (!isWritten) await cancel({ areaId, runId, parentRunId: null, reason: STOPPED }).catch(() => false)
    if (stopped.length > 0) onWaits()
    return stopped.map((one) => one.turn)
  }

  /** Ends the runs of stopped answers that nobody has ended: the program that wrote them was killed, or the agent was not writing but did something else. */
  async endStopped(areaId: string): Promise<number> {
    const { store, clock, cancel } = this.options
    const runIds = await store.inArea(areaId, (tx) => listTurnsToCancel(tx, new Date(clock.now().getTime() - STOP_WITHIN_MS)), 'conversations.stopped')
    for (const runId of runIds) await cancel({ areaId, runId, parentRunId: null, reason: STOPPED })
    return runIds.length
  }

  /** Deletes the events of answers that have ended some minutes ago. What a person has read of an answer that did not come to its end stays in its turn. */
  async foldEvents(areaId: string): Promise<number> {
    const { store, clock, keys } = this.options
    const found = await store.inArea(areaId, (tx) => listTurnsToFold(tx, new Date(clock.now().getTime() - EVENTS_FOR_MS)), 'conversations.old_events')
    for (const { conversationId, turn, runId, caseId } of found) {
      const place = { areaId, runId }
      const { row, events, key } = await store.inArea(areaId, async (tx) => ({ row: await getTurn(tx, conversationId, { number: turn }), events: await listTalkEvents(tx, conversationId, { turn, limit: null }), key: await readCaseKey(keys, tx, { areaId, caseId }) }), 'conversations.shown')
      if (!row) continue
      const shown = row.answered === null && key ? await shownOf(this.texts, place, key, row.shown, events) : null
      const closed = shown && (shown.text !== '' || shown.steps) ? await this.texts.closeShown(place, key!, shown) : null
      await store.inArea(areaId, async (tx) => {
        const held = await holdTurnOfRun(tx, runId)
        // the person let it be tried again a moment ago
        if (held?.isOver) await foldTurn(tx, held, closed)
      }, 'conversations.fold')
    }
    return found.length
  }

  // --- Reading ----------------------------------------------------------------------------------------------------------------------------

  /** Those of this person, the one with the newest message first. */
  async mine(areaId: string, personId: string, filter: Omit<ConversationFilter, 'personId' | 'id'> = {}): Promise<ConversationView[]> {
    return this.viewsOf(areaId, await this.options.store.inArea(areaId, (tx) => listConversations(tx, { ...filter, personId }), 'conversations.mine'), true)
  }

  /**
   * Those of the person in which all these words stand, in the title or in what was said, the one with the newest message first. `next`: where
   * a next question goes on. Null: there are no older ones.
   */
  async find(areaId: string, personId: string, search: string, { limit = PAGE, before, ...filter }: Pick<ConversationFilter, 'package' | 'agent' | 'before' | 'limit'> = {}, forMs = FIND_FOR_MS): Promise<{ found: Array<ConversationView & { excerpt: string | null }>; next: { lastAt: Date; id: string } | null }> {
    const { store, keys } = this.options
    const words = wordsOfSearch(search)
    const began = performance.now()
    const excerpts = new Map<string, string | null>()
    let next = before
    for (let isMore = true; isMore && excerpts.size < limit; ) {
      if (next !== before && performance.now() - began >= forMs) break
      const from = next
      const { rows, caseKeys } = await store.inArea(areaId, async (tx) => {
        const talks = await listTalkWords(tx, { ...filter, personId, before: from, limit: FIND_AT_ONCE })
        return { rows: talks, caseKeys: await listCaseKeys(tx, talks.map(({ caseId }) => caseId)) }
      }, 'conversations.find')
      isMore = rows.length === FIND_AT_ONCE
      for (const row of rows) {
        const wrapped = caseKeys.get(row.caseId)
        const key = wrapped ? unwrapUnlessLost(keys, { areaId, caseId: row.caseId }, wrapped) : null
        const excerpt = await this.excerptOf(areaId, row, key, words)
        next = { lastAt: row.lastAt, id: row.id }
        if (excerpt !== undefined) excerpts.set(row.id, excerpt)
        if (excerpts.size === limit) break
      }
      // nothing stands behind the last one of all
      if (!isMore && next?.id === rows.at(-1)?.id) next = undefined
    }
    const views = excerpts.size === 0 ? [] : await this.mine(areaId, personId, { ids: [...excerpts.keys()], limit: excerpts.size })
    return { found: views.map((view) => ({ ...view, excerpt: excerpts.get(view.id) ?? null })), next: next ?? null }
  }

  /** As `foundIn`. The person looks for the words as they read them, so what they see in the place of a sign counts. */
  private async excerptOf(areaId: string, row: TalkWords, key: Uint8Array | null, words: readonly string[]): Promise<string | null | undefined> {
    const title = await this.texts.openTitle({ areaId, runId: row.firstRunId }, key, row.title)
    const shown = title && (await this.revealed(areaId, row.caseId, title))
    if (foundIn(words, shown, []) === null) return null
    const eyes = this.eyesOf(row, key, areaId)
    const texts: string[] = []
    for (const { runId, said, answered } of row.turns) {
      const place = { areaId, runId }
      const answer = answered && (await this.texts.openAnswer(place, key, answered))
      if (answer) texts.push(await eyes.read(answer.text))
      const mine = await this.texts.openSaid(place, key, said)
      if (mine) texts.push(await this.revealed(areaId, row.caseId, mine.text), ...(await Promise.all((mine.files ?? []).map(({ name }) => this.revealed(areaId, row.caseId, name)))))
    }
    return foundIn(words, shown, texts)
  }

  async get(areaId: string, personId: string, id: string): Promise<ConversationView | null> {
    const { rows, connections } = await this.options.store.inArea(areaId, async (tx) => {
      const rows = await listConversations(tx, { personId, id })
      return { rows, connections: rows[0] ? ((await getRun(tx, rows[0].firstRunId))?.connections ?? null) : null }
    }, 'conversations.get')
    const [view] = await this.viewsOf(areaId, rows, true)
    return view ? { ...view, connections, outside: (await this.options.outside?.whereIs(areaId, id)) ?? null } : null
  }

  /** Those of everybody, for who looks after the area: that there is one, what it costs and in which state it is, and nothing of what was said. */
  async all(areaId: string, filter: ConversationFilter = {}): Promise<ConversationView[]> {
    return this.viewsOf(areaId, await this.options.store.inArea(areaId, (tx) => listConversations(tx, filter), 'conversations.all'), false)
  }

  /** Of these conversations: whose they are, and with which agent. The title can quote what was said, so only those of this person have one. */
  async named(areaId: string, personId: string | null, ids: readonly string[]): Promise<ConversationView[]> {
    if (ids.length === 0) return []
    const rows = await this.options.store.inArea(areaId, (tx) => listConversations(tx, { ids, limit: ids.length }), 'conversations.named')
    const [own, others] = [rows.filter((row) => row.personId === personId), rows.filter((row) => row.personId !== personId)]
    return (await Promise.all([this.viewsOf(areaId, own, true), this.viewsOf(areaId, others, false)])).flat()
  }

  /** What was said in a conversation of this person, with the true values in the place of their signs. Null: there is no such one. */
  async messages(areaId: string, personId: string, id: string, page: MessagesPage = {}): Promise<MessagesView | null> {
    const row = await this.options.store.inArea(areaId, (tx) => getConversation(tx, id), 'conversations.get')
    if (!row || !isOf(row, personId)) return null
    // whoever has its end before them sees what was said elsewhere since then
    const isToEnd = 'after' in page ? page.after + (page.limit ?? PAGE) >= row.turns : page.before === undefined
    if (isToEnd) await this.options.outside?.look(areaId, id, LOOKED_AT_MS)
    return this.read(areaId, row, page, true)
  }

  /**
   * What was said, for somebody else, where the settings of the area allow it. The caller has asked whether they do. The look stands in the
   * record of the area before anybody reads a word. What the area hides stays hidden.
   */
  async messagesFor(areaId: string, reader: TextReader, id: string, page: MessagesPage = {}): Promise<MessagesView | null> {
    const row = await this.lookedAt(areaId, reader, id, 'after' in page ? { after: page.after } : page.before === undefined ? {} : { before: page.before })
    return row && this.read(areaId, row, page, false)
  }

  /** Writes down who reads the words of whose conversation. */
  private lookedAt(areaId: string, reader: TextReader, id: string, what: JsonObject): Promise<ConversationRow | null> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const found = await getConversation(tx, id)
      if (!found || found.state === 'deleting') return null
      await addAreaEvent(tx, clock, { type: 'conversation.read', v: 1, actor: reader, details: { conversation: id, person: found.personId, package: found.package, agent: found.agent, ...what } })
      return found
    }, 'conversations.read')
  }

  // --- The summary of the older messages --------------------------------------------------------------------------------------------------

  /** What the agent hears in the place of the older messages of this person's conversation. `number`: one from before. Null: there is none. */
  async summary(areaId: string, personId: string, id: string, number?: number): Promise<WholeSummaryView | null> {
    const { row, key } = await this.options.store.inArea(areaId, async (tx) => {
      const found = await getConversation(tx, id)
      return { row: found && isOf(found, personId) ? found : null, key: found && (await readCaseKey(this.options.keys, tx, { areaId, caseId: found.caseId })) }
    }, 'conversations.get')
    if (!row) return null
    const eyes = this.eyesOf(row, key, areaId)
    return this.summaries.read(areaId, row, number, (text) => eyes.read(text))
  }

  /** The same for somebody else, by the rules of `messagesFor`. */
  async summaryFor(areaId: string, reader: TextReader, id: string, number?: number): Promise<WholeSummaryView | null> {
    const row = await this.lookedAt(areaId, reader, id, { summary: number ?? 'newest' })
    return row && this.summaries.read(areaId, row, number, async (text) => text)
  }

  /**
   * The person writes the summary with this number anew, and the next answer goes on from theirs. What was there before stays, and the record of
   * the area names both. The same again gives the same.
   */
  async correctSummary(areaId: string, personId: string, id: string, { text, instead }: { text: string; instead: number }): Promise<SummaryView | TalkRefused> {
    const row = await this.options.store.inArea(areaId, (tx) => getConversation(tx, id), 'conversations.look')
    if (!row || !isOf(row, personId)) return NO_SUCH_CONVERSATION
    if (row.state === 'ended') return ENDED
    if (text.length > MOST_CHARACTERS) return TOO_LONG
    const checked = await this.check(areaId, row.caseId, text, { release: row.releaseDigest })
    return 'refusal' in checked ? checked.refusal : this.summaries.correct(areaId, row, checked.text, instead)
  }

  // --- What stands beside it --------------------------------------------------------------------------------------------------------------

  /** The newest version of everything that stands beside the conversation of this person. Null: there is no such conversation. */
  async sheetsOf(areaId: string, personId: string, id: string): Promise<SheetInTalk[] | null> {
    const own = await this.own(areaId, personId, id)
    return own && this.sheets.list(areaId, own.row, own.shown)
  }

  /** One version with all that stands in it, or the newest one. Null: there is no such one. */
  async sheet(areaId: string, personId: string, id: string, sheet: number, version?: number): Promise<WholeSheetView | null> {
    const own = await this.own(areaId, personId, id)
    return own && this.sheets.read(areaId, own.row, sheet, version, own.shown)
  }

  /** The same for somebody else, by the rules of `messagesFor`. */
  async sheetsFor(areaId: string, reader: TextReader, id: string): Promise<SheetInTalk[] | null> {
    const row = await this.lookedAt(areaId, reader, id, { sheets: 'all' })
    return row && this.sheets.list(areaId, row, async (text) => text)
  }
  async sheetFor(areaId: string, reader: TextReader, id: string, sheet: number, version?: number): Promise<WholeSheetView | null> {
    const row = await this.lookedAt(areaId, reader, id, { sheet, version: version ?? 'newest' })
    return row && this.sheets.read(areaId, row, sheet, version, async (text) => text)
  }

  /** The person changes a sheet by hand, which makes its next version. The one before stays, and the record of the area names both. */
  async changeSheet(areaId: string, personId: string, id: string, sheet: number, change: SheetChange): Promise<SheetSaved | TalkRefused> {
    const own = await this.own(areaId, personId, id)
    if (!own) return NO_SUCH_CONVERSATION
    const { row } = own
    if (row.state === 'ended') return ENDED
    const { content, harm = harmDesk() } = this.options
    return this.sheets.change(areaId, row, sheet, change, async (value) => {
      const { value: read, ...note } = await content.check({ areaId, caseId: row.caseId, release: row.releaseDigest, place: 'input', value, about: { agent: row.agent } })
      return heldBy(harm, areaId, note, JSON.stringify(value)) ?? { value: read }
    })
  }

  private async allSheets(areaId: string, personId: string, id: string): Promise<WholeConversation['sheets']> {
    const own = await this.own(areaId, personId, id)
    const all: WholeConversation['sheets'] = []
    for (const { sheet } of (own && (await this.sheets.list(areaId, own.row, own.shown))) ?? []) {
      for (const { version } of (await this.sheets.read(areaId, own!.row, sheet, undefined, own!.shown))?.versions ?? []) {
        const one = await this.sheets.read(areaId, own!.row, sheet, version, own!.shown)
        if (one) { const { versions: _, ...whole } = one; all.push(whole) }
      }
    }
    return all
  }

  /** The conversation of this person, and what they read in the place of a sign. */
  private async own(areaId: string, personId: string, id: string): Promise<{ row: ConversationRow; shown: Shown } | null> {
    const { row, key } = await this.options.store.inArea(areaId, async (tx) => {
      const found = await getConversation(tx, id)
      return { row: found && isOf(found, personId) ? found : null, key: found && (await readCaseKey(this.options.keys, tx, { areaId, caseId: found.caseId })) }
    }, 'conversations.get')
    if (!row) return null
    const eyes = this.eyesOf(row, key, areaId)
    return { row, shown: (text) => eyes.read(text) }
  }

  /** The answer to one message, for a chat program that brings it to whoever may read it. Null: there is no such message any more. */
  async answerTo(areaId: string, id: string, turn: number): Promise<AnswerForOthers | null> {
    if (!Number.isSafeInteger(turn) || turn < 1) return null
    const found = await this.options.store.inArea(areaId, async (tx) => {
      const asked = await getTurn(tx, id, { number: turn })
      return { row: await getConversation(tx, id), turn: asked, lacksPerson: asked !== null && !asked.isInTheirName && (await lacksPerson(tx, asked.runId)) }
    }, 'conversations.get')
    if (!found.row || found.row.state === 'deleting' || !found.turn) return null
    // what others read too holds the signs of what the area hides
    const message = (await this.read(areaId, found.row, { after: turn - 1, limit: 1 }, found.turn.isInTheirName)).messages.find((one) => one.role === 'agent')
    if (message?.role !== 'agent') return null
    const agent = (await this.options.releases.load(areaId, found.row.releaseDigest))?.agents[found.row.agent]
    return { message, agent: agent?.title ?? found.row.agent, caseId: found.row.caseId, isForAll: !found.turn.isInTheirName, lacksPerson: found.lacksPerson }
  }

  /** What an answer of this person's conversation has read or done under this number. The caller asks what they may see of it. Null: there is none. */
  async tool(areaId: string, personId: string, id: string, tool: string): Promise<UsedInTalk | null> {
    const { store, keys } = this.options
    const { row, used, key } = await store.inArea(areaId, async (tx) => {
      const found = await getConversation(tx, id)
      const own = found && isOf(found, personId) ? found : null
      return { row: own, used: own && (await findTurnTool(tx, id, tool)), key: own && (await readCaseKey(keys, tx, { areaId, caseId: own.caseId })) }
    }, 'conversations.tool')
    if (!row || !used) return null
    const eyes = this.eyesOf(row, key, areaId)
    return { ...used, read: (text) => eyes.read(text) }
  }

  /** All of it, for a file that the person takes along. */
  async whole(areaId: string, personId: string, id: string): Promise<WholeConversation | null> {
    const conversation = await this.get(areaId, personId, id)
    if (!conversation) return null
    const messages: MessageView[] = []
    let [deleted, heard]: [number | undefined, MessagesView['heard']] = [undefined, []]
    for (let after = 0; ; ) {
      const page = await this.messages(areaId, personId, id, { after, limit: PAGE })
      if (!page) return null
      messages.push(...page.messages)
      deleted ??= page.deleted
      heard = page.heard
      if (!page.hasLater) return { conversation, deleted, messages, heard, summary: await this.summary(areaId, personId, id), sheets: await this.allSheets(areaId, personId, id) }
      after = messages.at(-1)!.turn
    }
  }

  private async viewsOf(areaId: string, rows: readonly ListedConversation[], isOwn: boolean): Promise<ConversationView[]> {
    const { store, keys, releases } = this.options
    const caseKeys = isOwn && rows.length > 0 ? await store.inArea(areaId, (tx) => listCaseKeys(tx, rows.map(({ caseId }) => caseId)), 'conversations.keys') : new Map<string, Uint8Array>()
    return Promise.all(rows.map(async (row) => {
      const agent = (await releases.load(areaId, row.releaseDigest))?.agents[row.agent]
      const wrapped = caseKeys.get(row.caseId)
      const title = wrapped ? await this.texts.openTitle({ areaId, runId: row.firstRunId }, unwrapUnlessLost(keys, { areaId, caseId: row.caseId }, wrapped), row.title) : null
      return {
        id: row.id, personId: row.personId, package: row.package, agent: row.agent, agentTitle: agent?.title ?? row.agent, title: title && (await this.revealed(areaId, row.caseId, title)), titleBy: row.titleBy,
        state: row.state === 'ended' ? 'ended' : row.waitsForPerson ? 'waits' : 'open', isAtWork: row.isAtWork, turns: row.turns, mostTurns: agent?.chat?.max_turns ?? null,
        release: { version: row.releaseVersion, digest: row.releaseDigest, since: row.releaseSince }, costUsd: row.costUsd, tokens: row.tokens, createdAt: row.createdAt, lastAt: row.lastAt, endedAt: row.endedAt, until: untilOf(row, this.options.settingsOf(areaId).recordDays),
      } satisfies ConversationView
    }))
  }

  private async read(areaId: string, row: ConversationRow, page: MessagesPage, isOwn: boolean): Promise<MessagesView> {
    const { store, keys, releases } = this.options
    const { caseId } = row
    const { key, turns, tools, made, asked, events, came, summary, there, waits } = await store.inArea(areaId, async (tx) => {
      // first how far the events are: what comes while this reads, the window hears once more
      const [standing] = await standingsOfTalks(tx, [row.id])
      const found = await listTurns(tx, row.id, page)
      const runIds = found.map(({ runId }) => runId)
      const pieces: TalkEventRow[] = []
      for (const { number, answered } of found) if (answered === null) pieces.push(...(await listTalkEvents(tx, row.id, { turn: number, upTo: standing?.events ?? 0, limit: null })))
      return { key: await readCaseKey(keys, tx, { areaId, caseId }), turns: found, tools: await listTurnTools(tx, runIds), made: await listMadeFiles(tx, found.flatMap(({ runId, answered }) => (answered === null ? [] : [runId]))), asked: await askedOfTurns(tx, runIds, isOwn ? row.personId : null), events: standing?.events ?? 0, came: pieces, summary: await this.summaries.newest(tx, row.id), there: await countTurns(tx, row.id), waits: await listWaitsFor(tx, found.flatMap(({ runId, answered, endedAt }) => (answered === null && endedAt === null ? [runId] : []))) }
    }, 'conversations.messages')
    const eyes = this.eyesOf(row, key, areaId)
    const timeZone = turns.some((turn) => turn.waitsForBudget) ? (await this.options.budgets?.ready(areaId))?.timeZone : undefined
    const messages: MessageView[] = []
    for (const turn of turns) {
      const place = { areaId, runId: turn.runId }
      const [said, answer, pkg] = [await this.texts.openSaid(place, key, turn.said), turn.answered ? await this.texts.openAnswer(place, key, turn.answered) : await shownOf(this.texts, place, key, turn.shown, came.filter((event) => event.turn === turn.number)), await releases.load(areaId, turn.releaseDigest)]
      const shown = async (text: string): Promise<string> => (isOwn ? this.revealed(areaId, caseId, text) : text)
      const textOf = async (text: string): Promise<MessagePart> => ({ kind: 'text', text: await shown(text) })
      const partsOf = async ({ text, files = [], before = [] }: SaidText): Promise<MessagePart[]> => [
        ...(await Promise.all((['elsewhere', 'thread'] as const).map(async (from) => ({ kind: 'before' as const, from, messages: await Promise.all(before.filter(({ id }) => (id !== undefined) === (from === 'elsewhere')).map(async ({ by, at, text }) => ({ by: await shown(by), at, text: await shown(text) }))) })))).filter((part) => part.messages.length > 0),
        ...(text === '' && files.length + before.length > 0 ? [] : [await textOf(text)]), ...(await Promise.all(files.map(async (file): Promise<MessagePart> => ({ kind: 'file', ...file, name: await shown(file.name), isDrawn: false })))),
      ]
      messages.push({ number: turn.number * 2 - 1, turn: turn.number, role: 'person', at: turn.saidAt, isReadable: said !== null, parts: said ? await partsOf(said) : [] })
      const state = stateOf(turn)
      const written = answer && (turn.answered || answer.text !== '') ? { text: isOwn ? await eyes.read(answer.text) : answer.text, sources: answer.sources, held: answer.held } : null
      const steps = answer?.steps ?? NO_STEPS
      // what the person reads can be shorter or longer than what is kept: a sign stands for a name
      const placeOf = async (from: number): Promise<number> => (isOwn && from > 0 ? (await eyes.read(answer!.text.slice(0, from))).length : from)
      const placeOfAsked = (id: string): Promise<number> => placeOf(steps.asked?.find((one) => one.id === id)?.from ?? 0)
      const did = [
        ...(await this.sheets.titled(areaId, row, toolParts(steps, tools.filter(({ runId }) => runId === turn.runId), {
          titleOf: ({ kind, id }) => (kind === 'read' ? pkg?.reads[id] : kind === 'action' ? pkg?.actions[id] : undefined)?.title ?? (kind === 'code' ? CALCULATED : id),
          asksTables: (read) => 'question' in (pkg?.reads[read]?.call ?? {}),
        }, turn.endedAt !== null || state === 'stopped' || state === 'answered'), shown))
          .map((part) => ({ kind: 'tool' as const, ...part })),
        ...(await Promise.all(asked.approvals.filter(({ runId }) => runId === turn.runId).map(async (one) => ({ kind: 'approval' as const, ...approvalPart(one, asked, pkg), from: await placeOfAsked(one.id) })))),
        ...(await Promise.all(asked.questions.filter(({ runId }) => runId === turn.runId).map(async (one) => ({ kind: 'question' as const, ...questionPart(one, asked), from: await placeOfAsked(one.id) })))),
      ].sort((a, b) => a.at.getTime() - b.at.getTime())
      const reads = state === 'works' ? waits.find(({ runId, pages }) => runId === turn.runId && pages !== null) : undefined
      messages.push({
        number: turn.number * 2, turn: turn.number, role: 'agent', at: turn.answeredAt ?? turn.endedAt ?? turn.saidAt, isReadable: turn.answered === null || answer !== null, state,
        problem: state === 'failed' ? problemOfAnswer(turn.errorCode) : null, canTryAgain: isOwn && mayTryAgain(turn, row),
        waitsFor: turn.waitsForBudget && timeZone !== undefined ? toldOf(turn.waitsForBudget as unknown as BudgetStop, { timeZone, does: 'waits', isTheirs: isOwn && isOwnOf(turn.waitsForBudget as unknown as BudgetStop, { personId: row.personId }) }) : null,
        reads: reads?.pages ? { name: await shown(reads.name ?? ''), pages: reads.pages } : null,
        release: { version: turn.releaseVersion, digest: turn.releaseDigest }, isNewer: turn.isNewer, tokens: turn.tokens, costUsd: turn.costUsd, runId: turn.runId,
        later: await Promise.all(steps.later.map(async ({ from, after }) => ({ from: await placeOf(from), after }))),
        parts: [
          ...did,
          ...(written ? [{ kind: 'text' as const, text: written.text }, ...(await Promise.all(written.sources.map(async (source): Promise<MessagePart> => ({ kind: 'source', ...source, title: isOwn ? await eyes.read(source.title) : source.title })))), ...(written.held ? [{ kind: 'held' as const, ...(await heldPart(written.held, shown, placeOf)) }] : [])] : []),
          ...(await Promise.all(made.filter(({ runId }) => runId === turn.runId).map(async ({ id, name, type, size, drawn }): Promise<MessagePart> => ({ kind: 'file', id, name: await shown(name), type, size, isDrawn: drawn !== null })))),
        ],
      })
    }
    const [first, last] = [turns[0]?.number, turns.at(-1)?.number]
    const hasLater = last !== undefined && last < row.turns
    const heard = isOwn && !hasLater ? await Promise.all((await this.heardIn(areaId, row, key)).flatMap(({ said }) => (said ? [said] : [])).map(async ({ by, at, text }) => ({ by, at, text: await eyes.read(text) }))) : []
    return { messages, summary, heard, deleted: there.first === null ? row.turns : there.first - 1, hasEarlier: first !== undefined && first > there.first!, hasLater, events }
  }

  private eyesOf({ id, caseId }: Pick<ConversationRow, 'id' | 'caseId'>, key: Uint8Array | null, areaId: string): Eyes {
    const { store, content, settingsOf } = this.options
    return new Eyes({
      content, place: { areaId, caseId }, shownToPeople: () => settingsOf(areaId).shownToPeople,
      said: async () => [...(await wordsOf(this.texts, areaId, key, await store.inArea(areaId, (tx) => listSaid(tx, id), 'conversations.said'))), ...(await this.sheets.ownSigns(areaId, { id, caseId }))],
    })
  }

  private async revealed(areaId: string, caseId: string, text: string): Promise<string> {
    return signsIn(text).length === 0 ? text : (await this.options.content.reveal({ areaId, caseId, value: text })).value
  }

  // --- Its name and its end ---------------------------------------------------------------------------------------------------------------

  /** Gives it a title of the person. False: there is no such conversation, or its data is deleted. */
  async rename(areaId: string, personId: string, id: string, title: string): Promise<boolean | TalkRefused> {
    const { store, keys } = this.options
    const words = title.replace(/\s+/g, ' ').trim()
    if (words === '') return refused('empty', 'A title has at least one character that is no space.')
    if ([...words].length > LONGEST_TITLE) return refused('too_long', `A title has at most ${LONGEST_TITLE} characters.`)
    const found = await store.inArea(areaId, async (tx) => {
      const row = await getConversation(tx, id)
      return row && isOf(row, personId) ? { row, key: await readCaseKey(keys, tx, { areaId, caseId: row.caseId }) } : null
    }, 'conversations.look')
    if (!found?.key) return false
    const { row, key } = found
    const checked = await this.check(areaId, row.caseId, words, { release: row.releaseDigest })
    if ('refusal' in checked) return checked.refusal
    const closed = await this.texts.closeTitle({ areaId, runId: row.firstRunId }, key, checked.text)
    return store.inArea(areaId, async (tx) => {
      const held = await holdConversation(tx, id)
      if (!held || held.state === 'deleting') return false
      await renameConversation(tx, id, closed)
      return true
    }, 'conversations.rename')
  }

  /** From now on it takes no message. What is being answered comes to its end, and it can still be read. Twice is once. False: there is no such one. */
  async end(areaId: string, personId: string, id: string): Promise<boolean> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const held = await holdConversation(tx, id)
      if (!held || !isOf(held, personId)) return false
      await endConversation(tx, id, clock.now())
      return true
    }, 'conversations.end')
  }

  /** After a restore: this one was deleted since the copy was made. */
  async removeAgain(areaId: string, id: string, reason: string): Promise<'done' | 'not_there' | 'held'> {
    let mustStay = false
    const row = await this.empty(areaId, id, { kind: 'system' }, reason, async (held, tx) => !(mustStay = await isCaseHeld(tx, held.caseId)))
    if (mustStay) return 'held'
    if (!row) return 'not_there'
    await orLater(() => this.finish(areaId, row, reason))
    return 'done'
  }

  /**
   * Deletes what was said, at once and for everybody, and ends what is still open. What has happened stays in the record: that there was a
   * conversation, what it changed, and that it was deleted. False: there is no such one. One that has to stay for a legal case stays.
   */
  async remove(areaId: string, personId: string, id: string): Promise<boolean | TalkRefused> {
    const reason = 'The person has deleted the conversation.'
    let mustStay = false
    const row = await this.empty(areaId, id, { kind: 'person', id: personId }, reason, async (held, tx) => isOf(held, personId) && !(mustStay = await isCaseHeld(tx, held.caseId)))
    if (mustStay) return HELD
    if (!row) return false
    // nobody sees it any more from here on. What is left of it goes with the next `deleteOld`, when the database is away now
    await orLater(() => this.finish(areaId, row, reason))
    return true
  }

  /** Deletes the messages whose time is over, by the days of the area, and what a summary says of them. A conversation of which nothing is left goes with the next `deleteOld`. */
  async deleteOldMessages(areaId: string): Promise<{ messages: number; summaries: number }> {
    const { store, clock, keys, engine, settingsOf } = this.options
    if (await store.inArea(areaId, keepsAllAfterRestore, 'conversations.after_restore')) return { messages: 0, summaries: 0 }
    const { recordDays, messageDays, summaryDays } = settingsOf(areaId)
    const options = { store, clock, keys, texts: this.texts }
    const ago = (days: number): Date => new Date(clock.now().getTime() - days * DAY_MS)
    const messages = messageDays === null ? 0 : await deleteOldMessages(options, areaId, ago(messageDays))
    // nothing of a run stays longer than its record
    const days = Math.min(summaryDays ?? Infinity, recordDays ?? Infinity)
    const summaries = days === Infinity ? 0 : await deleteOldSummaries(options, areaId, ago(days))
    if (messages + summaries > 0 && engine) await cleanUp({ store, clock, engine }, areaId)
    return { messages, summaries }
  }

  /** Deletes the conversations whose time is over or of which nothing is left, and goes on with those whose deletion could not come to its end. Gives how many are gone. */
  async deleteOld(areaId: string): Promise<number> {
    const { store, clock } = this.options
    let gone = 0
    // one that cannot go yet is asked again in the next round. However many they are, they do not keep those behind them
    for (let after: ConversationToDelete | undefined; ; ) {
      const found = await store.inArea(areaId, (tx) => listConversationsToDelete(tx, clock.now(), { after }), 'conversations.old')
      if (found.length === 0) return gone
      for (const { id, state } of found) {
        const row = state === 'deleting'
          ? await store.inArea(areaId, (tx) => getConversation(tx, id), 'conversations.get')
          // a message that came a moment ago keeps it
          : await this.empty(areaId, id, { kind: 'system' }, TIME_IS_OVER, async (held, tx) => (held.until <= clock.now() || (await isNothingLeft(tx, id))) && (await listOpenRunsOfCase(tx, held.caseId)).length === 0 && !(await isCaseHeld(tx, held.caseId)))
        if (row && (await this.finish(areaId, row, TIME_IS_OVER))) gone++
      }
      after = found.at(-1)
    }
  }

  /** Nobody sees it any more from here on. */
  private async empty(areaId: string, id: string, actor: AreaActor, reason: string, mayGo: (held: ConversationRow, tx: AreaTx) => boolean | Promise<boolean>): Promise<ConversationRow | null> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const held = await holdConversation(tx, id)
      if (!held || held.state === 'deleting' || !(await mayGo(held, tx))) return null
      // what a service outside has of it goes too, and whoever turns that service off holds the area before it
      if (await isTalkOutside(tx, id)) await holdArea(tx)
      await emptyConversation(tx, id)
      await addAreaEvent(tx, clock, { type: 'conversation.deleted', v: 1, actor, details: { conversation: id, person: held.personId, package: held.package, agent: held.agent, messages: held.turns, reason } })
      return held
    }, 'conversations.empty')
  }

  /** Ends its runs, and deletes the data of its case, with which its rows go. False: something of it is still open, such as an action of which nobody knows yet whether it happened, or it has to stay for a legal case. Then a later round goes on. */
  private async finish(areaId: string, { caseId }: ConversationRow, reason: string): Promise<boolean> {
    const { store, clock, keys, engine, cancel } = this.options
    const open = await store.inArea(areaId, (tx) => listOpenRunsOfCase(tx, caseId), 'conversations.open')
    // a run ends those that it has started
    for (const { runId, parentRunId } of open) if (parentRunId === null) await cancel({ areaId, runId, parentRunId, reason })
    try {
      await deletePersonalData({ store, clock, keys, ...(engine && { engine }) }, areaId, caseId, { actor: { kind: 'system' }, reason })
    } catch (error) {
      if (error instanceof CaseIsOpen || error instanceof CaseIsHeld) return false
      throw error
    }
    return true
  }
}

const untilOf = ({ until, lastAt }: ConversationRow, recordDays: number | null): Date => (recordDays === null ? until : new Date(Math.min(until.getTime(), lastAt.getTime() + recordDays * DAY_MS)))

const TIME_IS_OVER = ITS_TIME_IS_OVER.conversation

const NO_SUCH_AGENT = refused('no_such_agent', 'There is no such agent with which you can talk here.')
const NOT_LET_IN = refused('content_refused', 'The rules of this area do not let this message in. It holds something that must not be written here.')
const NO_MORE_TALKS = refused('no_such_agent', 'You cannot talk with this agent any more. What was said stays here, and you can take it along.')
const NO_SUCH_CONVERSATION = refused('no_such_conversation', 'There is no such conversation.')
const UNREADABLE = refused('no_such_conversation', 'Nobody can read this conversation any more, so it cannot go on. Begin a new one.')
const RELEASE_REVOKED = refused('release_revoked', 'This agent cannot answer at the moment, because nobody trusts its release any more. Tell the people who look after it.')
const RELEASE_UNUSABLE = refused('release_unusable', 'This agent cannot answer at the moment, because its release cannot be read. Tell the people who look after it.')
const ENDED = refused('ended', 'This conversation has ended. Begin a new one.')
const HELD = refused('held', 'This conversation has to stay for a legal case, so nobody can delete it now. Ask the people who look after this area.')
const OTHER_MESSAGE = refused('other_message', 'This Idempotency-Key came with another message before. A new message needs a new one.')
const NOT_AGAIN = refused('not_failed', 'This answer cannot be tried again. Send your message once more.')
const NOT_FAILED = refused('not_failed', 'There is nothing to try again: only the last message can be, when its answer has failed.')

const filesOf = ({ ids }: Handed): Pick<ChatTurn, 'files'> => (ids.length === 0 ? {} : { files: ids })
/** So long the conversation is kept after its last message. */
const keepMsOf = ({ keepMs }: Answering, { keepAtMostMs = Infinity }: Pick<TalkRequest, 'keepAtMostMs'>): number => Math.min(keepMs, keepAtMostMs)
const isOpenTo = ({ openTo }: Pick<ReadyChatAgent, 'openTo'>, { roles }: Talker): boolean => [...roles].some((role) => openTo.includes(role))
const isOf = ({ personId, state }: Pick<ConversationRow, 'personId' | 'state'>, person: string): boolean => personId === person && state !== 'deleting'
/** Its bytes are too large for the row and lie in the object store. */
const isElsewhere = (part: Uint8Array): boolean => sizeOfPrivate(part) !== part.length

/** Null: the release cannot be read, or its agent talks with nobody. */
function read(pkg: AgentPackage | null, agent: string, releaseId: string, digest: string): Answering | null {
  const found = pkg && Object.hasOwn(pkg.agents, agent) ? pkg.agents[agent]! : null
  if (!pkg || !found?.chat) return null
  try {
    const { deadlineMs, keepMs } = checkedStart(pkg, chatWorkflowId(agent))
    return { releaseId, digest, pkg, agent: found as ChatAgent, deadlineMs, keepMs }
  } catch (error) {
    if (error instanceof CannotRun) return null
    throw error
  }
}
