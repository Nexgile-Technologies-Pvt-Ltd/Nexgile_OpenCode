/**
 * Steps that encrypt, open and sign (STP-1, #2169) in the real program, as processes of their own that are killed at random places while the salary files of
 * fifty months come in, and while the database and the key service of the company are away: each file is opened and confirmed once, the provider and the bank
 * can use what they get, and what stood in the files is to be read nowhere else.
 */
import { readdir, readFile } from 'node:fs/promises'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { startReceiver, type TestReceiver } from '@nexgile/agent-runtime/telemetry/testing'
import { madeUpVault, type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { asText, checkText, collected, type KeyRing, type Locking, lockFile, newKeyText, once, openFile, openValue, readProtectKey, textOfValue, utf8 } from '@nexgile/protect'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { allDone, FallingPrograms, runsOf, untilSame } from './falling-programs.ts'
import { installedRelease } from './installed-release.ts'
import { everyRow } from './killed-letters.ts'
import { killAll, type OwnProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(300_000)
const FOLDER = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/salaries')
const WORKFLOW = 'take-salaries'
/** How many months come while the programs fall. */
const MONTHS = Number(process.env.MONTHS ?? 50)
const AWAY_MS = Number(process.env.AWAY_MS ?? 30_000)
const monthsOf = (year: number, count: number): string[] => Array.from({ length: count }, (_, n) => `${year + Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`)

/** The keys of the area, each with its own variable, but the one that opens the files lies in the key service of the company. */
const KEYS = {
  'salary-pgp': 'openpgp', 'audit-pgp': 'openpgp', 'provider-pgp': 'openpgp', 'bank-pgp': 'openpgp', 'salary-table': 'secret', 'our-signature': 'ed25519',
  // of the two other workflows of the package, which begin with nothing here
  'portal-signature': 'ed25519', 'new-accounts': 'rsa', 'bank-signature': 'secret', 'bank-box': 'secret',
} as const
type Name = keyof typeof KEYS
/** The package has an agent too, which writes a sentence in another workflow. Nobody asks it here. */
const MODEL = `models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "http://127.0.0.1:1", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
network: { noProxy: [127.0.0.1] }
`
const variableOf = (name: string): string => name.toUpperCase().replaceAll('-', '_')
const texts = {} as Record<Name, string>
const ring = async (name: Name): Promise<KeyRing> => ({ name, keys: [await readProtectKey(texts[name])] })
const locking = async (way: Locking['way'], names: Name[], more: Partial<Locking> = {}): Promise<Locking> => ({ way, rings: await Promise.all(names.map(ring)), layout: null, boundTo: null, signer: null, now: new Date(), ...more })

/** Three people for each month. Every name, every account and every sum is one that stands nowhere else, so that it can be looked for. */
interface Person { number: string; name: string; iban: string; gross: number; net: number }
const peopleOf = (month: string): Person[] =>
  [0, 1, 2].map((n) => {
    const at = Number(month.replace('-', '')) * 10 + n
    return { number: String(1000 + n), name: `Vera Vogelsang${at}`, iban: `DE89 3704 0044 ${at} 00`, gross: at * 100 + 11, net: at * 60 + 7 }
  })
const german = (cents: number): string => `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`
const euros = (cents: number): string => (cents / 100).toFixed(2)
const sum = (all: readonly Person[], of: 'gross' | 'net'): string => euros(all.reduce((so, one) => so + one[of], 0))
async function fileOf(month: string): Promise<Blob> {
  const text = utf8(`Personnel number;Name;IBAN;Gross;Net\n${peopleOf(month).map(({ number, name, iban, gross, net }) => `${number};${name};${iban};${german(gross)};${german(net)}`).join('\n')}\n`)
  const { bytes } = lockFile({ name: 'salaries.csv', size: text.length, read: (from, to) => once(text.subarray(from, to)) }, await locking('openpgp', ['salary-pgp', 'audit-pgp'], { signer: await ring('provider-pgp') }))
  return new Blob([(await collected(bytes)) as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' })
}

/** The provider: which sums it was told, by the month. It takes the same word twice, as one word. */
const told = new Map<string, Array<{ key: string; body: Record<string, string | number> }>>()
let provider: Bun.Server<undefined>
let vault: ReturnType<typeof madeUpVault>
let collector: TestReceiver
let t: TestInstallation
let line: Proxy
let otto: TestCaller
let settings = ''
const programs: OwnProcess[] = []

beforeAll(async () => {
  for (const [name, kind] of Object.entries(KEYS) as Array<[Name, (typeof KEYS)[Name]]>) texts[name] = await newKeyText(kind, { user: `${name} <${name}@acme.test>`, at: new Date() })
  provider = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const month = new URL(request.url).pathname.split('/')[2]
      if (request.method === 'GET') return told.has(month!) ? Response.json({ status: 'confirmed' }) : Response.json({ error: 'There is none.' }, { status: 404 })
      const body = (await request.json()) as Record<string, string | number>
      const all = told.get(String(body.month)) ?? []
      told.set(String(body.month), all)
      const key = request.headers.get('idempotency-key')!
      if (!all.some((one) => one.key === key)) all.push({ key, body })
      // long enough for a kill between the word and the answer to it
      await Bun.sleep(40)
      return Response.json({ status: 'confirmed' })
    },
  })
  vault = madeUpVault()
  await vault.service.open()
  vault.secrets['finance/salaries'] = { key: texts['salary-pgp'] }
  collector = startReceiver()
  const secrets = Object.entries(KEYS).map(([name, kind]) => `      ${name}: { place: ${name === 'salary-pgp' ? '{ vault: "kv/finance/salaries#key" }' : `{ env: ${variableOf(name)} }`}, purposes: ${kind === 'ed25519' ? '[sign]' : '[lock, sign]'} }\n`).join('')
  t = await createInstallation((text) => (settings = `${withFeatures('flows', 'connections', 'files')(text)
    .replace(/^( {2}finance:\n)/m, `$1    secrets:\n${secrets}    connections:\n      provider: { kind: http, settings: { url: "${provider.url.origin}", sign_in: none } }\n`)
    .replace(/^areas:\n/m, `secrets:\n  vault: { address: '${vault.service.url}', access: { token: { env: VAULT_TOKEN } } }\ntelemetry:\n  record: { url: '${collector.url}' }\n  openTelemetry: { url: '${collector.url}' }\nareas:\n`)}${MODEL}`))
  Object.assign(t.env, { VAULT_TOKEN: 't-root' }, Object.fromEntries((Object.keys(KEYS) as Name[]).filter((name) => name !== 'salary-pgp').map((name) => [variableOf(name), texts[name]])))

  // what an administrator does once, in a program that ends before the first file comes
  const program = await t.start({ env: t.env, fetch: undefined })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  const paths = readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(FOLDER, path)).isFile())
  // the example begins in 2027 and confirms two months a day, and the clock of a process is the one of the machine
  const files = new Map(paths.map((path) => [path.replaceAll('\\', '/'), utf8(readFileSync(join(FOLDER, path), 'utf8').replace('from: 2027-01-01', 'from: 2026-01-01').replace('max: 2, per: day', 'max: 500, per: day'))]))
  const releaseId = await installedRelease(program, { files })
  const active = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (active.kind === 'refused') throw new Error(active.message)
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  await program.runtime.identities.put('finance', { kind: 'workflow', package: 'salaries', id: WORKFLOW, sponsor: otto.id, until, connections: { provider: 'provider' } }, { kind: 'person', id: 'mia' })
  await program.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
}, 90_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await Promise.all([provider?.stop(true), vault?.service.close(), collector?.stop()])
})

class Programs extends FallingPrograms {
  override async start(): Promise<OwnProcess> {
    const program = await super.start()
    programs.push(program)
    return program
  }
}
const AREA = '/api/v1/areas/finance'
const ask = async (url: string, method: string, path: string, body?: unknown, headers?: Record<string, string>) => await call({ url } as Program, otto, method, `${AREA}${path}`, body, headers)
/** A person gives the file and begins the month, and does both again when nobody has answered. */
async function begins(falling: FallingPrograms, month: string): Promise<void> {
  const file = await fileOf(month)
  let id = ''
  await falling.again(`the file of ${month}`, async (url) => {
    const given = await ask(url, 'POST', '/files?name=salaries.csv.pgp', file)
    if (given.status < 300) id = given.body.id
    return given
  })
  const key = crypto.randomUUID()
  for (let time = 0; time < 2; time++) await falling.again(month, (url) => ask(url, 'POST', `/workflows/${WORKFLOW}/runs`, { input: { month, file: id } }, { 'idempotency-key': key }))
}

const SIGN = expect.stringMatching(/^\[opened \d+ [a-z]{5}\]$/)
/** What the provider, the bank and the next system have in their hands after each of these months, each opened with their own key. */
async function expectRight(program: OwnProcess, months: readonly string[]): Promise<void> {
  const runs = (await t.owner`select c.key, r.id, r.output::text as output from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key = any(${t.owner.array([...months], 'text')}) order by c.key`) as Array<{ key: string; id: string; output: string }>
  expect(runs.map(({ key }) => key)).toEqual([...months])
  for (const { key: month, id, output: text } of runs) {
    const people = peopleOf(month)
    const output = JSON.parse(text) as { rows: Array<Record<string, string>>; for_bank: string }
    // what was decrypted, and the sums that come out of it, are signs in the record
    expect(output).toMatchObject({ people: 3, gross: SIGN, net: SIGN, signed_by: ['provider-pgp'], locked_with: expect.stringMatching(/^salary-table\.[0-9a-f]{16}$/) })
    expect(output.rows).toMatchObject(people.map(() => ({ number: SIGN, name: SIGN, gross: SIGN, net: SIGN })))
    // the provider heard it once, and the signature is by our key and over exactly these sums
    const heard = told.get(month)!
    expect([month, heard.length]).toEqual([month, 1])
    const { signature, ...sums } = heard[0]!.body
    expect(sums).toEqual({ month, people: 3, gross: sum(people, 'gross'), net: sum(people, 'net') })
    const signing = { way: 'ed25519', rings: [await ring('our-signature')], as: 'jws', now: new Date() } as const
    expect(await checkText(once(utf8(textOfValue(sums))), String(signature), signing)).toMatchObject({ valid: true })
    expect(await checkText(once(utf8(textOfValue({ ...sums, net: '1.00' }))), String(signature), signing)).toMatchObject({ valid: false })
    // the account numbers are locked for this month, and open again
    const opened = await Promise.all(output.rows.map(async ({ iban }) => asText((await openValue(iban!, await locking('aes-256-gcm', ['salary-table'], { boundTo: `salaries ${month}` }))).clear)))
    expect(opened.map((iban) => iban!.replaceAll(' ', ''))).toEqual(people.map(({ iban }) => iban.replaceAll(' ', '')))
    // the file of the bank is there once, signed by us, and holds what the step before it has written
    const made = ((await ask(program.url, 'GET', `/runs/${id}/files`)).body.files as Array<{ id: string; name: string; madeBy: { step: string } | null }>).filter(({ madeBy }) => madeBy !== null)
    // the table has the name of the opened file, so it is its next version, and the list has the newest of each name
    expect(made.map(({ madeBy }) => madeBy!.step).sort()).toEqual(['for-bank', 'table'])
    const response = await fetch(`${program.url}${AREA}/files/${output.for_bank}/content`, { headers: otto.headers })
    const bytes = new Uint8Array(await response.arrayBuffer())
    let signed: unknown = null
    const table = asText((await collected(openFile({ size: bytes.length, read: (from, to) => once(bytes.subarray(from, to)) }, await locking('openpgp', ['bank-pgp'], { signer: await ring('salary-pgp') }), ({ signatures }) => (signed = signatures))))!)!
    expect(signed).toMatchObject([{ key: expect.stringMatching(/^salary-pgp\.[0-9a-f]{16}$/) as unknown as string, problem: null }])
    expect(table.split('\n').filter(Boolean)).toHaveLength(4)
    for (const [n, { iban }] of output.rows.entries()) for (const wanted of [people[n]!.number, iban!]) expect(table).toContain(wanted)
  }
}

test(`two programs are killed at random places while the files of ${MONTHS} months come in: each is opened, locked and confirmed once`, async () => {
  const falling = new Programs(() => t, () => settings)
  const months = monthsOf(2031, MONTHS)
  /**
   * Each third life is long enough to take over what another one has left, which it has to see stand still for ten seconds, and to get on with it, also on a slow
   * machine. By turns and not by luck: with many short ones in a row, or long ones that end as soon as the ten seconds are over, nothing gets done.
   */
  let lives = 0
  const lifeMs = () => (++lives % 3 !== 0 ? 200 + Math.random() * 1800 : 11_000 + Math.random() * 12_000)
  const falls = await falling.while([...months.map(async (month) => { await Bun.sleep(Math.random() * 10_000); await begins(falling, month) }), untilSame('the runs', () => runsOf(t, WORKFLOW, '203'), allDone(months), 180_000)], 12, lifeMs)
  for (const program of [...falling.running]) await falling.end(program, 'SIGTERM')
  const program = await falling.start()
  await expectRight(program, months)
  await falling.end(program, 'SIGTERM')
  console.log(`${falls} falls while ${MONTHS} files came in, and ${[...told.values()].flat().length} words to the provider`)
  expect(falls).toBeGreaterThanOrEqual(12)
})

test('the database is away for 30 seconds in the middle, and everything goes on by itself', async () => {
  const falling = new Programs(() => t, () => settings)
  const program = await falling.start()
  const months = monthsOf(2041, 8)
  const all = Promise.all(months.map(async (month, n) => { await Bun.sleep(n * 100); await begins(falling, month) }))
  await Bun.sleep(600)
  await line.fault('not_reachable')
  await Bun.sleep(AWAY_MS)
  await line.fault('none')
  await all
  await untilSame('the runs', () => runsOf(t, WORKFLOW, '204'), allDone(months))
  await expectRight(program, months)
  await falling.end(program, 'SIGTERM')
})

test('the key service is away: the run waits as with every secret, and goes on when it is back', async () => {
  const falling = new Programs(() => t, () => settings)
  await vault.service.close()
  // a program that has never read the key
  const program = await falling.start()
  const months = monthsOf(2051, 2)
  for (const month of months) await begins(falling, month)
  await Bun.sleep(6_000)
  expect((await runsOf(t, WORKFLOW, '205')).map(([key, state]) => [key, state.split(';')[0]])).toEqual(months.map((month) => [month, 'running']))
  expect(months.map((month) => told.has(month))).toEqual([false, false])
  await vault.service.open()
  await untilSame('the runs', () => runsOf(t, WORKFLOW, '205'), allDone(months))
  await expectRight(program, months)
  await falling.end(program, 'SIGTERM')
})

test('what stood in the files is in no row, no file, no line of a log and in nothing that goes to the systems of the customer', async () => {
  const people = [...told.keys()].flatMap(peopleOf)
  // as they stand in the files, and as a program would write them
  const wanted = [...new Set(people.flatMap(({ name, iban, gross, net }) => [name, iban, iban.replaceAll(' ', ''), german(gross), euros(gross), german(net), euros(net)]).concat(Object.values(texts).flatMap((text) => text.split('\n').filter((one) => one.length > 30 && !one.includes('-----')))))]
  expect(wanted.length).toBeGreaterThan(30)
  const looksFor = new RegExp(wanted.map((one) => one.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|'))
  const found: string[] = []
  let places = 0
  const look = (place: string, text: string) => {
    places++
    const [is] = looksFor.exec(text) ?? []
    if (is !== undefined) found.push(`${place}: ${is.slice(0, 40)}`)
  }
  for await (const { table, text } of everyRow(t.owner)) look(table, text)
  const objects = join(t.folder, 'objects')
  for (const path of await readdir(objects, { recursive: true })) if (statSync(join(objects, path)).isFile()) look(`the object ${path}`, (await readFile(join(objects, path))).toString('latin1'))
  for (const { lines } of programs) look('the log of a program', JSON.stringify(lines))
  look('the log', JSON.stringify(t.lines))
  expect(collector.got.length).toBeGreaterThan(0)
  for (const { path, body } of collector.got) look(`what went to ${path}`, body)
  expect(found).toEqual([])
  console.log(`${wanted.length} values looked for in ${places} places`)
})
