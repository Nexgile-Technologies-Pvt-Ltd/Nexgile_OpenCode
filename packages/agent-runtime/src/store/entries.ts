/** The state of each entry of the business map (ONT-7). It is no part of a release: `outdated` holds at once, also for open runs. */
import { all, sqlOf, type AreaTx } from './internal.ts'

/**
 * Who writes that the last day of an entry is over. The state is one for all versions of the entry, and each version has its own last day: so
 * whoever uses an entry looks at the days of its version, and not at a state that this one wrote.
 */
export const BY_ITS_DAYS = 'watch:dates'

export type EntryState = 'draft' | 'tested' | 'approved' | 'outdated'

export interface EntryStateRow {
  package: string
  /** The id of the object, link, rule or action. */
  entry: string
  /** Of the version of the entry that the state is about. */
  digest: string
  state: EntryState
  reason: string | null
  changedBy: string | null
  changedAt: Date
  /** When its source was last looked at. */
  lookedAt: Date | null
  /** The end date of the entry. */
  endsAt: Date | null
}

/** Sets the state of an entry. With `ifDigest` only when the state is still about that version: a confirmation does not cover a newer text. */
export async function setEntryState(tx: AreaTx, input: { package: string; entry: string; digest: string; state: EntryState; reason?: string | null; by?: string | null; at: Date; endsAt?: Date | null; ifDigest?: string }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    insert into entry_states (area_id, package, entry, digest, state, reason, changed_by, changed_at, looked_at, ends_at)
    values (${tx.area}, ${input.package}, ${input.entry}, ${input.digest}, ${input.state}, ${input.reason ?? null}, ${input.by ?? null}, ${input.at}, ${input.at}, ${input.endsAt ?? null})
    on conflict (area_id, package, entry) do update set digest = excluded.digest, state = excluded.state, reason = excluded.reason, changed_by = excluded.changed_by,
      changed_at = excluded.changed_at, looked_at = excluded.looked_at, ends_at = excluded.ends_at
      where ${input.ifDigest ?? null}::text is null or entry_states.digest = ${input.ifDigest ?? null}
    returning entry`
  return rows.length > 0
}

/**
 * Until the transaction ends, no other one works out the state of an entry from what its watches have found. Two watches that change their
 * findings at the same moment would each see only its own, and one of them would let an entry go that the other has just stopped.
 */
export async function holdEntryStates(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`entry_states:${tx.area}`}, 0))`
}

/** Notes that the sources of these entries were looked at and are as they were. */
export async function touchEntries(tx: AreaTx, packageName: string, entries: readonly string[], at: Date): Promise<void> {
  await sqlOf(tx)`
    update entry_states set looked_at = ${at} where area_id = ${tx.area} and package = ${packageName} and entry in (select jsonb_array_elements_text(${JSON.stringify(entries)}::text::jsonb))`
}

/** The states of a package's entries; `entries` leaves out the others. An entry without a row has no state here: the package's own counts. */
export async function listEntryStates(tx: AreaTx, packageName: string, entries?: readonly string[]): Promise<EntryStateRow[]> {
  const only = entries ? JSON.stringify(entries) : null
  return all(await sqlOf(tx)<EntryStateRow>`
    select package, entry, digest, state, reason, changed_by as "changedBy", changed_at as "changedAt", looked_at as "lookedAt", ends_at as "endsAt" from entry_states
    where area_id = ${tx.area} and package = ${packageName} and (${only}::text is null or entry in (select jsonb_array_elements_text(${only ?? '[]'}::text::jsonb))) order by entry`)
}
