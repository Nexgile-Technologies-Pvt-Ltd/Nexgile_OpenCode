/**
 * A table with vectors in YugabyteDB, which speaks as PostgreSQL does and keeps its rows in many machines. Read on 30 December 2026, its versions
 * 2025.1 to 2026.1, and tried with the programs themselves:
 * - vectors, their index and its settings: https://docs.yugabyte.com/stable/additional-features/pg-extensions/extension-pgvector/
 * - which questions the index over words takes: https://docs.yugabyte.com/stable/explore/ysql-language-features/indexes-constraints/gin/
 * - the versions that are looked after, and until when: https://docs.yugabyte.com/stable/releases/ybdb-releases/
 *
 * What is different here: a row has its place in `ybctid`. A vector has 32 bits for each number, and up to 16,000 of them have an index, which is
 * made in one go (`nonconcurrently`). An index over words or lists refuses a question for several of them in one.
 */
import { overPostgres, tableOfOurs } from './postgres.ts'
import { type Dialect, quoted, tableOf } from './postgres-text.ts'
import { type SqlLine, StoreProblem } from './store.ts'

const TITLE = 'YugabyteDB'
/** The first version that has an index over vectors. */
const FIRST = [2025, 1] as const

/** It says first which PostgreSQL it speaks as. */
const versionOf = async (line: SqlLine, signal: AbortSignal): Promise<string | undefined> => /-YB-([\d.]+)/.exec(String((await line.rows('select version() as version', [], signal))[0]?.version ?? ''))?.[1]
async function check(line: SqlLine, signal: AbortSignal): Promise<void> {
  const [year, part] = (await versionOf(line, signal))?.split('.') ?? []
  if (year === undefined) throw new StoreProblem('cannot', `This is a PostgreSQL and not a ${TITLE}. Choose "PostgreSQL with pgvector" for it.`)
  if (Number(year) < FIRST[0] || (Number(year) === FIRST[0] && Number(part) < FIRST[1])) throw new StoreProblem('cannot', `This is ${TITLE} ${year}.${part}, which has no index over vectors. The version ${FIRST.join('.')} or a later one is needed.`)
}

const HERE: Dialect = {
  title: TITLE,
  place: { column: 'ybctid', text: "'(' || encode(ybctid, 'hex') || ')'", can: /^\([0-9a-f]{2,4000}\)$/, is: (text) => `ybctid = decode(trim('()' from ${text}), 'hex')` },
  oneAtATime: true,
  fewTogether: true,
  check,
  version: versionOf,
}

export const yugabytedb = overPostgres(HERE, {
  ...tableOfOurs(HERE, {
    typeOf: () => 'vector',
    // our table is empty when they are made, so nobody waits for them
    indexes: (index) => [
      `create index nonconcurrently if not exists ${quoted(`${index}_near`)} on ${tableOf(index)} using ybhnsw (vector vector_cosine_ops) with (m = 32, ef_construction = 200)`,
      `create index nonconcurrently if not exists ${quoted(`${index}_document`)} on ${tableOf(index)} (document)`,
    ],
  }),
  longest: 16_000,
})
