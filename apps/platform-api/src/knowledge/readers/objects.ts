/**
 * SRC-6 (#908): the stored objects of knowledge files, for what reads objects by themselves and not by their file (an
 * organisation's export): the bytes and the name of one are for who may read the file that it is a version of.
 */
import type { OrgTx } from '@nexgile/db'

/** SQL: whether the transaction's reader may have the object `o`. One that is no version of a file any more is nobody's. */
export const objectIsReadable = (tx: OrgTx): ReturnType<OrgTx['fragment']> =>
  tx.fragment`(o.class <> 'knowledge' or exists (select 1 from knowledge_versions v where v.org_id = o.org_id and v.object_id = o.id))`
