/** The command `try-read` with the made-up freight agent of another company (OPN-3). */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FREIGHT_HOST, FREIGHT_KEY_HEADER, FREIGHT_KEYS, startFakeApps, type FakeApps } from '../../../../infra/dev/fake-apps.ts'
import { main } from '../main.ts'

const SECRETS: Record<string, string> = { FREIGHT: Object.keys(FREIGHT_KEYS)[0]!, OLD: 'made-up-old-key' }
const FIND = 'sha256:f9e24e44a253b60528b6cf2cf0be2653751e51a1badab884696df526483d7072'
const folder = mkdtempSync(join(tmpdir(), 'try-agent-'))
const READS = new URL('../../../../packages/agent-spec/fixtures/v1/parcels/ontology/reads/', import.meta.url).pathname
let apps: FakeApps

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
})
beforeEach(async () => {
  apps.reset()
  await apps.do('a2a', 'card', { sign_in: 'key' })
})
afterAll(() => apps.stop())

const file = (more = ', skills: { find-shipment: reads, change-delivery-day: changes }', secret = 'FREIGHT') => `kind: a2a\nsettings: { url: "${apps.at(FREIGHT_HOST)}/.well-known/agent-card.json", sign_in: { header: ${FREIGHT_KEY_HEADER} }, seconds: 5${more} }\nsecret: { env: ${secret} }\n`
const tasks = () => (apps.state('a2a') as { agent: { tasks: Array<{ state: string; lines: number }> } }).agent.tasks

async function run(connection: string, ...args: string[]) {
  const path = join(folder, 'freight.yaml')
  writeFileSync(path, connection)
  const out: string[] = []
  const err: string[] = []
  const code = await main(['try-read', '--connection', path, ...args], { out: (text) => out.push(text), err: (text) => err.push(text) }, SECRETS)
  for (const secret of Object.values(SECRETS)) expect([...out, ...err].join('\n')).not.toContain(secret)
  return { code, out: out.join('\n'), err: err.join('\n') }
}
const asks = (number: string) => ['--read', join(READS, 'get-shipment.yaml'), '--input', JSON.stringify({ number })]

test('names what the card offers, with the digests and what the settings say of each skill', async () => {
  const { code, out, err } = await run(file())
  expect(code).toBe(0)
  expect(out.split('\n')).toEqual([
    `find-shipment  ${FIND}  reads`, expect.stringMatching(/^change-delivery-day {2}sha256:[0-9a-f]{64} {2}changes$/), expect.stringMatching(/^get-invoice {2}sha256:[0-9a-f]{64} {2}not allowed$/),
  ])
  expect(err).toMatch(/^Freight agent of Partner Freight, version 3\.1\. The card is signed, and the signature is right\.\n3 skills, read at 20/)
  // to look is no task
  expect(tasks()).toEqual([])
})

test('shows everything about one skill, and says when there is none with this name', async () => {
  const { code, out, err } = await run(file(), '--skill', 'find-shipment')
  expect({ code, err }).toEqual({ code: 0, err: 'This is what the agent says about itself. Nobody has checked it. Read the whole text before you take its digest.' })
  expect(out).toContain(`skill: find-shipment\n  digest: ${FIND}`)
  expect(out).toContain('title: Find a shipment')
  expect(await run(file(), '--skill', 'fly')).toEqual({ code: 1, out: '', err: 'The card has no skill with the name "fly".' })
})

test('a read of a package asks the agent and shows what one of ours would get', async () => {
  const { code, out } = await run(file(), ...asks('88213'))
  expect(code).toBe(0)
  expect(JSON.parse(out)).toMatchObject({ number: '88213', place: 'Linz' })
})

test('says what is wrong: the key, the address, a card that somebody has changed, and a skill that nobody has allowed', async () => {
  expect(await run(file(undefined, 'OLD'), ...asks('88213'))).toMatchObject({ code: 1, out: '', err: expect.stringContaining('(sign_in') })
  expect(await run(file().replace('agent-card.json', 'nothing.json'))).toMatchObject({ code: 1, out: '', err: expect.stringContaining('(no_card)') })
  expect(await run(file(''), ...asks('88213'))).toMatchObject({ code: 2, out: '', err: expect.stringContaining('find-shipment') })
  expect(await run(file(', skills: { find-shipment: changes }'), ...asks('88213'))).toMatchObject({ code: 2, out: '' })
  await apps.do('a2a', 'card', { signature: 'wrong' })
  expect(await run(file())).toMatchObject({ code: 1, err: expect.stringContaining('signature') })
})

test('an answer that takes too long ends with words, and the task is taken back over there', async () => {
  await apps.do('a2a', 'next', { way: 'never_finished' })
  const { code, out, err } = await run(file(), ...asks('88213'))
  expect({ code, out }).toEqual({ code: 1, out: '' })
  expect(err).toContain('The task was given up. (timeout)')
  expect(tasks()).toMatchObject([{ state: 'TASK_STATE_CANCELED', lines: 0 }])
}, 20_000)

test('says what the file lacks, and which option belongs to which kind', async () => {
  expect(await run('kind: a2a\nsettings: { url: "http://x" }\n')).toMatchObject({ code: 2 })
  expect(await run(file(), '--tool', 'find-shipment')).toMatchObject({ code: 2, err: expect.stringContaining('--tool is for an MCP server') })
  expect(await run(`kind: http\nsettings: { url: "${apps.url}", sign_in: none }\n`, '--skill', 'x')).toMatchObject({ code: 2, err: expect.stringContaining('--skill is for an agent of another platform') })
  expect(await run(file(), '--skill', 'x', '--read', 'y')).toMatchObject({ code: 2 })
})
