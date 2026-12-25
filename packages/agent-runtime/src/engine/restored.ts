/**
 * What a restored database has to have for its open runs to go on (SHP-2, #1438). It only reads, and works while no engine is there: a copy
 * of the database without the schemas of the engine, or an object store that lost bytes, shows before the first run stumbles over it.
 */
import { Client } from 'pg'
import { sha256, type ObjectStore } from '../store/index.ts'
import { ENGINE_SCHEMA, LIBRARY_SCHEMA } from './tables.ts'
import { objectOf } from './values.ts'

export interface EngineCheck {
  /** Runs that the engine does not know, or knows as over: they never go on. */
  notKnown: string[]
  /** Runs that go on until they need a value whose bytes are gone or were changed. */
  lost: Array<{ runId: string; object: string }>
}

const RUNS_AT_ONCE = 200
const NO_TABLES = new Set(['42P01', '3F000'])

/** `runIds`: the runs that are open and that the engine has been given. */
export async function checkEngine({ databaseUrl, objects }: { databaseUrl: string; objects: ObjectStore }, runIds: readonly string[]): Promise<EngineCheck> {
  const result: EngineCheck = { notKnown: [], lost: [] }
  const client = new Client({ connectionString: databaseUrl, application_name: 'agent-engine-check' })
  // Without a listener the event would end the process, where the connection breaks while a value is read. The next question on it fails
  client.on('error', () => {})
  await client.connect()
  try {
    for (let from = 0; from < runIds.length; from += RUNS_AT_ONCE) {
      const some = runIds.slice(from, from + RUNS_AT_ONCE)
      const { rows: known } = await client.query<{ id: string }>(`select workflow_uuid as id from ${LIBRARY_SCHEMA}.workflow_status where workflow_uuid = any($1) and status in ('PENDING', 'ENQUEUED', 'DELAYED')`, [some])
      const isKnown = new Set(known.map(({ id }) => id))
      result.notKnown.push(...some.filter((id) => !isKnown.has(id)))
      const { rows } = await client.query<{ id: string; value: string }>(
        // the library had the input beside the status once, and has it in a table of its own now
        `select workflow_uuid as id, inputs as value from ${LIBRARY_SCHEMA}.workflow_status where workflow_uuid = any($1) and inputs is not null
         union all select workflow_uuid, inputs from ${LIBRARY_SCHEMA}.workflow_input where workflow_uuid = any($1) and inputs is not null
         union all select workflow_uuid, output from ${LIBRARY_SCHEMA}.operation_outputs where workflow_uuid = any($1) and output is not null
         union all select run_id, value from ${ENGINE_SCHEMA}.signals where run_id = any($1) and taken_by is null`,
        [[...isKnown]],
      )
      for (const { id, value } of rows) {
        for (const { digest, size } of keptIn(JSON.parse(value))) {
          const object = objectOf(id, digest)
          const bytes = await objects.get(object)
          if (bytes?.length !== size || sha256(bytes) !== digest) result.lost.push({ runId: id, object })
        }
      }
    }
  } catch (err) {
    if (!NO_TABLES.has((err as { code?: string }).code ?? '')) throw err
    return { notKnown: [...runIds], lost: [] }
  } finally {
    await client.end()
  }
  return result
}

/** The values in the object store that a row names itself. What lies deeper is a value of the program, whatever it looks like. */
function keptIn(row: unknown): Array<{ digest: string; size: number }> {
  if (typeof row !== 'object' || row === null) return []
  if (Array.isArray(row)) return row.flatMap(keptIn)
  if ('digest' in row && 'size' in row && typeof row.digest === 'string' && typeof row.size === 'number') return [{ digest: row.digest, size: row.size }]
  if ('v' in row) return []
  // the input of a run stands beside the name of its program, in a list
  return 'input' in row ? keptIn(row.input) : []
}
