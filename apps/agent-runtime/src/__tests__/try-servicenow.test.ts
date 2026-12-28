/** The command `try-read` with the made-up service desk of the development stack. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEV_SERVICELY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { main } from '../main.ts'

const SECRETS = { DESK: DEV_SERVICELY.users['svc.agents'].password, OLD: 'made-up-old-password' }
const folder = mkdtempSync(join(tmpdir(), 'try-servicenow-'))
let business: FakeBusiness

const read = (call: string): string => `id: incident
title: One incident
connection: desk
call: ${call}
input: { type: object, properties: { number: { type: string } }, required: [number] }
output: { type: object, properties: { number: { type: string }, state: { type: string }, opened: { type: string, format: date-time } } }
state: tested
source: { kind: code, ref: x }
owner: role:x
valid: { from: 2027-01-01, until: 2027-12-31 }
`
const COLUMNS = '{ number: number, state: state.display_value, opened: opened_at }'
const files = {
  good: read(`{ table: incident, columns: ${COLUMNS}, where: [{ column: number, is: equals, value: "\${input.number}" }], limit: 1 }`),
  wrong: read(`{ table: incident, columns: ${COLUMNS}, where: [{ column: numbr, is: equals, value: "\${input.number}" }], limit: 1 }`),
  http: read('{ method: GET, path: "/x/{number}" }'),
}

beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, `${name}.yaml`), text)
})
afterAll(() => business.stop())

const reading = (name: keyof typeof files): string[] => ['--read', join(folder, `${name}.yaml`), '--input', '{"number":"INC0010001"}']
const file = (secret = 'secret: { env: DESK }') => `kind: servicenow\nsettings: { url: "${business.urls.servicely}", sign_in: { basic: { user: svc.agents } } }\n${secret}\n`

async function run(connection: string, ...args: string[]) {
  const path = join(folder, 'desk.yaml')
  writeFileSync(path, connection)
  const out: string[] = []
  const err: string[] = []
  const code = await main(['try-read', '--connection', path, ...args], { out: (text) => out.push(text), err: (text) => err.push(text) }, SECRETS)
  for (const secret of Object.values(SECRETS)) expect([...out, ...err].join('\n')).not.toContain(secret)
  return { code, out: out.join('\n'), err: err.join('\n') }
}

test('a read of a package shows what an agent would get', async () => {
  const answer = await run(file(), ...reading('good'))
  expect(answer).toMatchObject({ code: 0, err: expect.stringContaining('1 row, read at 20') })
  expect(JSON.parse(answer.out)).toEqual({ number: 'INC0010001', state: 'In Progress', opened: '2026-12-01T01:15:00Z' })
})

test('without a read, the sign-in is tried and whether the account may read the names of tables and columns', async () => {
  expect(await run(file())).toEqual({ code: 0, out: '', err: expect.stringContaining('\nyes It can read which tables and columns there are, which every read needs.\n') })
  expect(await run(file('secret: { env: OLD }'))).toMatchObject({ code: 1, out: '', err: expect.stringContaining('(sign_in_needed)') })
})

test('a wrong name of a column, a read of another kind and a wrong argument say what to do', async () => {
  expect(await run(file(), ...reading('wrong'))).toEqual({ code: 1, out: '', err: 'The table "incident" has no column "numbr". ServiceNow would ignore this name without a word and give too much, so nothing was asked. (unknown_column)' })
  expect(await run(file(), ...reading('http'))).toMatchObject({ code: 2, err: expect.stringContaining('does not read from ServiceNow') })
  expect(await run(file(), '--tool', 'x')).toMatchObject({ code: 2, err: expect.stringContaining('--tool is for an MCP server') })
  expect(await run(file(), ...reading('good'), '--for', 'mia@example.test')).toMatchObject({ code: 2, err: expect.stringContaining('To ServiceNow the secret says who is reading') })
  expect(await run(file(''))).toMatchObject({ code: 2, err: expect.stringContaining('"sign_in" needs a secret') })
})
