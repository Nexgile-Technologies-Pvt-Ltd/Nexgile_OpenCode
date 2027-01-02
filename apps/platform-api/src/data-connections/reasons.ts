import type { DataReason } from '@nexgile/platform-client'

/** What the library says, in the words of the record. */
export const REASONS: Readonly<Record<string, DataReason>> = {
  no_login: 'sign_in', bad_connection: 'sign_in', no_access: 'no_right', no_table: 'no_table', no_column: 'no_column', too_expensive: 'bytes', timeout: 'time', too_large: 'too_large',
  too_many_calls: 'too_many_at_once', day_used_up: 'too_many_at_once', busy: 'not_reachable', sign_in_not_possible: 'not_reachable', not_reachable: 'not_reachable', not_trusted: 'not_reachable', not_encrypted: 'not_reachable', no_connection: 'not_reachable', closed: 'stopped', connection_lost: 'connection_lost', canceled: 'stopped', needs_calls: 'calls', no_engine: 'not_reachable',
}

const WAY_THERE: ReadonlySet<DataReason | undefined> = new Set(['not_reachable', 'connection_lost', 'stopped', 'time'] satisfies DataReason[])
/** It did not get there, or the line was cut before an answer: that says nothing about the account, and can be better in a moment. */
export const isOnTheWay = (code: string | null): boolean => code !== null && WAY_THERE.has(REASONS[code])
