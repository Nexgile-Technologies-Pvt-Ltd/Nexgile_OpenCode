/** What a run hears of its conversation, and where it writes its answer. The other side of `interpreter/chat-turn.ts`. */
import { type AnswerReader, type ChatAnswer, type ChatMessage, type InputFile, Sources, withSigns } from '../agent-step/index.ts'
import type { Clock, Json, RunScope } from '../contracts/index.ts'
import type { CancelRequest, ChatBefore, ChatTurn, ChatTurns } from '../interpreter/index.ts'
import { readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { answerTurn, getTurn, listTalkEvents, listTurns, listTurnTools, restsOfRun, sha256, type Store, type TurnRow } from '../store/index.ts'
import { beginWriting, StoredAnswerReader } from './answer-reader.ts'
import type { LiveTalks } from './live-talks.ts'
import { STOPPED } from './sentences.ts'
import { eventsBetween, shownOf } from './shown.ts'
import { stateOf } from './states.ts'
import { TalkTexts } from './texts.ts'

/** So many characters of earlier messages go to the model with each new one, the newest of them. The last one goes in any case. */
const MOST_BEFORE = 40_000
const PAGE = 50

/** What the model reads in the place of an answer that is not there. */
const NO_ANSWER: Record<Exclude<ChatBefore['turns'][number]['end'], 'answered'>, string> = {
  waits: '[You have asked a person to decide something for this, and the decision had not come when the next message was written.]',
  stopped: '[This answer was stopped here. What you had begun to do for it may have happened.]',
  none: '[There was no answer to this message.]',
}
/** Behind the words of an answer that broke off. */
const BROKE_OFF = '[This answer broke off here, because something went wrong.]'
/** In the place of a message that no model has read, because the area has answered it itself (SAF-4). */
const LEFT_OUT = '[This message was handed to a person and is left out here.]'

export interface StoredChatTurnsOptions {
  store: Store
  keys: RuntimeKeys
  clock: Clock
  /** Hears of the persons who stop an answer. Without it, whoever writes the answer notices it with the next piece. */
  live?: Pick<LiveTalks, 'onStop'>
  /** Ends a run that is open, with everything that belongs to it. */
  cancel?(run: CancelRequest): Promise<boolean>
}

export class StoredChatTurns implements ChatTurns {
  private readonly texts: TalkTexts

  constructor(private readonly options: StoredChatTurnsOptions) {
    this.texts = new TalkTexts(options.store.objects)
  }

  async before(scope: RunScope, { conversation, turn }: ChatTurn): Promise<ChatBefore> {
    const { store, keys } = this.options
    const { areaId } = scope
    const chosen: Array<{ row: TurnRow; end: ChatBefore['turns'][number]['end'] }> = []
    let [left, isCut] = [MOST_BEFORE, false]
    const isForAll = !(await store.inArea(areaId, (tx) => getTurn(tx, conversation, { number: turn }), 'conversations.before'))?.isInTheirName
    for (let before = turn; before > 1 && !isCut; ) {
      const { key, rows } = await store.inArea(areaId, async (tx) => ({ key: await readCaseKey(keys, tx, scope), rows: await listTurns(tx, conversation, { before, limit: PAGE }) }), 'conversations.before')
      if (rows.length === 0) break
      for (const row of rows.toReversed()) {
        // others read this answer too, and nothing may stand in it that only the person themselves may see
        if (isForAll && row.isInTheirName) continue
        const { said, answer } = await this.read(areaId, key, row)
        if (said === null) continue
        const size = said.text.length + (answer?.text.length ?? 0)
        if (size > left && chosen.length > 0) {
          isCut = true
          break
        }
        left -= size
        chosen.push({ row, end: answer ? 'answered' : stateOf(row) === 'stopped' ? 'stopped' : row.endedAt === null ? 'waits' : 'none' })
      }
      before = rows[0]!.number
    }
    chosen.reverse()
    const rests = await store.inArea(areaId, async (tx) => {
      const all: string[][] = []
      for (const { row, end } of chosen) {
        if (end === 'answered') all.push(await restsOfRun(tx, row.runId))
        // nobody wrote down on what its words rest: on all that it had read
        else if (end !== 'waits') all.push((await listTurnTools(tx, [row.runId])).flatMap(({ id, state }) => (state === 'read' ? [id] : [])))
      }
      return all
    }, 'conversations.rests')
    return { turns: chosen.map(({ row: { number }, end }) => ({ number, end })), isCut, observationIds: [...new Set(rests.flat())] }
  }

  async words(scope: RunScope, { conversation, turn }: ChatTurn, { turns, isCut }: ChatBefore): Promise<{ message: ChatMessage; files: InputFile[] } | null> {
    const { store, keys } = this.options
    const { areaId } = scope
    const ends = new Map(turns.map(({ number, end }) => [number, end]))
    const { key, rows } = await store.inArea(areaId, async (tx) => {
      const found: TurnRow[] = []
      for (let after = (turns[0]?.number ?? turn) - 1; after < turn; ) {
        const page = (await listTurns(tx, conversation, { after, limit: PAGE })).filter(({ number }) => number <= turn)
        if (page.length === 0) break
        found.push(...page)
        after = page.at(-1)!.number
      }
      return { key: await readCaseKey(keys, tx, scope), rows: found }
    }, 'conversations.words')
    const sources = new Sources()
    const history: Array<ChatMessage['history'][number]> = []
    let now: ChatMessage | null = null
    const files: { this: InputFile[]; earlier: InputFile[] } = { this: [], earlier: [] }
    for (const row of rows) {
      const end = ends.get(row.number)
      if (row.number !== turn && end === undefined) continue
      const { said, answer } = await this.read(areaId, key, row)
      // an answer that is there now stays there, and one that this run did not hear of is not told it now
      if (said === null || (end === 'answered' && answer === null)) return null
      const isNow = row.number === turn
      const came = said.files ?? []
      if (isNow) files.this.push(...came.map(({ id }): InputFile => ({ field: { message: 'this' }, id })))
      // the newest first: there may be no room for all of them
      else files.earlier.unshift(...came.map(({ id }): InputFile => ({ field: { message: 'earlier' }, id })))
      const one = { text: answer?.by === 'area' && !isNow ? LEFT_OUT : isNow || came.length === 0 ? said.text : [said.text, `[With this came: ${came.map(({ name }) => `"${name}"`).join(', ')}.]`].filter((part) => part !== '').join('\n\n'), sentAt: row.saidAt.toISOString() }
      if (isNow) now = { ...one, history, sources: [] }
      else history.push({ by: 'person', ...one }, { by: 'agent', text: end === 'answered' ? withSigns(answer!, sources) : await this.unfinished(areaId, conversation, key, row, end!, sources) })
    }
    if (now === null) return null
    if (isCut && history[0]) history[0] = { ...history[0], text: `[Earlier messages of this conversation are left out here, because there is no room for them. When you need them, say so.]\n\n${history[0].text}` }
    return { message: { ...now, sources: sources.all() }, files: [...files.this, ...files.earlier] }
  }

  /** What there is of an answer that did not come to its end. The sources that it names count for the next answer too. */
  private async unfinished(areaId: string, conversation: string, key: Uint8Array | null, row: TurnRow, end: Exclude<ChatBefore['turns'][number]['end'], 'answered'>, sources: Sources): Promise<string> {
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
    const answered = isOpen ? await this.texts.closeAnswer({ areaId, runId }, writing.caseKey, answer!) : null
    const rest = isOpen ? await eventsBetween(writing.shown, answer!, this.texts, { areaId, runId }, writing.caseKey) : []
    const kept = await store.inArea(areaId, (tx) => answerTurn(tx, { runId, answered, rest, tokens, at: clock.now() }), 'conversations.answer')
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
