/** Writes down what a person reads of an answer while the model writes it (CHT-2). The other side of `AnswerReader`. */
import type { AnswerReader, ChatAnswer, LiveEvent } from '../agent-step/index.ts'
import { pause } from '../clock/index.ts'
import type { Clock, RunScope } from '../contracts/index.ts'
import { readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { addTalkEvents, holdTurnOfRun, isAway, listTalkEvents, type NewTalkEvent, noteFirstShown, type Store, takeWriting } from '../store/index.ts'
import { eventsBetween, shownOf } from './shown.ts'
import { type KeptAnswer, TalkTexts } from './texts.ts'

export interface AnswerReaderOptions {
  store: Store
  keys: RuntimeKeys
  clock: Clock
}

/** The database can be away for a moment. What the person sees of an answer is not worth more time: the whole one comes at its end. */
const TRIES_MS = [500, 1_000, 2_000, 4_000, 8_000, 16_000]

/** What stands of an answer now, for whoever goes on with it from here. */
export interface Writing {
  writer: string
  caseKey: Uint8Array
  shown: KeptAnswer
}

/** Makes this one the only one that writes the answer. Null: nobody wants it any more, or nobody can read it. `answered`: it is there. */
export async function beginWriting({ store, keys, clock }: AnswerReaderOptions, { areaId, runId, caseId }: RunScope): Promise<Writing | 'not_wanted' | 'answered' | null> {
  const writer = crypto.randomUUID()
  const found = await store.inArea(areaId, async (tx) => {
    const held = await holdTurnOfRun(tx, runId)
    if (!held) return null
    if (held.isNotWanted) return 'not_wanted'
    if (held.isAnswered) return 'answered'
    await takeWriting(tx, held, writer, clock.now())
    return { shown: held.shown, events: await listTalkEvents(tx, held.conversationId, { turn: held.number, limit: null }), caseKey: await readCaseKey(keys, tx, { areaId, caseId }) }
  }, 'conversations.begin_answer')
  if (found === null || typeof found === 'string') return found
  if (!found.caseKey) return null
  return { writer, caseKey: found.caseKey, shown: await shownOf(new TalkTexts(store.objects), { areaId, runId }, found.caseKey, found.shown, found.events) }
}

export class StoredAnswerReader implements AnswerReader {
  private readonly end = new AbortController()
  readonly enough = this.end.signal
  private readonly texts: TalkTexts
  private readonly told = new Set<string>()
  private writing: Writing | null = null
  /** The person has read some of it already. */
  private hasShown = false

  constructor(
    private readonly options: AnswerReaderOptions,
    private readonly scope: RunScope,
  ) {
    this.texts = new TalkTexts(options.store.objects)
  }

  /** The person has stopped the answer. */
  stop = (): void => this.end.abort()

  async begins(): Promise<void> {
    const found = await this.whenThere(() => beginWriting(this.options, this.scope))
    if (found === 'not_wanted') this.stop()
    this.writing = found && typeof found === 'object' ? found : null
  }

  async show(answer: ChatAnswer): Promise<void> {
    const { store, clock } = this.options
    const { areaId, runId } = this.scope
    const { writing } = this
    if (!writing || this.enough.aborted) return
    const events = await eventsBetween(writing.shown, answer, this.texts, { areaId, runId }, writing.caseKey)
    if (events.length === 0) return
    try {
      const done = await store.inArea(areaId, async (tx) => {
        const held = await holdTurnOfRun(tx, runId)
        if (!held || held.isNotWanted) return 'not_wanted'
        if (held.writer !== writing.writer || held.isAnswered) return 'other_writer'
        const at = clock.now()
        await addTalkEvents(tx, held, events, at)
        if (!this.hasShown && answer.text.trim() !== '') await noteFirstShown(tx, held, at)
        return 'shown'
      }, 'conversations.show')
      if (done === 'shown') {
        writing.shown = answer
        this.hasShown ||= answer.text.trim() !== ''
      }
      else if (done === 'not_wanted') this.stop()
      else this.writing = null
    } catch (error) {
      // the next piece brings this one with it
      if (!isAway(error)) throw error
    }
  }

  async tell({ type, key: call, ...about }: LiveEvent): Promise<void> {
    const { store, clock } = this.options
    const { areaId, runId } = this.scope
    const key = `${type}${'state' in about && (type === 'approval' || type === 'question') ? ` ${about.id} ${about.state}` : ''} ${call}`
    if (this.told.has(key) || this.enough.aborted) return
    const done = await this.whenThere(() => store.inArea(areaId, async (tx) => {
      const held = await holdTurnOfRun(tx, runId)
      if (!held || held.isNotWanted) return 'not_wanted'
      // whoever goes on after a person has decided says how far the conversation has come in between
      const goesOn = 'state' in about && about.state === 'over' ? { after: held.last } : {}
      if (!held.isAnswered) await addTalkEvents(tx, held, [{ type, key, facts: { call, ...about, ...goesOn } } as NewTalkEvent], clock.now())
      return 'told'
    }, 'conversations.tell'))
    if (done === 'not_wanted') this.stop()
    else if (done === 'told') this.told.add(key)
  }

  /** Null: the database is away for longer. */
  private async whenThere<T>(work: () => Promise<T>): Promise<T | null> {
    for (let failures = 0; ; failures++) {
      try {
        return await work()
      } catch (error) {
        if (!isAway(error)) throw error
        const wait = TRIES_MS[failures]
        if (wait === undefined) return null
        try {
          await pause(this.options.clock, wait, this.enough)
        } catch {
          return null
        }
      }
    }
  }
}
