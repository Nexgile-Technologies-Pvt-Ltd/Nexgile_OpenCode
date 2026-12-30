/**
 * 40 questions in other words than the entries have, in German and English, with the real model where its files are on this machine (`bun run
 * models:fetch`; the nightly run brings them): an agent finds what it needs, and nothing of another customer (#2081). The questions were written
 * before any search was run on them.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { devModelDir, hasModelFiles } from '@nexgile/text-vectors/model'
import { systemClock } from '../../clock/index.ts'
import { createContentChecks, parseContentPolicy, storedHiddenValues } from '../../content-checks/index.ts'
import type { RunScope } from '../../contracts/index.ts'
import { type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { modelHere, QuestionVectors } from '../../search/index.ts'
import { fillMemory, MemoryReader, MemorySearch, StoredAgentMemory } from '../index.ts'
import { ASKED, KEPT } from './other-words.ts'

const folder = process.env.KNOWLEDGE_EMBED_MODEL_DIR || devModelDir()
const there = hasModelFiles(folder)
if (!there) console.log(`[other words] the model is not in ${folder}: skipping (bun run models:fetch)`)
let w: RecordWorld
let model: ReturnType<typeof modelHere>
let memory: StoredAgentMemory
let search: MemorySearch
let scope: RunScope

beforeAll(async () => {
  if (!there) return
  w = await recordWorld()
  scope = await w.newRun()
  model = modelHere({ folder, processes: 1 })
  const { store } = w.t
  search = new MemorySearch({ store, clock: systemClock, modelOf: () => model, isOn: () => true, questions: new QuestionVectors({ clock: systemClock, forVendor: async (_area, what) => what, withinMs: 60_000 }), hasPgvector: async () => false })
  const options = { store, clock: systemClock, content: createContentChecks({ values: storedHiddenValues({ store, keys: w.keys }), policyOf: () => parseContentPolicy(undefined) }), keys: w.keys, search }
  memory = new StoredAgentMemory(options)
  for (const [value, texts] of [...Object.entries(KEPT), [LONG_KNOWN, Object.values(KEPT).flat()] as const]) await fillMemory(options, 'finance', texts.map((text) => ({ package: 'refunds', agent: 'helper', about: { field: 'customer_id', value }, text, keepMs: 86_400_000 })))
  await new MemoryReader({ store, clock: systemClock, areas: () => ['finance'], modelOf: () => model, isStopped: async () => false, isPaused: () => false, forVendor: async (_area, text) => text, onAway() {}, onError() {} }).round('finance', new AbortController().signal)
}, 300_000)
afterAll(async () => {
  await model?.close()
  await w?.drop()
})

/** One customer of whom all of it is remembered, so that an agent does not get everything. */
const LONG_KNOWN = 'C-all'
const placeOf = (value: string) => ({ scope, package: 'refunds', agent: 'helper', about: { field: 'customer_id', value } })

test.skipIf(!there)('an agent finds the entry for at least 36 of 40 questions in other words, and none of another customer', async () => {
  expect(ASKED).toHaveLength(40)
  const missed: string[] = []
  let [first, amongMany, byWords] = [0, 0, 0]
  for (const [value, question, entry] of ASKED) {
    const right = KEPT[value]![entry]!
    const { entries, how } = await memory.recall(placeOf(value), question)
    expect(how!.without).toBeNull()
    expect(entries.map(({ text }) => text).sort()).toEqual([...KEPT[value]!].sort())
    const at = entries.findIndex(({ text }) => text === right)
    if (at > 2) missed.push(`${value} "${question}": place ${at + 1}`)
    if (at === 0) first++
    if (how!.found.words + how!.found.both > 0) byWords++
    const many = await memory.recall(placeOf(LONG_KNOWN), question)
    expect(many).toMatchObject({ all: 60, entries: { length: 20 } })
    if (many.entries.some(({ text }) => text === right)) amongMany++
  }
  console.log(`[other words] ${40 - missed.length} of 40 among the first three, ${first} at the first place, ${amongMany} among the 20 that an agent gets of 60, ${byWords} with a word in common; missed: ${missed.join('; ') || 'none'}`)
  expect(40 - missed.length).toBeGreaterThanOrEqual(36)
  expect(amongMany).toBeGreaterThanOrEqual(36)
}, 120_000)

test.skipIf(!there)('a person who searches in all memories finds at least 36 of them', async () => {
  let [found, high] = [0, 0]
  for (const [value, question, entry] of ASKED) {
    const { entries } = await search.inArea('finance', { package: null, agent: null, text: question, limit: 40 })
    const at = entries.findIndex(({ text, subject }) => text === KEPT[value]![entry] && subject === value)
    if (at >= 0) found++
    if (at >= 0 && at < 10) high++
  }
  console.log(`[other words] a person finds ${found} of 40, ${high} among the first ten of ${2 * Object.values(KEPT).flat().length}`)
  expect(found).toBeGreaterThanOrEqual(36)
}, 120_000)
