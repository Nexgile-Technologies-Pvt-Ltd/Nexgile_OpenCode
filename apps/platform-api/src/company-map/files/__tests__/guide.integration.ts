/** The part "The map as files" of docs/cloud/company-map-as-code.md: its commands, run in a shell one after the other as they stand there, and the answers below them. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { COMPANY_MAP_FILE_RESULTS } from '@nexgile/platform-client'
import { filesWorld, type FilesWorld } from './files-world.ts'

const ALL = readFileSync(join(import.meta.dir, '../../../../../../docs/cloud/company-map-as-code.md'), 'utf8')
const GUIDE = ALL.slice(ALL.indexOf('## The map as files'), ALL.indexOf('## What is written down'))
const block = (language: string): string[] => [...GUIDE.matchAll(new RegExp(`\`\`\`${language}\n([\\s\\S]*?)\`\`\``, 'g'))].map(([, text]) => text!)

let m: FilesWorld
let server: ReturnType<typeof Bun.serve>
let dir: string
beforeAll(async () => {
  m = await filesWorld('guide')
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (request) => m.w.fetch(request.url.replace(server.url.origin, m.c.baseUrl), { method: request.method, headers: request.headers, ...(request.body && { body: await request.arrayBuffer() }) }) })
  dir = mkdtempSync(join(tmpdir(), 'map-guide-'))
}, 60_000)
afterAll(async () => { await server?.stop(true); rmSync(dir, { recursive: true, force: true }); await m?.w.close() })

test('the commands of the guide, one after the other, give what stands below them', async () => {
  const source = { kind: 'person', ref: 'Finance' }
  const more = { owner: 'role:finance-lead', valid: { from: '2026-01-01', until: null }, source }
  const crm = await m.source('CRM')
  await m.addApproved('object/invoice', { ...more, questions: { connection: crm, rows: [{ who: 'role:sales', all: true }] }, fields: { number: { type: 'string', title: 'Number' }, amount: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Amount', agents_may: ['add_up'] }, sent_on: { type: 'string', format: 'date', title: 'Sent', agents_may: ['show'] } } })
  await m.addApproved('number/turnover', { ...more, title: 'Turnover', description: 'What we sent out in invoices, with tax.', day: 'sent_on' })
  const token = await m.token(m.editor, ['company_map:read', 'company_map:write'])
  const run = async (command: string, env: Record<string, string> = {}): Promise<string> => {
    const shell = Bun.spawn(['bash', '-c', `set -euo pipefail\n${command}`], { cwd: dir, stdout: 'pipe', stderr: 'pipe', env: { PATH: process.env.PATH!, no_proxy: '127.0.0.1', TOKEN: token, MAP: `${server.url.origin}${m.url()}`, ...env } })
    const [said, wrong, code] = await Promise.all([new Response(shell.stdout).text(), new Response(shell.stderr).text(), shell.exited])
    if (code !== 0) throw new Error(`${command}\n${wrong}`)
    return said
  }
  const [out, compare, take, ...others] = block('sh')
  const [compared, taken] = block('json').map((text) => JSON.parse(text) as Record<string, unknown>)
  expect(others).toEqual([])
  expect(await run(out!)).toBe('')
  const file = join(dir, 'map/ontology/numbers/turnover.yaml')
  // the file that the guide shows is the one that comes out
  expect(readFileSync(file, 'utf8')).toBe(block('yaml')[0]!)
  writeFileSync(file, readFileSync(file, 'utf8').replace('with tax', 'without tax'))
  const answer = JSON.parse(await run(compare!)) as { seen: string }
  expect({ ...answer, seen: 'sha256:…' }).toEqual(compared as never)
  expect(JSON.parse(await run(take!, { SEEN: answer.seen }))).toEqual(taken)
  expect((await m.entry('number/turnover')).proposals).toHaveLength(1)
})

test('each thing that a file can do stands in the guide, and no other one', () => {
  expect([...GUIDE.matchAll(/^\| `([a-z]+)` \|/gm)].slice(1).map(([, name]) => name!).sort()).toEqual([...COMPANY_MAP_FILE_RESULTS].sort())
})
