/**
 * What people change in an area lies beside the database too, sealed in the object store, which a restore of the database does not take back (#2215). So after a restore the
 * Runtime knows which keys were taken back since the copy, whose data was deleted, and what was stopped. It does these again before anything of the area acts
 * (`apps/agent-runtime/src/again-after-restore.ts`), and names the rest for an operator. docs/agents/restore.md
 *
 * `<area>/since/<life>/<n>.json` is the n-th note of that life of the installation, and `<area>/since/kept/<name>.json` what the record of the area does not say, such as by what
 * somebody is known who has said no. That one goes as soon as it does not hold any more.
 */
import type { Clock, Json } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { SecretUnreadable } from '../secrets/index.ts'
import { openSecret, sealSecret } from '../secrets/stored.ts'
import {
  addChangesSince, areasWithChangesToRead, areasWithNewEvents, type AreaTx, type ChangeSinceRow, eventOfSaidNo, eventsInRecord, followAreaEvents, getObjection, holdChangeNotes, listChangesToRead, listRecoveries,
  noteChangesRead, type ObjectStore, putChangeNotes, sha256, type Store,
} from '../store/index.ts'
import { leftToDo, matters, type NotedChange, personOf, rootOf } from './what-changed.ts'

const AT_ONCE = 1000
const READS_AT_ONCE = 8

interface Note {
  /** The events of the area after this one, up to `to`, were looked at for it. */
  after: number
  to: number
  changes: Array<Omit<NotedChange, 'life'> & { at: string }>
}
interface Sealed {
  keyId: string
  sealed: string
}

export interface ChangesSinceDeps {
  store: Store
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
  /** By what somebody is known who has said this no. Null: it was taken back in the meantime. */
  marksOf(tx: AreaTx, number: number): Promise<Json | null>
}

/** What was read for an area after a restore. */
export interface ChangesRead {
  area: string
  again: number
  look: number
  unreadable: number
}

const LIVES = 'installation/lives.json'
const folderOf = (area: string): string => `${area}/since`
const noteAt = (area: string, life: string, number: number): string => `${folderOf(area)}/${life}/${number}.json`
const keptAt = (area: string, name: string): string => `${folderOf(area)}/kept/${name}.json`
const nameOfObjection = (person: string): string => sha256(`objection ${person}`)
/** The name under which more is kept than the record says. Null: there is no more about it. */
export const keptNameOf = (change: Pick<NotedChange, 'type' | 'digest' | 'details' | 'actor'>): string | null =>
  change.type === 'no.said' ? rootOf(change) : change.type === 'memory.objected' ? nameOfObjection(personOf(change)) : null

export class ChangesSince {
  /** The life that the list of lives has already. */
  private listed: string | null = null

  constructor(private readonly deps: ChangesSinceDeps) {}

  /** Writes down what people have changed since the last time. Every program does it every few seconds, and one of them at a time for each area. */
  async note(life: string): Promise<void> {
    const { store } = this.deps
    await this.listLife(life)
    for (const area of await store.asAdministrator((tx) => areasWithNewEvents(tx), 'changes_since.areas')) {
      while (await store.inArea(area, (tx) => this.noteSome(tx), 'changes_since.note'));
    }
  }

  /** True: there may be more. */
  private async noteSome(tx: AreaTx): Promise<boolean> {
    const at = await holdChangeNotes(tx)
    if (at === null) return false
    const events = await followAreaEvents(tx, { after: at.events, limit: AT_ONCE })
    if (events.length === 0) return false
    const to = events.at(-1)!.number
    const changes = events.filter(matters)
    for (const change of changes) await this.keepMore(tx, change)
    if (changes.length > 0) {
      const note: Note = { after: at.events, to, changes: changes.map(({ number, at, type, actor, details, digest }) => ({ event: number, at: at.toISOString(), type, actor, details, digest })) }
      // before the count: when the program ends in between, the next one writes the same note with what has come since
      await this.seal(tx.area, noteAt(tx.area, at.life, at.notes + 1), `${at.life}/${at.notes + 1}`, note as unknown as Json)
    }
    await putChangeNotes(tx, { events: to, notes: at.notes + (changes.length > 0 ? 1 : 0) })
    return events.length === AT_ONCE
  }

  private async keepMore(tx: AreaTx, change: Pick<NotedChange, 'type' | 'digest' | 'details' | 'actor'>): Promise<void> {
    const { store, marksOf } = this.deps
    const number = Number(change.details.no)
    const person = personOf(change)
    switch (change.type) {
      case 'no.said': {
        const marks = await marksOf(tx, number)
        if (marks !== null) await this.keep(tx.area, rootOf(change), marks)
        break
      }
      case 'no.ended': {
        const said = await eventOfSaidNo(tx, number)
        if (said) await store.objects.delete(keptAt(tx.area, rootOf(said)))
        break
      }
      case 'memory.objected': {
        const objection = await getObjection(tx, person)
        if (objection) await this.keep(tx.area, nameOfObjection(person), objection.values as unknown as Json)
        break
      }
      case 'memory.objection_ended':
        await store.objects.delete(keptAt(tx.area, nameOfObjection(person)))
    }
  }

  private keep(area: string, name: string, more: Json): Promise<void> {
    return this.seal(area, keptAt(area, name), `kept/${name}`, more)
  }

  /** What the record does not say about this change. Null: it does not hold any more, or nobody can open it. */
  async moreOf(area: string, change: Pick<ChangeSinceRow, 'type' | 'details' | 'actor'>): Promise<Json | null> {
    const name = keptNameOf({ ...change, digest: '' })
    return name === null ? null : await this.open(area, keptAt(area, name), `kept/${name}`).catch((err: unknown) => {
      if (err instanceof SecretUnreadable) return null
      throw err
    })
  }

  /** After a restore: reads what the copy does not know, and writes down what is to be done again and what a person looks at. */
  async read(): Promise<ChangesRead[]> {
    const { store } = this.deps
    const areas = await store.asAdministrator((tx) => areasWithChangesToRead(tx), 'changes_since.to_read')
    if (areas.length === 0) return []
    const lives = await this.lives()
    const done: ChangesRead[] = []
    for (const area of areas) {
      const read = await this.readArea(area, lives)
      if (read) done.push(read)
    }
    return done
  }

  private async readArea(area: string, lives: readonly string[]): Promise<ChangesRead | null> {
    const { store, clock } = this.deps
    const asked = await store.inArea(area, (tx) => listChangesToRead(tx), 'changes_since.asked')
    /** From which note on, by the life. */
    const from = new Map<string, number>()
    for (const { life, after } of asked) {
      const place = lives.indexOf(life)
      for (const one of place < 0 ? [life] : lives.slice(place)) from.set(one, Math.min(one === life ? after : 0, from.get(one) ?? Infinity))
    }
    const order = [...from.keys()]
    const found: Array<Omit<NotedChange, 'at'> & { at: Date }> = []
    let unreadable = 0
    for (const [life, after] of from) {
      const notes = await this.notesOf(area, life, after)
      unreadable += notes.unreadable
      for (const { changes } of notes.list) found.push(...changes.map((change) => ({ ...change, at: new Date(change.at), life })))
    }
    return await store.inArea(area, async (tx) => {
      // what has begun since is read in the next round
      const mine = await listChangesToRead(tx, { hold: true })
      const recovery = (await listRecoveries(tx, 1))[0]
      if (mine.length !== asked.length || !recovery) return null
      const known = await eventsInRecord(tx, found.map(({ event, digest }) => ({ number: event, digest })))
      const fresh = found.filter(({ digest }) => !known.has(digest)).sort((a, b) => a.at.getTime() - b.at.getTime() || order.indexOf(a.life) - order.indexOf(b.life) || a.event - b.event)
      const left = leftToDo(fresh)
      await addChangesSince(tx, recovery.id, left.map(({ does, digest, ...change }) => ({
        ...change, details: change.type === 'no.said' ? { ...change.details, again: rootOf({ digest, details: change.details }) } : change.details, state: does === 'again' ? 'to_do' : 'look',
      })))
      for (const { askedAt } of mine) await noteChangesRead(tx, { askedAt, at: clock.now(), unreadable: askedAt === mine.at(-1)!.askedAt ? unreadable : 0 })
      const again = left.filter(({ does }) => does === 'again').length
      return { area, again, look: left.length - again, unreadable }
    }, 'changes_since.read')
  }

  /** The notes of a life after this one. `unreadable`: how many nobody can open, or are missing in between. */
  private async notesOf(area: string, life: string, after: number): Promise<{ list: Note[]; unreadable: number }> {
    const list: Note[] = []
    let unreadable = 0
    for (let next = after + 1; ; next += READS_AT_ONCE) {
      const some = await Promise.all(Array.from({ length: READS_AT_ONCE }, async (_, more) => {
        try {
          return (await this.open(area, noteAt(area, life, next + more), `${life}/${next + more}`)) as Note | null
        } catch (err) {
          if (err instanceof SecretUnreadable) return 'unreadable' as const
          throw err
        }
      }))
      for (const note of some) {
        if (note === null) return { list, unreadable }
        if (note === 'unreadable') unreadable++
        else list.push(note)
      }
    }
  }

  private async seal(area: string, at: string, name: string, value: Json): Promise<void> {
    const { store, keys } = this.deps
    const { ciphertext, keyId } = sealSecret(keys, ['changes_since', area, name], JSON.stringify(value))
    await store.objects.put(at, new TextEncoder().encode(JSON.stringify({ keyId, sealed: Buffer.from(ciphertext).toString('base64') } satisfies Sealed)))
  }
  private async open(area: string, at: string, name: string): Promise<Json | null> {
    const { store, keys } = this.deps
    const bytes = await store.objects.get(at)
    if (bytes === null) return null
    const { keyId, sealed } = JSON.parse(new TextDecoder().decode(bytes)) as Sealed
    return JSON.parse(openSecret(keys, ['changes_since', area, name], { ciphertext: Buffer.from(sealed, 'base64'), keyId })) as Json
  }

  /** The lives of this installation, the oldest first. A life in which nobody has opened an area is in no mark, and people take keys back in it all the same. */
  private async lives(): Promise<string[]> {
    const bytes = await this.deps.store.objects.get(LIVES)
    return bytes === null ? [] : (JSON.parse(new TextDecoder().decode(bytes)) as { lives: string[] }).lives
  }
  private async listLife(life: string): Promise<void> {
    if (this.listed === life) return
    const { objects }: { objects: ObjectStore } = this.deps.store
    const lives = await this.lives()
    if (!lives.includes(life)) await objects.put(LIVES, new TextEncoder().encode(JSON.stringify({ lives: [...lives, life].slice(-MOST_LIVES) })))
    this.listed = life
  }
}

const MOST_LIVES = 200
