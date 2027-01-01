/** What was said in a conversation, as it lies in the database: encrypted with the key of its case, and bound to the run of its message. */
import type { SheetContent } from '@nexgile/agent-spec/sheets'
import type { AnswerSource, ChatAnswer, ChatSummary } from '../agent-step/index.ts'
import type { JsonObject } from '../contracts/index.ts'
import { CannotDecrypt } from '../record/case-keys.ts'
import { closePrivate, openPrivate, PrivatePartLost } from '../record/private-part.ts'
import type { OpenSheet, SheetHead } from '../sheets/types.ts'
import type { ObjectStore } from '../store/index.ts'
import type { AnswerSteps } from './steps.ts'

/** What a person has written, with the signs of what the area hides. */
export interface SaidText {
  text: string
  /** Those that came with it. Left out: none did. */
  files?: SaidFile[]
  /** What others have written before it where it was written, such as in the thread of a chat program. Left out: nobody did, or it came from the Console. */
  before?: SaidBefore[]
  /** What the person had open beside the chat while they wrote. Left out: nothing. */
  sheet?: OpenSheet
}
export interface SaidBefore {
  /** What the writer is called there. */
  by: string
  /** ISO 8601 */
  at: string
  text: string
  /** Its name in the memory service of another company, where somebody has added it to this conversation (`outside.ts`). Left out: it comes from the thread of a chat program. */
  id?: string
}
export interface SaidFile {
  id: string
  /** What it was called where it came from. */
  name: string
  /** What a look into it has found: `application/pdf`. */
  type: string
  size: number
  /** Of one that was handed in as a link and whose bytes are not here: how people call the system in which it lies. */
  staysIn?: string
}

/** A piece of an answer that is being written: from this character on, the answer is `text`. */
export type AnswerPiece = { from: number; text: string }

/** An answer as it lies in its turn. */
export interface KeptAnswer extends ChatAnswer {
  /** What the agent did for it. Left out: nothing that anybody was told. */
  steps?: AnswerSteps
}

type What = 'said' | 'answered' | 'title' | 'shown' | 'piece' | 'source' | 'summary' | 'heard' | 'sheet' | 'sheet_head'
type Place = { areaId: string; runId: string }

export class TalkTexts {
  constructor(private readonly objects: ObjectStore) {}

  closeSaid = (place: Place, key: Uint8Array, said: SaidText): Promise<Uint8Array> => this.close(place, key, 'said', said as unknown as JsonObject)
  closeAnswer = (place: Place, key: Uint8Array, answer: KeptAnswer): Promise<Uint8Array> => this.close(place, key, 'answered', answer as unknown as JsonObject)
  /** What a person has read of an answer that did not come to its end. */
  closeShown = (place: Place, key: Uint8Array, shown: KeptAnswer): Promise<Uint8Array> => this.close(place, key, 'shown', shown as unknown as JsonObject)
  closePiece = (place: Place, key: Uint8Array, piece: AnswerPiece): Promise<Uint8Array> => this.close(place, key, 'piece', piece)
  closeSource = (place: Place, key: Uint8Array, source: AnswerSource): Promise<Uint8Array> => this.close(place, key, 'source', source as unknown as JsonObject)
  /** `place`: the run of its row. */
  closeSummary = (place: Place, key: Uint8Array, summary: ChatSummary): Promise<Uint8Array> => this.close(place, key, 'summary', summary as unknown as JsonObject)
  /** A version of a sheet, and what a list says of it. `place`: the run of its row. */
  closeSheet = async (place: Place, key: Uint8Array, head: SheetHead, content: SheetContent): Promise<{ head: Uint8Array; body: Uint8Array }> => ({ head: await this.close(place, key, 'sheet_head', head as unknown as JsonObject), body: await this.close(place, key, 'sheet', content as unknown as JsonObject) })
  /** `place`: the first run of the conversation. */
  closeTitle = (place: Place, key: Uint8Array, title: string): Promise<Uint8Array> => this.close(place, key, 'title', { title })

  /** What others have added in another place. `place`: the first run of the conversation. */
  closeHeard = (place: Place, key: Uint8Array, heard: SaidBefore): Promise<Uint8Array> => this.close(place, key, 'heard', heard as unknown as JsonObject)

  /** These give null for what nobody can read any more: it was deleted, or its key or its bytes are lost. */
  openSaid = async (place: Place, key: Uint8Array | null, bytes: Uint8Array): Promise<SaidText | null> => (await this.open(place, key, 'said', bytes)) as unknown as SaidText | null
  openAnswer = async (place: Place, key: Uint8Array | null, bytes: Uint8Array): Promise<KeptAnswer | null> => (await this.open(place, key, 'answered', bytes)) as unknown as KeptAnswer | null
  openShown = async (place: Place, key: Uint8Array | null, bytes: Uint8Array): Promise<KeptAnswer | null> => (await this.open(place, key, 'shown', bytes)) as unknown as KeptAnswer | null
  openPiece = async (place: Place, key: Uint8Array | null, bytes: Uint8Array): Promise<AnswerPiece | null> => (await this.open(place, key, 'piece', bytes)) as unknown as AnswerPiece | null
  openSource = async (place: Place, key: Uint8Array | null, bytes: Uint8Array): Promise<AnswerSource | null> => (await this.open(place, key, 'source', bytes)) as unknown as AnswerSource | null
  openSummary = async (place: Place, key: Uint8Array | null, bytes: Uint8Array): Promise<ChatSummary | null> => (await this.open(place, key, 'summary', bytes)) as unknown as ChatSummary | null
  openHeard = async (place: Place, key: Uint8Array | null, bytes: Uint8Array): Promise<SaidBefore | null> => (await this.open(place, key, 'heard', bytes)) as unknown as SaidBefore | null
  openSheetHead = async (place: Place, key: Uint8Array | null, bytes: Uint8Array): Promise<SheetHead | null> => (await this.open(place, key, 'sheet_head', bytes)) as unknown as SheetHead | null
  openSheet = async (place: Place, key: Uint8Array | null, bytes: Uint8Array): Promise<SheetContent | null> => (await this.open(place, key, 'sheet', bytes)) as unknown as SheetContent | null
  openTitle = async (place: Place, key: Uint8Array | null, bytes: Uint8Array | null): Promise<string | null> => (bytes === null ? null : (((await this.open(place, key, 'title', bytes))?.title as string | undefined) ?? null))

  private close(place: Place, key: Uint8Array, what: What, fields: JsonObject): Promise<Uint8Array> {
    return closePrivate(this.objects, place, eventOf(what), key, fields)
  }

  private async open(place: Place, key: Uint8Array | null, what: What, bytes: Uint8Array): Promise<JsonObject | null> {
    if (key === null || bytes.length === 0) return null
    try {
      return await openPrivate(this.objects, place, eventOf(what), key, bytes)
    } catch (error) {
      if (error instanceof CannotDecrypt || error instanceof PrivatePartLost) return null
      throw error
    }
  }
}

/** No event of the record has such a name, so none of its parts opens here, and none of these there. */
const eventOf = (what: What): string => `conversation.${what}`
