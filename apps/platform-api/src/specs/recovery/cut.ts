/**
 * How the approved features of a tree become the work of a long recovery run (docs/specs/recovery-runs.md#the-tree-of-the-product):
 * an area for each branch, in the order of the tree. `approveTree` calls it in its own transaction, with the features that a person just
 * approved; an area of the run that has work is what lets the approval start it.
 */
import type { OrgTx } from '@nexgile/db'
import type { ProductFeature } from '@nexgile/spec-model/product-tree'
import type { RunRow } from './store.ts'

export type CutTree = (tx: OrgTx, run: RunRow, approved: readonly ProductFeature[], at: Date) => Promise<void>

/** WHL-1 (#2244) cuts the branches. Until then an approved tree has no areas, and the approval is refused with `recovery_no_areas`. */
export const cutTree: CutTree = async () => {}
