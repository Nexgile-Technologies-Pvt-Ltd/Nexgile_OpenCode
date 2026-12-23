import { AsyncLocalStorage } from 'node:async_hooks'
import type { OrgTx } from './db.ts'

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

/**
 * Runs `fn` for a person: every `withOrg` in it that names nobody sets `app.reader_id`, so the policy `area_limit` shows no more
 * than the parts of a project the person has a role on. For a person with a role on the whole project nothing changes.
 */
export function asReader<T>(reader: Reader, fn: () => T): T {
  return READER.run(reader, fn)
}

/** Runs `fn` for nobody, as a job of the platform: what it makes is not only for the person it was started by. */
export function asPlatform<T>(fn: () => T): T {
  return READER.run(null, fn)
}

export const currentReader = (): Reader | null => READER.getStore() ?? null

/**
 * The rest of `fn` sees the whole project although `tx` belongs to a person who sees a part: for what is worked out from
 * everything and kept for everybody (which document a link means, the next number). What it answers must not go to the person.
 */
export async function wholeProject<T>(tx: OrgTx, fn: () => Promise<T>): Promise<T> {
  // on any other transaction somebody with a part has no role at all
  return tx.areasOf === undefined ? fn() : forNobody(tx, fn)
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
