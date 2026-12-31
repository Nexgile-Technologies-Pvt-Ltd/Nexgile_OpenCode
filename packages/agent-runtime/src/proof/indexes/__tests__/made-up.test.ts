/** The check of an index on the made-up copy of each store. */
import { describe, expect, test } from 'bun:test'
import type { StoreName } from '../../../connectors/company-index/index.ts'
import type { OwnIndex } from '../../../search/stores/store.ts'
import { openIndexToProve } from '../../__tests__/to-prove/indexes.ts'
import type { ProofOptions } from '../../proof.ts'
import type { ProofReport, StepResult } from '../../results.ts'
import type { IndexDoor } from '../plan.ts'
import { ONLY_OWN, ONLY_READ, prove, testRound } from './round.ts'

const STORES: StoreName[] = ['azure-ai-search', 'qdrant', 'opensearch', 'elasticsearch', 'weaviate', 'milvus', 'pinecone', 'arangodb', 'singlestore', 'mongodb-atlas', 'neo4j']
for (const store of STORES) {
  testRound(store, 'read', { open: { ...ONLY_READ, ...(store === 'pinecone' && { words: 'not_there' }) } })
  testRound(store, 'write', { open: ONLY_OWN })
}
testRound('neptune', 'read', { open: { ...ONLY_READ, meaning: 'not_there' } })
testRound('neptune-analytics', 'read', { open: ONLY_READ })

// the two of Google say what an account may do
const { rights: _, ...OWN_THERE } = ONLY_OWN
testRound('vertex-ai-search', 'write', { open: OWN_THERE, parts: 500 })
testRound('rag-engine', 'write', { open: { ...OWN_THERE, readers: 'keeps_files', change: 'keeps_files', slow: 'keeps_files', other_size: 'keeps_files' } })
test.each([['vertex-ai-search', 'discoveryengine.documents.delete'], ['rag-engine', 'aiplatform.ragFiles.delete']] as const)('%s: an account that may delete is named, although the index is only read', async (store, right) => {
  const index = await openIndexToProve(store, 'read')
  try {
    const { results, made } = await prove(index, 0)
    const differs = results.filter(({ state }) => state === 'differs')
    expect(differs.map(({ step }) => step)).toEqual(['rights'])
    expect(differs[0]!.differs).toContainEqual({ what: 'right', at: null, ours: 'only reads', theirs: right })
    expect(made).toBe(0)
  } finally {
    await index.close()
  }
})

test('an index of the company whose vectors have another number of dimensions than the model of the area: both numbers stand there, and nothing is written', async () => {
  const index = await openIndexToProve('qdrant', 'read')
  try {
    const { results, made } = await prove({ ...index, size: 768 }, 0)
    const differs = results.filter(({ state }) => state === 'differs')
    expect(differs.flatMap((one) => one.differs)).toEqual([{ what: 'count', at: 'vector', ours: '768 numbers', theirs: `${index.size} numbers` }])
    expect(results.filter(({ state }) => state === 'refused')).toEqual([])
    expect(made).toBe(0)
  } finally {
    await index.close()
  }
})

describe('what a store does wrong', () => {
  const made = async (change: (door: IndexDoor) => IndexDoor, options: ProofOptions = {}, parts = 300): Promise<ProofReport> => {
    const index = await openIndexToProve('qdrant', 'write')
    try {
      return await prove({ ...index, door: change(index.door) }, parts, options)
    } finally {
      await index.close()
    }
  }
  /** The store, with one of its own ways changed. */
  const withOwn = (door: IndexDoor, change: <Line>(own: OwnIndex<Line>) => Partial<OwnIndex<Line>>): IndexDoor => ({
    ...door, run: (around, work) => door.run(around, (store, line, signal) => work({ ...store, own: { ...store.own!, ...change(store.own!) } }, line, signal)),
  })
  const of = ({ results }: ProofReport, step: string): StepResult => results.find((one) => one.step === step)!

  test('it says that a part is gone, and it is still found', async () => {
    const report = await made((door) => withOwn(door, () => ({ remove: () => Promise.resolve() })))
    expect(of(report, 'delete')).toMatchObject({ state: 'differs' })
    expect(report.left).toEqual([])
  }, 90_000)

  test('it shows parts to somebody who may not see them', async () => {
    const report = await made((door) => withOwn(door, (own) => ({ near: (line, index, asked) => own.near(line, index, { ...asked, readers: null }) })))
    expect(of(report, 'readers')).toMatchObject({ state: 'differs', differs: [{ what: 'added' }, { what: 'added' }, { what: 'added' }] })
  }, 90_000)

  test('somebody stops it after the index is made: the index goes', async () => {
    const stop = new AbortController()
    const report = await made((door) => door, { signal: stop.signal, tell: (said) => { if (said.kind === 'ends' && said.result.step === 'write') stop.abort() } })
    expect(report).toMatchObject({ isStopped: true, left: [] })
    expect(report.made).toBeGreaterThan(0)
    expect(report.takenAway).toBe(report.made)
    expect(of(report, 'many').why).toBe('stopped')
  }, 60_000)
})
