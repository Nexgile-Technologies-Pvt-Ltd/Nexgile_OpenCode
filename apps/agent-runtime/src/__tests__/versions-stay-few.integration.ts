/**
 * A package whose price list comes anew every night is a new release every night (docs/agents/package-format.md, "Tables from files"). The Runtime is not started
 * again for weeks, so what it keeps of the releases that nobody uses any more may not add up.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { getRelease } from '@nexgile/agent-runtime/store'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import type { Program } from '../program.ts'
import { activate } from './orders.ts'
import { MovedClock } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const APPROVED = 'state: approved\nsource: { kind: person, ref: mia, place: meeting }\nowner: role:shop-lead\nvalid: { from: 2026-01-01, until: null }\n'
const FILES = {
  'workflows/returns.yaml': `id: returns
title: Take back an order
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string } }, required: [order] }
steps:
  - { id: look, title: Look up how it goes back, kind: read, read: how-it-goes, with: { question: How does an order come back } }
  - { id: done, title: Done, kind: end, result: taken }
deadline: 1d
`,
  'connections.yaml': 'connections:\n  papers: { kind: documents, access: itself }\n  lists: { kind: tables, title: Price lists, access: itself }\n',
  'policies/all.cedar': 'permit (principal, action, resource);\n',
  'documents/returns.md': '---\nid: returns\ntitle: Returns\n---\n\n# Returns\n\nAn order comes back within 30 days.\n',
  'ontology/reads/how-it-goes.yaml': `id: how-it-goes\ntitle: How an order comes back\nconnection: papers\ncall: { search: "\${input.question}", by: words, limit: 3 }
input: { type: object, properties: { question: { type: string } }, required: [question] }
output: { type: array, items: { type: object, properties: { text: { type: string } }, required: [text] } }\n${APPROVED}`,
  'ontology/objects/price.yaml': `id: price\ntitle: Prices\ndescription: What an article costs today.\ntable: prices\nkey: [article]
fields:
  article: { type: string, title: Article, column: article, agents_may: [show] }
  price: { type: string, format: decimal, currency: EUR, title: Price, column: price, agents_may: [show, add_up] }
  about: { type: string, title: About, column: about, agents_may: [show] }
questions: { connection: lists, rows: [{ who: role:shop-lead, all: true }] }\n${APPROVED}`,
}
const PARTS = 18
/** The price list of one night: 17 MB, nearly as much as a package may have. */
const pricesOf = (night: number): Record<string, string> => Object.fromEntries(Array.from({ length: PARTS }, (_, part) => [
  part === 0 ? 'tables/prices.csv' : `tables/prices.${part + 1}.csv`,
  `article,price,about\n${Array.from({ length: 10_000 }, (_, row) => `A-${part}-${row},${night}${row}.50,${'A lamp for the desk. '.repeat(4)}`).join('\n')}\n`,
]))

let t: TestInstallation
let program: Program
const clock = new MovedClock()
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ clock })
}, 60_000)
afterAll(() => t.drop())

test('the releases of the nights before leave the memory', async () => {
  const { releases, store, starts, engine } = program.runtime
  const packages: WeakRef<object>[] = []
  const night = async (number: number) => {
    const id = await activate(program, { ...FILES, ...pricesOf(number) })
    const { digest } = (await store.inArea('finance', (tx) => getRelease(tx, id)))!
    const pkg = (await releases.load('finance', digest))!
    packages.push(new WeakRef(pkg))
    await openConnections(store, 'finance', pkg)
    // its one read goes over the gateway, which has what it needs of a package in its memory too
    const run = await starts.start({ areaId: 'finance', package: 'orders', workflow: 'returns', input: { order: `A-${number}` }, by: { kind: 'person', id: 'test' } })
    if (run.kind !== 'started') throw new Error(JSON.stringify(run))
    await until('the order is taken', async () => (await engine.status(run.runId)) === 'done')
  }
  for (let number = 1; number <= 7; number++) {
    await night(number)
    clock.goTo(new Date(clock.now().getTime() + 11 * 60_000))
  }
  const areHere = () => packages.map((one) => one.deref() !== undefined)
  // three of them fit into the 64 MB that may stay
  await until('the packages of the first nights have left the memory', async () => {
    Bun.gc(true)
    await Bun.sleep(100)
    return areHere().slice(0, 3).every((isHere) => !isHere)
  })
  expect(areHere().slice(-2)).toEqual([true, true])
}, 240_000)
