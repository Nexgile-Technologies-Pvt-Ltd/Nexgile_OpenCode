/**
 * Elasticsearch over its REST API. Read on 28 December 2026:
 * - the nearest vectors, with a filter: https://www.elastic.co/docs/reference/query-languages/query-dsl/query-dsl-knn-query
 * - fields with vectors, and what the score means for each way to compare: https://www.elastic.co/docs/reference/elasticsearch/mapping-reference/dense-vector
 */
import type { JsonObject } from '../../contracts/index.ts'
import { type Dialect, luceneStore } from './lucene.ts'
import { cosineFrom, inRange, type Measure, numberOf } from './store.ts'

const MEASURES: Readonly<Record<string, Measure>> = { cosine: 'cosine', dot_product: 'dot', max_inner_product: 'dot', l2_norm: 'euclid' }
/** The length of the longest list of candidates that a question may ask for. */
const MOST_CANDIDATES = 10_000

const dialect: Dialect = {
  title: 'Elasticsearch',
  vectorOf({ type, dims, similarity, element_type: element, index }) {
    if (type !== 'dense_vector' || index === false) return null
    // the greatest product has another score than the usual one
    return { size: numberOf(dims), measure: similarity === 'max_inner_product' ? 'other' : (MEASURES[String(similarity ?? 'cosine')] ?? 'other'), element: element === undefined || element === 'float' ? 'float32' : String(element) }
  },
  nearest: (field, query_vector, k, filter) => ({ knn: { field, query_vector, k, num_candidates: Math.min(MOST_CANDIDATES, Math.max(100, k * 3)), ...(filter && { filter }) } as JsonObject }),
  likeness(score, { measure }) {
    if (measure === 'cosine' || measure === 'dot') return inRange(cosineFrom.half(score))
    return measure === 'euclid' && score > 0 ? inRange(cosineFrom.squared(1 / score - 1)) : null
  },
  own: { vector: (dims) => ({ type: 'dense_vector', dims, index: true, similarity: 'cosine' }), field: { measure: 'cosine', element: 'float32' } },
}

export const elasticsearch = luceneStore(dialect)
