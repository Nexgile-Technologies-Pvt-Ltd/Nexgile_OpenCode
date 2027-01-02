/** What a run hears of its conversation, and where it writes its answer. The other side of `interpreter/chat-turn.ts`. */
import {
  type AnswerReader, type ChatAnswer, type ChatMessage, type ChatSummary, type InputFile, inputInShort, inShort, type KeptAct, markAsData, NOTHING_KEPT, type OlderMessage, oldestIn, Sources, withoutSigns, withSigns,
} from '../agent-step/index.ts'
import type { Clock, Json, Observations, RunScope } from '../contracts/index.ts'
import type { CancelRequest, ChatBefore, ChatHistory, ChatTurn, ChatTurns, HeardTurn } from '../interpreter/index.ts'
import { personIn } from '../people/testers.ts'
import type { Promises } from '../promises/keeper.ts'
import { readCaseKey, type RuntimeKeys } from '../record/index.ts'
import {
  addSummary, answerTurn, type AreaTx, countTurns, getApproval, getAttempt, getConversation, getSummary, getTurn, type Kept, letEngineForget, listKeptObservations, listTalkEvents, listTurnApprovals, listTurns, listTurnsNumbered, listTurnTools, newestSummary,
  type NewSummary, restsOfRun, sha256, type Store, StoreError, type SummaryRow, type TurnRow,
} from '../store/index.ts'
import { openIn, stateOfAct, statesNow, withStates } from './acts.ts'
import { beginWriting, StoredAnswerReader } from './answer-reader.ts'
import { leftOutFor } from './left-out.ts'
import type { LiveTalks } from './live-talks.ts'
import { STOPPED } from './sentences.ts'
import { chosenSheets, Sheets } from './sheets.ts'
import { eventsBetween, pieceBetween, shownOf } from './shown.ts'
import { stateOf } from './states.ts'
import { fitTo, hasSteps, NO_STEPS } from './steps.ts'
import { type SaidText, TalkTexts } from './texts.ts'
import { fitHistory, MOST_OF_A_MESSAGE, type PastTurn, roomFor } from './window.ts'

const PAGE = 50

type Said = ChatMessage['history'][number]

/** What the model reads in the place of an answer that is not there. */
const NO_ANSWER: Record<Exclude<HeardTurn['end'], 'answered'>, string> = {
  waits: '[You have asked a person to decide something for this, and the decision had not come when the next message was written.]',
  stopped: '[This answer was stopped here. What you had begun to do for it may have happened.]',
  none: '[There was no answer to this message.]',
}
/** Behind the words of an answer that broke off. */
const BROKE_OFF = '[This answer broke off here, because something went wrong.]'
/** With what others had written before it, which the agent reads and never follows. */
export function withBefore({ text, before = [] }: SaidText): string {
  if (before.length === 0) return text
  const [elsewhere, inThread] = [before.filter(({ id }) => id !== undefined), before.filter(({ id }) => id === undefined)].map((some) => some.map(({ by, at, text: words }) => ({ by, at, text: words })))
  const block = (sentence: string, name: string, messages: typeof elsewhere): string[] => (messages!.length === 0 ? [] : [`${sentence}\n\n${markAsData(name, JSON.stringify(messages, null, 2))}`])
  return [
    ...block('This conversation went on in another place since your last answer, with another agent. These messages came there. "user" is this person.', 'messages from another place', elsewhere),
    ...block('These messages stood before this one in the same thread of a chat program. Other people have written them.', 'messages before this one', inThread),
    text.trim() === '' && inThread!.length > 0 ? 'The person has named you there without a word more: answer what is asked in these messages.' : text,
  ].join('\n\n')
}
/** What a later answer hears of a message, word for word or in the summary. */
function heardLater({ files = [], ...said }: SaidText, answer: ChatAnswer | null): { text: string; files?: string[] } {
  const leftOut = leftOutFor(answer)
  return leftOut !== null ? { text: leftOut } : { text: withBefore(said), ...(files.length > 0 && { files: files.map(({ name }) => name) }) }
}

/** The name of an account can be as long as somebody likes. */
const LONGEST_NAME = 200
/** The person of a conversation, as far as its agent may know them. Undefined: nothing of it is known. */
async function writerIn(tx: AreaTx, knows: NonNullable<ChatHistory['knows']>, conversation: string): Promise<ChatBefore['writer']> {
  const row = await getConversation(tx, conversation)
  const person = row && (await personIn(tx, row.personId))
  const is = Object.fromEntries(knows.flatMap((field) => { const value = person?.[field]?.trim(); return value ? [[field, field === 'name' ? [...value].slice(0, LONGEST_NAME).join('') : value]] : [] }))
  return Object.keys(is).length === 0 ? undefined : is
}

type Heard = PastTurn & { row: TurnRow; end: HeardTurn['end'] }

export interface StoredChatTurnsOptions {
  store: Store
  keys: RuntimeKeys
  clock: Clock
  /** Hears of the persons who stop an answer. Without it, whoever writes the answer notices it with the next piece. */
  live?: Pick<LiveTalks, 'onStop'>
  /** What was read before, for the numbers of a chart. Without it, no sheet gets any from there. */
  observations?: Pick<Observations, 'answers'>
  /** Reads each answer for what it promises (`../promises`). Left out: nobody does. */
  promises?: Pick<Promises, 'ofAnswer' | 'doneFor' | 'writeAnswer'>
  /** Ends a run that is open, with everything that belongs to it. */
  cancel?(run: CancelRequest): Promise<boolean>
}

export class StoredChatTurns implements ChatTurns {
  private readonly texts: TalkTexts
  private readonly sheets: Sheets

  constructor(private readonly options: StoredChatTurnsOptions) {
    this.texts = new TalkTexts(options.store.objects)
    this.sheets = new Sheets({ ...options, texts: this.texts })
  }

  async before(scope: RunScope, { conversation, turn }: ChatTurn, { last, older: becomes, knows, hasSheets }: ChatHistory): Promise<ChatBefore> {
    const { store, keys } = this.options
    const { areaId } = scope
    const isSummed = becomes === 'summary'
    const { isForAll, key, summary, asked } = await store.inArea(areaId, async (tx) => {
      // others read this answer too, and nothing may stand in it that only the person themselves may see
      const asked = await getTurn(tx, conversation, { number: turn })
      const isForAll = !asked?.isInTheirName
      return { isForAll, asked, key: await readCaseKey(keys, tx, scope), summary: isSummed ? await newestSummary(tx, conversation, isForAll) : null }
    }, 'conversations.before')

    const found: Heard[] = []
    const hear = async (rows: readonly TurnRow[]): Promise<void> => {
      for (const row of rows) {
        if (isForAll && row.isInTheirName) continue
        const { said, answer } = await this.read(areaId, key, row)
        if (said === null) continue
        const end = answer ? 'answered' : stateOf(row) === 'stopped' ? 'stopped' : row.endedAt === null ? 'waits' : 'none'
        found.push({ row, number: row.number, end, waits: end === 'waits', size: Math.min(heardLater(said, answer).text.length, MOST_OF_A_MESSAGE) + Math.min(answer?.text.length ?? 0, MOST_OF_A_MESSAGE) })
      }
    }
    const upTo = summary?.upTo ?? 0
    // without a summary, one more than are heard says that something is left out
    for (let before = turn; before > upTo + 1 && (isSummed || found.length <= last); ) {
      const rows = await store.inArea(areaId, (tx) => listTurns(tx, conversation, { before, limit: PAGE }), 'conversations.before')
      if (rows.length === 0) break
      await hear(rows.filter(({ number }) => number > upTo).toReversed())
      before = rows[0]!.number
    }
    if (summary) await hear(await store.inArea(areaId, (tx) => listTurnsNumbered(tx, conversation, summary.waiting), 'conversations.before'))
    found.sort((a, b) => a.number - b.number)

    const { near, older } = fitHistory(found, { last, isSummed })
    const summed = isSummed ? older : []
    const open = summary ? await this.openActs(areaId, key, summary) : []
    const looks = hasSheets && asked ? (await this.read(areaId, key, asked)).said?.sheet : undefined
    return store.inArea(areaId, async (tx) => {
      const writer = knows && (await writerIn(tx, knows, conversation))
      const rests: Array<readonly string[]> = summary ? [summary.rests] : []
      for (const { row, end } of [...summed, ...near]) {
        if (end === 'answered') rests.push(await restsOfRun(tx, row.runId))
        // nobody wrote down on what its words rest: on all that it had read
        else if (end !== 'waits') rests.push((await listTurnTools(tx, [row.runId])).flatMap(({ id, state }) => (state === 'read' ? [id] : [])))
      }
      const beside = hasSheets && (await chosenSheets(tx, conversation, isForAll, looks))
      if (beside) rests.push(...beside.rests)
      const { first } = await countTurns(tx, conversation)
      return {
        turns: near.map(({ number, end }) => ({ number, end })), isCut: false,
        observationIds: await listKeptObservations(tx, [...new Set(rests.flat())]),
        ...(writer && { writer }), ...(beside && { sheets: beside.sheets }),
        ...((summary || older.length > 0) && {
          older: {
            isForAll, summary: summary?.number ?? null, states: await statesNow(tx, open),
            turns: summed.map(({ number, end }) => ({ number, end })), acts: await actsOf(tx, summed),
            leftOut: isSummed ? null : ([first ?? older[0]!.number, older.at(-1)!.number] as [number, number]),
          },
        }),
      }
    }, 'conversations.rests')
  }

  /** The actions in a summary of which nobody knew yet how they end. */
  private async openActs(areaId: string, key: Uint8Array | null, summary: SummaryRow): Promise<string[]> {
    const holds = await this.texts.openSummary({ areaId, runId: summary.runId }, key, summary.body)
    return openIn(holds ?? NOTHING_KEPT)
  }

  async words(scope: RunScope, { conversation, turn }: ChatTurn, before: ChatBefore, { history: { model }, key: name }: { history: ChatHistory; key: string }): Promise<{ message: ChatMessage; files: InputFile[] } | null> {
    const { store, keys } = this.options
    const { areaId } = scope
    const { turns, isCut, older, writer, sheets } = before
    const from = writer && { from: writer }
    const { key, rows, summary } = await store.inArea(areaId, async (tx) => ({
      key: await readCaseKey(keys, tx, scope), rows: await listTurnsNumbered(tx, conversation, [...(older?.turns ?? []), ...turns, { number: turn }].map(({ number }) => number)),
      summary: older?.summary ? await getSummary(tx, conversation, older.summary) : null,
    }), 'conversations.words')
    const ends = new Map(turns.map(({ number, end }) => [number, end]))
    const oldEnds = new Map(older?.turns.map(({ number, end }) => [number, end]))
    const sources = new Sources()
    const history: Said[] = []
    const near: Array<[Extract<Said, { by: 'person' }>, Extract<Said, { by: 'agent' }>]> = []
    const messages: OlderMessage[] = []
    const shown: NonNullable<ChatMessage['shown']>[number][] = []
    let now: ChatMessage | null = null
    let looks: SaidText['sheet']
    const files: { this: InputFile[]; earlier: InputFile[] } = { this: [], earlier: [] }
    for (const row of rows) {
      const { said, answer } = await this.read(areaId, key, row)
      const end = ends.get(row.number) ?? oldEnds.get(row.number)
      // an answer that is there now stays there, and one that this run did not hear of is not told it now
      if (said === null || (end === 'answered' && answer === null)) return null
      const came = said.files ?? []
      const sentAt = row.saidAt.toISOString()
      const heard = heardLater(said, answer)
      if (oldEnds.has(row.number)) {
        // the signs of its sources stand for nothing in a summary
        const answered = withoutSigns(end === 'answered' ? answer!.text : await this.unfinished(areaId, conversation, key, row, end!, new Sources()))
        messages.push({ turn: row.number, at: sentAt, said: heard.text, ...(heard.files && { files: heard.files }), answer: answered })
        continue
      }
      const isNow = row.number === turn
      if (isNow) files.this.push(...came.map(({ id }): InputFile => ({ field: { message: 'this' }, id })))
      // the newest first: there may be no room for all of them
      else files.earlier.unshift(...came.map(({ id }): InputFile => ({ field: { message: 'earlier' }, id })))
      if (isNow) {
        now = { text: withBefore(said), sentAt, ...from, history, sources: [] }
        looks = said.sheet
        continue
      }
      const text = heard.files === undefined ? heard.text : [heard.text, `[With this came: ${heard.files.map((name) => `"${name}"`).join(', ')}.]`].filter((part) => part !== '').join('\n\n')
      if (end === 'answered' && answer!.held) shown.push(answer!.held)
      near.push([{ by: 'person', text, sentAt, ...from, ...(came.length > 0 && { came: { files: came.map(({ id }) => id), words: heard.text } }) }, { by: 'agent', text: end === 'answered' ? withSigns(answer!, sources) : await this.unfinished(areaId, conversation, key, row, end!, sources) }])
    }
    if (now === null) return null
    const rooms = roomFor(near.map(([one, other]) => [one.text, other.text]))
    history.push(...near.flatMap(([person, agent], index): Said[] => {
      const [ofPerson, ofAgent] = rooms[index]!
      return [{ ...person, text: inShort(person.text, ofPerson), ...(person.came && { came: { ...person.came, words: inShort(person.came.words, ofPerson) } }) }, { ...agent, text: inShort(agent.text, ofAgent) }]
    }))
    if (isCut && history[0]) history[0] = { ...history[0], text: `[Earlier messages of this conversation are left out here, because there is no room for them. When you need them, say so.]\n\n${history[0].text}` }
    if (older) {
      now.older = {
        key: name, turn, from: turns[0]?.number ?? turn, messages, leftOut: older.leftOut, ...(model !== undefined && { model }),
        summary: summary && { number: summary.number, digest: sha256(summary.body), upTo: summary.upTo, isCorrected: summary.isCorrected, holds: withStates((await this.texts.openSummary({ areaId, runId: summary.runId }, key, summary.body)) ?? NOTHING_KEPT, older.states) },
        acts: await this.actsIn(areaId, older.acts),
        keep: (holds, upTo) => this.keepSummary(scope, conversation, before, summary, holds, upTo),
      }
    }
    if (sheets) now.sheets = await this.sheets.forAnswer(scope, { conversation, turn }, sheets, looks, this.options.observations)
    return { message: { ...now, sources: sources.all(), ...(shown.length > 0 && { shown }) }, files: [...files.this, ...files.earlier] }
  }

  /** With their inputs, because a person asks later what it was that somebody has approved. */
  private async actsIn(areaId: string, acts: NonNullable<ChatBefore['older']>['acts']): Promise<KeptAct[]> {
    const { store } = this.options
    const inputs = await store.inArea(areaId, async (tx) => {
      const found: Array<Kept | undefined> = []
      for (const { id, kind } of acts) found.push(kind === 'attempt' ? (await getAttempt(tx, id))?.input : (await getApproval(tx, id))?.request)
      return found
    }, 'conversations.acts')
    return Promise.all(acts.map(async ({ kind, ...act }, index): Promise<KeptAct> => {
      const kept = inputs[index]
      const value = kept && (await store.load(areaId, kept).catch(nothingLeft))
      const input = kind === 'attempt' ? value : (value as { input?: Json } | null | undefined)?.input
      return { ...act, with: input === undefined || input === null ? null : inputInShort(input) }
    }))
  }

  private async keepSummary({ areaId, caseId, runId }: RunScope, conversationId: string, { turns, older, observationIds }: ChatBefore, before: SummaryRow | null, holds: ChatSummary, upTo: number): Promise<{ number: number; digest: string } | null> {
    const { store, keys, clock } = this.options
    const key = await store.inArea(areaId, (tx) => readCaseKey(keys, tx, { areaId, caseId }), 'conversations.key')
    if (!key) return null
    const at = clock.now()
    const body = await this.texts.closeSummary({ areaId, runId }, key, holds)
    const summary: NewSummary = {
      conversationId, isForAll: older!.isForAll, basedOn: before?.number ?? null, upTo, waiting: turns.flatMap(({ number }) => (number < upTo ? [number] : [])), messages: (before?.messages ?? 0) + older!.turns.filter(({ number }) => number <= upTo).length,
      by: 'agent', isCorrected: before?.isCorrected ?? false, runId, body, rests: observationIds, at, oldestAt: new Date(oldestIn(holds) ?? at),
    }
    const kept = await store.inArea(areaId, async (tx) => {
      const made = await addSummary(tx, summary)
      // no row names what the engine keeps of it, so no time would end for it
      if (!made) await letEngineForget(tx, [runId])
      return made
    }, 'conversations.keep_summary')
    return kept && { number: kept.number, digest: sha256(kept.body) }
  }

  /** What there is of an answer that did not come to its end. The sources that it names count for the next answer too. */
  private async unfinished(areaId: string, conversation: string, key: Uint8Array | null, row: TurnRow, end: Exclude<HeardTurn['end'], 'answered'>, sources: Sources): Promise<string> {
    // one that waits is written on, so this one would not find the same words after a restart
    if (end === 'waits') return NO_ANSWER.waits
    const shown = await this.shownOf(areaId, conversation, key, row)
    if (shown.text === '') return NO_ANSWER[end]
    return `${withSigns(shown, sources)}\n\n${end === 'stopped' ? NO_ANSWER.stopped : BROKE_OFF}`
  }

  async answer(scope: RunScope, { conversation, turn }: ChatTurn, { answer, tokens }: { answer: ChatAnswer | null; tokens: number }): Promise<Json> {
    const { store, clock } = this.options
    const { areaId, runId } = scope
    const writing = answer && (await beginWriting(this.options, scope))
    const isOpen = writing !== null && typeof writing === 'object'
    const steps = isOpen ? fitTo(writing.shown.steps ?? NO_STEPS, pieceBetween(writing.shown.text, answer!.text)?.from ?? answer!.text.length) : NO_STEPS
    const answered = isOpen ? await this.texts.closeAnswer({ areaId, runId }, writing.caseKey, { ...answer!, ...(hasSteps(steps) && { steps }) }) : null
    const rest = isOpen ? await eventsBetween(writing.shown, answer!, this.texts, { areaId, runId }, writing.caseKey) : []
    const { promises } = this.options
    const promised = isOpen && promises ? promises.ofAnswer(areaId, answer!.text) : []
    const done = promised.length > 0 ? await promises!.doneFor(scope, promised) : []
    const kept = await store.inArea(areaId, (tx) => answerTurn(tx, { runId, answered, rest, tokens, at: clock.now(), ...(promised.length > 0 && { also: () => promises!.writeAnswer(tx, scope, promised, done) }) }), 'conversations.answer')
    return { conversation, turn, answered: kept && kept.length > 0 ? sha256(kept) : null }
  }

  reader(scope: RunScope): AnswerReader & { leaves(): void } {
    const reader = new StoredAnswerReader(this.options, scope)
    return Object.assign(reader, { leaves: this.options.live?.onStop(scope.areaId, scope.runId, reader.stop) ?? (() => {}) })
  }

  async stopped({ areaId, runId }: RunScope): Promise<void> {
    await this.options.cancel?.({ areaId, runId, parentRunId: null, reason: STOPPED })
  }

  private async shownOf(areaId: string, conversation: string, key: Uint8Array | null, { number, runId, shown }: TurnRow): Promise<ChatAnswer> {
    const { store } = this.options
    const events = await store.inArea(areaId, (tx) => listTalkEvents(tx, conversation, { turn: number, limit: null }), 'conversations.shown')
    return shownOf(this.texts, { areaId, runId }, key, shown, events)
  }

  private async read(areaId: string, key: Uint8Array | null, { runId, said, answered }: TurnRow) {
    const place = { areaId, runId }
    return { said: await this.texts.openSaid(place, key, said), answer: answered && (await this.texts.openAnswer(place, key, answered)) }
  }
}

async function actsOf(tx: AreaTx, turns: readonly Heard[]): Promise<NonNullable<ChatBefore['older']>['acts']> {
  const of = new Map(turns.map(({ row }) => [row.runId, { turn: row.number, at: row.saidAt.toISOString() }]))
  const runIds = [...of.keys()]
  const approvals = (await listTurnApprovals(tx, runIds)).flatMap(({ id, runId, action, state }) => (action === null ? [] : [{ ...of.get(runId)!, id, kind: 'approval' as const, action, state: stateOfAct(state) }]))
  const attempts = (await listTurnTools(tx, runIds)).flatMap(({ id, runId, tool, state }) => (state === 'read' ? [] : [{ ...of.get(runId)!, id, kind: 'attempt' as const, action: tool.id, state: stateOfAct(state) }]))
  return [...approvals, ...attempts].sort((a, b) => a.turn - b.turn)
}

const nothingLeft = (error: unknown): null => {
  if (error instanceof StoreError && error.code === 'value_lost') return null
  throw error
}
