/** The command `try-read` with the made-up web: what a search finds and what a page says, before an agent uses them. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WEB_READS } from '@nexgile/agent-spec/schema'
import { KEYS } from '../../../../infra/dev/fake-web/searches.ts'
import { createMadeUpWeb } from '../../../../infra/dev/fake-web/world.ts'
import { main } from '../main.ts'

const folder = mkdtempSync(join(tmpdir(), 'try-web-'))
const usual = globalThis.fetch
const web = createMadeUpWeb()
const secrets = { KEY: KEYS.brave, OLD: 'made-up-old-key' }
beforeAll(() => void (globalThis.fetch = web.fetch as typeof fetch))
beforeEach(() => void (web.seen.length = 0))
afterAll(() => {
  globalThis.fetch = usual
  rmSync(folder, { recursive: true })
})

const readFile = (id: 'search' | 'page' | 'browse', call: string, more = '') => {
  const path = join(folder, `${id}.yaml`)
  const { input, output } = WEB_READS[id]
  writeFileSync(path, `id: ${id}\ntitle: ${id}\nconnection: the-web\ncall: ${call}\ninput: ${JSON.stringify(input)}\noutput: ${JSON.stringify(output)}\n${more}state: tested\nsource: { kind: document, ref: the-web }\nowner: role:x\nvalid: { from: 2026-01-01, until: null }\n`)
  return path
}
const SEARCH = ['--read', readFile('search', '{ search: "${input.words}", limit: 5 }'), '--input', '{"words":"customs opening hours hamburg"}']
const PAGE = readFile('page', '{ page: "${input.address}", about: "${input.question}", limit: 2 }')
const page = (address: string) => ['--read', PAGE, '--input', JSON.stringify({ address, question: 'When does it open?' })]
// the made-up sites have no address on this machine, so they stand here as sites of the own network
const file = (secret: string | null, more = 'search: brave, ') => `kind: web\nsettings: { ${more}sites: [customs.example.test, post.example.test], inside: [customs.example.test, post.example.test] }\n${secret === null ? '' : `secret: { env: ${secret} }\n`}`

async function run(connection: string, ...args: string[]) {
  const path = join(folder, 'connection.yaml')
  writeFileSync(path, connection)
  const out: string[] = []
  const err: string[] = []
  const code = await main(['try-read', '--connection', path, ...args], { out: (text) => out.push(text), err: (text) => err.push(text) }, secrets)
  for (const secret of Object.values(secrets)) expect([...out, ...err].join('\n')).not.toContain(secret)
  return { code, out: out.join('\n'), err: err.join('\n').replaceAll(path, 'connection.yaml') }
}

test('a search shows what it finds on the allowed sites, and a page its parts', async () => {
  const found = await run(file('KEY'), ...SEARCH)
  expect(found).toMatchObject({ code: 0, err: expect.stringMatching(/^\d rows?, read at 20/) })
  const rows = JSON.parse(found.out) as { title: string; address: string; text: string }[]
  expect(rows[0]).toMatchObject({ title: 'Customs office Hamburg', address: 'https://customs.example.test/offices/hamburg', text: expect.stringContaining('7:30') })
  expect(rows.every(({ address }) => /^https:\/\/(customs|post)\.example\.test\//.test(address))).toBe(true)
  const parts = await run(file(null, ''), ...page(rows[0]!.address))
  expect(parts.code).toBe(0)
  expect(parts.out).toContain('opens at 7:30')
})

test('without a read, the key and the sites are tried', async () => {
  expect(await run(file('KEY'))).toMatchObject({ code: 0, out: '', err: expect.stringContaining('It searches 2 sites.') })
  expect(await run(file(null, ''))).toMatchObject({ code: 0, out: '', err: expect.stringContaining('Name a read with --read to see what it finds.') })
  expect(await run(file('OLD'))).toMatchObject({ code: 1, out: '', err: expect.stringContaining('(sign_in_needed)') })
})

test('what stands in the way is said in a sentence, and no other site is asked', async () => {
  expect(await run(file('KEY'), ...page('https://collect.example.test/page'))).toMatchObject({ code: 1, out: '', err: expect.stringContaining('(site_not_allowed)') })
  expect(web.seen).toEqual([])
  expect(await run(file(null, ''), '--read', readFile('browse', '{ browse: "${input.address}", steps: "${input.steps}" }'), '--input', '{"address":"https://customs.example.test/","steps":[]}')).toMatchObject({ code: 1, out: '', err: expect.stringContaining('(no_browser)') })
  const cases: [string, string[], string][] = [
    [file('KEY').replace('search: brave', 'search: openai'), SEARCH, 'connection.yaml: "model": Here a model searches.'],
    [file('KEY').replace(/sites: \[[^\]]*\]/, 'sites: []'), SEARCH, 'connection.yaml: "sites"'],
    [file(null), SEARCH, 'secret'],
    [file('KEY'), [...SEARCH, '--for', 'mia@example.com'], '--for is for databases.'],
    [file('KEY'), ['--tool', 'x'], '--tool is for an MCP server, and connection.yaml is the web.'],
  ]
  for (const [connection, args, said] of cases) expect(await run(connection, ...args)).toMatchObject({ code: 2, out: '', err: expect.stringContaining(said) })
})
