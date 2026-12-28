/** What a run hears of its conversation, and where it writes its answer. The other side of `interpreter/chat-turn.ts`. */
import { type ChatAnswer, type ChatMessage, type InputFile, Sources, withSigns } from '../agent-step/index.ts'
import type { Clock, Json, RunScope } from '../contracts/index.ts'
import type { ChatBefore, ChatTurn, ChatTurns } from '../interpreter/index.ts'
import { readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { answerTurn, getTurn, listTurns, restsOfRun, sha256, type Store, type TurnRow } from '../store/index.ts'
import { TalkTexts } from './texts.ts'

/** So many characters of earlier messages go to the model with each new one, the newest of them. The last one goes in any case. */
const MOST_BEFORE = 40_000
const PAGE = 50

/** What the model reads in the place of an answer that is not there. */
const NO_ANSWER: Record<Exclude<ChatBefore['turns'][number]['end'], 'answered'>, string> = {
  waits: '[You have asked a person to decide something for this, and the decision had not come when the next message was written.]',
  none: '[There was no answer to this message.]',
}

export interface StoredChatTurnsOptions {
  store: Store
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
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
        chosen.push({ row, end: answer ? 'answered' : row.endedAt === null ? 'waits' : 'none' })
      }
      before = rows[0]!.number
    }
    chosen.reverse()
    const rests = await store.inArea(areaId, async (tx) => {
      const all: string[][] = []
      for (const { row, end } of chosen) if (end === 'answered') all.push(await restsOfRun(tx, row.runId))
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
      const one = { text: isNow || came.length === 0 ? said.text : [said.text, `[With this came: ${came.map(({ name }) => `"${name}"`).join(', ')}.]`].filter((part) => part !== '').join('\n\n'), sentAt: row.saidAt.toISOString() }
      if (isNow) now = { ...one, history, sources: [] }
      else history.push({ by: 'person', ...one }, { by: 'agent', text: end === 'answered' ? withSigns(answer!, sources) : NO_ANSWER[end as 'waits' | 'none'] })
    }
    if (now === null) return null
    if (isCut && history[0]) history[0] = { ...history[0], text: `[Earlier messages of this conversation are left out here, because there is no room for them. When you need them, say so.]\n\n${history[0].text}` }
    return { message: { ...now, sources: sources.all() }, files: [...files.this, ...files.earlier] }
  }

  async answer({ areaId, runId, caseId }: RunScope, { conversation, turn }: ChatTurn, { answer, tokens }: { answer: ChatAnswer | null; tokens: number }): Promise<Json> {
    const { store, keys, clock } = this.options
    const key = await store.inArea(areaId, (tx) => readCaseKey(keys, tx, { areaId, caseId }), 'conversations.key')
    const answered = answer && key && (await this.texts.closeAnswer({ areaId, runId }, key, answer))
    const kept = await store.inArea(areaId, (tx) => answerTurn(tx, { runId, answered, tokens, at: clock.now() }), 'conversations.answer')
    return { conversation, turn, answered: kept && kept.length > 0 ? sha256(kept) : null }
  }

  private async read(areaId: string, key: Uint8Array | null, { runId, said, answered }: TurnRow) {
    const place = { areaId, runId }
    return { said: await this.texts.openSaid(place, key, said), answer: answered && (await this.texts.openAnswer(place, key, answered)) }
  }
}
