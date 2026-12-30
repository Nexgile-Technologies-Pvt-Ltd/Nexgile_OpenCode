/**
 * 50 questions in other words than the entries have, of a customer about whom 60 things are known: an agent gets the right one among the first five as often
 * from a memory service of another company as from the own database (REM-1, #2165). Both sides understand a text through the same real model, so what is
 * measured is the way there and back, and not whose model is the better one. It needs the files of the model (`bun run models:fetch`).
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { devModelDir, hasModelFiles } from '@nexgile/text-vectors/model'
import { systemClock } from '../../../clock/index.ts'
import { type RecordWorld, recordWorld } from '../../../record/__tests__/db.ts'
import { modelHere, QuestionVectors } from '../../../search/index.ts'
import { fillMemory, MemoryReader, MemorySearch, type MemoryServiceName, memoryServiceKind, StoredAgentMemory } from '../../index.ts'
import { ASKED, ASKED_TOO, KEPT } from '../../__tests__/other-words.ts'
import { type ServiceWorld, serviceWorld } from './world.ts'

const DAY_MS = 86_400_000
const FIRST = 5
const ALL = [...ASKED, ...ASKED_TOO]
const TEXTS = Object.values(KEPT).flat()
const folder = process.env.KNOWLEDGE_EMBED_MODEL_DIR || devModelDir()
const there = hasModelFiles(folder)
if (!there) console.log(`[other words, elsewhere] the model is not in ${folder}: skipping (bun run models:fetch)`)

let w: RecordWorld
let one: ServiceWorld | undefined
let model: ReturnType<typeof modelHere>
const meanings = new Map<string, Float32Array>()
beforeAll(async () => {
  if (!there) return
  w = await recordWorld({ connections: 20 })
  model = modelHere({ folder, processes: 2 })
  const { signal } = new AbortController()
  for (const [, question] of ALL) meanings.set(question, (await model.question(question, signal))!)
}, 300_000)
afterAll(async () => {
  await one?.close()
  await model?.close()
  await w?.drop()
})

const amongFirst = async (memory: StoredAgentMemory, from: string | null, customer = 'C-1'): Promise<{ right: number; missed: string[] }> => {
  const scope = await w.newRun()
  const missed: string[] = []
  for (const [value, question, entry] of ALL) {
    const { entries, how } = await memory.recall({ scope, package: 'refunds', agent: 'helper', about: { field: 'customer', value: customer } }, question)
    expect(how).toMatchObject({ without: null, ...(from !== null && { model: from }) })
    if (!entries.slice(0, FIRST).some(({ text }) => text === KEPT[value]![entry])) missed.push(question)
  }
  return { right: ALL.length - missed.length, missed }
}

test.skipIf(!there).each(['agentcore', 'azurefoundry', 'vertex'] as const satisfies MemoryServiceName[])('%s: at most 5 of 100 questions fewer than the own database', async (kind) => {
  expect([ALL.length, TEXTS.length]).toEqual([50, 60])
  w.clock.at += DAY_MS
  for (const table of ['agent_memories', 'memory_outside', 'memory_services']) await w.sql`delete from ${w.sql(table)}`
  // Azure AI Foundry keeps nothing beside a text, so the Runtime's mark stands in it. It is another one in every memory and moves some of the 50 questions a little: three memories show what it costs
  const customers = kind === 'azurefoundry' ? ['C-1', 'C-2', 'C-3'] : ['C-1']
  one = await serviceWorld(w, { kind })
  one.cloud!.does.meaning = (text) => meanings.get(text)!
  for (const value of customers) await fillMemory(one.options, 'finance', TEXTS.map((text) => ({ package: 'refunds', agent: 'helper', about: { field: 'customer', value }, text, keepMs: 90 * DAY_MS })))
  const { store } = w.t
  const reader = new MemoryReader({ store, clock: one.clock, areas: () => ['finance'], modelOf: () => model, isStopped: async () => false, isPaused: () => false, forVendor: async (_area, text) => text, onAway() {}, onError() {} })
  await reader.round('finance', new AbortController().signal)
  const search = new MemorySearch({ store, clock: systemClock, modelOf: () => model, isOn: () => true, questions: new QuestionVectors({ clock: systemClock, forVendor: async (_area, what) => what, withinMs: 60_000 }), hasPgvector: async () => false })
  const here = await amongFirst(new StoredAgentMemory({ ...one.options, services: undefined, search }), null)
  await one.connect()
  for (let round = 0; round < 6; round++) {
    w.clock.at += 90_000
    await one.round()
  }
  // as it stands there, with everything that the Runtime writes beside a text
  const standing = [...one.cloud!.kept.values()].map(({ text }) => text)
  const { vectors } = await model.passages(standing.map((text) => ({ heading: '', text })), new AbortController().signal)
  for (const [index, text] of standing.entries()) meanings.set(text, vectors[index]!)
  expect(standing).toHaveLength(TEXTS.length * customers.length)
  const elsewhere: Array<Awaited<ReturnType<typeof amongFirst>>> = []
  for (const customer of customers) elsewhere.push(await amongFirst(one.memory, memoryServiceKind(kind)!.title, customer))
  const right = elsewhere.reduce((sum, some) => sum + some.right, 0) / customers.length
  console.log(`[other words, elsewhere] ${kind}: ${elsewhere.map((some) => some.right).join(', ')} of ${ALL.length} among the first ${FIRST} of ${TEXTS.length}, the own database ${here.right}; missed there: ${elsewhere[0]!.missed.join('; ') || 'none'}`)
  expect((here.right - right) / ALL.length).toBeLessThanOrEqual(0.05)
  await one.close()
  one = undefined
}, 240_000)
