/**
 * A part of the company goes to somebody else, with one area of the Runtime (#2215, docs/agents/part-of-a-company.md). The seller makes a copy, takes everything else out of it, and only then
 * hands it over. Afterwards no word of the rest is in its database or its object store, and the key of the seller opens nothing there.
 */
import { SQL } from 'bun'
import { cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { HIDES_BIRTH_DATES, newRulesKey, rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { getRun, handOverRows, openStore } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { main } from '../main.ts'
import { objectsForCommand } from '../objects-part.ts'
import { readRecoveryCommand, recoveryCommand } from '../recovery-command.ts'
import { createStudioTrust } from '../studio-trust-part.ts'
import { addKey, addPerson, call } from './callers.ts'
import { recordedRun, refundEvents } from './recorded-run.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const SELLER = 'https://tools.example.com/agents'
const COPY = 'https://agents-for-the-buyer.example.com/agents'
/** What stands in everything of the area that stays with the seller, and in nothing of the one that goes. */
const SECRET = 'Wintergarten'

let t: TestInstallation
const admin = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
let copied: string | null = null
beforeAll(async () => void ((t = await createInstallation()).env.NEW_KEY = Buffer.alloc(32, 9).toString('base64')), 30_000)
afterAll(async () => {
  await t.drop()
  if (copied) await admin.unsafe(`drop database if exists ${copied} with (force)`)
  await admin.close()
})

const ofTheCopy = (text: string): string => text.replace(`address: ${SELLER}`, `address: ${COPY}`).replace('folder: ./objects', 'folder: ./objects-of-the-copy')
const withoutSales = (text: string): string => ofTheCopy(text).replace(/^ {2}sales:[\s\S]*$/m, '')
const KEY_1 = '  - { id: key-1, key: { env: ENCRYPTION_KEY } }\n'
const KEY_2 = '  - { id: of-the-buyer, key: { env: NEW_KEY } }\n'
async function command(settings: (text: string) => string, ...args: string[]) {
  writeFileSync(join(t.folder, 'runtime.yaml'), settings(SOUND))
  const [out, err]: [string[], string[]] = [[], []]
  return { code: await main([...args, '--settings', join(t.folder, 'runtime.yaml')], { out: (line) => out.push(line), err: (line) => err.push(line) }, t.env), out: out.join('\n'), err: err.join('\n') }
}
async function inTheCopy<T>(look: (sql: SQL) => Promise<T>): Promise<T> {
  const sql = new SQL(t.env.DB_OWNER_URL!, { max: 1 })
  try {
    await sql`select set_config('agent_runtime.area_id', '*', false)`
    return await look(sql)
  } finally {
    await sql.close()
  }
}
/** Every row of every table, and every file of the object store with its name. */
const everything = (): Promise<Array<[place: string, text: string]>> =>
  inTheCopy(async (sql) => {
    const all: Array<[string, string]> = []
    for (const { place, name } of await sql`select n.nspname as place, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'p') and not c.relispartition and n.nspname like any (array['public', 'agent\\_engine%'])`)
      for (const { row } of await sql`select row_to_json(x)::text as row from ${sql(place)}.${sql(name)} x`) all.push([`${place}.${name}`, row])
    const folder = join(t.folder, 'objects-of-the-copy')
    for (const file of readdirSync(folder, { recursive: true, withFileTypes: true })) if (file.isFile()) all.push([`object ${file.name}`, `${file.parentPath.slice(folder.length)} ${readFileSync(join(file.parentPath, file.name), 'latin1')}`])
    return all
  })
/** Bytes stand in a row as hexadecimal digits. */
const placesWith = async (word: string): Promise<string[]> => [...new Set((await everything()).filter(([, text]) => text.includes(word) || text.includes(Buffer.from(word).toString('hex'))).map(([place]) => place))].sort()

test('a copy for the buyer has the whole area that goes, no word of the rest, and nothing that the key of the seller opens', async () => {
  // both areas have work behind them, and the one that stays has an open case
  const first = await t.start()
  await first.runtime.installation.beat()
  const people: Record<string, string> = {}
  for (const [name, roles] of Object.entries({ [`Selma ${SECRET}`]: { sales: ['operator'] }, [`Lara ${SECRET}`]: {}, [`Nils ${SECRET}`]: {}, Fiona: { finance: ['operator'] }, Frank: {} } as Record<string, Record<string, string[]>>)) {
    await addPerson(first, name, roles as never)
    people[name.split(' ')[0]!] = (await t.owner`select id from people where name = ${name}`)[0].id
  }
  const sold = await recordedRun(first, { area: 'finance', startedBy: { kind: 'person', id: people.Frank! }, events: refundEvents({ kind: 'person', id: people.Frank! }, people.Fiona!) })
  const stays = { area: 'sales', input: { customer: `${SECRET} GmbH` }, caseKey: `order-${SECRET}`, startedBy: { kind: 'person', id: people.Lara! } } as const
  await recordedRun(first, stays)
  await recordedRun(first, { ...stays, caseKey: `open-${SECRET}`, isOver: false, events: refundEvents({ kind: 'person', id: people.Lara! }, people.Selma!).slice(0, 4) })
  for (const area of ['finance', 'sales']) await first.runtime.store.objects.put(`${area}/files/one/0`, new TextEncoder().encode(area === 'sales' ? SECRET : 'a file of finance'))
  await addKey(first, 'sales', 'operator')
  await first.stop()
  // what is of the whole Runtime, made by somebody who has no role in an area any more
  await t.owner`insert into people (id, issuer, subject, name, email_since, created_at) values ('olivia', 'https://sign-in.example.com', 'olivia', ${`Olivia ${SECRET}`}, now(), now())`
  await t.owner`insert into mail_designs (name, number, title, digest, file, by_id, at) values ('letter', 1, ${SECRET}, ${'a'.repeat(64)}, ${Buffer.from(SECRET)}, 'olivia', now())`
  const settings = t.settings()
  const store = await openStore({ url: settings.database.url, objects: (await objectsForCommand(settings, t.env)).values, connections: 2 })
  const { studioTrust } = await createStudioTrust({ settings, store, clock: systemClock, log: { info: () => {}, warn: () => {} } })
  await store.asAdministrator((tx) => studioTrust.noteIn(tx, 'connected', { name: 'agents', organization: 'org-acme' }, { kind: 'server', name: 'Otto' }))
  await store.close()
  const key = await newRulesKey('Ours')
  writeFileSync(join(t.folder, 'rules.json'), await rulesFile(key.signer, 1, HIDES_BIRTH_DATES, { organization: { id: 'org-acme', name: `${SECRET} AG` } }))
  const trusts = (text: string): string => `${text}releases:\n  keys:\n    - { name: Ours, publicKey: ${JSON.stringify(key.trusted.public_key)} }\n`
  expect(await command(trusts, 'rules', 'take', '--file', join(t.folder, 'rules.json'), '--by', 'Otto')).toMatchObject({ code: 0, err: '' })
  // nobody gives this command at the first one by mistake
  expect(await command((text) => text, 'recovery', 'hand-over', '--sure')).toMatchObject({ code: 1, err: expect.stringContaining('This Runtime is not a copy that was set apart') })

  // the copy of the database and of the object store, as the guide says
  const from = new URL(t.env.DB_URL!).pathname.slice(1)
  copied = `agents_copy_${crypto.randomUUID().slice(0, 8)}`
  await admin`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${from}`
  await admin.unsafe(`create database ${copied} template ${from}`)
  for (const name of ['DB_URL', 'DB_OWNER_URL']) t.env[name] = t.env[name]!.replace(from, copied)
  cpSync(join(t.folder, 'objects'), join(t.folder, 'objects-of-the-copy'), { recursive: true })
  expect((await placesWith(SECRET)).length).toBeGreaterThan(4)

  // set apart, and started once with both areas: what was open ends
  expect(await command(ofTheCopy, 'recovery', 'apart', '--from', SELLER, '--by', 'Otto')).toMatchObject({ code: 0, err: '' })
  const once = await t.start({}, t.settings(ofTheCopy))
  await until('no case is open any more', async () => (await inTheCopy((sql) => sql`select 1 from runs where ended_at is null`)).length === 0)
  await once.stop()
  // then without the rest, which is closed and deleted
  await (await t.start({}, t.settings(withoutSales))).stop()
  expect(await command(withoutSales, 'recovery', 'hand-over', '--sure')).toMatchObject({ code: 1, err: 'The settings do not name "sales", and the rows are still there. Delete each of them first: areas delete <area> --sure. Nothing was changed.' })
  const deleted = await command(withoutSales, 'areas', 'delete', 'sales', '--sure', '--by', 'Otto')
  expect(deleted).toMatchObject({ code: 0, err: '' })
  expect(deleted.out).toContain('3 people whom no other area knows')
  // whoever wrote the rules of the organisation has no area there, and the words of the rules are its own
  expect(await placesWith(SECRET)).toEqual(['public.mail_designs', 'public.people'])
  // the words of the rules lie in a signed envelope, where no search finds them
  const ofNoArea = () => inTheCopy(async (sql) => ({ ...(await sql`select (select count(*)::int from organization_rules) as rules, (select count(*)::int from studio_trust) as trust, (select count(*)::int from mail_designs) as designs, (select array_agg(id order by id) from areas) as areas`)[0] }))
  expect(await ofNoArea()).toEqual({ rules: 1, trust: expect.any(Number), designs: 1, areas: ['finance', 'sales'] })

  // it does not go along with the key of the seller
  const ofFirst = await command(withoutSales, 'recovery', 'hand-over')
  expect(ofFirst).toMatchObject({ code: 1, err: expect.stringContaining('"key-1" is a key of the first Runtime, and this one still encrypts with it.') })
  const withBoth = (text: string): string => withoutSales(text).replace(KEY_1, KEY_2 + KEY_1)
  expect(await command(withBoth, 'keys', 'renew')).toMatchObject({ code: 0, err: '' })
  const looked = await command(withBoth, 'recovery', 'hand-over')
  expect(looked).toMatchObject({ code: 0, err: '', out: expect.stringContaining('It belongs to no area: 1 design of emails, 1 change of the rules of the organization, 1 decision about Studio and its keys.\nNothing was changed.') })
  expect((await placesWith(SECRET)).length).toBe(2)
  // the login of the owner comes on the standard input, as in a cluster
  const [out, err]: [string[], string[]] = [[], []]
  const settingsOfProgram = t.settings((text) => withBoth(text).replace('  ownerUrl: { env: DB_OWNER_URL }\n', ''))
  const step = readRecoveryCommand(['hand-over', '--sure', '--by', 'Otto', '--owner-on-input'])!
  expect(readRecoveryCommand(['hand-over', '--owner-on-input'])).toBeNull()
  const code = await recoveryCommand(step, settingsOfProgram, { out: (line) => out.push(line), err: (line) => err.push(line) }, t.env, async () => `${t.env.DB_OWNER_URL}\n`)
  expect([code, err]).toEqual([0, []])
  expect(out.join('\n')).toContain('and 1 person whom none of these areas names.')
  expect(out.join('\n')).toContain('{ id: key-1, lost: true }')
  expect(await placesWith(SECRET)).toEqual([])
  expect(await ofNoArea()).toEqual({ rules: 0, trust: 0, designs: 0, areas: ['finance'] })

  // and it starts at the buyer without the key of the seller, with the whole area
  const ofTheBuyer = (text: string): string => withoutSales(text).replace(KEY_1, `${KEY_2}  - { id: key-1, lost: true }\n`)
  t.env.ENCRYPTION_KEY = ''
  const bought = await t.start({}, t.settings(ofTheBuyer))
  expect((await bought.runtime.store.inArea('finance', (tx) => getRun(tx, sold)))?.state).toBe('done')
  const auditor = await addPerson(bought, 'Bea', { finance: ['auditor'] })
  const record = await call(bought, auditor, 'GET', `/api/v1/areas/finance/runs/${sold}/events`)
  expect(JSON.stringify(record.body)).toContain('Ada Example')
  expect(await command(ofTheBuyer, 'recovery', 'hand-over', '--sure')).toMatchObject({ code: 1, err: 'A Runtime works with this database at this moment. Stop it first. Nothing was changed.' })
  await bought.stop()
}, 120_000)

test('only the owner of the tables, only in this database, and only in a copy', async () => {
  const { life } = (await inTheCopy((sql) => sql`select life from installation`))[0] as { life: string }
  expect(await handOverRows(t.env.DB_URL!, { life })).toEqual({ kind: 'not_the_owner' })
  expect(await handOverRows(t.env.DB_OWNER_URL!, { life: 'that of another one' })).toEqual({ kind: 'another_database' })
  await inTheCopy((sql) => sql`update installation set apart_at = null, apart_from = null`)
  expect(await handOverRows(t.env.DB_OWNER_URL!, { life })).toEqual({ kind: 'not_apart' })
})
