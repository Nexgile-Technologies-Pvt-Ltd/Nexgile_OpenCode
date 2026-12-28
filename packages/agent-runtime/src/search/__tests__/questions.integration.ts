/**
 * The questions of `scripts/knowledge-search-eval` (#944) against the search that agents use, with the real model where its files are on this
 * machine (`bun run models:fetch`; the nightly run brings them): 60 questions in German and English over 20 made-up documents, written before
 * any search was run on them. Prints the table of docs/agents/search.md#measured.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { partsOfDocument } from '@nexgile/agent-spec/documents'
import { SEARCH_WAYS, type SearchWay } from '@nexgile/agent-spec/schema'
import { devModelDir, hasModelFiles } from '@nexgile/text-vectors/model'
import { systemClock } from '../../clock/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { DocumentSearch, modelHere, type SearchAnswer, SearchIndexer, type VectorModels } from '../index.ts'

const SET = join(import.meta.dir, '../../../../../scripts/knowledge-search-eval')
interface Question { id: string; kind: 'words' | 'meaning' | 'across' | 'code'; ask: string; file: string; section: string }
const { questions, nothing } = JSON.parse(readFileSync(join(SET, 'questions.json'), 'utf8')) as { questions: Question[]; nothing: string[] }
const FILES = [...new Set(questions.map(({ file }) => file))].sort()

const folder = process.env.KNOWLEDGE_EMBED_MODEL_DIR || devModelDir()
const there = hasModelFiles(folder)
if (!there) console.log(`[questions] the model is not in ${folder}: skipping (bun run models:fetch)`)

const AREA = 'finance'
const FIRST = 5
let t: TestStore
let search: DocumentSearch
let models: VectorModels
const stopped = new AbortController()

beforeAll(async () => {
  if (!there) return
  t = await createTestStore()
  const model = modelHere({ folder, processes: 2 })
  models = { of: () => ({ model, uses: {} }), again: () => null, close: () => model.close() }
  const documents = FILES.map((file) => {
    const { parts, notes } = partsOfDocument({ body: readFileSync(join(SET, 'files', file), 'utf8') })
    return { name: file, title: file.replace('.md', '').replaceAll('-', ' '), about: { notes }, parts }
  })
  const base = { store: t.store, clock: systemClock, models, forVendor: async (_area: string, text: string) => text }
  search = new DocumentSearch(base)
  const indexer = new SearchIndexer({ ...base, areas: () => [AREA], releases: async () => [{ digest: 'eval', name: 'eval 1.0.0', documents: async () => documents }], isStopped: async () => false, hasPgvector: (area) => search.hasPgvector(area), log: { info() {}, warn: (event, details) => console.log(event, details) } })
  await indexer.round(AREA, stopped.signal)
}, 300_000)
afterAll(async () => {
  stopped.abort()
  await models?.close()
  await t?.drop()
})

const ask = async (question: string, by: SearchWay, limit = FIRST): Promise<SearchAnswer> => (await search.ask({ areaId: AREA, shelf: { kind: 'release', owner: 'eval' }, question, by, limit }))!
/** The place of the right part among the first ones, from 1. */
const placeOf = ({ parts }: SearchAnswer, { file, section }: Question): number | null => {
  const at = parts.findIndex(({ of, place }) => of.name === file && place.split(' > ').includes(section))
  return at < 0 ? null : at + 1
}

describe.skipIf(!there)('60 questions in German and English', () => {
  test('the right part is among the first five for 9 of 10 with both ways, and no question is worse off than with its words alone', async () => {
    expect(questions).toHaveLength(60)
    const places = new Map<string, Record<SearchWay, number | null>>()
    for (const question of questions) {
      const by = {} as Record<SearchWay, number | null>
      for (const way of SEARCH_WAYS) {
        const answer = await ask(question.ask, way)
        expect([question.id, way, answer.without === 'only_codes' ? null : answer.without]).toEqual([question.id, way, null])
        by[way] = placeOf(answer, question)
      }
      places.set(question.id, by)
    }
    const share = (way: SearchWay, of: readonly Question[]) => `${of.filter(({ id }) => places.get(id)![way] !== null).length} of ${of.length}`
    const kinds = [...new Set(questions.map(({ kind }) => kind))]
    console.table(Object.fromEntries([...kinds.map((kind) => [kind, questions.filter((one) => one.kind === kind)] as const), ['all', questions] as const].map(([name, of]) => [name, Object.fromEntries(SEARCH_WAYS.map((way) => [way, share(way, of)]))])))
    const missed = questions.filter(({ id }) => places.get(id)!.both === null)
    console.log('not among the first five by both:', missed.map(({ id, ask }) => `${id} ${ask}`))
    expect(missed.length).toBeLessThanOrEqual(questions.length / 10)
    expect(questions.filter(({ id }) => places.get(id)!.words !== null && places.get(id)!.both === null).map(({ id }) => id)).toEqual([])
  }, 120_000)

  test('for most questions that the documents do not answer, nothing is found', async () => {
    const answers = await Promise.all(nothing.map(async (question) => ({ question, found: (await ask(question, 'both')).parts.length })))
    expect(answers.filter(({ found }) => found > 0).length).toBeLessThanOrEqual(nothing.length / 2)
  }, 60_000)
})
