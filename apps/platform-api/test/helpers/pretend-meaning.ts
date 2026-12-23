/**
 * LNG-1: a stand-in for the embedding model that knows a few things by several names, so that a test can ask in one
 * and find the other. Texts about the same things get the same vector, texts about others one at a right angle.
 */
import type { KnowledgeEmbedder } from '../../src/knowledge/embed/embedder.ts'
import { createEmbedFiller } from '../../src/knowledge/embed/fill.ts'
import type { OrgsWorld } from './two-orgs.ts'

/** One thing a line. */
const THINGS = [
  ['refund', 'reimburse', 'erstattung', 'paid back', 'money back'],
  ['holiday', 'vacation', 'urlaub', 'annual leave'],
  ['outage', 'downtime', 'ausfall', 'not reachable'],
  ['release train', 'shipping day', 'auslieferungstag'],
]

export function meaningOf(text: string): Float32Array {
  const lower = text.toLowerCase()
  const v = new Float32Array(384)
  THINGS.forEach((names, i) => {
    if (names.some((name) => lower.includes(name))) v[i] = 1
  })
  // about none of them: near to nothing a test asks
  if (!v.includes(1)) v[100 + (Bun.hash.crc32(lower) % 200)] = 1
  const size = Math.hypot(...v)
  return v.map((x) => x / size)
}

export interface PretendMeaning extends KnowledgeEmbedder {
  /** The questions it was asked. */
  questions: string[]
}

export function pretendMeaning(options: { model?: string; question?: (text: string) => Promise<void> } = {}): PretendMeaning {
  const questions: string[] = []
  return {
    model: options.model ?? 'pretend-meaning@1:384',
    questions,
    async embed(kind, texts) {
      if (kind === 'question') {
        questions.push(...texts)
        for (const t of texts) await options.question?.(t)
      }
      return texts.map(meaningOf)
    },
    warm: () => undefined,
    close: async () => undefined,
  }
}

/** Gives every passage its vector, as the job `knowledge.embed` does; answers how many it stored. */
export async function fillMeaning(w: Pick<OrgsWorld, 't' | 'deps'>, embedder: KnowledgeEmbedder): Promise<number> {
  const filled = await createEmbedFiller({ embedder, enabled: () => true, fillPercent: 100 }).run({ db: w.t.db, signal: new AbortController().signal, log: w.deps.logger }, { runMs: 60_000 })
  if (filled.ended !== 'done') throw new Error(`the vectors were not all stored: ${filled.ended}`)
  return filled.stored
}
