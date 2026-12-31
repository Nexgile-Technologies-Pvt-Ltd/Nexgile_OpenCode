/**
 * Four times a hundred questions over fourteen knowledge bases that are searched as one (KNW-8), with the real model where its files are on this machine
 * (`bun run models:fetch`; the nightly run brings them). Prints the table of docs/agents/search.md#several-bases-as-one.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { devModelDir, hasModelFiles, RANKING_MODEL } from '@nexgile/text-vectors/model'
import { systemClock } from '../../../clock/index.ts'
import type { Json } from '../../../contracts/index.ts'
import { DocumentSearch, modelHere, QuestionVectors, SearchIndexer, USUAL_SETTINGS, type VectorModels } from '../../../search/index.ts'
import { type SortingHere, sortingHere } from '../../../search/sorting.ts'
import { USUAL_CHOOSING } from '../../../store/index.ts'
import { createTestStore, type TestStore } from '../../../store/testing/index.ts'
import { askBase } from '../../ask.ts'
import { fillBase } from '../../fill.ts'
import { NO_READER } from '../../rights.ts'
import { askGroup, type BaseToAsk, type GroupAnswer, type GroupParts } from '../ask.ts'
import { CardVectors } from '../cards.ts'
import { BaseChooser } from '../chooser.ts'
import { FOURTEEN, HUNDRED, LAST_HUNDRED, OTHER_HUNDRED, THIRD_HUNDRED } from './fourteen-bases.ts'

const folder = process.env.KNOWLEDGE_EMBED_MODEL_DIR || devModelDir()
const there = hasModelFiles(folder)
const sorts = hasModelFiles(devModelDir(RANKING_MODEL), RANKING_MODEL)
if (!there) console.log(`[group questions] the model is not in ${folder}: skipping (bun run models:fetch)`)

const AREA = 'finance'
const FIRST = 5
const DAY = '2029-03-01'
let t: TestStore
let search: DocumentSearch
let models: VectorModels
let sorter: SortingHere | null = null
let group: GroupParts
/** The same search for one base, which has seen none of the questions: the vector of a question is made once for each of the two. */
let single: DocumentSearch
const stopped = new AbortController()
/** As a new base is searched. */
const SETTINGS = { ...USUAL_SETTINGS, limit: FIRST }
const BASES: BaseToAsk[] = FOURTEEN.map(({ id, title, about, examples }) => ({ id, title, about, examples: [...examples], version: 1, settings: SETTINGS, reader: NO_READER }))

beforeAll(async () => {
  if (!there) return
  t = await createTestStore()
  const model = modelHere({ folder, processes: 2 })
  models = { of: () => ({ model, uses: {} }), again: () => null, by: () => null, sorting: () => sorter, close: async () => void (await Promise.all([model.close(), sorter?.close()])) }
  if (sorts) sorter = sortingHere({ folder: devModelDir(RANKING_MODEL) })
  await t.store.inArea(AREA, async (tx) => {
    for (const { id, title, about, examples, documents } of FOURTEEN) {
      await fillBase(tx, {
        id, title, about, examples: [...examples], owner: 'builder', editors: [], searchers: [], agents: ['*'], needsApproval: false, forTests: false, keepDays: 365, until: '2039-01-01', by: 'test',
        documents: Object.entries(documents).map(([name, sections]) => ({ name, title: name, text: Object.entries(sections).map(([heading, text]) => `# ${heading}\n\n${text}`).join('\n\n'), changedOn: null, readers: null, fields: {} })),
      }, new Date())
    }
  }, 'test.fill')
  const base = { store: t.store, clock: systemClock, models, forVendor: async <T extends Json>(_area: string, what: T) => what }
  const questions = new QuestionVectors(base)
  search = new DocumentSearch({ ...base, questions })
  single = new DocumentSearch({ ...base, questions: new QuestionVectors(base) })
  const indexer = new SearchIndexer({ ...base, areas: () => [AREA], releases: async () => [], isStopped: async () => false, hasPgvector: (area) => search.hasPgvector(area), log: { info() {}, warn: (event, details) => console.log(event, details) } })
  await indexer.round(AREA, stopped.signal)
  group = { search, clock: systemClock, chooser: new BaseChooser({ modelOf: () => model, questions, cards: new CardVectors(base) }), again: null }
}, 300_000)
afterAll(async () => {
  stopped.abort()
  await models?.close()
  await t?.drop()
})

const ask = (question: string, parts = group): Promise<GroupAnswer> => askGroup(parts, { areaId: AREA, bases: BASES, choosing: USUAL_CHOOSING, question, day: DAY, timeZone: 'UTC', limit: FIRST })
const p95 = (all: readonly number[]): number => all.toSorted((a, b) => a - b)[Math.ceil(all.length * 0.95) - 1]!
type Right = (typeof HUNDRED)[number]
const isRight = ([, base, document, section]: Right) => (part: { base?: string; of: { name: string }; place: string }): boolean => (part.base === undefined || part.base === base) && part.of.name === document && part.place.split(' > ').includes(section)

describe.skipIf(!there)('four hundred questions over fourteen bases', () => {
  const all = { questions: 0, joined: 0, alone: 0 }
  test.each([['the first ones', HUNDRED], ['the second ones', OTHER_HUNDRED], ['the third ones', THIRD_HUNDRED], ['the last ones, which settled nothing', LAST_HUNDRED]] as const)('%s: the right base is asked for 95 of them, and the right part is among the first five nearly as often as in the right base alone, once the second model has read the parts', async (_, questions) => {
    expect([questions.length, FOURTEEN.length]).toEqual([100, 14])
    for (const [question, base, document, section] of questions) expect([question, FOURTEEN.find(({ id }) => id === base)?.documents[document]?.[section] !== undefined]).toEqual([question, true])
    await ask('Is everything awake?')
    await askBase({ search: single }, { areaId: AREA, base: 'travel', version: 1, settings: SETTINGS, reader: NO_READER, question: 'Is everything awake?', day: DAY, timeZone: 'UTC' })
    const rows: Array<{ question: string; right: string; at: number; isAsked: boolean; place: number; alone: number; again: number; ms: number; aloneMs: number; scores: string }> = []
    for (const one of questions) {
      const [question, right] = one
      const got = await ask(question)
      expect([question, got.chosen.by, got.chosen.why, got.asked.filter(({ trouble }) => trouble !== null)]).toEqual([question, 'meaning', null, []])
      const begun = performance.now()
      const alone = await askBase({ search: single }, { areaId: AREA, base: right, version: 1, settings: SETTINGS, reader: NO_READER, question, day: DAY, timeZone: 'UTC' })
      const aloneMs = performance.now() - begun
      const again = sorts ? await ask(question, { ...group, again: { isThere: () => true, read: (asker, asked, hits, isTry, signal) => search.again(asker, asked, hits, true, signal) } }) : null
      rows.push({
        question, right, at: got.chosen.asked.findIndex(({ base }) => base === right), isAsked: got.chosen.asked.some(({ base }) => base === right), place: got.parts.findIndex(isRight(one)), alone: alone.answer!.parts.findIndex(isRight(one)),
        again: again?.parts.findIndex(isRight(one)) ?? -1, ms: got.ms, aloneMs, scores: got.chosen.asked.map(({ base, score }) => `${base} ${score!.toFixed(2)}`).join(', '),
      })
    }
    const count = (is: (row: (typeof rows)[number]) => boolean) => rows.filter(is).length
    console.table({
      'the right base is asked': count(({ isAsked }) => isAsked), 'the right base is the first one': count(({ at }) => at === 0), 'the right part is among the first five': count(({ place }) => place >= 0), 'the same, in the right base alone': count(({ alone }) => alone >= 0),
      'the same, sorted again': count(({ again }) => again >= 0), 'the right part is the first one': count(({ place }) => place === 0), 'the same, in the right base alone ': count(({ alone }) => alone === 0), 'the same, sorted again ': count(({ again }) => again === 0),
      'p95 of the group, ms': Math.round(p95(rows.map(({ ms }) => ms))), 'p95 of one base, ms': Math.round(p95(rows.map(({ aloneMs }) => aloneMs))),
    })
    for (const { question, right, scores } of rows.filter(({ isAsked }) => !isAsked)) console.log('not asked:', right, '|', question, '|', scores)
    for (const { question, right, alone } of rows.filter(({ place, isAsked }) => place < 0 && isAsked)) console.log('not among the first five:', right, '|', question, '| alone', alone + 1)
    expect(count(({ isAsked }) => isAsked)).toBeGreaterThanOrEqual(95)
    if (sorts) expect(count(({ again }) => again >= 0)).toBeGreaterThanOrEqual(count(({ alone }) => alone >= 0) - 5)
    all.questions += questions.length
    all.joined += count(({ place }) => place >= 0)
    all.alone += count(({ alone }) => alone >= 0)
  }, 300_000)

  test('without a second model, too, at most five of a hundred right parts are lost, over all of them together', () => {
    console.log('[group questions] among the first five without a second model:', all.joined, 'of', all.questions, '- in the right base alone:', all.alone)
    expect(all.questions).toBe(400)
    expect(all.alone - all.joined).toBeLessThanOrEqual(0.05 * all.questions)
  })
})
