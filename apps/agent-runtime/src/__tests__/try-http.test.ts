/** The command `try-read` with the finance system of the development stack and the reads of the example package. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { main } from '../main.ts'

const READS = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund/ontology/reads')
const INVOICE = ['--read', join(READS, 'get-invoice.yaml'), '--input', '{"invoiceId":"inv-1001"}']
const SECRETS = { KEY: DEV_LEDGERLY.apiKeys.clerk, CLIENT: DEV_LEDGERLY.oauth.clientSecret, OLD: 'made-up-old-key' }
const folder = mkdtempSync(join(tmpdir(), 'try-http-'))
let business: FakeBusiness

beforeAll(async () => { business = await startFakeBusiness({ port: 0 }) })
afterAll(() => business.stop())

async function run(connection: string, ...args: string[]) {
  const file = join(folder, 'ledger.yaml')
  writeFileSync(file, connection)
  const out: string[] = []
  const err: string[] = []
  const code = await main(['try-read', '--connection', file, ...args], { out: (text) => out.push(text), err: (text) => err.push(text) }, SECRETS)
  const [said, all] = [err.join('\n'), [...out, ...err].join('\n')]
  for (const secret of Object.values(SECRETS)) expect(all).not.toContain(secret)
  return { code, out: out.join('\n'), err: said.replaceAll(`${file}`, 'ledger.yaml') }
}
const file = (signIn = '{ header: X-Api-Key }', secret = 'secret: { env: KEY }') => `kind: http\nsettings: { url: "${business.urls.ledgerly}", sign_in: ${signIn} }\n${secret}\n`

test('a read of a package shows what an agent would get, with each way to sign in', async () => {
  const oauth = `{ oauth: { token_url: "${business.urls.ledgerly}/oauth/token", client_id: ${DEV_LEDGERLY.oauth.clientId} } }`
  for (const connection of [file(), file(oauth, 'secret: { env: CLIENT }')]) {
    const answer = await run(connection, ...INVOICE)
    expect(answer).toMatchObject({ code: 0, err: expect.stringContaining('1 row, read at 20') })
    expect(JSON.parse(answer.out)).toMatchObject({ id: 'inv-1001', total: '480.00', currency: 'EUR' })
    // Ledgerly gives it, and the read does not name it
    expect(answer.out).not.toContain('issuedOn')
  }
})

test('what stands in the way is said in a sentence', async () => {
  expect(await run(file(undefined, 'secret: { env: OLD }'), ...INVOICE)).toEqual({ code: 1, out: '', err: 'The system "connection" does not accept the sign-in of the connection (HTTP 401). It says: "This API key is not known." (sign_in_needed)' })
  expect(await run(file(), INVOICE[0]!, INVOICE[1]!, '--input', '{"invoiceId":"inv-9"}')).toMatchObject({ code: 1, err: 'The system "connection" does not have this (HTTP 404). It says: "There is no invoice "inv-9"." (not_found)' })
})

test('without a read, the connection is tested, question by question', async () => {
  expect(await run(file())).toMatchObject({ code: 0, out: '', err: expect.stringContaining('Name in "test_path" what only the account can read') })
  const reads = (secret?: string) => file(undefined, secret).replace(', sign_in', ', test_path: "/customers?limit=1", sign_in')
  const good = await run(reads())
  expect([good.code, good.err.split('\n').map((line) => line.replace(/\d+ ms/, 'n ms'))]).toEqual([0, [
    'yes The server answers in n ms.', '-   The connection is not encrypted, so there is no certificate.', 'yes The server takes the account.', 'yes It can read "/customers?limit=1".',
    '-   What an agent may change is said by its release: the actions it has, their limits, and who agrees. A test changes nothing.', 'Name a read with --read to see what the service answers.',
  ]])
  expect(await run(reads('secret: { env: OLD }'))).toMatchObject({ code: 1, out: '', err: expect.stringMatching(/\nNO {2}The system "connection" does not accept the sign-in of the connection \(HTTP 401\)[^\n]*\(sign_in_needed\)\n/) })
})

test('a file or an argument that is wrong ends with 2 and says what to write', async () => {
  const table = join(folder, 'table.yaml')
  writeFileSync(table, `id: order\ntitle: One\nconnection: x\ncall: { table: t, columns: { a: A }, limit: 1 }\ninput: { type: object, properties: {} }\noutput: { type: array, items: { type: object, properties: { a: { type: string } } } }\nstate: tested\nsource: { kind: code, ref: x }\nowner: role:x\nvalid: { from: 2027-01-01, until: 2027-12-31 }\n`)
  const cases: [string, string[], string][] = [
    [file('{ header: X-Api-Key }', ''), INVOICE, 'ledger.yaml: "sign_in" needs a secret.'],
    ['kind: http\nsettings: { url: "https://ledger.example.com", sign_in: none, client_certificate: true }', INVOICE, 'ledger.yaml: "client_certificate" needs a secret. Write "secret: { env: NAME }"'],
    [file('digest'), INVOICE, 'ledger.yaml: "sign_in": Say how the Runtime signs in'],
    ['kind: http\nsettings: { url: "ledger.example.com", sign_in: none }', INVOICE, 'ledger.yaml: "url": This is not a full address.'],
    [`${file()}password: { env: KEY }\n`, INVOICE, 'ledger.yaml: it needs "kind: http"'],
    [file(undefined, 'secret: { env: NOTHING }'), INVOICE, 'The variable NOTHING is empty or not set.'],
    [file(), ['--tool', 'x'], '--tool is for an MCP server'],
    [file(), [...INVOICE, '--for', 'mia@example.test'], '--for is for databases. To an HTTP service'],
    [file(), ['--read', table], 'table.yaml does not read from an HTTP service.'],
  ]
  for (const [connection, args, message] of cases) expect({ message, ...(await run(connection, ...args)) }).toEqual({ message, code: 2, out: '', err: expect.stringContaining(message) })
})
