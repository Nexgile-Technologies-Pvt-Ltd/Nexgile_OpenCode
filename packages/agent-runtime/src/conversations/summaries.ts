/** The summary of the older messages of a conversation (CHT-5), as people read it and as the person corrects it. */
import { type ChatSummary, MOST_OF_POINTS, NOTHING_KEPT, oldestIn, pointsIn, textOfPoints, withinRoom } from '../agent-step/index.ts'
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { addSummary, type AreaTx, type ConversationRow, getSummary, listSaidTimes, listSummaries, sha256, type Store, type SummaryRow } from '../store/index.ts'
import { openIn, statesNow, withStates } from './acts.ts'
import { refused, type Shown } from './talking.ts'
import type { TalkTexts } from './texts.ts'
import type { ConversationsOptions, SummaryView, TalkRefused, WholeSummaryView } from './types.ts'

export interface SummariesOptions {
  store: Store
  clock: Clock
  keys: RuntimeKeys
  texts: TalkTexts
  releases: ConversationsOptions['releases']
}

/** The one that the next answer to this person goes on from. An answer that others read too has a summary of its own. */
const newestOf = (rows: readonly SummaryRow[]): SummaryRow | null => rows.findLast(({ isForAll }) => !isForAll) ?? rows.at(-1) ?? null

export const viewOf = ({ number, messages, upTo, by, isCorrected, madeAt }: SummaryRow): SummaryView => ({ number, messages, upTo, by, isCorrected, at: madeAt })

export class Summaries {
  constructor(private readonly options: SummariesOptions) {}

  async newest(tx: AreaTx, conversationId: string): Promise<SummaryView | null> {
    const row = newestOf(await listSummaries(tx, conversationId))
    return row && viewOf(row)
  }

  /** `shown`: what this reader sees in the place of a sign. Null: there is no such summary. */
  async read(areaId: string, conversation: ConversationRow, number: number | undefined, shown: Shown): Promise<WholeSummaryView | null> {
    const { store, keys, texts, releases } = this.options
    const { rows, key } = await store.inArea(areaId, async (tx) => ({ rows: await listSummaries(tx, conversation.id), key: await readCaseKey(keys, tx, { areaId, caseId: conversation.caseId }) }), 'conversations.summary')
    const row = number === undefined ? newestOf(rows) : (rows.find((one) => one.number === number) ?? null)
    if (!row) return null
    const holds = await texts.openSummary({ areaId, runId: row.runId }, key, row.body)
    const states = holds && (await store.inArea(areaId, (tx) => statesNow(tx, openIn(holds)), 'conversations.acts'))
    const pkg = await releases.load(areaId, conversation.releaseDigest)
    const { points, kept, acts } = holds ? withStates(holds, states!) : NOTHING_KEPT
    return {
      ...viewOf(row), isReadable: holds !== null, isNewest: row.number === newestOf(rows)!.number, text: await shown(textOfPoints(points)),
      values: await Promise.all(kept.map(async ({ turn, by, values }) => ({ turn, by, values: await Promise.all(values.map(shown)) }))),
      acts: await Promise.all(acts.map(async ({ turn, action, state, with: input }) => ({ turn, action, title: pkg?.actions[action]?.title ?? action, input: input && (await shown(input)), state }))),
      earlier: rows.filter((one) => one.number < row.number && one.isForAll === row.isForAll).map(viewOf),
    }
  }

  /**
   * What the person says instead: the next answer goes on from it. `text`: checked already. The numbers that a program has copied out of the
   * messages stay beside it, because they stood there, and the agent hears that the correction counts for more. The words around them go: they
   * would say again what the person has just changed.
   */
  async correct(areaId: string, { id, caseId, personId, package: name, agent }: ConversationRow, text: string, instead: number): Promise<SummaryView | TalkRefused> {
    const { store, clock, keys, texts } = this.options
    const { row, key, times } = await store.inArea(areaId, async (tx) => {
      const found = await getSummary(tx, id, instead)
      return { row: found, key: await readCaseKey(keys, tx, { areaId, caseId }), times: found ? await listSaidTimes(tx, id, found.upTo) : [] }
    }, 'conversations.summary')
    if (!row || !key) return NO_SUCH_SUMMARY
    const before = (await texts.openSummary({ areaId, runId: row.runId }, key, row.body)) ?? NOTHING_KEPT
    const at = clock.now()
    const holds: ChatSummary = { ...before, points: pointsOf(text, before, times, at), kept: before.kept.map((one) => ({ ...one, words: null })) }
    if (withinRoom(holds.points).length < holds.points.length) return TOO_LONG
    const { conversationId, runId, isForAll, upTo, waiting, messages, rests } = row
    const body = await texts.closeSummary({ areaId, runId }, key, holds)
    const kept = await store.inArea(areaId, async (tx) => {
      const made = await addSummary(tx, { conversationId, isForAll, basedOn: instead, upTo, waiting, messages, by: 'person', isCorrected: true, runId, body, rests, at, oldestAt: new Date(oldestIn(holds) ?? at) })
      if (made) await addAreaEvent(tx, clock, { type: 'conversation.summary_corrected', v: 1, actor: { kind: 'person', id: personId }, details: { conversation: id, person: personId, package: name, agent, summary: named(made), instead: named(row) } })
      return made
    }, 'conversations.correct_summary')
    if (kept) return viewOf(kept)
    return this.sameAgain(areaId, id, caseId, instead, holds)
  }

  /** The same correction can come a second time, because its answer was lost on the way. */
  private async sameAgain(areaId: string, id: string, caseId: string, instead: number, holds: ChatSummary): Promise<SummaryView | TalkRefused> {
    const { store, keys, texts } = this.options
    const { next, key } = await store.inArea(areaId, async (tx) => ({ next: (await listSummaries(tx, id)).find(({ by, basedOn }) => by === 'person' && basedOn === instead), key: await readCaseKey(keys, tx, { areaId, caseId }) }), 'conversations.summary')
    const there = next && (await texts.openSummary({ areaId, runId: next.runId }, key, next.body))
    return there && textOfPoints(there.points) === textOfPoints(holds.points) ? viewOf(next!) : CHANGED
  }
}

/** The lines of the person. One that stood there before keeps its day, or it would be kept for longer than what it says. */
function pointsOf(text: string, before: ChatSummary, times: ReadonlyArray<{ number: number; saidAt: Date }>, at: Date): ChatSummary['points'] {
  const of = new Map([...before.points.flatMap(({ turns, at: said }) => turns.map((turn) => [turn, said] as const)), ...times.map(({ number, saidAt }) => [number, saidAt.toISOString()] as const)])
  const known = new Map(before.points.map((point) => [textOfPoints([point]), point]))
  // nothing of what a person has written is cut off: it has room, or they hear that it has none
  return pointsIn(text, of, at.toISOString(), Infinity).map((point) => known.get(textOfPoints([point])) ?? point)
}

const named = ({ number, body }: SummaryRow): { number: number; digest: string } => ({ number, digest: sha256(body) })

const NO_SUCH_SUMMARY = refused('no_such_summary', 'There is no such summary of this conversation.')
const CHANGED = refused('summary_changed', 'The summary has changed in the meantime. Read it again, and correct that one.')
export const TOO_LONG = refused('too_long', `A summary has room for about ${MOST_OF_POINTS.toLocaleString('en')} characters. Leave out what the agent does not need any more.`)
