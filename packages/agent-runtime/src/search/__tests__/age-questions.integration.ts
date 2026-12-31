/**
 * What the age of a document does to a search (KNW-9), with the real model where its files are on this machine: the 60 questions of
 * `scripts/knowledge-search-eval` (#944) with days that say nothing about what is right, and 40 pairs of an old text and the new one that took its place.
 * Prints the numbers of docs/agents/search.md#measured.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGE_WORDS, type AgeSetting, partsOfDocument } from '@nexgile/agent-spec/documents'
import { devModelDir, hasModelFiles, RANKING_MODEL } from '@nexgile/text-vectors/model'
import { systemClock } from '../../clock/index.ts'
import type { Json } from '../../contracts/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { DocumentSearch, type HowToOrder, modelHere, type SearchAnswer, SearchIndexer, USUAL_SETTINGS, type VectorModels } from '../index.ts'
import { type SortingHere, sortingHere } from '../sorting.ts'

const SET = join(import.meta.dir, '../../../../../scripts/knowledge-search-eval')
const read = <T>(name: string): T => JSON.parse(readFileSync(join(SET, name), 'utf8')) as T
interface Question { id: string; ask: string; file: string; section: string }
const { questions } = read<{ questions: Question[] }>('questions.json')
const FILES = [...new Set(questions.map(({ file }) => file))].sort()
interface Pair { id: string; ask: string; old: [day: string, title: string, text: string]; new: [day: string, title: string, text: string] }
const { pairs } = read<{ pairs: Pair[] }>('newest.json')

const folder = process.env.KNOWLEDGE_EMBED_MODEL_DIR || devModelDir()
const there = hasModelFiles(folder)
const sorts = hasModelFiles(devModelDir(RANKING_MODEL), RANKING_MODEL)
if (!there) console.log(`[age] the model is not in ${folder}: skipping (bun run models:fetch)`)

const AREA = 'finance'
const TODAY = '2026-12-31'
const ROUNDS = 5
let t: TestStore
let search: DocumentSearch
let models: VectorModels
let sorter: SortingHere | null = null
const stopped = new AbortController()

/** Days of the last ten years, the same in each run. */
function daysFrom(seed: number): () => string {
  let state = seed
  return () => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0
    return new Date(Date.parse(TODAY) - Math.floor((state / 2 ** 32) * 3_650) * 86_400_000).toISOString()
  }
}

beforeAll(async () => {
  if (!there) return
  t = await createTestStore()
  const model = modelHere({ folder, processes: 2 })
  models = { of: () => ({ model, uses: {} }), again: () => null, by: () => null, sorting: () => sorter, close: async () => void (await Promise.all([model.close(), sorter?.close()])) }
  if (sorts) sorter = sortingHere({ folder: devModelDir(RANKING_MODEL) })
  const documents = (seed: number) => {
    const day = daysFrom(seed)
    return FILES.map((file) => {
      const { parts, notes } = partsOfDocument({ body: readFileSync(join(SET, 'files', file), 'utf8') })
      return { name: file, title: file.replace('.md', '').replaceAll('-', ' '), about: { notes, changedAt: day() }, parts }
    })
  }
  const both = pairs.flatMap(({ id, ...pair }) => (['old', 'new'] as const).map((which) => {
    const [day, title, text] = pair[which]
    return { name: `${id}-${which}`, title, about: { notes: [], changedAt: `${day}T00:00:00.000Z` }, parts: partsOfDocument({ body: text }).parts }
  }))
  const base = { store: t.store, clock: systemClock, models, forVendor: async <T extends Json>(_area: string, what: T) => what }
  search = new DocumentSearch(base)
  const releases = [{ digest: 'pairs', name: 'pairs 1.0.0', documents: async () => both }, ...Array.from({ length: ROUNDS }, (_, seed) => ({ digest: `eval-${seed}`, name: `eval ${seed}.0.0`, documents: async () => documents(seed + 1) }))]
  await new SearchIndexer({ ...base, areas: () => [AREA], releases: async () => releases, isStopped: async () => false, hasPgvector: (area) => search.hasPgvector(area), log: { info() {}, warn: (event, details) => console.log(event, details) } }).round(AREA, stopped.signal)
}, 300_000)
afterAll(async () => {
  stopped.abort()
  await models?.close()
  await t?.drop()
})

const HOW: HowToOrder = { meaning: USUAL_SETTINGS.meaning, least: USUAL_SETTINGS.least, once: USUAL_SETTINGS.alike === 'once', sort: USUAL_SETTINGS.sort }
const ask = async (owner: string, question: string, age: Pick<AgeSetting, 'days' | 'floor'> | null, how: Partial<HowToOrder> = {}): Promise<SearchAnswer> =>
  (await search.ask({ areaId: AREA, shelf: { kind: 'release', owner }, question, by: 'both', limit: 5, isTry: true, how: { ...HOW, ...how, age: age && { ...age, day: 'changed', field: null, today: TODAY, timeZone: 'UTC' } } }))!
const placeOf = ({ parts }: SearchAnswer, { file, section }: Question): number => ((at) => (at < 0 ? 99 : at + 1))(parts.findIndex(({ of, place }) => of.name === file && place.split(' > ').includes(section)))

describe.skipIf(!there)('the age of a document', () => {
  const ways: Array<[string, Partial<HowToOrder>]> = [['usual', {}], ...(sorts ? [['sorted again', { sort: true }] satisfies [string, Partial<HowToOrder>]] : [])]

  test('"a little" makes none of the 60 questions worse whose answer has nothing to do with it', async () => {
    const worse: Record<string, string[]> = {}
    const other = process.env.AGE ? (JSON.parse(process.env.AGE) as Record<string, { days: number; floor: number }>) : {}
    for (const [way, how] of ways) {
      const before = new Map<string, number>()
      for (const question of questions) before.set(question.id, placeOf(await ask('eval-0', question.ask, null, how), question))
      for (const [name, age] of Object.entries({ 'a little': AGE_WORDS.a_little, ...other })) {
        for (let seed = 0; seed < ROUNDS; seed++) {
          for (const question of questions) {
            const place = placeOf(await ask(`eval-${seed}`, question.ask, age, how), question)
            if (place > before.get(question.id)!) (worse[`${name}, ${way}`] ??= []).push(`${seed}/${question.id}: ${before.get(question.id)} → ${place}`)
          }
        }
      }
    }
    console.log('[age] worse than without:', JSON.stringify(worse, null, 1))
    expect(worse['a little, usual'] ?? []).toEqual([])
    expect(worse['a little, sorted again'] ?? []).toEqual([])
  }, 600_000)

  test('of 40 pairs of an old text and the new one, the new one is the first for at least 36', async () => {
    expect(pairs).toHaveLength(40)
    const other = process.env.AGE ? (JSON.parse(process.env.AGE) as Record<string, { days: number; floor: number }>) : {}
    const rows: Record<string, { first: number; old: string }> = {}
    for (const [way, how] of ways) {
      for (const [name, age] of Object.entries({ 'not at all': null, 'a little': AGE_WORDS.a_little, 'half after 400 days': { days: 400, floor: 0.3 }, much: AGE_WORDS.much, ...other })) {
        const first: string[] = []
        for (const pair of pairs) if ((await ask('pairs', pair.ask, age, how)).parts[0]?.of.name === `${pair.id}-new`) first.push(pair.id)
        rows[`${name}, ${way}`] = { first: first.length, old: pairs.filter(({ id }) => !first.includes(id)).map(({ id }) => id).join(' ').slice(0, 90) }
      }
    }
    console.table(rows)
    for (const [way] of ways) expect([way, rows[`much, ${way}`]!.first >= 36]).toEqual([way, true])
  }, 600_000)
})
