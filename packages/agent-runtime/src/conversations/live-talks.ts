/**
 * Brings what happens in conversations to the windows that show them (CHT-2). A window may be connected to another program than the one that
 * works, so everything goes through the rows of `conversation_events`: a message on a channel of the database says that there are new ones, and a
 * look from time to time finds what no message told.
 */
import type { ContentChecks, ContentKind } from '../contracts/index.ts'
import type { AnswerSource, ChatAnswer } from '../agent-step/index.ts'
import type { UsedTool } from '../contracts/scope.ts'
import { readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { Bell } from '../store/bell.ts'
import {
  CONVERSATIONS_CHANNEL, type ConversationRow, getConversation, getTurn, listSaid, listSheets, listTalkEvents, type OpenAsk, standingsOfTalks, type Store, stoppedAmong, type TalkEventRow, type TalkNews, type TalkStanding,
} from '../store/index.ts'
import { Eyes, wordsOf } from './eyes.ts'
import { problemOfAnswer } from './sentences.ts'
import { NOTHING_SHOWN, pieceBetween, withPiece, withSource } from './shown.ts'
import { mayTryAgain, stateOfRun } from './states.ts'
import { TalkTexts } from './texts.ts'
import type { AnswerProblem, AnswerState } from './types.ts'

type Numbered = { number: number; turn: number }
/** What a window hears. Those without a number say how it stands now, and whoever was cut off hears them again. */
export type TalkFrame =
  | (Numbered & { type: 'turn.began' })
  /** From this character on, the answer is `text`. */
  | (Numbered & { type: 'text'; from: number; text: string })
  | (Numbered & { type: 'source'; source: AnswerSource })
  | (Numbered & { type: 'tool.began'; call: string; tool: UsedTool; title: string })
  | (Numbered & { type: 'tool.ended'; call: string; tool: UsedTool; title: string; state: 'done' | 'not_done' | 'unknown'; id: string | null; ms?: number; ofTables?: true; sheet?: { sheet: number; version: number } })
  | (Numbered & { type: 'approval'; call: string; id: string; tool: UsedTool; title: string; state: 'open' | 'over'; after?: number })
  | (Numbered & { type: 'question'; call: string; id: string; state: 'open' | 'over'; after?: number })
  | (Numbered & { type: 'turn.ended'; state: 'answered' | 'stopped' })
  | (Numbered & { type: 'turn.failed'; problem: AnswerProblem; canTryAgain: boolean })
  /** `asks`: what the answer waits for. It comes once more when somebody has said something about one of them, so whoever shows them reads the message again. */
  | { type: 'state'; turn: number; state: OpenState; asks: OpenAsk[] }
  /** What came before this number is not here any more: the messages say how it stands. */
  | { type: 'again'; number: number }

export interface Window {
  send(frames: readonly TalkFrame[]): void
  /** `gone`: the conversation was deleted. `closing`: this program stops, and another one goes on. */
  end(why: 'gone' | 'closing'): void
}

export interface Follow {
  areaId: string
  personId: string
  conversation: string
  /** The number of the last event that the window has seen. Left out: it hears of the answers that are on their way from their beginning. */
  after?: number
}

export interface LiveTalksOptions {
  store: Store
  keys: RuntimeKeys
  content: Pick<ContentChecks, 'reveal'>
  databaseUrl: string
  /** The kinds of values that this area shows to people. */
  shownToPeople(areaId: string): readonly ContentKind[]
  onProblem(error: unknown): void
  lookEveryMs?: number
  /** While it cannot listen. */
  aloneEveryMs?: number
}

const MOST_AT_ONCE = 500

export class LiveTalks {
  private readonly bell: Bell
  private readonly rooms = new Map<string, Room>()
  /** Whoever writes an answer in this program, by its run. */
  private readonly writers = new Map<string, { areaId: string; stop: () => void }>()
  private isStopped = false

  constructor(private readonly options: LiveTalksOptions) {
    const { databaseUrl, lookEveryMs = 5_000, aloneEveryMs = 1_000 } = options
    this.bell = new Bell({ databaseUrl, name: 'agent-conversations', channel: CONVERSATIONS_CHANNEL, lookEveryMs, aloneEveryMs, heard: (news) => this.heard(news as TalkNews), look: () => this.look() })
  }

  start(): void {
    this.bell.start()
  }

  /** Sends the windows away that are open now, to another program if there is one. Whoever comes back here is still served. */
  handOver(): void {
    const rooms = [...this.rooms.values()]
    this.rooms.clear()
    for (const room of rooms) room.end('closing')
  }

  async stop(): Promise<void> {
    this.isStopped = true
    this.handOver()
    await this.bell.stop()
  }

  /** Calls `stop` when the person has stopped the answer of this run, whichever program heard them. Gives what ends the waiting. */
  onStop(areaId: string, runId: string, stop: () => void): () => void {
    const one = { areaId, stop }
    this.writers.set(runId, one)
    return () => {
      if (this.writers.get(runId) === one) this.writers.delete(runId)
    }
  }

  /** How many windows are open here. */
  get windows(): number {
    let count = 0
    for (const { size } of this.rooms.values()) count += size
    return count
  }

  /** Brings a window what comes, until it is closed. Null: this person has no such conversation. */
  async follow({ areaId, personId, conversation, after }: Follow, window: Window): Promise<{ close(): void } | null> {
    const room = await this.roomFor(areaId, personId, conversation)
    if (!room) return null
    const key = keyOf(areaId, conversation)
    const seat = room.sit(window, after)
    if (this.isStopped) room.end('closing')
    void room.ring()
    return {
      close: () => {
        room.leave(seat)
        if (room.size === 0 && this.rooms.get(key) === room) this.rooms.delete(key)
      },
    }
  }

  /** The same for a window that asks again and again, because something between it and this program holds streams back. */
  async since({ areaId, personId, conversation, after }: Follow): Promise<{ frames: TalkFrame[]; last: number } | null> {
    const row = await this.rowOf(areaId, personId, conversation)
    if (!row) return null
    const room = new Room(this.options, areaId, row)
    const frames: TalkFrame[] = []
    let isGone = false
    const seat = room.sit({ send: (more) => void frames.push(...more), end: () => (isGone = true) }, after)
    await room.update()
    return isGone ? null : { frames, last: seat.after ?? 0 }
  }

  private async rowOf(areaId: string, personId: string, conversation: string): Promise<ConversationRow | null> {
    const row = await this.options.store.inArea(areaId, (tx) => getConversation(tx, conversation), 'conversations.follow')
    return row && row.personId === personId && row.state !== 'deleting' ? row : null
  }

  private async roomFor(areaId: string, personId: string, conversation: string): Promise<Room | null> {
    // each time: the room may be there for another window of theirs, and it is theirs alone
    const row = await this.rowOf(areaId, personId, conversation)
    if (!row) return null
    const key = keyOf(areaId, conversation)
    let room = this.rooms.get(key)
    if (!room) this.rooms.set(key, (room = new Room(this.options, areaId, row)))
    return room
  }

  private heard({ area, conversation, stopped = [] }: TalkNews): void {
    void this.rooms.get(keyOf(area, conversation))?.ring()
    for (const runId of stopped) this.writers.get(runId)?.stop()
  }

  /** Everything that somebody waits for here. */
  private async look(): Promise<void> {
    const areas = new Set([...this.rooms.values(), ...this.writers.values()].map(({ areaId }) => areaId))
    for (const areaId of areas) {
      const rooms = [...this.rooms.values()].filter((room) => room.areaId === areaId)
      const writers = [...this.writers].filter(([, one]) => one.areaId === areaId)
      const { standings, stopped } = await this.options.store.inArea(areaId, async (tx) => ({
        standings: rooms.length === 0 ? [] : await standingsOfTalks(tx, rooms.map(({ id }) => id)),
        stopped: writers.length === 0 ? [] : await stoppedAmong(tx, writers.map(([runId]) => runId)),
      }), 'conversations.look')
      const byId = new Map(standings.map((one) => [one.id, one]))
      for (const room of rooms) if (room.isBehind(byId.get(room.id))) void room.ring()
      for (const runId of stopped) this.writers.get(runId)?.stop()
    }
  }
}

const keyOf = (areaId: string, conversation: string): string => `${areaId} ${conversation}`

/** One window, and what it has read of the answers that are on their way. */
interface Seat {
  window: Window
  /** Undefined until the first look, when it did not say. */
  after: number | undefined
  /** By their turns: with the signs, and as the person reads it. */
  answers: Map<number, { kept: ChatAnswer; read: string }> | null
  states: Map<number, { state: OpenState; asks: OpenAsk[] }>
}

/** The windows of one conversation. */
class Room {
  readonly id: string
  private readonly seats = new Set<Seat>()
  private readonly texts: TalkTexts
  private readonly eyes: Eyes
  private caseKey: Uint8Array | null | undefined
  private seen: TalkStanding | null = null
  private isWanted = false
  private running: Promise<void> | null = null

  constructor(
    private readonly options: LiveTalksOptions,
    readonly areaId: string,
    private readonly row: ConversationRow,
  ) {
    const { store, content } = options
    this.id = row.id
    this.texts = new TalkTexts(store.objects)
    this.eyes = new Eyes({
      content, place: { areaId, caseId: row.caseId }, shownToPeople: () => options.shownToPeople(areaId),
      said: async () => wordsOf(this.texts, areaId, this.caseKey ?? null, await store.inArea(areaId, (tx) => listSaid(tx, row.id), 'conversations.said')),
    })
  }

  get size(): number {
    return this.seats.size
  }

  sit(window: Window, after: number | undefined): Seat {
    const seat: Seat = { window, after, answers: null, states: new Map() }
    this.seats.add(seat)
    return seat
  }

  leave(seat: Seat): void {
    this.seats.delete(seat)
  }

  end(why: 'gone' | 'closing'): void {
    const seats = [...this.seats]
    this.seats.clear()
    for (const { window } of seats) window.end(why)
  }

  isBehind(standing: TalkStanding | undefined): boolean {
    return !standing || !this.seen || standing.isGone || standing.events !== this.seen.events || !Bun.deepEquals(standing.open, this.seen.open)
  }

  /** Somebody said that there is something new. */
  async ring(): Promise<void> {
    this.isWanted = true
    this.running ??= (async () => {
      while (this.isWanted && this.seats.size > 0) {
        this.isWanted = false
        await this.update()
      }
    })()
      // the next look finds it
      .catch((error: unknown) => {
        this.seen = null
        this.isWanted = false
        this.options.onProblem(error)
      })
      .finally(() => {
        this.running = null
        // it came in this very moment
        if (this.isWanted && this.seats.size > 0) void this.ring()
      })
    await this.running
  }

  async update(): Promise<void> {
    const { store, keys } = this.options
    const { areaId, id } = this
    const seats = [...this.seats]
    const from = Math.min(...seats.map(({ after }) => after ?? Number.MAX_SAFE_INTEGER))
    const { standing, rows, before } = await store.inArea(areaId, async (tx) => {
      const [found] = await standingsOfTalks(tx, [id])
      if (!found || found.isGone) return { standing: null, rows: [], before: [] }
      this.caseKey ??= await readCaseKey(keys, tx, { areaId, caseId: this.row.caseId })
      // a window that sits down has to know what stands before the place at which it goes on
      const isNew = seats.some(({ answers }) => answers === null)
      const there = isNew ? await listTalkEvents(tx, id, { goesOnBehind: Math.min(from, found.events), limit: null, upTo: found.events }) : []
      const next = from >= found.events ? [] : await listTalkEvents(tx, id, { after: from, limit: MOST_AT_ONCE })
      return { standing: found, rows: next, before: there }
    }, 'conversations.events')
    if (!standing) return this.end('gone')
    if (rows.length === MOST_AT_ONCE) this.isWanted = true
    if (rows.some(({ type }) => type === 'turn.began')) this.eyes.forgetOwn()

    const opened = new Map<number, Opened>()
    const open = async (row: TalkEventRow): Promise<Opened> => {
      let one = opened.get(row.number)
      if (!one) opened.set(row.number, (one = await this.open(row)))
      return one
    }
    for (const seat of seats) await this.bring(seat, standing, rows, before, open)
    this.seen = standing
  }

  /** What is new for one window. When this fails, it stays where it was. */
  private async bring(seat: Seat, standing: TalkStanding, rows: readonly TalkEventRow[], before: readonly TalkEventRow[], open: (row: TalkEventRow) => Promise<Opened>): Promise<void> {
    const frames: TalkFrame[] = []
    let { after } = seat
    let news = rows
    if (after === undefined) {
      // the answers that are on their way, from their beginning
      after = Math.min(standing.events, ...before.map(({ number }) => number - 1))
      news = before
    } else if (after < standing.gone || after > standing.events) {
      after = standing.events
      frames.push({ type: 'again', number: after })
      seat.answers = null
    }
    const answers = new Map([...(seat.answers ?? [])].map(([turn, answer]) => [turn, { ...answer }]))
    if (!seat.answers) {
      for (const row of before) {
        if (row.number > after) continue
        answers.set(row.turn, { kept: withOpened(answers.get(row.turn)?.kept ?? NOTHING_SHOWN, await open(row)), read: '' })
      }
      for (const answer of answers.values()) answer.read = await this.eyes.read(answer.kept.text)
    }
    let last = after
    const mine = news.filter(({ number }) => number > after)
    for (const [index, row] of mine.entries()) {
      last = row.number
      const one = await open(row)
      const answer = answers.get(row.turn) ?? { kept: NOTHING_SHOWN, read: '' }
      answer.kept = withOpened(answer.kept, one)
      answers.set(row.turn, answer)
      if (row.type !== 'text') {
        frames.push(...(await this.framesOf(row, one)))
        if (row.type === 'turn.ended') answers.delete(row.turn)
        continue
      }
      // of pieces that came together, the person reads one
      const next = mine[index + 1]
      if (next?.type === 'text' && next.turn === row.turn) continue
      const read = await this.eyes.read(answer.kept.text)
      const piece = pieceBetween(answer.read, read)
      answer.read = read
      if (piece) frames.push({ type: 'text', number: row.number, turn: row.turn, ...piece })
    }
    if (news === before) last = Math.max(last, standing.events)
    const states = statesNow(standing)
    for (const [turn, now] of states) if (!Bun.deepEquals(seat.states.get(turn), now)) frames.push({ type: 'state', turn, ...now })
    Object.assign(seat, { after: last, answers, states })
    if (frames.length > 0 && this.seats.has(seat)) seat.window.send(frames)
  }

  private async open(row: TalkEventRow): Promise<Opened> {
    const place = { areaId: this.areaId, runId: row.runId }
    const key = this.caseKey ?? null
    if (row.type === 'text') return { piece: await this.texts.openPiece(place, key, row.body) }
    if (row.type === 'source') return { source: await this.texts.openSource(place, key, row.body) }
    return {}
  }

  /** What stands above a sheet, which only the sheet itself says. */
  private async titleOf({ sheet, version }: { sheet: number; version: number }): Promise<string | null> {
    const row = (await this.options.store.inArea(this.areaId, (tx) => listSheets(tx, this.id, sheet), 'conversations.sheets')).find((one) => one.version === version)
    const title = row && (await this.texts.openSheetHead({ areaId: this.areaId, runId: row.runId }, this.caseKey ?? null, row.head))?.title
    return title ? this.eyes.read(title) : null
  }

  private async framesOf(row: Exclude<TalkEventRow, { type: 'text' }>, { source }: Opened): Promise<TalkFrame[]> {
    const { number, turn, type, facts } = row
    if (type === 'source') return source ? [{ type, number, turn, source: { ...source, title: await this.eyes.read(source.title) } }] : []
    if (type === 'tool.ended' && facts.sheet) return [{ type, number, turn, ...facts, title: (await this.titleOf(facts.sheet)) ?? facts.title }]
    if (type !== 'turn.failed') return [{ type, number, turn, ...facts } as TalkFrame]
    const [conversation, last] = await this.options.store.inArea(this.areaId, async (tx) => [await getConversation(tx, this.id), await getTurn(tx, this.id, { number: turn })] as const, 'conversations.failed')
    return conversation && last ? [{ type, number, turn, problem: problemOfAnswer(last.errorCode), canTryAgain: mayTryAgain(last, conversation) }] : []
  }
}

/** What the words of an event say. */
interface Opened {
  piece?: { from: number; text: string } | null
  source?: AnswerSource | null
}
const withOpened = (answer: ChatAnswer, { piece, source }: Opened): ChatAnswer => (piece ? withPiece(answer, piece) : source ? withSource(answer, source) : answer)

/** How the answers stand that are not there yet. */
type OpenState = Extract<AnswerState, 'in_line' | 'works' | 'waits' | 'held'>
const statesNow = ({ open }: TalkStanding): Seat['states'] => new Map(open.map(({ turn, asks, ...one }) => [turn, { state: stateOfRun({ ...one, waitsForPerson: asks.length > 0 }) as OpenState, asks }]))
