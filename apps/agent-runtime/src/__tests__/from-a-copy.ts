/**
 * An installation of the tests whose database comes back from a copy, as after a restore from a backup (docs/agents/restore.md), while everything
 * outside of it goes on from where it was: its objects, other systems, browsers in boxes.
 */
import { SQL } from 'bun'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { SILENT_AFTER_MS } from '@nexgile/agent-runtime/recovery'
import { addSignIn, sha256 } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { cookieName, newSessionToken } from '../sign-in/session.ts'
import { call, type TestCaller } from './callers.ts'
import type { TestInstallation } from './test-program.ts'

const nameOf = (url: string) => new URL(url).pathname.slice(1)

export class FromACopy {
  /** The clock of the programs: it can go ahead. */
  readonly clock: Clock = { now: () => new Date(Date.now() + this.ahead), waitUntil: systemClock.waitUntil }
  private ahead = 0
  private readonly admin = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  private readonly copies: string[] = []

  /** `start`: a program with `clock` on whatever database the installation has now. */
  constructor(private readonly now: () => { t: TestInstallation; program: Program }, private readonly start: () => Promise<unknown>) {}

  /** The program counts further, in its database and beside its objects: so it notices a copy that was made before. */
  async beats(times = 2): Promise<void> {
    for (let n = 0; n < times; n++) {
      this.ahead += 10_000
      await this.now().program.runtime.installation.beat()
    }
  }

  /** Copies the database, as a backup does, and the program goes on. Gives what brings that copy back, with everything else as it is by then. */
  async backUp(): Promise<() => Promise<void>> {
    const { t, program } = this.now()
    await program.stop()
    const [from, copy] = [nameOf(t.env.DB_URL!), `nexgile_test_${crypto.randomUUID().slice(0, 12).replaceAll('-', '')}`]
    await this.admin`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${from}`
    await this.admin.unsafe(`create database ${copy} template ${from}`)
    this.copies.push(copy)
    await this.start()
    await this.beats()
    return async () => {
      await this.beats()
      await this.now().program.stop()
      for (const name of ['DB_URL', 'DB_OWNER_URL']) t.env[name] = t.env[name]!.replace(from, copy)
      await this.start()
    }
  }

  /** After a restore, whoever was signed in signs in again: a session of that time may have been ended since. */
  async signsIn(...callers: TestCaller[]): Promise<void> {
    const { store, settings: { address } } = this.now().program.runtime
    for (const who of callers) {
      const [token, at] = [newSessionToken(), this.clock.now()]
      await store.asAdministrator((tx) => addSignIn(tx, { id: crypto.randomUUID(), personId: who.id, tokenHash: sha256(token), groups: [], refreshToken: null, at, endsAt: new Date(at.getTime() + 3_600_000) }))
      Object.assign(who.headers, { cookie: `${cookieName(address)}=${token}`, origin: address.origin })
    }
  }

  /** An operator opens the area. No other Runtime was at work for long enough. */
  async opens(operator: TestCaller, areaId: string): Promise<void> {
    this.ahead += SILENT_AFTER_MS
    await this.beats(1)
    const { status, body } = await call(this.now().program, operator, 'POST', `/api/v1/areas/${areaId}/recovery/open`, { reason: 'Compared with the ledger.' })
    if (status >= 300) throw new Error(`The area was not opened: ${status} ${JSON.stringify(body)}`)
  }

  async drop(): Promise<void> {
    for (const name of this.copies) await this.admin.unsafe(`drop database if exists ${name} with (force)`)
    await this.admin.close()
  }
}
