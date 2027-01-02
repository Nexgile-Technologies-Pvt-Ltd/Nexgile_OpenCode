/**
 * The order of names, as somebody looks for one: "Step 2" before "Step 10", whatever is written in capitals, and "Ärger" beside "Arbeit". The browser sorts the lists that
 * it has in full by the same rule (`NAMES` of `specs/by-name.ts` in the web app). Names for a program, such as paths and short names in an address, have their own order.
 */
import type { SqlFragment, Tx } from '@nexgile/db'

const NAMES = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** For `sort`. What has no name comes last. */
export const compareNames = (a: string | null | undefined, b: string | null | undefined): number => (a && b ? NAMES.compare(a, b) : Number(!a) - Number(!b))

/** For `order by`, and for where the next page of a list begins: then on both sides of the comparison. The collation is made in 0861_name_order.sql; it is as fast as `lower(name)`. */
export const nameOrder = (tx: Pick<Tx, 'fragment'>, name: SqlFragment): SqlFragment => tx.fragment`((${name})::text collate name_order)`
