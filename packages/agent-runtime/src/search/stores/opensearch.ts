/**
 * OpenSearch over its REST API. Read on 28 December 2026:
 * - the nearest vectors, with a filter, and what the score means: https://docs.opensearch.org/2.14/search-plugins/knn/approximate-knn/
 * - fields with vectors, also with 16 bits for each number: https://docs.opensearch.org/latest/field-types/supported-field-types/knn-vector/
 */
import type { JsonObject } from '../../contracts/index.ts'
import { type Dialect, luceneStore } from './lucene.ts'
import { cosineFrom, inRange, loose, type Measure, numberOf } from './store.ts'

const MEASURES: Readonly<Record<string, Measure>> = { cosinesimil: 'cosine', l2: 'euclid', innerproduct: 'dot' }

const dialect: Dialect = {
  title: 'OpenSearch',
  vectorOf({ type, dimension, method, space_type: space, data_type: element }) {
    if (type !== 'knn_vector') return null
    const { space_type: own, parameters } = loose(method)
    const encoder = loose(loose(parameters).encoder)
    // the first word for it is the one from before version 3.6
    const { type: before, bits } = loose(encoder.parameters)
    const isHalf = encoder.name === 'sq' && (before === 'fp16' || numberOf(bits) === 16)
    return { size: numberOf(dimension), measure: MEASURES[String(own ?? space ?? 'l2')] ?? 'other', element: element === undefined || element === 'float' ? (isHalf ? 'float16' : 'float32') : String(element) }
  },
  nearest: (field, vector, k, filter) => ({ knn: { [field]: { vector, k, ...(filter && { filter }) } } as JsonObject }),
  likeness(score, { measure }) {
    if (score <= 0) return null
    switch (measure) {
      case 'cosine':
        return inRange(cosineFrom.half(score))
      case 'euclid':
        // 1 / (1 + d), with d as the square of the way
        return inRange(cosineFrom.squared(1 / score - 1))
      case 'dot':
        return inRange(score >= 1 ? score - 1 : 1 - 1 / score)
      default:
        return null
    }
  },
  own: {
    settings: { index: { knn: true } },
    vector: (dimension) => ({ type: 'knn_vector', dimension, space_type: 'cosinesimil', method: { name: 'hnsw', engine: 'lucene' } }),
    field: { measure: 'cosine', element: 'float32' },
  },
}

export const opensearch = luceneStore(dialect)
