/**
 * The database in the machine of a hosted Runtime: PostgreSQL with its files on the volume. It begins new, or with what lies there, or with a copy that is brought back first (RDY-7, copies/restore.ts).
 *
 * What cannot get better by another start stops the machine nowhere: a volume without its database, one that PostgreSQL cannot begin with, and copies that are not whole. The platform reads it in the state and
 * brings another copy back.
 */
import { createHmac } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { errorWords, type Log } from '../log.ts'
import { type Passwords, prepareDatabase, type Server, startServer } from '../trial/database.ts'
import { archivingIn, forgetChain } from './copies/keeper.ts'
import { type Counts } from './copies/counts.ts'
import { readAbout } from './copies/base.ts'
import { placeOf } from './copies/place.ts'
import { noteRestored, readRestored, type Restored } from './copies/beside.ts'
import { NotRestored, restoreDatabase, type RestoreFar } from './copies/restore.ts'
import type { Spec } from './settings.ts'
import { databaseMeter } from './storage.ts'

export interface DatabaseAt {
  /** Where the programs of PostgreSQL are. */
  bin: string
  /** Null: the PostgreSQL of the machine. Else an administrator's address of a server, for development and tests. */
  adminUrl: string | null
  name: string
  /** Of the PostgreSQL of the machine. Null: the usual one. */
  port: number | null
}

/** How far a machine is that begins with a copy. */
export interface Brought {
  id: string
  state: 'making' | 'made' | 'failed'
  phase: RestoreFar['phase']
  done: number
  all: number
  /** The moment that the database has now. */
  at: string | null
  /** Files that came back into the bucket of the Runtime. Null: not yet. */
  files: number | null
}

/** Another start of the same machine changes nothing. */
export class Stuck extends Error {
  override readonly name = 'Stuck'
}

const ADMIN = 'hosted_admin'
/** A database whose machine was cut off reads its log first. */
const ANSWERS_MS = 15 * 60_000
/** So often it is tried to begin with what lies there. */
const TRIES = 3

export const passwordsOf = (seed: string): Passwords => {
  const of = (what: string): string => createHmac('sha256', seed).update(`nexgile hosted ${what}`).digest('hex')
  return { admin: of('admin'), owner: of('owner'), program: of('program') }
}

/** A free port of this machine: only this program looks for one here. */
export function freePort(): number {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const { port } = probe
  probe.stop(true)
  return port
}

export interface MachineDatabaseOf {
  /** On the volume. */
  folder: string
  at: DatabaseAt
  tuning: Readonly<Record<string, string | number>>
  log: Log
  signal: AbortSignal
  /** It has ended by itself. */
  onEnd(why: string): void
}

export class MachineDatabase {
  logins: { url: string; ownerUrl: string } | null = null
  measure: (() => Promise<number>) | null = null
  /** Of the database of the Runtime, as a superuser. */
  adminUrl: string | null = null
  /** Nothing can begin with what lies on the volume. */
  lost: 'gone' | 'broken' | null = null
  brought: Brought | null = null
  /** Of the copy that was brought back: what was in it at its moment. */
  counts: Counts | null = null
  private restored: Restored | null = null
  private server: Server | null = null
  private isArchived = false
  private readonly port: number | undefined

  constructor(private readonly o: MachineDatabaseOf) {
    this.port = o.at.port === 0 ? freePort() : (o.at.port ?? undefined)
  }

  /** Whether it is a database of our own, of which there can be copies. */
  get isOwn(): boolean {
    return this.o.at.adminUrl === null
  }

  /** It answers when this ends well. Does nothing when it is there already. */
  async begin(spec: Spec): Promise<void> {
    const isArchived = this.isOwn && spec.copies !== null && spec.use === 'work'
    if (this.logins && isArchived === this.isArchived) return
    const { folder, at: { adminUrl: given, name }, log } = this.o
    // PostgreSQL is told only at its start that its log is copied
    await this.stop()
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const passwords = passwordsOf(spec.seed)
    if (given === null) {
      if (spec.begin.kind === 'there' && !existsSync(join(folder, 'pg'))) {
        this.lost = 'gone'
        throw new Stuck('The volume has no database')
      }
      if (spec.begin.kind === 'copy') await this.bringBack(spec, spec.begin, passwords)
      this.server = await this.start(passwords, isArchived)
      this.isArchived = isArchived
    }
    const adminUrl = given ?? this.server!.adminUrl
    this.logins = await prepareDatabase(adminUrl, name, passwords)
    const own = new URL(adminUrl)
    own.pathname = `/${name}`
    this.adminUrl = own.href
    this.measure = databaseMeter(adminUrl, name, (err) => log.warn('hosted_room_not_measured', errorWords(err)))
    this.lost = null
    this.restored = await readRestored(folder)
    log.info('hosted_database')
  }

  private async start(passwords: Passwords, isArchived: boolean): Promise<Server> {
    const { folder, at: { bin }, tuning, log, signal, onEnd } = this.o
    const wasThere = existsSync(join(folder, 'pg'))
    for (let tries = 1; ; tries++) {
      try {
        const server = await startServer({
          folder, bin, password: passwords.admin, admin: ADMIN, ...(this.port !== undefined && { port: this.port }), answersMs: ANSWERS_MS, signal,
          tuning: { ...tuning, ...(isArchived && archivingIn(folder)) }, onTrouble: (code, says) => log.error('hosted_database_said', { code, says }),
        })
        void server.exited.then((code) => {
          if (this.server === server) onEnd(`the database ended with ${code}`)
        })
        return server
      } catch (err) {
        if (signal.aborted || !wasThere) throw err
        log.error('hosted_database_not_begun', { tries, ...errorWords(err) })
        if (tries === TRIES) {
          this.lost = 'broken'
          throw new Stuck('The database on the volume does not begin', { cause: err })
        }
        await sleep(1_000 * tries, undefined, { signal }).catch(() => {})
      }
    }
  }

  /** A volume that has a database gets no other one, unless this very restore has brought it. */
  private async bringBack({ copies }: Spec, begin: Extract<Spec['begin'], { kind: 'copy' }>, passwords: Passwords): Promise<void> {
    const { folder, at: { bin }, tuning, log, signal } = this.o
    if (!copies) throw new Error('Nobody said where the copies are')
    const { id } = begin
    const place = placeOf(copies.place)
    const known = await readRestored(folder)
    if (existsSync(join(folder, 'pg'))) {
      if (known?.id !== id) throw new Error('This volume has a database, and not the one of this restore')
      this.brought = { id, state: 'made', phase: 'log', done: 1, all: 1, at: known.at, files: known.files }
      this.counts = begin.to.kind === 'point' ? ((await readAbout(place, copies.keys, begin.point))?.counts ?? null) : null
      return
    }
    const mine: Brought = (this.brought = { id, state: 'making', phase: 'copy', done: 0, all: 0, at: null, files: null })
    const began = performance.now()
    try {
      const { point, at } = await restoreDatabase({
        folder, bin, password: passwords.admin, admin: ADMIN, port: this.port ?? freePort(), tuning, place, keys: copies.keys, base: begin.base, pointOf: begin.point, to: begin.to, log, signal,
        onFar: (far) => void Object.assign(mine, far),
        // before the database is in its place: so it is never there without being known as a copy
        isHere: async (moment) => {
          await forgetChain(folder)
          await noteRestored(folder, { id, at: moment.toISOString(), marked: null, files: null })
        },
      })
      this.counts = begin.to.kind === 'point' ? point.counts : null
      Object.assign(mine, { state: 'made', at: at.toISOString() } satisfies Partial<Brought>)
      log.info('hosted_brought_back', { at: mine.at, bytes: mine.all, ms: Math.round(performance.now() - began) })
    } catch (err) {
      if (!(err instanceof NotRestored)) throw err
      mine.state = 'failed'
      log.error('hosted_not_brought_back', errorWords(err))
      throw new Stuck('The copy cannot be brought back', { cause: err })
    }
  }

  /** What stands on the volume about a copy that was brought back. Null: this database never was one. */
  get isCopy(): Readonly<Restored> | null {
    return this.restored
  }

  async note(more: Partial<Restored>): Promise<void> {
    this.restored = await noteRestored(this.o.folder, { ...this.restored!, ...more })
    if (this.brought) this.brought.files = this.restored.files
  }

  async stop(): Promise<void> {
    const { server } = this
    this.server = null
    this.logins = null
    await server?.stop()
  }
}
