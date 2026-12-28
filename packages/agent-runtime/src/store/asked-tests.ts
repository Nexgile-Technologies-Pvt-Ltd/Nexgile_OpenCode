/** The tests that somebody wants again because the models of an area are other ones now (CNX-2). Studio orders them, and this Runtime runs them. */
import type { Json } from '../contracts/index.ts'
import { all, type AreaTx, one, partOf, sqlOf } from './internal.ts'
import { madeSaveable } from './saveable.ts'

/** `asking`: Studio has not said yet that it has it. `waiting`: it has, and nobody has begun. */
export type AskedTestsState = 'asking' | 'waiting' | 'running' | 'passed' | 'failed' | 'not_run'

export interface AskedTestsRow {
  /** Also the id of Studio's order. */
  id: string
  package: string
  /** The release that was active then. */
  version: string
  releaseDigest: string
  /** The area for tests in which they run. */
  place: string
  askedBy: string
  askedAt: Date
  state: AskedTestsState
  /** When somebody said last that it goes on. */
  seenAt: Date
  /** The package that ran: the newest version of the project in Studio. */
  testedVersion: string | null
  testedDigest: string | null
  /** The models with which they ran, by their roles, as the report names them. */
  models: Json | null
  tests: number | null
  testsRight: number | null
  /** Why they did not run, and in a sentence. */
  why: string | null
  message: string | null
  endedAt: Date | null
}

const columns = (tx: AreaTx) => partOf(tx)`
  id, package, version, release_digest as "releaseDigest", place, asked_by as "askedBy", asked_at as "askedAt", state, seen_at as "seenAt", tested_version as "testedVersion",
  tested_digest as "testedDigest", models, tests, tests_right as "testsRight", why, message, ended_at as "endedAt"`

/** Writes down that somebody wants them. Null: those of this package are on their way already. */
export async function askTests(tx: AreaTx, asked: Pick<AskedTestsRow, 'id' | 'package' | 'version' | 'releaseDigest' | 'place' | 'askedBy' | 'askedAt'>): Promise<AskedTestsRow | null> {
  return one(await sqlOf(tx)<AskedTestsRow>`
    insert into asked_tests (area_id, id, package, version, release_digest, place, asked_by, asked_at, seen_at)
    values (${tx.area}, ${asked.id}, ${asked.package}, ${asked.version}, ${asked.releaseDigest}, ${asked.place}, ${asked.askedBy}, ${asked.askedAt}, ${asked.askedAt})
    on conflict (area_id, package) where state in ('asking', 'waiting', 'running') do nothing returning ${columns(tx)}`)
}

/** The newest of each package. */
export async function newestAskedTests(tx: AreaTx): Promise<AskedTestsRow[]> {
  return all(await sqlOf(tx)<AskedTestsRow>`select distinct on (package) ${columns(tx)} from asked_tests where area_id = ${tx.area} order by package, asked_at desc, id desc`)
}

/** The next step of one. `from`: only when it stands there. False: it does not, or others of the package are on their way since. */
export async function moveAskedTests(tx: AreaTx, id: string, from: readonly AskedTestsState[], to: { state: AskedTestsState; at: Date } & Partial<Pick<AskedTestsRow, 'models' | 'testedVersion' | 'testedDigest' | 'tests' | 'testsRight' | 'why' | 'message'>>): Promise<boolean> {
  const isOver = to.state === 'passed' || to.state === 'failed' || to.state === 'not_run'
  const rows = await sqlOf(tx)`
    update asked_tests t set state = ${to.state}, seen_at = ${to.at}, tested_version = ${to.testedVersion ?? null}, tested_digest = ${to.testedDigest ?? null},
      models = ${to.models ? JSON.stringify(to.models) : null}::text::jsonb, tests = ${to.tests ?? null}, tests_right = ${to.testsRight ?? null}, why = ${to.why ?? null}, message = ${to.message ? madeSaveable(to.message) : null}, ended_at = ${isOver ? to.at : null}
    where area_id = ${tx.area} and id = ${id} and state = any(array(select jsonb_array_elements_text(${JSON.stringify(from)}::text::jsonb)))
      and (${isOver} or not exists (select 1 from asked_tests o where o.area_id = t.area_id and o.package = t.package and o.id <> t.id and o.state in ('asking', 'waiting', 'running'))) returning id`
  return rows.length > 0
}

/** What nobody asks for any more. The newest of each package stays. */
export async function deleteOldAskedTests(tx: AreaTx, before: Date): Promise<void> {
  await sqlOf(tx)`
    delete from asked_tests t where area_id = ${tx.area} and asked_at < ${before}
      and exists (select 1 from asked_tests n where n.area_id = t.area_id and n.package = t.package and (n.asked_at, n.id) > (t.asked_at, t.id))`
}
