/** One whole check of an index, and what it may not work out there. */
import { expect, test } from 'bun:test'
import type { StoreName } from '../../../connectors/company-index/index.ts'
import { type IndexToProve, openIndexToProve } from '../../../testing/to-prove/indexes.ts'
import { Proof, type ProofOptions } from '../../proof.ts'
import type { ProofReport } from '../../results.ts'
import { type IndexDoor, indexPlan } from '../plan.ts'

export async function prove({ door, size }: Pick<IndexToProve, 'door' | 'size'>, parts: number, options: ProofOptions = {}): Promise<ProofReport> {
  const proof: Proof = new Proof(indexPlan({ door, size, parts, makes: (name) => proof.makes(name), isGone: (name) => proof.isGone(name) }), options)
  return proof.run()
}
export const openOnes = ({ results }: ProofReport): Record<string, string> => Object.fromEntries(results.filter(({ state }) => state !== 'works').map(({ step, state, why }) => [step, why ?? state]))

const SAYS_NONE: ReadonlySet<StoreName> = new Set(['azure-ai-search', 'pinecone', 'milvus', 'neptune-analytics', 'vertex-ai-search', 'rag-engine'])
export const testRound = (store: StoreName, use: IndexDoor['use'], { open, parts = 2_000, within = 60_000 }: { open: Record<string, string>; parts?: number; within?: number }): void => {
  test(`${store}, ${use === 'read' ? 'an index of the company is only read' : 'an index of our own is made, filled, changed and taken away'}`, async () => {
    const index = await openIndexToProve(store, use)
    try {
      const report = await prove(index, parts)
      expect(report.results.filter(({ state }) => state === 'differs' || state === 'refused')).toEqual([])
      expect(openOnes(report)).toEqual(open)
      expect(report).toMatchObject({ kind: 'index', system: store, left: [], isStopped: false })
      // a service of a cloud has none, and Milvus does not say it over HTTP
      expect([store, report.version]).toEqual([store, SAYS_NONE.has(store) ? null : expect.stringMatching(/^\d+(\.\d+)+$/)])
      expect(report.takenAway).toBe(report.made)
      expect(use === 'read' ? report.made === 0 : report.made > 0).toBe(true)
    } finally {
      await index.close()
    }
  }, within)
}

/** An index of the company is never changed, and most stores do not say what an account may do. */
export const ONLY_READ: Record<string, string> = { rights: 'not_said', ...Object.fromEntries(['make', 'write', 'near', 'readers', 'change', 'delete', 'many', 'slow', 'other_size', 'drop'].map((step) => [step, 'only_reads'])) }
/** Where the Runtime keeps its own, there is none of the company. */
export const ONLY_OWN: Record<string, string> = { rights: 'not_said', ...Object.fromEntries(['fields', 'read', 'words', 'meaning', 'one'].map((step) => [step, 'own_index'])) }
