/** Two people with the same name (#2215): wherever one of them is named, a reader can tell which of the two it is. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readdir } from 'node:fs/promises'
import { SQL } from 'bun'
import {
  namesOfIds, putPerson, renamePerson, VISITORS,
} from '../index.ts'
import { createTestStore, type TestStore } from '../testing/index.ts'

const AT = new Date('2027-01-04T08:00:00Z')
const IDP = 'https://id.example.com'
let t: TestStore
let owner: SQL
beforeAll(async () => {
  t = await createTestStore({ connections: 4 })
  owner = new SQL(t.ownerUrl, { max: 1 })
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

/** Only these people are there. Those without an issuer come from the sign-in service of the company. */
async function only(...people: Array<{ id: string; name: string; email?: string | null; issuer?: string }>): Promise<void> {
  await owner`delete from area_roles`
  await owner`delete from people`
  await t.store.asAdministrator(async (tx) => {
    for (const { id, name, email = `${id}@acme.test`, issuer = IDP } of people) await putPerson(tx, { id, issuer, subject: id, email, name, at: AT })
  })
}
const shown = async (...ids: string[]): Promise<Array<string | undefined>> => {
  const { people } = await t.store.inArea('finance', (tx) => namesOfIds(tx, { people: ids }))
  return ids.map((id) => people[id])
}

test('the address stands behind a name that two people have, and behind no other', async () => {
  await only({ id: 'anna.meyer', name: 'Anna Meyer' }, { id: 'a.meyer2', name: 'Anna Meyer' }, { id: 'bo', name: 'Bo' })
  expect(await shown('anna.meyer', 'a.meyer2', 'bo')).toEqual(['Anna Meyer (anna.meyer@acme.test)', 'Anna Meyer (a.meyer2@acme.test)', 'Bo'])
})

test.each([
  ['large and small letters', 'anna MEYER'],
  ['two spaces', 'Anna  Meyer '],
  ['a space that does not break', 'Anna\u00a0Meyer'],
  ['a letter of full width', '\uff21nna Meyer'],
])('names that read the same count as the same: %s', async (_, other) => {
  await only({ id: 'one', name: 'Anna Meyer' }, { id: 'two', name: other })
  expect(await shown('one', 'two')).toEqual(['Anna Meyer (one@acme.test)', `${other} (two@acme.test)`])
})

test('an "ü" in one sign and in two is the same letter, and "Muller" is another name', async () => {
  await only({ id: 'one', name: 'Jörg Müller' }, { id: 'two', name: 'Jo\u0308rg Mu\u0308ller' }, { id: 'three', name: 'Jorg Muller' })
  expect(await shown('one', 'two', 'three')).toEqual(['Jörg Müller (one@acme.test)', 'Jo\u0308rg Mu\u0308ller (two@acme.test)', 'Jorg Muller'])
})

test('who left still counts: old decisions name them', async () => {
  await only({ id: 'old', name: 'Anna Meyer' }, { id: 'new', name: 'Anna Meyer' })
  await owner`update people set deactivated_at = ${AT} where id = 'old'`
  expect(await shown('old', 'new')).toEqual(['Anna Meyer (old@acme.test)', 'Anna Meyer (new@acme.test)'])
})

test('with another name both are plain again, without a second write', async () => {
  await only({ id: 'one', name: 'Anna Meyer' }, { id: 'two', name: 'Anna Meyer' })
  await t.store.asAdministrator((tx) => renamePerson(tx, 'two', { name: 'Anna Schulz', email: 'two@acme.test' }))
  expect(await shown('one', 'two')).toEqual(['Anna Meyer', 'Anna Schulz'])
})

test('two accounts with one address are one person', async () => {
  await only({ id: 'before', name: 'Anna Meyer', email: 'anna@acme.test' }, { id: 'after', name: 'Anna Meyer', email: 'Anna@acme.test', issuer: 'https://new.example.com' })
  expect(await shown('before', 'after')).toEqual(['Anna Meyer', 'Anna Meyer'])
})

test('who has no address is told apart by the end of the number', async () => {
  await only({ id: '0198a001-12aa-7b34-8c55-6d0e7f8a9b0c', name: 'Anna Meyer', email: null }, { id: '0198a001-12aa-7b34-8c55-6d0e7f8a9b0d', name: 'Anna Meyer', email: null }, { id: 'three', name: 'Anna Meyer' })
  expect(await shown('0198a001-12aa-7b34-8c55-6d0e7f8a9b0c', '0198a001-12aa-7b34-8c55-6d0e7f8a9b0d', 'three')).toEqual(['Anna Meyer (7f8a9b0c)', 'Anna Meyer (7f8a9b0d)', 'Anna Meyer (three@acme.test)'])
})

test('made-up people of a try and visitors of an open agent change no name, and have none of their own behind them', async () => {
  await only({ id: 'real', name: 'Anna Meyer' }, { id: 'played', name: 'Anna Meyer', issuer: 'nexgile' }, { id: 'visitor', name: 'Anna Meyer', issuer: VISITORS }, { id: 'nobody', name: '' }, { id: 'nobody2', name: '' })
  expect(await shown('real', 'played', 'visitor', 'nobody', 'nobody2')).toEqual(['Anna Meyer', 'Anna Meyer', 'Anna Meyer', '', ''])
})

/**
 * Where a query gives the bare name of a person, and why that is right. Everywhere else `shown_name` of the database says it, so that no page, no file and
 * no message names one of two people in a way that could be either.
 */
const BARE: Readonly<Record<string, string>> = {
  'admin.ts': 'who signs in, who is greeted, and the list of everybody of a server with the address beside each',
  'channels.ts': 'the address stands beside it',
  'inbox.ts': 'PersonInArea: who is greeted, and whose name is hidden in a text',
  'open-asked.ts': 'PersonInArea, for the emails to that person',
  'people.ts': 'the address stands beside it, and shownName too',
  'person-requests.ts': 'the name is looked for in what is kept',
}

test('a connection that knew ten people finds the names of 3,000 over their index too', async () => {
  await only(...Array.from({ length: 10 }, (_, n) => ({ id: `first-${n}`, name: `First ${n}` })))
  // the same connection all the time: it keeps the plan that it has made while hardly anybody was here
  await owner`analyze people`
  await owner`select count(shown_name(p)) from people p`
  await owner`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) select 'many-' || n, ${IDP}, 'many-' || n, 'many-' || n || '@acme.test', 'Many ' || n, ${AT}, ${AT} from generate_series(1, 3000) n`
  const read = async (): Promise<number> => Number(((await owner`select pg_stat_force_next_flush(), pg_stat_clear_snapshot(), seq_tup_read as n from pg_stat_user_tables where relname = 'people'`) as [{ n: string }])[0].n)
  await read()
  const before = await read()
  expect(((await owner`select count(shown_name(p))::int as n from (select * from people where id like 'many-%' order by id limit 50) p`) as [{ n: number }])[0].n).toBe(50)
  await read()
  // once to find the fifty, and not once for each of them
  expect((await read()) - before).toBeLessThanOrEqual(3_010)
})

test('no other query of the store gives the bare name of a person', async () => {
  const folder = new URL('..', import.meta.url).pathname
  const found = new Set<string>()
  for (const file of (await readdir(folder)).filter((name) => name.endsWith('.ts'))) {
    const text = await Bun.file(`${folder}/${file}`).text()
    // the order of a list is the one of the names themselves
    for (const query of text.split(/`/).map((one) => one.replace(/\border by [^)]*/g, ''))) {
      const aliases = [...query.matchAll(/\b(?:from|join) people(?: (?!p?where|on|order|group|left|join|cross|set|limit)(\w+))?/g)].map(([, alias]) => alias ?? '')
      for (const alias of aliases) {
        const names = alias === '' ? /(?:select|,) name\b(?! ~)/g : new RegExp(`(?:select|[,(]) (?:nullif\\()?${alias}\\.name\\b(?! ~)|\\(${alias}\\.name[,)]|, ${alias}\\.name\\b`, 'g')
        if (names.test(query)) found.add(file)
      }
    }
  }
  expect([...found].toSorted()).toEqual(Object.keys(BARE).toSorted())
})
