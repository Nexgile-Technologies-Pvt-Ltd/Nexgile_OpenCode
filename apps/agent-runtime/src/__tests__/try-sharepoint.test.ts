/** The command `try-read` with the made-up Microsoft: what one person finds, with an access token of theirs. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEV_SHAREPOINT, startFakeDocuments, type FakeDocuments } from '../../../../infra/dev/fake-documents.ts'
import { main } from '../main.ts'

const folder = mkdtempSync(join(tmpdir(), 'try-sharepoint-'))
const usual = globalThis.fetch
const secrets: Record<string, string> = { OLD: 'made-up-old-token' }
let docs: FakeDocuments
let site: string

const tokenOf = async (email: string): Promise<string> => {
  const { clientId, secret } = DEV_SHAREPOINT.forPeople
  const back = 'http://127.0.0.1:4150/connect/callback'
  const page = `https://login.microsoftonline.com/${docs.graph.tenantName}/oauth2/v2.0`
  const agreed = docs.graph.asPerson.agree(`${page}/authorize?${new URLSearchParams({ client_id: clientId, redirect_uri: back, scope: 'Sites.Read.All' })}`, docs.graphPeople.get(email)!)
  const answer = await docs.server.ask(`${page}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, client_secret: secret, code: new URL(agreed).searchParams.get('code')!, redirect_uri: back }) })
  return ((await answer.json()) as { access_token: string }).access_token
}

beforeAll(async () => {
  docs = await startFakeDocuments({ port: 0 })
  const made = docs.graph.site('/sites/try-read', 'Try read')
  site = made.address
  const library = made.library('Documents')
  library.permissions('', [{ everyoneExceptExternal: true }])
  library.addFile('Returns.md', '# Returns\n\nA lantern comes back within 30 days.')
  library.addFile('Exceptions.md', '# Exceptions\n\nA manager takes a lantern back after 90 days.')
  library.permissions('Exceptions.md', [{ person: docs.graphPeople.get('admin@acme.test')! }])
  secrets.MIA = await tokenOf('member@acme.test')
  secrets.ADAM = await tokenOf('admin@acme.test')
  globalThis.fetch = ((address: string, init?: RequestInit) => (String(address).startsWith('https://') ? docs.server.ask(String(address), init) : usual(address, init))) as typeof fetch
})
afterAll(async () => {
  globalThis.fetch = usual
  await docs.server.stop()
  rmSync(folder, { recursive: true })
})

const READ = join(folder, 'handbook.yaml')
writeFileSync(READ, `id: handbook
title: What the handbook says
connection: handbook
call: { search: "\${input.question}", limit: 5 }
input: { type: object, properties: { question: { type: string } }, required: [question] }
output: { type: array, items: { type: object, properties: { title: { type: string }, version: { type: string }, place: { type: string }, text: { type: string } }, required: [title, text] } }
state: tested
source: { kind: document, ref: handbook }
owner: role:x
valid: { from: 2026-01-01, until: null }
`)
const QUESTION = ['--read', READ, '--input', '{"question":"lantern days"}']
const file = (secret: string, more = '') => `kind: sharepoint
settings:
  sites: ["${site}"]
  sign_in: { person: { authorize_url: https://login.microsoftonline.com/x/oauth2/v2.0/authorize, token_url: https://login.microsoftonline.com/x/oauth2/v2.0/token, client_id: x, scope: offline_access Sites.Read.All } }
${more}secret: { env: ${secret} }
`
async function run(connection: string, ...args: string[]) {
  const path = join(folder, 'connection.yaml')
  writeFileSync(path, connection)
  const out: string[] = []
  const err: string[] = []
  const code = await main(['try-read', '--connection', path, ...args], { out: (text) => out.push(text), err: (text) => err.push(text) }, secrets)
  for (const secret of Object.values(secrets)) expect([...out, ...err].join('\n')).not.toContain(secret)
  return { code, out: out.join('\n'), err: err.join('\n').replaceAll(path, 'connection.yaml') }
}

test('a read of a package shows what each person finds', async () => {
  const [mia, adam] = [await run(file('MIA'), ...QUESTION), await run(file('ADAM'), ...QUESTION)]
  expect(mia).toMatchObject({ code: 0, err: expect.stringMatching(/^1 row, read at 20/) })
  expect(JSON.parse(mia.out)).toEqual([{ title: 'Returns.md', version: '1.0', place: 'Returns', text: 'A lantern comes back within 30 days.' }])
  expect(adam.err).toMatch(/^2 rows/)
  expect((JSON.parse(adam.out) as { title: string }[]).map(({ title }) => title).sort()).toEqual(['Exceptions.md', 'Returns.md'])
})

test('without a read, the sites are opened with the account of this person', async () => {
  expect(await run(file('MIA'))).toMatchObject({ code: 0, out: '', err: expect.stringContaining('\nyes Your account can open the site.\n') })
  expect(await run(file('OLD'))).toMatchObject({ code: 1, out: '', err: expect.stringContaining('(sign_in_needed)') })
})

test('what stands in the way is said in a sentence', async () => {
  expect(await run(file('OLD'), ...QUESTION)).toMatchObject({ code: 1, out: '', err: expect.stringContaining('(sign_in_needed)') })
  const cases: [string, string[], string][] = [
    [file('MIA').replace('Sites.Read.All', 'Sites.ReadWrite.All'), QUESTION, 'connection.yaml: "sign_in.person.scope": This connection only reads'],
    [file('MIA').replace(/ {2}sites: .*\n/, ''), QUESTION, 'connection.yaml: "sites"'],
    [file('MIA'), [...QUESTION, '--for', 'mia@example.com'], '--for is for databases. To SharePoint the secret says who is reading'],
    [file('MIA'), ['--tool', 'x'], '--tool is for an MCP server, and connection.yaml is SharePoint.'],
    ['kind: sharepoint\n', QUESTION, 'connection.yaml: it needs "kind: sharepoint"'],
  ]
  for (const [connection, args, said] of cases) expect(await run(connection, ...args)).toMatchObject({ code: 2, out: '', err: expect.stringContaining(said) })
})
