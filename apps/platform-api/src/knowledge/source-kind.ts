import type { OrgTx, SqlFragment } from '@nexgile/db'
import { MEETING_CONNECTION_KINDS } from '@nexgile/platform-client'

/** The kind of a source a script pushes to; every other kind is run by its connector. */
export const API_SOURCE = 'api'

/** What a script sends and the meetings that people bring (KNW-6) stand in the tree among what people keep, not below the name of their source. */
const AMONG_OURS = `{${[API_SOURCE, ...MEETING_CONNECTION_KINDS].join(',')}}`

/** Whether the files of the source `s` stand apart, in folders that only its sync changes. */
export const standsApart = (tx: OrgTx): SqlFragment => tx.fragment`s.kind <> all(${AMONG_OURS}::text[])`
