/**
 * A table with vectors in another PostgreSQL, with the extension pgvector. Read on 28 December 2026, its version 0.8 and 1.0:
 * - the ways to compare, vectors with 16 bits for each number, and searches with a filter: https://github.com/pgvector/pgvector
 */
import { overPostgres, tableOfOurs } from './postgres.ts'
import { type Dialect, quoted, tableOf } from './postgres-text.ts'

const HERE: Dialect = {
  title: 'PostgreSQL',
  version: async (line, signal) => (await line.rows("select extversion as version from pg_extension where extname = 'vector'", [], signal))[0]?.version,
  place: { column: 'ctid', text: 'ctid::text', can: /^\(\d{1,9},\d{1,5}\)$/, is: (text) => `ctid = (${text})::tid` },
}

export const pgvector = overPostgres(HERE, tableOfOurs(HERE, {
  // an index over the vectors takes 2,000 numbers of 32 bits, or 4,000 of 16 bits
  typeOf: (size) => (size > 2_000 ? 'halfvec' : 'vector'),
  indexes: (index, size) => [
    ...(size <= 4_000 ? [`create index if not exists ${quoted(`${index}_near`)} on ${tableOf(index)} using hnsw (vector ${size > 2_000 ? 'halfvec' : 'vector'}_cosine_ops)`] : []),
    `create index if not exists ${quoted(`${index}_document`)} on ${tableOf(index)} (document)`,
  ],
}))
