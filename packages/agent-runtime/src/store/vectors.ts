/** What the tables with vectors have in common (`search_vectors`, `agent_memory_search`): how a vector is written and read, and how pgvector compares one with others. */
import type { FragmentTag } from '@nexgile/db/src/sql-tag.ts'
import { type AreaTx, partOf, sqlOf } from './internal.ts'
import { vectorSizeOf, type VectorSize } from './vector-indexes.ts'

/** One that is shorter than the next size gets zeros behind it, which changes no likeness: pgvector has an index for each size. */
export const sized = (vector: ArrayLike<number>): string => {
  const size = vectorSizeOf(vector.length)
  return Array.from({ length: size }, (_, i) => (i < vector.length ? vector[i]! : 0)).join(',')
}

/** PostgreSQL sends a list of numbers as: dimensions, flags, type, then length and first number of the list, then each number with its length before it. */
export function numbersOf(sent: Uint8Array): Float32Array {
  const view = new DataView(sent.buffer, sent.byteOffset, sent.byteLength)
  const vector = new Float32Array(view.getInt32(12))
  for (let i = 0; i < vector.length; i++) vector[i] = view.getFloat32(24 + 8 * i)
  return vector
}

/** Up to so many parts, PostgreSQL compares each of them: that is exact, and takes less than 40 ms. */
export const COMPARED_ONE_BY_ONE = 5_000

/**
 * Whether PostgreSQL shall look at each of these parts and at no index. `of`: how many the whole shelf has. An index knows nothing of who may read
 * what, so for the few parts of one person in a very large shelf it goes through nearly all of the others.
 */
export const isOneByOne = (parts: number, of: number): boolean => parts <= COMPARED_ONE_BY_ONE || (parts <= 2 * COMPARED_ONE_BY_ONE && parts * 50 < of)

/**
 * How far the index looks, the most that pgvector allows. It goes from one vector to its neighbours, and can get stuck in a group of texts that are
 * nearly the same: with 100, a question got parts that have nothing to do with it, although the right ones were there.
 */
const LOOKED_AT = 1000

/** So many parts are taken from the index and then put in order: it gives them in order only as long as it finds nothing nearer afterwards. */
export const TAKEN_AT_LEAST = 50

/** From now on in this transaction, PostgreSQL goes to the nearest vectors by their index. It cannot know how many rows row-level security leaves, takes them for very few, and would sort all of them. */
export const byTheIndex = (tx: AreaTx): PromiseLike<unknown> => sqlOf(tx)`
  select set_config('enable_sort', 'off', true), set_config('enable_seqscan', 'off', true), set_config('enable_material', 'off', true),
    set_config('hnsw.iterative_scan', 'relaxed_order', true), set_config('hnsw.ef_search', ${String(LOOKED_AT)}, true)`

/** How far the vector `v.embedding` is from this one, and whether it is of the same size. Only with pgvector. */
export function comparedWith(tx: AreaTx, vector: ArrayLike<number>): { distance: ReturnType<FragmentTag>; isOfSize: ReturnType<FragmentTag> } {
  const part = partOf(tx)
  const size = vectorSizeOf(vector.length)
  const asked = `[${sized(vector)}]`
  // each size stands here as it does in its index: otherwise PostgreSQL does not take the index. The question in a select of its own is read once, and not for each part
  return {
    384: { distance: part`v.embedding::halfvec(384) <=> (select ${asked}::text::halfvec(384))`, isOfSize: part`cardinality(v.embedding) = 384` },
    768: { distance: part`v.embedding::halfvec(768) <=> (select ${asked}::text::halfvec(768))`, isOfSize: part`cardinality(v.embedding) = 768` },
    1024: { distance: part`v.embedding::halfvec(1024) <=> (select ${asked}::text::halfvec(1024))`, isOfSize: part`cardinality(v.embedding) = 1024` },
    1536: { distance: part`v.embedding::halfvec(1536) <=> (select ${asked}::text::halfvec(1536))`, isOfSize: part`cardinality(v.embedding) = 1536` },
    3072: { distance: part`v.embedding::halfvec(3072) <=> (select ${asked}::text::halfvec(3072))`, isOfSize: part`cardinality(v.embedding) = 3072` },
  }[size satisfies VectorSize]
}
