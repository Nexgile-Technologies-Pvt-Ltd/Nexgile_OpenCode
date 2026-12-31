import { AsyncLocalStorage } from 'node:async_hooks'
import type { ModelReader, OrgTx } from './db.ts'

/** CTL-5: whose repositories the code that runs now may name (docs/cloud/repository-rights.md). */
export interface RepositoryReader {
  userId: string
  /** What a Git host said since then holds. */
  since: Date
}

/** For whom the code that runs now reads (SGN-7, docs/adr/0027-project-areas.md). */
export interface Reader {
  userId: string
  /**
   * Whether what runs is made for people who have a role on a part of a project only: a route that says `areas: true`, a turn
   * of the agent, a tool. Their transactions carry it as `OrgTx.areasOf`; everywhere else such a person has no role.
   */
  areas: boolean
}

const READER = new AsyncLocalStorage<Reader | null>()
const MODEL = new AsyncLocalStorage<ModelReader | null>()
const REPOSITORIES = new AsyncLocalStorage<RepositoryReader | null>()
const LEFT_OUT = new AsyncLocalStorage<readonly string[]>()
/**
 * KNW-3. true: what a model reads has the private area too; false: nothing that runs has one; `platform`: work of the platform has everyone's.
 * Without it only what a person reads themselves has theirs.
 */
const PRIVATE_AREA = new AsyncLocalStorage<boolean | 'platform' | null>()

/**
 * Runs `fn` for a person: every `withOrg` in it that names nobody sets `app.reader_id`, so the policy `area_limit` shows no more
 * than the parts of a project the person has a role on. For a person with a role on the whole project nothing changes.
 */
export function asReader<T>(reader: Reader, fn: () => T): T {
  return READER.run(reader, fn)
}

/**
 * Runs `fn` for nobody, as a job of the platform: what it makes is not only for the person it was started by, nor for a model.
 * `privateAreas: 'platform'` (KNW-3): it works on the pages of private areas too, as `OrgTxOptions.privateAreas` says.
 */
export function asPlatform<T>(fn: () => T, opts: { privateAreas?: 'platform' } = {}): T {
  // what is without a private area stays so
  return PRIVATE_AREA.run(currentPrivateArea() === false ? false : (opts.privateAreas ?? null), () => MODEL.run(null, () => REPOSITORIES.run(null, () => READER.run(null, fn))))
}

/**
 * Runs `fn` for a person who sees the repositories that they may read at the Git host (CTL-5): every `withOrg` in it sets `app.repository_reader`,
 * so the policy `repository_readers` shows no other one, whatever the statement joins. It holds where the organisation chose that rule, and only then.
 * For what shows something: a change that has to see every repository of a list does not run in it.
 */
export function forRepositoriesOf<T>(reader: RepositoryReader, fn: () => T): T {
  return REPOSITORIES.run(reader, fn)
}

/**
 * `forRepositoriesOf` for a part of a transaction that sees every repository otherwise: a change, whose answer is for the person. `reader` null: the part sees every one, for
 * a page that says that one is in the way without its name. Parts can lie in each other, and what was before holds again after each; two never run side by side.
 */
export async function showRepositoriesOf<T>(tx: OrgTx, reader: RepositoryReader | null, fn: () => Promise<T>): Promise<T> {
  const read = (user: string, since: string) => tx.named('tx.repository_reader')<{ user: string; since: string }>`
    with was as materialized (select coalesce(current_setting('app.repository_reader', true), '') as user, coalesce(current_setting('app.repository_since', true), '') as since)
    select was.user, was.since, set_config('app.repository_reader', ${user}, true), set_config('app.repository_since', ${since}, true) from was`
  const [was] = await read(reader?.userId ?? '', reader?.since.toISOString() ?? '')
  const value = await fn()
  // after an error the transaction rolls back, and both with it
  await read(was!.user, was!.since)
  return value
}

/** Runs `fn` with every repository, whoever it runs for: to ask the Git hosts, and to say to whoever looks after them which one is in the way. */
export function withEveryRepository<T>(fn: () => T): T {
  return REPOSITORIES.run(null, fn)
}

/**
 * Runs `fn` for what a model gets (SRC-15): every `withOrg` in it sets `app.model`, so the policy `kept_from_model` shows no
 * knowledge file whose label keeps it from this model, whoever asked. `OrgTx.readForModel` does the same in a transaction. With null
 * `fn` sees what the person sees, as there: only to say how much the model does not get, never what.
 */
export function forModel<T>(model: ModelReader | null, fn: () => T): T {
  return MODEL.run(model, fn)
}

/**
 * Runs `fn` without these knowledge files (TRC-9): the person of a chat said that its agent does not get them. It holds for what
 * reads for a model (`forModel`) and hides them, with what is attached to them, as if they were not there: from every query, every
 * search and every quote.
 */
export function withoutFiles<T>(fileIds: readonly string[], fn: () => T): T {
  return LEFT_OUT.run(fileIds, fn)
}

/**
 * Runs `fn` for an answer that goes to one person alone (KNW-3): what a model reads for them has their private area too. Only for a chat
 * that nobody else can open, and for a program that asks with the person's own access; never for an automation or a run.
 */
export function withPrivateArea<T>(fn: () => T): T {
  return PRIVATE_AREA.getStore() === false ? fn() : PRIVATE_AREA.run(true, fn)
}

/** Runs `fn` without any private area, whoever it runs for (KNW-3): for what others get too. Nothing inside opens one again. */
export function withoutPrivateArea<T>(fn: () => T): T {
  return PRIVATE_AREA.run(false, fn)
}

export const currentPrivateArea = (): boolean | 'platform' | null => PRIVATE_AREA.getStore() ?? null
export const currentReader = (): Reader | null => READER.getStore() ?? null
export const currentRepositoryReader = (): RepositoryReader | null => REPOSITORIES.getStore() ?? null
export const currentModel = (): ModelReader | null => MODEL.getStore() ?? null
export const currentlyLeftOut = (): readonly string[] => LEFT_OUT.getStore() ?? []

/**
 * The rest of `fn` sees the whole project although `tx` belongs to a person who sees a part, or reads for a model: for what is
 * worked out from everything and kept for everybody (which document a link means, the next number). What it answers must not go
 * to the person.
 */
export async function wholeProject<T>(tx: OrgTx, fn: () => Promise<T>): Promise<T> {
  // on any other transaction somebody with a part has no role at all
  return tx.readForModel(null, () => (tx.areasOf === undefined ? fn() : forNobody(tx, fn)))
}

/**
 * The rest of `fn` runs as a job of the platform would, although `tx` belongs to a person: for a change of what the person may
 * see, which goes on after its first step has limited them (they accept a role on one project and something of another).
 */
export async function forNobody<T>(tx: OrgTx, fn: () => Promise<T>): Promise<T> {
  const [was] = await tx.named('tx.reader')<{ user: string; reader: string }>`
    select coalesce(current_setting('app.user_id', true), '') as user, coalesce(current_setting('app.reader_id', true), '') as reader`
  if (!was || (!was.user && !was.reader)) return fn()
  const read = (user: string, reader: string) => tx.named('tx.reader')`select set_config('app.user_id', ${user}, true), set_config('app.reader_id', ${reader}, true)`
  await read('', '')
  const value = await fn()
  // after an error the transaction rolls back, and both with it
  await read(was.user, was.reader)
  return value
}
