/** A server gives a new database the character set and the language of the machine it was set up on. Not each of them can hold what the Runtime keeps. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { testAdminUrl } from '@nexgile/db/src/testing.ts'
import { addApproval, addQuestion, FolderObjects, giveRole, type InboxEntry, listAreaPeople, listInbox, migrateStore, openStore, putArea, putPerson, StoreError, usedBy, withSameLetters } from '../index.ts'
import { lettersProblem } from '../letters.ts'
import { addTestRun } from '../testing/index.ts'

const WRONG = {
  'a machine without a language': { letters: `encoding 'SQL_ASCII' locale_provider libc locale 'C'`, why: 'Its character set is SQL_ASCII, not UTF8.' },
  'an old server in Western Europe': { letters: `encoding 'LATIN1' locale_provider libc locale 'C'`, why: 'Its character set is LATIN1, not UTF8.' },
  'a server in Istanbul': { letters: `encoding 'UTF8' locale 'C' locale_provider icu icu_locale 'tr-TR'`, why: 'It was made for the language tr-TR, which has another small letter for "I".' },
}

let server: SQL
const made: string[] = []
beforeAll(() => {
  server = new SQL(testAdminUrl(), { max: 1 })
})
afterAll(async () => {
  for (const name of made) await server.unsafe(`drop database if exists "${name}" with (force)`)
  await server.close()
})

/** A quotation mark in its name, because the message holds a command. */
async function databaseWith(letters: string): Promise<{ name: string; url: string }> {
  const name = `letters-${randomBytes(4).toString('hex')}`
  made.push(name)
  await server.unsafe(`create database "${name}" template template0 ${letters}`)
  return { name, url: Object.assign(new URL(testAdminUrl()), { pathname: `/${name}` }).href }
}
const lettersOf = async (url: string): Promise<unknown> => {
  const sql = new SQL(url, { max: 1 })
  try {
    return (await sql`select getdatabaseencoding() as encoding, lower('INFO') as small, datcollate, datctype, datlocprovider from pg_database where datname = current_database()`)[0]
  } finally {
    await sql.close()
  }
}
const migrate = (url: string, events: string[] = []): Promise<string[]> => migrateStore({ url, version: '0.0.0-test', report: ({ event, msg }) => event === 'database_letters' && events.push(msg) })

for (const [where, { letters, why }] of Object.entries(WRONG)) {
  test(`${where}: an empty database is left as it is, and what the message says makes a good one`, async () => {
    const { name, url } = await databaseWith(letters)
    const err = (await migrate(url).catch((e: unknown) => e)) as StoreError
    expect(err).toBeInstanceOf(StoreError)
    expect(err.code).toBe('wrong_letters')
    expect(err.message).toStartWith(`The database "${name}" cannot hold the texts of the Runtime. ${why} It is still empty, so make it again, as an administrator of the server: `)
    expect(await usedBy(url)).toEqual({ others: false, areas: [] })

    for (const command of err.message.split('server: ')[1]!.split(/(?<=;) ?/).filter(Boolean)) await server.unsafe(command)
    expect(await lettersOf(url)).toMatchObject({ encoding: 'UTF8', small: 'info' })
    const events: string[] = []
    expect((await migrate(url, events)).length).toBeGreaterThan(100)
    expect(events).toEqual([])
  })
}

test('one that somebody works with is brought up to date, and each time it is said', async () => {
  const { name, url } = await databaseWith(WRONG['a server in Istanbul'].letters)
  const sql = new SQL(url, { max: 1 })
  // as it was before the Runtime looked at the letters: a table of migrations is there
  await sql`create table schema_migrations (id int primary key, name text not null, sha256 text not null, applied_at timestamptz not null default now(), duration_ms int not null)`
  await sql.close()
  const events: string[] = []
  expect((await migrate(url, events)).length).toBeGreaterThan(100)
  expect(events).toEqual([expect.stringMatching(new RegExp(`^The database "${name}" cannot hold .* Move it into another one, as "The letters of the database" in docs/agents/database\\.md says\\.$`))])
})

test('the servers of Amazon and Azure, a cluster of your own and the ones of developers', async () => {
  const good = [`encoding 'UTF8' locale_provider libc locale 'C'`, `encoding 'UTF8' locale 'C' locale_provider icu icu_locale 'en-US'`, `encoding 'UTF8' locale 'C' locale_provider icu icu_locale 'de-DE'`, `encoding 'UTF8' locale 'C' locale_provider icu icu_locale 'da-DK'`]
  for (const letters of good) expect(await lettersProblem((await databaseWith(letters)).url)).toBeNull()
})

test('a database for tests gets the letters of the one beside it, and not those of the server', async () => {
  for (const letters of [`encoding 'UTF8' locale_provider libc locale 'C'`, `encoding 'UTF8' locale 'C' locale_provider icu icu_locale 'de-DE'`, WRONG['a machine without a language'].letters]) {
    const { url } = await databaseWith(letters)
    const beside = new SQL(url, { max: 1 })
    const other = await databaseWith((await withSameLetters(beside)).replace('template template0 ', ''))
    await beside.close()
    expect(await lettersOf(other.url)).toEqual(await lettersOf(url))
  }
})

test('at a server in Copenhagen "aa" comes after "z", and a page of what waits for a person still goes on where the one before ended', async () => {
  const { url } = await databaseWith(`encoding 'UTF8' locale 'C' locale_provider icu icu_locale 'da-DK'`)
  await migrate(url)
  const store = await openStore({ url, objects: new FolderObjects('/tmp'), allowOwner: true })
  try {
    const at = new Date('2026-12-02T10:00:00Z')
    const deadlineAt = new Date('2026-12-04T17:00:00Z')
    await store.asAdministrator((tx) => putArea(tx, { id: 'finance', name: 'Finance', timeZone: 'Europe/Copenhagen', at }))
    const runId = await addTestRun(store, 'finance')
    // as they are written: the time stands at the beginning
    const ids = ['01a2c41f-06a9', '01a2c41f-06aa', '01a2c41f-06b0']
    await store.inArea('finance', async (tx) => {
      const same = { runId, title: 'Is it paid?', standIn: null, askedAt: at, remindAt: deadlineAt, deadlineAt, remindStandInAt: null, endsAt: deadlineAt, lastStep: null, standInAskedAt: null, request: { inline: {} }, role: 'lead' }
      for (const [index, id] of ids.entries()) {
        if (index % 2 === 0) await addQuestion(tx, { ...same, id, requestKey: id, toPeople: null, about: null })
        else await addApproval(tx, { ...same, id, requestKey: id, digest: id, rule: 'any', effect: 'final', amount: null, peopleNeeded: 1, notBy: [], ownAllowed: null, wantedBy: [], retries: 0 })
      }
      const seen: string[] = []
      for (let after: InboxEntry | undefined; ;) {
        const [next] = await listInbox(tx, { personId: 'ada', who: ['lead'], limit: 1, ...(after && { after }) })
        if (!next) break
        seen.push(next.id)
        after = next
      }
      expect(seen).toEqual(ids)
      expect((await listInbox(tx, { personId: 'ada', who: ['lead'] })).map(({ id }) => id)).toEqual(ids)
    })
  } finally {
    await store.close()
  }
})

test('at a server without a language names are still in the order of the alphabet, page after page', async () => {
  const { url } = await databaseWith(`encoding 'UTF8' locale_provider libc locale 'C.UTF-8'`)
  await migrate(url)
  const store = await openStore({ url, objects: new FolderObjects('/tmp'), allowOwner: true })
  try {
    const at = new Date('2026-12-02T10:00:00Z')
    await store.asAdministrator(async (tx) => {
      await putArea(tx, { id: 'finance', name: 'Finance', timeZone: 'Europe/Berlin', at })
      // one comes from a directory that writes "Ä" in two signs
      for (const name of ['Zoll', 'Ärzte', 'bau', 'Arbeit', 'A\u0308mter', 'Öl', 'Ort']) await putPerson(tx, { id: name, issuer: 'test', subject: name, email: null, name, at })
    })
    await store.inArea('finance', async (tx) => {
      for (const name of ['Zoll', 'Ärzte', 'bau', 'Arbeit', 'A\u0308mter', 'Öl', 'Ort']) await giveRole(tx, { personId: name, role: 'operator', by: 'Zoll', at })
      const pages: string[] = []
      for (let after: string | undefined; ;) {
        const [next] = await listAreaPeople(tx, { limit: 1, ...(after !== undefined && { after }) })
        if (!next) break
        pages.push(next.name)
        after = next.id
      }
      expect(pages).toEqual(['A\u0308mter', 'Arbeit', 'Ärzte', 'bau', 'Öl', 'Ort', 'Zoll'])
      expect((await listAreaPeople(tx)).map(({ name }) => name)).toEqual(pages)
    })
  } finally {
    await store.close()
  }
})
