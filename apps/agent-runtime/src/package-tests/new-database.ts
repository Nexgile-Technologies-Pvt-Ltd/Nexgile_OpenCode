/** A database for one run of tests, beside the one that the settings name, and deleted when the run is over (#1470). */
import { SQL } from 'bun'
import { randomBytes } from 'node:crypto'
import { withSameLetters } from '@nexgile/agent-runtime/store'

/** The tests cannot run here. The text is for the person who started them: no secret, and nothing of the real work. */
export class NoTestsHere extends Error {
  override readonly name = 'NoTestsHere'
}

const NAME = /^nexgile_tests_(\d{10})_[0-9a-f]{8}$/
/** One that a program left behind which was killed. Its engine is always connected, so an old one that nobody uses is not needed. */
const LEFT_AFTER_S = 60 * 60

interface Addresses {
  url: string
  ownerUrl: string
}

const codeOf = (err: unknown): string => {
  const { errno, code } = err as { errno?: unknown; code?: unknown }
  return typeof errno === 'string' ? errno : typeof code === 'string' ? code : ''
}
const inDatabase = (url: string, name: string): string => {
  const changed = new URL(url)
  changed.pathname = `/${name}`
  return changed.href
}

export async function newDatabase({ url, ownerUrl }: Addresses, now: () => number = Date.now): Promise<Addresses & { drop(): Promise<void> }> {
  const seconds = Math.floor(now() / 1000)
  const name = `nexgile_tests_${seconds}_${randomBytes(4).toString('hex')}`
  const server = new SQL(ownerUrl, { max: 1, connectionTimeout: 10 })
  try {
    const there = (await server`select datname as name from pg_database where datname like 'nexgile_tests_%'`) as Array<{ name: string }>
    for (const { name: left } of there) {
      const made = NAME.exec(left)
      // one that is in use stays, and so does that of another login
      if (made && seconds - Number(made[1]) > LEFT_AFTER_S) await server.unsafe(`drop database if exists "${left}"`).catch(() => {})
    }
    // the server may give a new one other letters than its administrator gave to the one of the Runtime
    await server.unsafe(`create database "${name}" ${await withSameLetters(server)}`)
  } catch (err) {
    if (codeOf(err) === '42501') throw new NoTestsHere('The login of "studio.testDatabase.ownerUrl" may not make a database. As an administrator of that server: alter role <login> createdb.', { cause: err })
    if (/^(?:28|3D000)/.test(codeOf(err))) throw new NoTestsHere('The login of "studio.testDatabase.ownerUrl" is wrong, or its database is not there.', { cause: err })
    throw new NoTestsHere('The server of "studio.testDatabase" cannot be reached, or it makes no database.', { cause: err })
  } finally {
    await server.close().catch(() => {})
  }
  return {
    url: inDatabase(url, name),
    ownerUrl: inDatabase(ownerUrl, name),
    async drop() {
      const server = new SQL(ownerUrl, { max: 1, connectionTimeout: 10 })
      try {
        await server.unsafe(`drop database if exists "${name}" with (force)`)
      } finally {
        await server.close().catch(() => {})
      }
    },
  }
}
