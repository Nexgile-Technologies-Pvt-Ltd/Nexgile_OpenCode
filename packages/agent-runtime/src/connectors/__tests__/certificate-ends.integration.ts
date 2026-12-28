/** The last day of a certificate comes (CNX-13): the operators read it before, and a system does not become silent without a word. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { yardlyKeys } from '../../../../../infra/dev/fake-business.ts'
import type { JsonObject } from '../../contracts/index.ts'
import { type AreaTx, deleteConnection, listTroubles, noteTrouble, putConnection, putSecret } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { workerSecretName } from '../../workers/settings.ts'
import { tellCertificateEnds } from '../index.ts'

const DAY = 86_400_000
const START = Date.parse('2027-03-01T09:00:00Z')
let t: TestStore
let sql: SQL
let area: string
let count = 0
const clock = { at: START, now: () => new Date(clock.at) }
/** What lies in the vault: a text, or why it cannot be read. */
const vault = new Map<string, string | Error>()
const inArea = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea(area, work)
const round = () =>
  tellCertificateEnds({ store: t.store, clock, secretOf: async (_, name) => { const found = vault.get(name) ?? new Error('none'); if (found instanceof Error) throw found; return found } }, area)
const after = async (days: number) => {
  clock.at += days * DAY
  await round()
}
const made = (name: string, ends: number, from = -300) => {
  const { certificate, key } = yardlyKeys().issue(name, { from: new Date(START + from * DAY), until: new Date(START + ends * DAY) })
  return `${certificate}\n${key}`
}
const HTTP = { url: 'https://yard.example', sign_in: 'none', client_certificate: true }
const connect = async (name: string, kind: string, settings: JsonObject, secret: string | null) => {
  if (secret !== null) vault.set(name, secret)
  await inArea((tx) => putConnection(tx, { name, kind, settings, forTests: false, secret: secret === null ? null : name, by: 'olivia', at: clock.now() }))
}
const told = async () => (await inArea((tx) => listTroubles(tx, { limit: 100 }))).filter(({ code }) => code === 'connection.certificate_ends').map(({ id, about, message, times }) => ({ id, name: `${about.connection} ${about.state}`, message, times })).sort((a, b) => (a.name < b.name ? -1 : 1))
const names = async () => (await told()).map(({ name }) => name)

beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 1 })
  await sql`insert into people (id, issuer, subject, email, name, created_at) values ('olivia', 'https://id.example.com', 'olivia', 'olivia@acme.test', 'Olivia Owner', now())`
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  clock.at = START
  vault.clear()
  area = `area-${++count}`
  await sql`insert into areas (id, name, time_zone, settings, created_at) values (${area}, ${area}, 'Europe/Berlin', '{}', now())`
})

test('14 days before: which one, of which connection, when, and what to do; once more when it is over, and gone with a new one', async () => {
  await connect('yard', 'http', HTTP, made('nexgile-agents', 30))
  await after(15)
  expect(await told()).toEqual([])
  await after(2)
  const [one] = await told()
  expect(one).toMatchObject({ name: 'yard ends', times: 1, message: 'The certificate "nexgile-agents" with which the Runtime signs in to the connection "yard" ends on 2027-03-31 at 11:00 (Europe/Berlin). From then on the calls of this connection are refused. An administrator gets a new one from whoever gave out this one, and puts it with its key into the secret of the connection.' })
  // somebody has read it, and nobody hears of it again until it is over
  await inArea((tx) => noteTrouble(tx, one!.id, { times: 1, by: 'olivia', at: clock.now() }))
  await after(1)
  expect(await names()).toEqual([])
  await after(12)
  expect(await told()).toMatchObject([{ name: 'yard ended', message: expect.stringContaining('ended on 2027-03-31 at 11:00 (Europe/Berlin). Since then the calls') }])
  await after(400)
  expect(await names()).toEqual(['yard ended'])
  vault.set('yard', made('nexgile-agents', 1000))
  await round()
  expect(await names()).toEqual([])
})

test('each way in which a connection shows one, and only those', async () => {
  const [certificate, key] = made('soon', 5).split(/\n(?=-----BEGIN PRIVATE)/) as [string, string]
  const both = `${certificate}\n${key}`
  const oauth = { token_url: 'https://login.example', client_id: 'x' }
  await connect('line', 'http', HTTP, JSON.stringify({ certificate, certificate_key: key }))
  await connect('line-and-word', 'http', { ...HTTP, sign_in: 'bearer' }, JSON.stringify({ token: 't', certificate: both }))
  await connect('token', 'http', { url: HTTP.url, sign_in: { signed_token: { algorithm: 'RS256', certificate_as: 'x5t' } } }, both)
  await connect('oauth', 'http', { url: HTTP.url, sign_in: { oauth: { ...oauth, signed: { as: 'client', algorithm: 'RS256', certificate_as: 'x5c' } } } }, both)
  await connect('database', 'sql', { system: 'postgresql', host: 'db', database: 'd', user: 'u', sign_in: 'certificate' }, JSON.stringify({ certificate: both }))
  await connect('wallet', 'sql', { system: 'oracle', sign_in: 'wallet' }, JSON.stringify({ wallet: both, password: 'x' }))
  // none of these shows it
  await connect('no-name', 'http', { url: HTTP.url, sign_in: { signed_token: { algorithm: 'RS256' } } }, both)
  await connect('word', 'http', { url: HTTP.url, sign_in: 'bearer' }, both)
  await connect('password', 'sql', { system: 'postgresql', host: 'db', database: 'd', user: 'u' }, both)
  await connect('nothing', 'http', { url: HTTP.url, sign_in: 'none' }, null)
  await round()
  expect(await names()).toEqual(['database ends', 'line ends', 'line-and-word ends', 'oauth ends', 'token ends', 'wallet ends'])
  await inArea((tx) => deleteConnection(tx, 'line'))
  await round()
  expect((await names()).includes('line ends')).toBe(false)
})

test('the authority behind it can end first', async () => {
  // the made-up authority ends a year from today
  const end = Date.parse(new (await import('node:crypto')).X509Certificate(yardlyKeys().ca).validTo)
  clock.at = end - 3 * DAY
  const { certificate, key } = yardlyKeys().issue('long', { from: new Date(START - DAY), until: new Date(end + 900 * DAY) })
  await connect('yard', 'http', HTTP, `${certificate}\n${yardlyKeys().ca}\n${key}`)
  await round()
  expect(await told()).toMatchObject([{ name: 'yard ends', message: expect.stringMatching(/^The authority "Yardly, a made-up authority" behind the certificate with which/) }])
})

test('one for a few days is only late when a third of its life is left', async () => {
  await connect('short', 'http', HTTP, made('short', 6, 0))
  await after(3)
  expect(await names()).toEqual([])
  await after(1.5)
  expect(await names()).toEqual(['short ends'])
})

test('where the secret cannot be read, what was said stays, and nothing new is said', async () => {
  await connect('yard', 'http', HTTP, made('a', 10))
  await connect('other', 'http', HTTP, made('b', 10))
  await round()
  expect(await names()).toEqual(['other ends', 'yard ends'])
  vault.set('yard', new Error('the vault is closed'))
  vault.set('other', 'no certificate')
  await after(1)
  expect(await names()).toEqual(['other ends', 'yard ends'])
  await connect('yard', 'http', { url: HTTP.url, sign_in: 'none' }, null)
  await round()
  expect(await names()).toEqual(['other ends'])
})

test('the end that an administrator has written for a secret is told in the same way, and never beside the one of its certificate', async () => {
  const at = () => new Date(clock.at)
  const inDays = (days: number) => new Date(START + days * DAY)
  const keep = (name: string, endsAt: Date | null) => inArea((tx) => putSecret(tx, { name, source: 'stored', ciphertext: new Uint8Array([1]), keyId: 'k', by: 'olivia', at: at(), endsAt }))
  const toldOf = async () => (await inArea((tx) => listTroubles(tx, { limit: 100 }))).filter(({ code }) => code === 'connection.secret_ends').map(({ about, message }) => ({ about, message })).sort((a, b) => (String(a.about.connection) < String(b.about.connection) ? -1 : 1))
  const BEARER = { url: HTTP.url, sign_in: 'bearer' }
  await connect('crm', 'http', BEARER, 'a-token-MARKER')
  await keep('crm', inDays(40))
  await connect('open', 'http', BEARER, 'x')
  await keep('open', null)
  // an administrator wrote an earlier end than the certificate has, and a later one
  await connect('yard', 'http', HTTP, made('sooner', 300))
  await keep('yard', inDays(40))
  await connect('line', 'http', HTTP, made('nexgile-agents', 40))
  await keep('line', inDays(40))
  await connect('functions', 'worker', { functions: { computeTax: { secrets: ['tax-key'] } } }, null)
  await keep(workerSecretName('functions', 'tax-key'), inDays(40))
  await round()
  expect(await toldOf()).toEqual([])

  await after(30)
  const all = await toldOf()
  const until = inDays(40).toISOString()
  expect(all.map(({ about }) => about)).toEqual([
    { connection: 'crm', state: 'ends', until }, { connection: 'functions', secret: 'tax-key', state: 'ends', until }, { connection: 'yard', state: 'ends', until },
  ])
  expect(await names()).toEqual(['line ends'])
  expect(all[0]!.message).toBe('The secret of the connection "crm" ends on 2027-04-10 at 11:00 (Europe/Berlin), as an administrator has said. From then on its system may refuse the calls. An administrator of the area makes another one there and gives it on the page of the connection.')
  expect(all[1]!.message).toStartWith('The secret "tax-key" of the connection "functions" ends on')
  expect(JSON.stringify(all)).not.toContain('MARKER')
  // a new one, and one whose end was moved: nobody hears of them any more
  await keep('crm', inDays(400))
  await round()
  expect((await toldOf()).map(({ about }) => about.connection)).toEqual(['functions', 'yard'])
  await after(11)
  expect((await toldOf()).map(({ about }) => `${about.connection} ${about.state}`)).toEqual(['functions ended', 'yard ended'])
  await inArea((tx) => deleteConnection(tx, 'functions'))
  await round()
  expect((await toldOf()).map(({ about }) => about.connection)).toEqual(['yard'])
})
