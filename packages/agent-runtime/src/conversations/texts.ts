/** What was said in a conversation, as it lies in the database: encrypted with the key of its case, and bound to the run of its message. */
import type { AnswerSource, ChatAnswer } from '../agent-step/index.ts'
import type { JsonObject } from '../contracts/index.ts'
import { CannotDecrypt } from '../record/case-keys.ts'
import { closePrivate, openPrivate, PrivatePartLost } from '../record/private-part.ts'
import type { ObjectStore } from '../store/index.ts'

/** What a person has written, with the signs of what the area hides. */
export interface SaidText {
  text: string
  /** Those that came with it. Left out: none did. */
  files?: SaidFile[]
}
export interface SaidFile {
  id: string
  /** What it was called where it came from. */
  name: string
  /** What a look into it has found: `application/pdf`. */
  type: string
  size: number
}

type What = 'said' | 'answered' | 'title'
type Place = { areaId: string; runId: string }

export class TalkTexts {
  constructor(private readonly objects: ObjectStore) {}

  closeSaid = (place: Place, key: Uint8Array, said: SaidText): Promise<Uint8Array> => this.close(place, key, 'said', said as unknown as JsonObject)
  closeAnswer = (place: Place, key: Uint8Array, answer: ChatAnswer): Promise<Uint8Array> => this.close(place, key, 'answered', answer as unknown as JsonObject)
  /** `place`: the first run of the conversation. */
  closeTitle = (place: Place, key: Uint8Array, title: string): Promise<Uint8Array> => this.close(place, key, 'title', { title })

  /** These give null for what nobody can read any more: it was deleted, or its key or its bytes are lost. */
  openSaid = async (place: Place, key: Uint8Array | null, bytes: Uint8Array): Promise<SaidText | null> => (await this.open(place, key, 'said', bytes)) as unknown as SaidText | null
  openAnswer = async (place: Place, key: Uint8Array | null, bytes: Uint8Array): Promise<{ text: string; sources: AnswerSource[] } | null> => (await this.open(place, key, 'answered', bytes)) as unknown as ChatAnswer | null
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
