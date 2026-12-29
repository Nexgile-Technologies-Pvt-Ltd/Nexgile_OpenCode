/**
 * SRC-6 (#908): the stored objects of knowledge files, for what reads objects by themselves and not by their file (an
 * organisation's export): the bytes and the name of one are for who may read the file that it is a version of.
 *
 * KNW-3: of what people keep for themselves such an export says nothing at all, not even that it is there (`withoutPrivateObjects`).
 */
import type { OrgTx } from '@nexgile/db'

/** Runs `read` with a condition on the object `o` that leaves out what is in somebody's private area. */
export const withoutPrivateObjects = <T>(tx: OrgTx, read: (isOfOthers: ReturnType<OrgTx['fragment']>) => Promise<T>): Promise<T> =>
  tx.openPrivateAreas(() =>
    read(tx.fragment`not exists (
      select 1 from knowledge_files f join spec_projects a on a.org_id = f.org_id and a.id = f.project_id and a.kind = 'private'
      where f.org_id = o.org_id and o.class in ('knowledge', 'knowledge_recording') and o.owner_ref = 'knowledge_file:' || f.id)`),
  )

/** SQL: whether the transaction's reader may have the object `o`. One that is no version of a file any more is nobody's; a recording is for who may read its file. */
export const objectIsReadable = (tx: OrgTx): ReturnType<OrgTx['fragment']> =>
  tx.fragment`case o.class when 'knowledge' then exists (select 1 from knowledge_versions v where v.org_id = o.org_id and v.object_id = o.id)
    when 'knowledge_recording' then exists (
      select 1 from knowledge_files f where f.org_id = o.org_id and f.id = case when o.owner_ref ~ '^knowledge_file:[0-9a-f-]{36}$' then substr(o.owner_ref, 16)::uuid end) else true end`
