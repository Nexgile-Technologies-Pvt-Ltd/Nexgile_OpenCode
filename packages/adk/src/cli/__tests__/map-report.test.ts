/** `map check --report`: which process a word means. What the page says: packages/agent-ontology/src/checks/__tests__/report.test.ts. */
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mapCheckWith, runAlone, type OpenedSystems } from '../index.ts'
import { typeInto } from './terminal.ts'

const root = mkdtempSync(join(tmpdir(), 'map report '))
const folder = join(root, 'refund')
const HEAD = 'customerId,paidBy,amount,total,refunded,currency,status\n'
beforeEach(() => {
  rmSync(folder, { recursive: true, force: true })
  cpSync(join(import.meta.dir, '../../../../agent-runtime/examples/refund'), folder, { recursive: true })
  writeFileSync(join(root, 'past.csv'), `${HEAD}c1,c1,20.00,20.00,0.00,EUR,paid\nc1,c1,20.00,20.00,0.00,EUR,open\n`)
})
afterAll(() => rmSync(root, { recursive: true, force: true }))
const report = (...words: string[]) => typeInto(root, ['map', 'check', 'refund', '--cases', 'past.csv', ...words.flatMap((word) => ['--report', word])], [])
const heads = (out: string) => out.split('\n').filter((line) => / ?: (ready|ready with limits|not ready)$/.test(line))

test('a workflow: what it uses, with the read that shows what an action did, and also through a workflow that it starts', async () => {
  const { exit, out, error } = await report('refund')
  expect({ exit, error }).toEqual({ exit: 0, error: '1 entry checked: 1 passed, 0 failed, 0 not known.\n' })
  expect(heads(out)).toEqual(['Refund a customer: not ready', 'Invoice: not ready', 'List the invoices of a customer: ready with limits', 'Read an invoice: ready with limits', 'When a refund is allowed: ready', 'Book a refund: ready with limits'])
  // one that starts "refund" for each letter needs the same
  const day = heads((await report('letters-of-a-day')).out)
  expect([day[0], day.slice(1).sort()]).toEqual(['Refund the customers of a day: not ready', heads(out).slice(1).sort()])
})

test('objects of a process that nobody has built yet, alone or beside a workflow', async () => {
  expect(heads((await report('object/invoice')).out)).toEqual(['The process with this object: not ready', 'Invoice: not ready'])
  const both = (await report('object/invoice', 'refund')).out
  expect(both).toContain('needs the yes of its owner.\n\nThe other objects: not ready\n')
  const { reports } = JSON.parse((await typeInto(root, ['map', 'check', 'refund', '--cases', 'past.csv', '--report', 'refund', '--json'], [])).out) as { reports: { title: string; ready: string }[] }
  expect(reports.map(({ title, ready }) => [title, ready])).toEqual([['Refund a customer', 'not ready']])
})

test('a word that means nothing, and a workflow with a mistake', async () => {
  expect(await report('returns')).toMatchObject({ exit: 2, out: '', error: expect.stringContaining('There is no workflow "returns" in the package. There are: letters-of-a-day, refund.') })
  expect(await report('constructor')).toMatchObject({ exit: 2, error: expect.stringContaining('There is no workflow "constructor" in the package.') })
  expect(await report('object/order')).toMatchObject({ exit: 2, error: expect.stringContaining('There is no object/order in the package.') })
  const file = join(folder, 'workflows/refund.yaml')
  writeFileSync(file, readFileSync(file, 'utf8').replace('kind: agent', 'kind: robot'))
  expect(await report('refund')).toMatchObject({ exit: 1, error: expect.stringContaining('The workflow "refund" is not there or has a mistake, so nobody knows what it needs.') })
  // a page that leaves out what nobody could read would say too much
  expect(await report('letters-of-a-day')).toMatchObject({ exit: 1, out: '', error: expect.stringContaining('The workflow "refund", which this process uses, is not there or has a mistake') })
  rmSync(join(folder, 'agents/letter-reader.yaml'))
  writeFileSync(file, readFileSync(file, 'utf8').replace('kind: robot', 'kind: agent'))
  expect(await report('refund')).toMatchObject({ exit: 1, out: '', error: expect.stringContaining('The agent "letter-reader", which this process uses,') })
  for (const name of ['refund', 'letters-of-a-day']) rmSync(join(folder, `workflows/${name}.yaml`))
  expect(await report('refund')).toMatchObject({ exit: 2, error: expect.stringContaining('For a process that nobody has built yet, name its objects: --report object/order.') })
})

test('the program of the Runtime brings the systems: they are closed also when a check goes wrong', async () => {
  let closed = 0
  const call = async (check: OpenedSystems['check']) => {
    let [out, error] = ['', '']
    const systems = { typed: 'check-map', options: {}, examples: [], more: '', open: () => ({ names: new Set(['ledgerly']), check, close: async () => { closed++ } }) }
    const exit = await runAlone(mapCheckWith(systems), 'check-map', ['refund'], { cwd: root, env: {}, ask: null, windows: false, listen: null, untilStopped: () => new AbortController().signal }, { out: (text) => (out += text), error: (text) => (error += text) })
    return { exit, out, error }
  }
  expect(await call(async () => ({ looks: new Map(), records: new Map() }))).toMatchObject({ exit: 0, error: expect.stringContaining('0 entries checked') })
  expect(closed).toBe(1)
  expect((await call(async () => { throw new Error('The system is on fire.') })).exit).not.toBe(0)
  expect(closed).toBe(2)
})
