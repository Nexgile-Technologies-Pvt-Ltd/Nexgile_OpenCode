/**
 * LNG-1.3: what the search in Knowledge does beside asking PostgreSQL (retrieve.ts), so that a question also finds the
 * passages that say the same in other words or in another language (ADR 0021).
 *
 * - `asksForMeaning`: whether a question is asked by meaning at all. A phrase in quotes and an excluded word ask for words
 *   as they are written; a code, a number, a sign or an emoji means nothing by itself, and is near to every passage alike.
 * - `createQuestionReader`: the question's vector, from the model, within QUESTION_MS. Later, or when the model cannot be
 *   asked, there is none, and the search answers from words alone, as it does without a model. The last questions keep
 *   their vectors, for the same one asked in several organisations and asked again.
 * - `mergeHits`: one list of the words' hits and the meaning's, by reciprocal rank: a passage high in either is high,
 *   and one in both comes before one in either. Passages that hold a code the question names (`codesOf`, such as
 *   ERR-4711) come before all others.
 */
import { readVectorSupport, type OrgTx } from '@nexgile/db'
import type { KnowledgeMatch } from '@nexgile/platform-client'
import { usualForms, readQuestion } from '../text-search/words.ts'
import type { KnowledgeEmbedder } from '@nexgile/text-vectors/embedder'

/** Passages taken from each list before they are merged. */
export const NEAREST = 50
/** The constant of reciprocal rank: how little the first places of a list outweigh the next ones. */
const RANK_CONSTANT = 60
/**
 * A passage less similar than this says something else. Measured with `scripts/knowledge-search-eval.ts`: the right
 * passage of its 60 questions has 0.813 or more, the nearest one of a question without an answer 0.79 in the middle.
 */
export const LEAST_SIMILARITY = 0.81
/** A question's vector is waited for this long. */
export const QUESTION_MS = 300
/** Questions whose vectors are kept, 1.5 kB each. */
const QUESTIONS_KEPT = 200
/** pgvector may come to a database while the service runs; a look at the catalogue once in this time. */
const LOOK_MS = 60_000

/** Whether the question is asked by meaning too (see the file comment). `any`: an agent's text, not typed as a search. */
export function asksForMeaning(query: string, match: 'all' | 'any'): boolean {
  const codes = codesOf(query)
  const rest = usualForms(query).replace(TOKEN, (token) => (codes.includes(token.toLowerCase()) ? ' ' : token))
  if (!/\p{L}{2}|[\p{Script=Han}\p{Script=Thai}]/u.test(rest)) return false
  if (match === 'any') return true
  if (/"[^"\p{L}\p{N}]*[\p{L}\p{N}][^"]*"/u.test(usualForms(query))) return false
  return readQuestion(query).groups.every((g) => g.not.length === 0 && g.not_runs.length === 0)
}

const TOKEN = /[\p{L}\p{N}]+(?:[-_./:#][\p{L}\p{N}]+)*/gu

/** The codes a text names: letters and digits put together as nobody writes a word (ERR-4711, SKU12, v2.4.1, 2026-12-22). */
export function codesOf(text: string): string[] {
  const codes = (usualForms(text).match(TOKEN) ?? []).filter((token) => {
    const digits = token.match(/\p{N}/gu)?.length ?? 0
    if (digits === 0) return false
    const separators = token.match(/[-_./:#]/g)?.length ?? 0
    return (token.match(/\p{Lu}/gu)?.length ?? 0) >= 2 || (digits >= 3 && separators > 0 && (separators > 1 || /\p{L}/u.test(token)))
  })
  return [...new Set(codes.map((c) => c.toLowerCase()))].slice(0, 10)
}

/** Whether the text holds one of the codes, not as a part of a longer one. */
export function holdsCode(text: string, codes: readonly string[]): boolean {
  const lower = usualForms(text).toLowerCase()
  return codes.some((code) => {
    for (let at = lower.indexOf(code); at >= 0; at = lower.indexOf(code, at + 1)) {
      if (!/[\p{L}\p{N}]$/u.test(lower.slice(Math.max(0, at - 2), at)) && !/^[\p{L}\p{N}]/u.test(lower.slice(at + code.length, at + code.length + 2))) return true
    }
    return false
  })
}

export interface MergeInput<Hit> {
  /** Best first; the words' list by its own rank. */
  words: readonly Hit[]
  meaning: readonly Hit[]
  /** What makes two hits the same passage. */
  key(hit: Hit): string
  /** The passages of one file share this. */
  file(hit: Hit): string
  /** Files that come first, whatever the rank (those linked to the document). */
  prefer: readonly string[]
  /** Whether the passage holds a code the question names. */
  code(hit: Hit): boolean
  perFile: number
  limit: number
}

/** One list of both, best first, with where each hit is from and its merged score. */
export function mergeHits<Hit>(input: MergeInput<Hit>): Array<{ hit: Hit; match: KnowledgeMatch; score: number }> {
  const merged = new Map<string, { hit: Hit; match: KnowledgeMatch; score: number }>()
  for (const [match, list] of [['words', input.words], ['meaning', input.meaning]] as const) {
    list.forEach((hit, i) => {
      const score = 1 / (RANK_CONSTANT + i + 1)
      const key = input.key(hit)
      const known = merged.get(key)
      if (!known) merged.set(key, { hit, match, score })
      else if (known.match !== match && known.match !== 'both') merged.set(key, { hit: known.hit, match: 'both', score: known.score + score })
    })
  }
  const first = new Set(input.prefer)
  const place = (hit: Hit) => (first.has(input.file(hit)) ? 0 : 2) + (input.code(hit) ? 0 : 1)
  const files = new Map<string, number>()
  return [...merged.values()]
    .map((m) => ({ ...m, place: place(m.hit) }))
    .sort((a, b) => a.place - b.place || b.score - a.score)
    .filter((m) => {
      const n = (files.get(input.file(m.hit)) ?? 0) + 1
      files.set(input.file(m.hit), n)
      return n <= input.perFile
    })
    .slice(0, input.limit)
    .map(({ hit, match, score }) => ({ hit, match, score }))
}

/** Why a search was answered from words alone, or that it was not (`knowledge_search_meaning_total{result}`). */
export type MeaningResult = 'used' | 'slow' | 'unavailable'

export interface QuestionReader {
  readonly model: string
  /** Whether the database has what the search needs; looked at once a minute. */
  ready(tx: OrgTx): Promise<boolean>
  read(question: string): Promise<{ vector: Float32Array } | { without: Exclude<MeaningResult, 'used'> }>
}

export function createQuestionReader(embedder: Pick<KnowledgeEmbedder, 'model' | 'embed'>, options: { withinMs?: number; now?: () => number } = {}): QuestionReader {
  const now = options.now ?? (() => performance.now())
  const kept = new Map<string, Float32Array>()
  let looked: { at: number; ready: boolean } | null = null
  return {
    model: embedder.model,
    async ready(tx) {
      if (!looked || now() - looked.at > LOOK_MS) looked = { at: now(), ready: (await readVectorSupport(tx.sql)).state === 'ready' }
      return looked.ready
    },
    async read(question) {
      const known = kept.get(question)
      if (known) {
        kept.delete(question)
        kept.set(question, known)
        return { vector: known }
      }
      const late = AbortSignal.timeout(options.withinMs ?? QUESTION_MS)
      const asked = embedder.embed('question', [question], { signal: late }).then(
        ([vector]) => {
          // one that comes too late is there for the next time
          if (vector) kept.set(question, vector)
          if (kept.size > QUESTIONS_KEPT) kept.delete(kept.keys().next().value!)
          return vector ?? null
        },
        () => null,
      )
      const vector = await Promise.race([asked, new Promise<'slow'>((resolve) => late.addEventListener('abort', () => resolve('slow'), { once: true }))])
      if (vector === 'slow') return { without: 'slow' }
      return vector ? { vector } : { without: late.aborted ? 'slow' : 'unavailable' }
    },
  }
}
