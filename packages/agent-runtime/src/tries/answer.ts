/** How far the answer of a chat with a draft is (CHT-6): its words as they are written, on what they rest, what it has put beside the chat (TLK-1), and how long its tools worked. */
import { startOf, startOfMaybe } from '@nexgile/agent-spec/cut'
import { TRY_LIMITS as L, type TrySheet, type TrySheetAbout, type TrySource, type TryTalk, type TryToldInput } from '@nexgile/agent-spec/studio-link'
import type { Clock } from '../contracts/index.ts'
import { FileParts } from '../files/index.ts'
import { type KeptAnswer, NOTHING_SHOWN, Sheets, TalkTexts, withEvents, withoutLostSources } from '../conversations/index.ts'
import { bytesOf, fileOfCase } from '../people/case-files.ts'
import { readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { getTurnOfRun, listTalkEvents, type Store, type TalkEventRow } from '../store/index.ts'
import { readTold } from './told.ts'

/** Bytes of a picture that goes to Studio with the sheet that shows it. As text, it is a third longer. */
const MOST_OF_A_PICTURE = 2.5 * 1024 * 1024
/** Whoever tries a draft reads the signs of what the area hides, and not the values. */
const asKept = async (text: string): Promise<string> => text

export interface AnswerLook {
  talk: TryTalk
  /** By the key of each tool that is over. */
  ms: Map<string, number>
  /** The same for the numbers of their answers in the record. */
  receipts: Map<string, string>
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
  private readonly sheets: Sheets
  private conversation: string | null = null
  private caseKey: Uint8Array | null = null
  private written: KeptAnswer = NOTHING_SHOWN
  /** The number of the last event that was read. */
  private after = 0
  private firstWordMs: number | null = null
  private readonly waits = new Waits()

  constructor(
    private readonly options: { store: Store; keys: RuntimeKeys; clock: Pick<Clock, 'now'> },
    private readonly of: { areaId: string; runId: string; caseId: string },
  ) {
    this.texts = new TalkTexts(options.store.objects)
    this.sheets = new Sheets({ ...options, texts: this.texts })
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
    this.conversation = turn.conversationId
    const sheets = await this.sheets.ofTurn(areaId, { id: turn.conversationId, caseId }, turn.number, asKept)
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
        text: startOf(answer.text, L.answer), by: answer.by ?? 'agent',
        sources: answer.sources.slice(0, L.perStep).map(({ number, title, tool, receipt, document }): TrySource => ({
          number, title: startOf(title, 300), tool: startOf(tool, 300), key: tools.find(({ id }) => id === receipt)?.call ?? null,
          document: document ? { address: startOf(document.address, 2_000), version: startOf(document.version, 300), places: (document.places ?? []).slice(0, 10) } : null,
        })),
        firstWordMs: this.firstWordMs, waitedMs: this.waits.ms,
        ...(sheets.length > 0 && { sheets: sheets.slice(-L.perStep).map(({ sheet, version, kind, title, by, basedOn, at }): TrySheetAbout => ({ sheet, version, kind, title: startOfMaybe(title, 300) ?? null, by, basedOn, at: at.toISOString() })) }),
      },
      receipts: new Map(tools.flatMap(({ call, id }) => (id ? [[call, id] as const] : []))),
      ms: new Map(tools.flatMap(({ call, ms }) => (ms === null ? [] : [[call, Math.round(ms)] as const]))),
    }
  }

  /** What stands in this version, with the picture that it shows. Null: nobody can read it any more. */
  async sheet({ sheet, version }: Pick<TrySheetAbout, 'sheet' | 'version'>): Promise<TrySheet | null> {
    const { store, keys } = this.options
    const { areaId, caseId } = this.of
    const content = this.conversation && (await this.sheets.contentOf(areaId, { id: this.conversation, caseId }, sheet, version, asKept))
    if (!content) return null
    if (content.kind !== 'picture') return { content }
    const found = await store.inArea(areaId, (tx) => fileOfCase(tx, caseId, content.file), 'tries.picture')
    const bytes = found && (found.ofRun ?? found.ofAnswer)!.size <= MOST_OF_A_PICTURE ? await bytesOf(new FileParts({ objects: store.objects, keys }), store, areaId, found) : null
    return { content, ...(bytes && { picture: Buffer.from(bytes).toString('base64') }) }
  }

  /** What its model was given for the last call. Null: none was asked yet. */
  told(): Promise<TryToldInput | null> {
    return this.caseKey ? readTold(this.options.store.objects, this.of, this.caseKey) : Promise.resolve(null)
  }
}
