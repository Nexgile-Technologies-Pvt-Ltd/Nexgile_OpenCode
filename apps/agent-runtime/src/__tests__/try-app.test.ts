/** The command `try-read` with the made-up Todoist of the development stack: a ready connection. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEV_TODOIST, startFakeApps, type FakeApps } from '../../../../infra/dev/fake-apps.ts'
import { main } from '../main.ts'

const SECRETS: Record<string, string> = { TASKS: DEV_TODOIST.personalToken('mia'), OLD: 'made-up-old-token' }
const folder = mkdtempSync(join(tmpdir(), 'try-app-'))
let apps: FakeApps

const read = (call: string): string => `id: open-tasks
title: Open tasks
connection: to-do
call: ${call}
input: { type: object, properties: { words: { type: string } }, required: [words] }
output: { type: array, items: { type: object, properties: { task: { type: string }, title: { type: string }, due: { type: string, nullable: true } }, required: [title] } }
state: tested
source: { kind: service, ref: todoist }
owner: role:x
valid: { from: 2027-01-01, until: 2027-12-31 }
`
const files = {
  good: read('{ action: find-tasks, version: "1", values: { filter: "search: ${input.words}" }, limit: 5 }'),
  older: read('{ action: find-tasks, version: "9", limit: 5 }'),
  http: read('{ method: GET, path: "/x/{words}" }'),
}
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, `${name}.yaml`), text)
})
beforeEach(() => apps.reset())
afterAll(() => apps.stop())

const reading = (name: keyof typeof files): string[] => ['--read', join(folder, `${name}.yaml`), '--input', '{"words":"supplier"}']
const file = (more = 'sign_in: key', secret = 'secret: { env: TASKS }') => `kind: app\nsettings: { app: todoist, ${more}, made_up: "${apps.url}" }\n${secret}\n`

async function run(connection: string, ...args: string[]) {
  const path = join(folder, 'to-do.yaml')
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
  expect(JSON.parse(answer.out)).toMatchObject([{ title: 'Call the supplier' }])
})

test('without a read, it says whose account this is, also for the access token of one person', async () => {
  expect(await run(file())).toEqual({ code: 0, out: '', err: expect.stringMatching(/^yes The server answers in \d+ ms\.\n[^\n]*\nyes Todoist takes the account\. It is "Mia Member" \(\d+\)\.\n[^]*\nName a read with --read to see what it gives\.$/) })
  const given = await fetch(`${apps.url}/_dev/accounts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ system: 'todoist', account: 'mia' }) })
  SECRETS.OWN = ((await given.json()) as { access_token: string }).access_token
  expect(await run(file('sign_in: { person: { client_id: x } }', 'secret: { env: OWN }'))).toMatchObject({ code: 0, err: expect.stringContaining('"Mia Member"') })
  expect(await run(file('sign_in: key', 'secret: { env: OLD }'))).toMatchObject({ code: 1, out: '', err: expect.stringContaining('(sign_in_needed)') })
})

test('what cannot work says what to do', async () => {
  expect(await run(file(), ...reading('older'))).toMatchObject({ code: 1, err: expect.stringContaining('does not know "find-tasks" of Todoist in the version 9') })
  expect(await run(file('sign_in: key, actions: [make-task]'), ...reading('good'))).toMatchObject({ code: 1, err: expect.stringContaining('do not allow "find-tasks". (action_not_allowed)') })
  expect(await run(file(), ...reading('http'))).toMatchObject({ code: 2, err: expect.stringContaining('does not read from a ready connection') })
  expect(await run(file(), '--tool', 'x')).toMatchObject({ code: 2, err: expect.stringContaining('--tool is for an MCP server') })
  expect(await run(file().replace('todoist', 'todolist'))).toMatchObject({ code: 2, err: expect.stringContaining('has no system "todolist"') })
  expect(await run(file('sign_in: key', ''))).toMatchObject({ code: 2, err: expect.stringContaining('needs a secret') })
})
