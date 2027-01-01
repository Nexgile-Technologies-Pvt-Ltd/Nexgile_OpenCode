/**
 * What is remembered of each chat about the rules for messages (CTL-13), in a file that no command of an agent sees: which finds are written down already, so
 * that a conversation that goes to the model again and again stands in the record once, and what a person let through. It holds digests, never a value, made
 * with a key of its own that lies beside them. Lines of the record that belong to what it remembers stand in it until they are on their way (`owes`): a kill
 * between the two neither loses one nor makes a second one.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { atomicWriteJson } from '../atomic-json.ts'
import type { HitHere } from './gate.ts'

/** For each chat and all of them, the newest ones stay. */
const MOST_IDS = 20_000
const MOST_PLACES = 20
const MOST_CHATS = 2_000
const WRITE_MS = 1_000

const Ids = z.array(z.string().max(100))
const Book = z.object({ secret: z.string().min(32), owed: z.array(z.custom<HitHere>((one) => typeof (one as HitHere | null)?.id === 'string')).default([]), chats: z.record(z.string(), z.object({ found: Ids, through: Ids, places: z.array(z.string()).default([]) })) })

interface Chat {
  found: Set<string>
  through: Set<string>
  /** Where an agent writes about the chat for itself and what stands there was not looked at since. */
  places: Set<string>
}

export class MessageBook {
  readonly secret: string
  private readonly chats = new Map<string, Chat>()
  private owed: readonly HitHere[]
  private writing: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly file: string, private readonly log?: (fields: Record<string, unknown>) => void) {
    let read: z.infer<typeof Book> | null = null
    try {
      read = Book.parse(JSON.parse(readFileSync(file, 'utf8')))
    } catch (error) {
      if ((error as { code?: string }).code !== 'ENOENT') log?.({ result: 'unreadable', effect: 'what people let through is asked again' })
    }
    this.secret = read?.secret ?? randomBytes(32).toString('base64url')
    this.owed = read?.owed ?? []
    for (const [id, { found, through, places }] of Object.entries(read?.chats ?? {})) this.chats.set(id, { found: new Set(found), through: new Set(through), places: new Set(places) })
    if (!read) this.write()
  }

  through(chat: string): readonly string[] {
    return [...(this.chats.get(chat)?.through ?? [])]
  }

  /** The caller sends `hits` (`sent`) at once. A kill right after somebody said yes must not ask them again. */
  letThrough(chat: string, ids: readonly string[], hits: readonly HitHere[] = []): void {
    add(this.of(chat).through, ids)
    this.owes(hits)
  }

  /** How many of these things nobody wrote down in this chat yet. They are known from now on. */
  isNew(chat: string, rule: string, ids: readonly string[]): number {
    const { found } = this.of(chat)
    const next = ids.map((id) => `${rule.slice(-12)}${id}`).filter((id) => !found.has(id))
    if (next.length > 0) {
      add(found, next)
      this.later()
    }
    return next.length
  }

  /** What an agent writes in this place is looked at again, also after a restart. */
  writesTo(chat: string, place: string): void {
    const { places } = this.of(chat)
    if (places.has(place)) return
    add(places, [place], MOST_PLACES)
    this.write()
  }
  placesOf(chat: string): string[] {
    return [...(this.chats.get(chat)?.places ?? [])]
  }
  chatsWithPlaces(): string[] {
    return [...this.chats].filter(([, { places }]) => places.size > 0).map(([id]) => id)
  }
  cleaned(chat: string, place: string): void {
    if (this.chats.get(chat)?.places.delete(place)) this.later()
  }

  /** These lines of the record are on their way in a moment: a kill from now on forgets neither them nor what they are about. */
  owes(hits: readonly HitHere[]): void {
    this.owed = hits
    this.write()
  }
  sent(): void {
    if (this.owed.length === 0) return
    this.owed = []
    this.later()
  }
  /** A kill from now on forgets nothing. */
  keep(): void {
    if (this.writing) this.write()
  }
  /** What was not on its way when the runner ended. The same line again counts once. */
  takeOwed(send: (hits: HitHere[]) => void): void {
    if (this.owed.length > 0) send([...this.owed])
    this.sent()
  }

  forget(chat: string): void {
    if (this.chats.delete(chat)) this.write()
  }

  stop(): void {
    this.keep()
  }

  private later(): void {
    this.writing ??= setTimeout(() => this.write(), WRITE_MS)
  }

  private of(chat: string): Chat {
    const known = this.chats.get(chat) ?? { found: new Set<string>(), through: new Set<string>(), places: new Set<string>() }
    // the one that was used last stands last
    this.chats.delete(chat)
    this.chats.set(chat, known)
    for (const id of this.chats.keys()) {
      if (this.chats.size <= MOST_CHATS) break
      this.chats.delete(id)
    }
    return known
  }

  private write(): void {
    if (this.writing) clearTimeout(this.writing)
    this.writing = null
    try {
      atomicWriteJson(this.file, { secret: this.secret, ...(this.owed.length > 0 && { owed: this.owed }), chats: Object.fromEntries([...this.chats].map(([id, { found, through, places }]) => [id, { found: [...found], through: [...through], places: [...places] }])) })
    } catch (error) {
      this.log?.({ result: 'not_written', reason: error instanceof Error ? error.name : 'unknown' })
    }
  }
}

function add(to: Set<string>, ids: readonly string[], most = MOST_IDS): void {
  for (const id of ids) to.add(id)
  for (const id of to) {
    if (to.size <= most) break
    to.delete(id)
  }
}
