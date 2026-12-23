import type { OrgTx } from '@nexgile/db'

/** Whether somebody has to decide on the place `w` of the requirement `q`: the states `changed` and `withdrawn`. */
export const asksOfShared = (tx: OrgTx) => tx.fragment`(q.id is not null and case when q.withdrawn_at is not null then w.kept_of is distinct from q.changed_at else w.version < q.version and w.different_version is distinct from q.version end)`
