/** The models of an area that do not answer now, and how the last test of each one ended (MDL-2). */
import { startOf } from '@nexgile/agent-spec/cut'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { madeSaveable } from './saveable.ts'

export interface ModelStateRow {
  connection: string
  model: string
  /** `limit`: its vendor takes no more requests for now. */
  reason: 'away' | 'slow' | 'limit'
  /** It has answered nobody of the area since then. */
  since: Date
  failures: number
  /** When it was asked the last time. */
  triedAt: Date
  nextTryAt: Date
  message: string
}
/** It answers, and an administrator has to repair something: it does not take our key, or its vendor does not have it any more. */
export type ModelRefusal = 'refused' | 'gone'
export type KnownModelRow = Omit<ModelStateRow, 'reason'> & { reason: ModelStateRow['reason'] | ModelRefusal }

type Place = Pick<ModelStateRow, 'connection' | 'model'>

const columns = (tx: AreaTx) => partOf(tx)`connection, model, reason, since, failures, tried_at as "triedAt", next_try_at as "nextTryAt", message`

/** Those that do not answer now and that another one may step in for, and the digests of the tests that were good. Asked before every call of a role that has more than one model. */
export async function modelFacts(tx: AreaTx): Promise<{ states: ModelStateRow[]; good: ReadonlySet<string> }> {
  const states = await sqlOf(tx)<ModelStateRow>`select ${columns(tx)} from model_states where area_id = ${tx.area} and reason in ('away', 'slow', 'limit')`
  const good = await sqlOf(tx)<{ what: string }>`select what from model_tests where area_id = ${tx.area} and problem_code is null and at is not null`
  return { states: all(states), good: new Set(good.map(({ what }) => what)) }
}

/** All that keeps a model of the area from its work, for those that somebody has asked since `after`. */
export async function listModelTroubles(tx: AreaTx, after: Date): Promise<KnownModelRow[]> {
  return all(await sqlOf(tx)<KnownModelRow>`select ${columns(tx)} from model_states where area_id = ${tx.area} and tried_at > ${after} order by since, connection, model`)
}

/** True for the one who tries it after a pause: for all others, the pause goes on until `until`. */
export async function claimModelTry(tx: AreaTx, { connection, model }: Place, at: Date, until: Date): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update model_states set next_try_at = ${until}
    where area_id = ${tx.area} and connection = ${connection} and model = ${model} and next_try_at <= ${at} returning model`
  return rows.length > 0
}

/** Once more no answer. `next` says what is known then, from what was known before. */
export async function failedAgain(tx: AreaTx, { connection, model }: Place, next: (before: KnownModelRow | null) => ModelStateRow): Promise<{ state: ModelStateRow; isNew: boolean }> {
  const sql = sqlOf(tx)
  const first = next(null)
  const added = await sql`
    insert into model_states (area_id, connection, model, reason, since, failures, tried_at, next_try_at, message)
    values (${tx.area}, ${connection}, ${model}, ${first.reason}, ${first.since}, ${first.failures}, ${first.triedAt}, ${first.nextTryAt}, ${madeSaveable(first.message)})
    on conflict (area_id, connection, model) do nothing returning model`
  if (added.length > 0) return { state: first, isNew: true }
  const before = one(await sql<KnownModelRow>`select ${columns(tx)} from model_states where area_id = ${tx.area} and connection = ${connection} and model = ${model} for update`)
  // somebody has got an answer between the two questions
  if (!before) return { state: first, isNew: false }
  const state = next(before)
  if (state !== before) {
    await sql`
      update model_states set reason = ${state.reason}, since = ${state.since}, failures = ${state.failures}, tried_at = ${state.triedAt}, next_try_at = ${state.nextTryAt}, message = ${madeSaveable(state.message)}
      where area_id = ${tx.area} and connection = ${connection} and model = ${model}`
  }
  return { state, isNew: false }
}

/** It has said no. Since when it does not do its work stays, as long as it was asked again within `knownMs`. */
export async function refusedNow(tx: AreaTx, { connection, model }: Place, { reason, message, begun, at }: { reason: ModelRefusal; message: string; begun: Date; at: Date }, knownMs: number): Promise<void> {
  const known = new Date(begun.getTime() - knownMs)
  await sqlOf(tx)`
    insert into model_states (area_id, connection, model, reason, since, failures, tried_at, next_try_at, message)
    values (${tx.area}, ${connection}, ${model}, ${reason}, ${begun}, 1, ${at}, ${at}, ${madeSaveable(message)})
    on conflict (area_id, connection, model) do update set
      reason = excluded.reason, tried_at = excluded.tried_at, next_try_at = excluded.next_try_at, message = excluded.message,
      since = case when model_states.tried_at > ${known} then model_states.since else excluded.since end,
      failures = case when model_states.tried_at > ${known} then model_states.failures + 1 else 1 end`
}

/** `begun`: of a call that nobody made to try it again. It says nothing against one that failed later, and one that takes too long stays slow. */
export async function answeredAgain(tx: AreaTx, { connection, model }: Place, begun?: Date): Promise<void> {
  const later = begun ?? null
  await sqlOf(tx)`
    delete from model_states where area_id = ${tx.area} and connection = ${connection} and model = ${model}
      and (${later}::timestamptz is null or (tried_at <= ${later}::timestamptz and reason <> 'slow'))`
}

export interface ModelTestRow {
  /** A digest of the connection, the model and its values. */
  what: string
  connection: string
  model: string
  /** Null: the test was good. */
  problem: { code: string; message: string } | null
  ms: number
  version: string | null
  /** The values that it does not take, so that it does not get them. */
  leftOut: string[]
  costUsd: string | null
  /** Null: the program by itself. */
  byId: string | null
  at: Date
  /** When the program tests it again by itself. */
  nextAt: Date
  /** What each question of the test brought, by its name. When it is kept, those that this test did not ask, or that it could not find out, stay from the one before. */
  lines: Record<string, ModelTestLine>
}
export interface ModelTestLine {
  state: 'yes' | 'no' | 'not_tested'
  message: string | null
  ms: number | null
  at: string
}
/** `test` null: the first one is not over yet. */
export interface ModelTestState extends Pick<ModelTestRow, 'what' | 'connection' | 'model' | 'nextAt'> {
  test: ModelTestRow | null
  /** Somebody tests it now. */
  runningUntil: Date | null
}

/**
 * True for the one who tests it now, until `until`. `ifDue`: only when it is time for the next test, so that of several programs one does it. Whoever
 * does not say how it ended (`putModelTest`, `leaveModelTest`) has given up then.
 */
export async function claimModelTest(tx: AreaTx, { what, connection, model }: Pick<ModelTestRow, 'what' | 'connection' | 'model'>, { at, until, ifDue }: { at: Date; until: Date; ifDue: boolean }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    insert into model_tests (area_id, what, connection, model, running_until, next_at) values (${tx.area}, ${what}, ${connection}, ${model}, ${until}, ${at})
    on conflict (area_id, what) do update set running_until = excluded.running_until
      where (model_tests.running_until is null or model_tests.running_until <= ${at}) and (${!ifDue} or model_tests.next_at <= ${at})
    returning what`
  return rows.length > 0
}

/** The test said nothing about the model. What is known of it stays as it was. */
export async function leaveModelTest(tx: AreaTx, what: string, nextAt: Date): Promise<void> {
  await sqlOf(tx)`update model_tests set running_until = null, next_at = ${nextAt} where area_id = ${tx.area} and what = ${what}`
}

const savedLines = (lines: ModelTestRow['lines']): ModelTestRow['lines'] =>
  Object.fromEntries(Object.entries(lines).map(([question, line]) => [question, { ...line, message: line.message && madeSaveable(startOf(line.message, 2000)) }]))

/** The newest test of the same thing takes the place of the one before. The one before can have the name of another connection to the same place. Answers what is known of it now. */
export async function putModelTest(tx: AreaTx, test: ModelTestRow): Promise<ModelTestRow> {
  const rows = await sqlOf(tx)<{ lines: string }>`
    insert into model_tests (area_id, what, connection, model, problem_code, problem, ms, version, left_out, cost_usd, by_id, at, next_at, lines)
    values (${tx.area}, ${test.what}, ${test.connection}, ${test.model}, ${test.problem?.code ?? null}, ${test.problem && madeSaveable(startOf(test.problem.message, 2000))}, ${test.ms}, ${test.version},
      (select coalesce(array_agg(value), '{}') from jsonb_array_elements_text(${JSON.stringify(test.leftOut)}::text::jsonb)), ${test.costUsd}::text::numeric, ${test.byId}, ${test.at}, ${test.nextAt}, ${JSON.stringify(savedLines(test.lines))}::text::jsonb)
    on conflict (area_id, what) do update set
      connection = excluded.connection, problem_code = excluded.problem_code, problem = excluded.problem, ms = excluded.ms, version = excluded.version, left_out = excluded.left_out,
      cost_usd = excluded.cost_usd, by_id = excluded.by_id, at = excluded.at, next_at = excluded.next_at, running_until = null,
      lines = model_tests.lines || coalesce((select jsonb_object_agg(key, value) from jsonb_each(excluded.lines) where value ->> 'state' <> 'not_tested' or model_tests.lines -> key is null), '{}')
      where model_tests.at is null or model_tests.at <= excluded.at
    returning lines::text`
  const [kept] = all(rows)
  return kept ? { ...test, lines: JSON.parse(kept.lines) as ModelTestRow['lines'] } : test
}

/** Without `what`, all of them. The newest one comes first. */
export async function listModelTests(tx: AreaTx, what?: string): Promise<ModelTestState[]> {
  const rows = await sqlOf(tx)<Omit<ModelTestRow, 'problem' | 'leftOut' | 'at' | 'lines'> & { lines: string; code: string | null; message: string | null; leftOut: string; at: Date | null; runningUntil: Date | null }>`
    select what, connection, model, problem_code as code, problem as message, ms, version, to_jsonb(left_out)::text as "leftOut", cost_usd::text as "costUsd", by_id as "byId", at, next_at as "nextAt", running_until as "runningUntil", lines::text
    from model_tests where area_id = ${tx.area} and (${what ?? null}::text is null or what = ${what ?? null}) order by at desc nulls last, what`
  return all(rows).map(({ code, message, leftOut, at, runningUntil, lines, ...row }) => {
    const { what, connection, model, nextAt } = row
    return { what, connection, model, nextAt, runningUntil, test: at && { ...row, at, problem: code === null ? null : { code, message: message! }, leftOut: JSON.parse(leftOut) as string[], lines: JSON.parse(lines) as ModelTestRow['lines'] } }
  })
}

/** Tests of models and values that no setting has had for so long. `used`: those that one has. */
export async function deleteOldModelTests(tx: AreaTx, before: Date, used: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from model_tests where area_id = ${tx.area} and next_at < ${before} and what not in (select jsonb_array_elements_text(${JSON.stringify(used)}::text::jsonb))`
}
