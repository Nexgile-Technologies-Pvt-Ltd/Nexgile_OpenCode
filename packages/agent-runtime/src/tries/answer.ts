/** How far the answer of a chat with a draft is (CHT-6): its words as they are written, on what they rest, and how long its tools worked. */
import { TRY_LIMITS as L, type TrySource, type TryTalk, type TryToldInput } from '@nexgile/agent-spec/studio-link'
import { type KeptAnswer, NOTHING_SHOWN, TalkTexts, withEvents, withoutLostSources } from '../conversations/index.ts'
import { readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { getTurnOfRun, listTalkEvents, type Store, type TalkEventRow } from '../store/index.ts'
import { readTold } from './told.ts'

export interface AnswerLook {
  talk: TryTalk
  /** By the key of each tool that is over. */
  ms: Map<string, number>
}

/** The time in which at least one person was asked and had not answered. */
class Waits {
  ms = 0
  private readonly open = new Set<string>()
  private since = 0

  see({ type, facts, at }: TalkEventRow): void {
    if (type !== 'approval' && type !== 'question') return
    const wasWaiting = this.open.size > 0
    if (facts.state === 'open') this.open.add(facts.id)
    else this.open.delete(facts.id)
    if (!wasWaiting && this.open.size > 0) this.since = at.getTime()
    if (wasWaiting && this.open.size === 0) this.ms += at.getTime() - this.since
  }
}

export class AnswerOfTry {
  private readonly texts: TalkTexts
  private caseKey: Uint8Array | null = null
  private written: KeptAnswer = NOTHING_SHOWN
  /** The number of the last event that was read. */
  private after = 0
  private firstWordMs: number | null = null
  private readonly waits = new Waits()

  constructor(
    private readonly options: { store: Store; keys: RuntimeKeys },
    private readonly of: { areaId: string; runId: string; caseId: string },
  ) {
    this.texts = new TalkTexts(options.store.objects)
  }

  /** Null: there is nothing of it that anybody can read. */
  async look(): Promise<AnswerLook | null> {
    const { store, keys } = this.options
    const { areaId, runId, caseId } = this.of
    const found = await store.inArea(areaId, async (tx) => {
      const turn = await getTurnOfRun(tx, runId)
      if (!turn) return null
      this.caseKey ??= await readCaseKey(keys, tx, { areaId, caseId })
      return { turn, events: await listTalkEvents(tx, turn.conversationId, { turn: turn.number, after: this.after, limit: null }) }
    }, 'tries.answer')
    if (!found || !this.caseKey) return null
    const { turn, events } = found
    this.written = await withEvents(this.texts, { areaId, runId }, this.caseKey, this.written, events)
    this.after = events.at(-1)?.number ?? this.after
    for (const event of events) {
      this.waits.see(event)
      if (event.type === 'text') this.firstWordMs ??= Math.max(0, event.at.getTime() - turn.saidAt.getTime() - this.waits.ms)
    }
    const answer = (turn.answered && (await this.texts.openAnswer({ areaId, runId }, this.caseKey, turn.answered))) || { ...this.written, ...withoutLostSources(this.written) }
    const tools = answer.steps?.tools ?? []
    return {
      talk: {
        text: answer.text.slice(0, L.answer), by: answer.by ?? 'agent',
        sources: answer.sources.slice(0, L.perStep).map(({ number, title, tool, receipt, document }): TrySource => ({
          number, title: title.slice(0, 300), tool: tool.slice(0, 300), key: tools.find(({ id }) => id === receipt)?.call ?? null,
          document: document ? { address: document.address.slice(0, 2_000), version: document.version.slice(0, 300), places: (document.places ?? []).slice(0, 10) } : null,
        })),
        firstWordMs: this.firstWordMs, waitedMs: this.waits.ms,
      },
      ms: new Map(tools.flatMap(({ call, ms }) => (ms === null ? [] : [[call, Math.round(ms)] as const]))),
    }
  }

  /** What its model was given for the last call. Null: none was asked yet. */
  told(): Promise<TryToldInput | null> {
    return this.caseKey ? readTold(this.options.store.objects, this.of, this.caseKey) : Promise.resolve(null)
  }
}
