/** `nexgile-agents dev` with a package that searches in knowledge bases of an area (KBS-2): nobody has made them there, so the command does it, with the documents of the package. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { startVendors, type MadeUpVendors } from '@nexgile/agent-runtime/testing'
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { devFolders, type DevFolders } from './dev-command.ts'
import { change } from './dev-shop.ts'

const FIXTURE = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/knowledge')
const READY = /^A saved file is in use for the next run\./
const QUESTION = 'How much does a customer get back for an order that is twelve days late?'
const TEST = 'late-by-the-real-rules'

let folders: DevFolders
let vendors: MadeUpVendors
beforeAll(async () => {
  folders = await devFolders()
  vendors = await startVendors()
}, 30_000)
afterAll(async () => {
  await vendors?.close()
  await folders?.remove()
})

const settings = (more = '') => `${more}models:
  connections:
    made-up: { kind: openai-compatible, address: ${vendors.address}/v1, key: none }
  roles:
    main: { connection: made-up, model: made-up, prices: { input: "1.00", output: "5.00" } }
`
function shop(name: string): string {
  const folder = join(folders.root, name)
  cpSync(FIXTURE, folder, { recursive: true })
  for (const read of ['find-rule', 'look-into-handbook']) change(join(folder, `ontology/reads/${read}.yaml`), 'from: 2027-01-01', 'from: 2026-01-01')
  return folder
}
/** The model looks for the rule and answers with this number. Then it reads the page alone, and gives the number with its sentence. */
const says = (percent: number) =>
  vendors.plan(
    { kind: 'tool', name: 'find-rule', input: JSON.stringify({ question: QUESTION }) },
    { kind: 'text', text: [JSON.stringify({ percent, answer: `You get ${percent} percent back.` })] },
    { kind: 'text', text: [JSON.stringify({ percent: { value: percent, quote: `An order that comes more than ten days late is refunded with ${percent} percent of its price.` } })] },
  )

test('the bases are made with the documents of the package and approved, they follow a saved document, and a recording needs nothing of it', async () => {
  const folder = shop('rules')
  writeFileSync(join(folder, '.nexgile-dev.yaml'), settings())
  const recording = join(folders.root, 'late.recording.json')
  const dev = folders.start(folder, ['--run', TEST, '--record', recording])
  await dev.line(/^The package uses the part knowledge of the Runtime, and that is switched off here\. Write in .*\.nexgile-dev\.yaml:\nfeatures: \[knowledge\]$/)
  await dev.line(/^Nothing is active yet\.$/)

  says(20)
  writeFileSync(join(folder, '.nexgile-dev.yaml'), settings('features: [knowledge]\n'))
  await dev.line(/^Knowledge base "refund-rules": 1 document of this package, approved\.$/)
  await dev.line(/^Knowledge base "handbook": 1 document of this package, approved\.$/)
  // it decides by the rule, and only an approved version lets it
  await dev.line(/: done, after \d+\.\d s/)
  expect(JSON.stringify(vendors.seen.at(-1)!.body)).toContain('is refunded with 20 percent of its price')

  says(25)
  change(join(folder, 'documents/refund-rules.md'), '20 percent', '25 percent')
  await dev.line(/^Knowledge base "refund-rules": 1 document of this package, approved\.$/)
  await dev.line(/: done, after \d+\.\d s/)
  expect(JSON.stringify(vendors.seen.at(-1)!.body)).toContain('is refunded with 25 percent of its price')
  // the other base has the same documents as before, so nothing was brought there
  expect(dev.read().match(/^Knowledge base "handbook"/gm)).toHaveLength(1)
  await dev.line(/^.* is in .*late\.recording\.json now/)
  dev.process.kill('SIGINT')
  expect(await dev.ended).toBe(0)
  expect(vendors.refused).toEqual([])

  // a colleague has the package and the file: no model and no settings, and what the searches found is in the file
  const other = shop('colleague')
  cpSync(join(folder, 'documents'), join(other, 'documents'), { recursive: true })
  expect(existsSync(join(other, '.nexgile-dev.yaml'))).toBe(false)
  const calls = vendors.seen.length
  const replay = folders.start(other, ['--replay', recording])
  await replay.line(/^Replayed 1 run: as in the recording\.$/)
  replay.process.kill('SIGINT')
  expect(await replay.ended).toBe(0)
  expect(replay.read()).not.toMatch(/^(?:The k|K)nowledge base/m)
  expect(vendors.seen.length).toBe(calls)
  expect(readFileSync(recording, 'utf8')).toContain('25 percent')
}, 120_000)

test('a base without documents says how to fill it, and one that the developer has filled stays as it is', async () => {
  const folder = shop('empty')
  change(join(folder, 'connections.yaml'), '    test_documents: [handbook]\n', '')
  writeFileSync(join(folder, '.nexgile-dev.yaml'), settings('features: [knowledge]\n'))
  const dev = folders.start(folder)
  await dev.line(/^The knowledge base "handbook" is empty here\. Name documents of this package under "test_documents" of the connection "handbook", or bring some over the API of this Runtime\.$/)
  await dev.line(READY)
  change(join(folder, 'documents/refund-rules.md'), '20 percent', '30 percent')
  await dev.line(/^Knowledge base "refund-rules": 1 document of this package, approved\.$/)
  await dev.line(/ is active, after /)
  dev.process.kill('SIGINT')
  expect(await dev.ended).toBe(0)

  // the next start finds them as they were
  const again = folders.start(folder)
  await again.line(READY)
  expect(again.read()).not.toContain('nowledge base')
  again.process.kill('SIGINT')
  expect(await again.ended).toBe(0)
}, 60_000)
