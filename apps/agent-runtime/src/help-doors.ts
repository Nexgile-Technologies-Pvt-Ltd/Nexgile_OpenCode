/**
 * Who of those who run this Runtime for somebody else may look into it (RDY-8, docs/agents/hosted-runtime.md#support). Only the machine of a hosted Runtime has these doors; every other Runtime has none.
 *
 * - **An administrator here opens one.** Outside, an Owner asked for it, for one person, with a reason and for some hours. Here it opens when an administrator says yes, and each yes counts for the area of that
 *   administrator alone: a text of another area stays shut.
 * - **This program counts the time** at each look, so a door closes also when nobody outside is there any more. It never opens again.
 * - **What happens to it stands in the record of each area that said yes**, before it holds, and each look before the answer goes out.
 */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import type { AreaActor, Store } from '@nexgile/agent-runtime/store'
import { z } from 'zod'

const HOUR = 3_600_000
/** One that is over is shown for so long. The record has it for ever. */
const SHOWN_MS = 30 * 24 * HOUR
const MOST = 200
const MOST_WAITING = 500

const Name = z.string().trim().min(1).max(200)
/** As the platform says it. */
export const ToldDoor = z.object({
  id: z.uuid(), person: Name, reason: z.string().max(500), withTexts: z.boolean(), areas: z.array(z.string().max(63)).max(50), hours: z.number().int().min(1).max(8), askedBy: Name.nullable(), askedAt: z.iso.datetime(),
  /** Why it is over outside. Null: it is not. */
  ended: z.string().max(30).nullable(),
})
export type ToldDoor = z.output<typeof ToldDoor>
export const ToldDoors = z.object({ doors: z.array(ToldDoor).max(100) })

export const HELP_ENDS = ['administrator', 'refused', 'time', 'outside'] as const
export type HelpEnd = (typeof HELP_ENDS)[number]
const Actor = z.discriminatedUnion('kind', [z.object({ kind: z.literal('person'), id: z.string() }), z.object({ kind: z.literal('access_key'), id: z.string() }), z.object({ kind: z.literal('system') })])
const Details = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
const Kept = z.object({
  id: z.uuid(), person: z.string(), reason: z.string(), withTexts: z.boolean(), areas: z.array(z.string()), hours: z.number(), askedBy: z.string().nullable(), askedAt: z.iso.datetime(),
  state: z.enum(['asked', 'open', 'ended']), openedAt: z.iso.datetime().nullable(), until: z.iso.datetime().nullable(), endedAt: z.iso.datetime().nullable(), endedWhy: z.enum(HELP_ENDS).nullable(),
  /** The areas whose administrators said yes. */
  yes: z.array(z.string()),
  looks: z.number(), lookedAt: z.iso.datetime().nullable(),
  /** What the records of these areas do not have yet, because the Runtime did not run when it ended. */
  unwritten: z.array(z.object({ area: z.string(), type: z.string(), actor: Actor, details: Details })),
})
export type HelpDoor = z.output<typeof Kept>
/** What the platform hears. Who said yes is not in it: that stands here, in the record of the area. */
export interface DoorSaid {
  id: string
  state: HelpDoor['state']
  openedAt: string | null
  until: string | null
  endedWhy: 'administrator' | 'refused' | 'time' | null
}

export const HELP_LOOKS = ['numbers', 'log', 'runs', 'run', 'conversations', 'conversation'] as const
export type HelpLook = (typeof HELP_LOOKS)[number]
/** Those that show texts of an area. */
const TEXTS: ReadonlySet<HelpLook> = new Set(['runs', 'run', 'conversations', 'conversation'])
export interface LookAsked {
  what: HelpLook
  area: string | null
  id: string | null
}
export type NoLook = 'closed' | 'no_texts' | 'no_area'

export interface HelpDoorsOf {
  /** On the volume: it outlives the machine. */
  file: string
  clock: Pick<Clock, 'now'>
  /** Null: the Runtime does not run now. Then nothing opens, and nothing can be looked at. */
  store(): Store | null
  /** Areas with nothing of the customer in them: the one in which it is looked whether the Runtime works. */
  without: readonly string[]
}

const NOBODY: AreaActor = { kind: 'system' }

export class HelpDoors {
  private doors: HelpDoor[]
  /** One change after the other. */
  private line: Promise<unknown> = Promise.resolve()

  constructor(private readonly of: HelpDoorsOf) {
    this.doors = readDoors(of.file)
  }

  /** Whether its administrators decide about doors. */
  isIn(area: string): boolean {
    return !this.of.without.includes(area)
  }

  private inLine<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.line.then(work, work)
    this.line = mine.catch(() => {})
    return mine
  }

  private now(): number {
    return this.of.clock.now().getTime()
  }

  private isOpen(door: HelpDoor): boolean {
    return door.state === 'open' && Date.parse(door.until!) > this.now()
  }

  /** The list of outside: what is new waits for a yes, and what is not in it any more, or over there, is over here. */
  hear(told: readonly ToldDoor[]): Promise<{ doors: DoorSaid[] }> {
    return this.inLine(async () => {
      await this.lookAtTime()
      const wanted = new Map(told.map((one) => [one.id, one]))
      for (const door of this.doors) if (door.state !== 'ended' && wanted.get(door.id)?.ended !== null) await this.end(door, 'outside', NOBODY)
      const at = new Date(this.now()).toISOString()
      const known = new Set(this.doors.map(({ id }) => id))
      const news = told.filter(({ id }) => !known.has(id)).map(({ ended, ...one }): HelpDoor => ({
        ...one, areas: [...new Set(one.areas)].sort(), state: ended === null ? 'asked' : 'ended', openedAt: null, until: null, endedAt: ended === null ? null : at, endedWhy: ended === null ? null : 'outside', yes: [], looks: 0, lookedAt: null, unwritten: [],
      }))
      if (news.length > 0) this.save([...news, ...this.doors])
      const all = new Map(this.doors.map((one) => [one.id, one]))
      return {
        doors: told.map(({ id }) => {
          const { state, openedAt, until, endedWhy } = all.get(id)!
          return { id, state, openedAt, until, endedWhy: endedWhy === 'outside' ? null : endedWhy }
        }),
      }
    })
  }

  /** Those that an administrator of this area decides about, the newest first. One with texts belongs to the areas that it names, every other one to all. */
  listFor(area: string): HelpDoor[] {
    const now = this.now()
    return this.doors
      .filter((one) => belongsTo(one, area))
      .map((one) => (one.state === 'open' && Date.parse(one.until!) <= now ? { ...one, state: 'ended', endedAt: one.until, endedWhy: 'time' } : one))
  }

  /** An administrator of this area says yes. Null: there is no such door for the area. */
  open(area: string, id: string, by: AreaActor): Promise<HelpDoor | 'over' | null> {
    return this.change(area, id, async (door) => {
      if (door.yes.includes(area)) return door
      const at = new Date(this.now())
      const until = door.until ?? new Date(at.getTime() + door.hours * HOUR).toISOString()
      await this.note([area], 'help.opened', by, { door: door.id, person: door.person, reason: door.reason, withTexts: door.withTexts, until, askedBy: door.askedBy })
      return this.replace({ ...door, state: 'open', openedAt: door.openedAt ?? at.toISOString(), until, yes: [...door.yes, area].sort() })
    })
  }

  /** An administrator of this area says no, or ends it. */
  close(area: string, id: string, by: AreaActor): Promise<HelpDoor | 'over' | null> {
    return this.change(area, id, (door) => this.end(door, door.state === 'asked' ? 'refused' : 'administrator', by, area))
  }

  /** Before anything is shown: whether it may be, and then it stands in the record. */
  look(id: string, { what, area, id: about }: LookAsked): Promise<HelpDoor | NoLook> {
    return this.inLine(async () => {
      await this.lookAtTime()
      const door = this.doors.find((one) => one.id === id)
      if (!door || !this.isOpen(door)) return 'closed'
      const isText = TEXTS.has(what)
      if (isText && !door.withTexts) return 'no_texts'
      if (isText && (area === null || !door.areas.includes(area) || !door.yes.includes(area))) return 'no_area'
      const areas = isText ? [area!] : door.yes
      const details = { door: door.id, person: door.person, what, ...(isText && about !== null && { about }) }
      const seen = { ...door, looks: door.looks + 1, lookedAt: new Date(this.now()).toISOString() }
      try {
        await this.note(areas, 'help.looked', NOBODY, details)
      } catch (err) {
        // how the machine is and its log matter most when the Runtime does not run. What was seen then waits on the volume for the record
        if (isText || door.unwritten.length + areas.length > MOST_WAITING) throw err
        return this.replace({ ...seen, unwritten: [...door.unwritten, ...areas.map((one) => this.later(one, 'help.looked', NOBODY, details))] })
      }
      return this.replace(seen)
    })
  }

  private change(area: string, id: string, work: (door: HelpDoor) => Promise<HelpDoor>): Promise<HelpDoor | 'over' | null> {
    return this.inLine(async () => {
      await this.lookAtTime()
      const door = this.doors.find((one) => one.id === id && belongsTo(one, area))
      return door ? (door.state === 'ended' ? 'over' : work(door)) : null
    })
  }

  /** What is over by the clock is written down as that, and what could not be written down when it happened. */
  private async lookAtTime(): Promise<void> {
    for (const door of this.doors) if (door.state === 'open' && !this.isOpen(door)) await this.end(door, 'time', NOBODY)
    for (const door of this.doors) if (door.unwritten.length > 0) await this.writeWhatWaits(door)
  }

  /** `area`: of the administrator who did it, whose record has it also when nobody there said yes. */
  private async end(door: HelpDoor, why: HelpEnd, by: AreaActor, area?: string): Promise<HelpDoor> {
    const areas = [...new Set([...door.yes, ...(area === undefined ? [] : [area])])].sort()
    const [type, details] = [why === 'refused' ? 'help.refused' : 'help.ended', { door: door.id, person: door.person, why, looks: door.looks }]
    // it is shut first: that nobody can write it down at this moment must not hold it open
    return this.writeWhatWaits(this.replace({ ...door, state: 'ended', endedAt: why === 'time' ? door.until : new Date(this.now()).toISOString(), endedWhy: why, unwritten: [...door.unwritten, ...areas.map((one) => this.later(one, type, by, details))] }))
  }

  /** The time of an event in the record is the one at which it is written, so this one says when it was. */
  private later(area: string, type: string, actor: AreaActor, details: z.output<typeof Details>): HelpDoor['unwritten'][number] {
    return { area, type, actor, details: { ...details, at: new Date(this.now()).toISOString() } }
  }

  private async writeWhatWaits(door: HelpDoor): Promise<HelpDoor> {
    let now = door
    for (const { area, type, actor, details } of door.unwritten) {
      try {
        await this.note([area], type, actor, details)
      } catch {
        return now
      }
      now = this.replace({ ...now, unwritten: now.unwritten.slice(1) })
    }
    return now
  }

  private async note(areas: readonly string[], type: string, actor: AreaActor, details: z.output<typeof Details>): Promise<void> {
    const store = this.of.store()
    if (!store) throw new Error('The Runtime does not run now, so nothing can be written into its record')
    for (const area of areas) await store.inArea(area, (tx) => addAreaEvent(tx, this.of.clock, { type, v: 1, actor, details }), 'help.note')
  }

  private replace(door: HelpDoor): HelpDoor {
    this.save(this.doors.map((one) => (one.id === door.id ? door : one)))
    return door
  }

  private save(doors: readonly HelpDoor[]): void {
    const before = this.now() - SHOWN_MS
    const kept = doors.filter(({ endedAt }) => endedAt === null || Date.parse(endedAt) > before).slice(0, MOST)
    writeDoors(this.of.file, kept)
    this.doors = kept
  }
}

const belongsTo = ({ withTexts, areas }: HelpDoor, area: string): boolean => !withTexts || areas.includes(area)

/** Whole or not at all, and on the disk before anybody hears of it. */
function writeDoors(file: string, doors: readonly HelpDoor[]): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const half = `${file}.half`
  const handle = openSync(half, 'w', 0o600)
  try {
    writeSync(handle, JSON.stringify({ doors }))
    fsyncSync(handle)
  } finally {
    closeSync(handle)
  }
  renameSync(half, file)
}

/** A file that nobody can read opens nothing. */
function readDoors(file: string): HelpDoor[] {
  try {
    return z.object({ doors: z.array(Kept) }).parse(JSON.parse(readFileSync(file, 'utf8'))).doors
  } catch {
    return []
  }
}
