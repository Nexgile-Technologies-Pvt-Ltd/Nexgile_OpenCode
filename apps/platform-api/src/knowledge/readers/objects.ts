/**
 * SRC-6 (#908): the stored objects of knowledge files, for what reads objects by themselves and not by their file (an
 * organisation's export): the bytes and the name of one are for who may read the file that it is a version of.
 *
 * KNW-3: of what people keep for themselves such an export says nothing at all, not even that it is there (`withoutPrivateObjects`).
 */
import type { OrgTx } from '@nexgile/db'
import { CLOSED_STATES } from '../personal-data/store.ts'

/** Runs `read` with a condition on the object `o` that leaves out what is in somebody's private area. */
export const withoutPrivateObjects = <T>(tx: OrgTx, read: (isOfOthers: ReturnType<OrgTx['fragment']>) => Promise<T>): Promise<T> =>
  tx.openPrivateAreas(() =>
    read(tx.fragment`not exists (
      select 1 from knowledge_files f join spec_projects a on a.org_id = f.org_id and a.id = f.project_id and a.kind = 'private'
      where f.org_id = o.org_id and o.class in ('knowledge', 'knowledge_recording') and o.owner_ref = 'knowledge_file:' || f.id)
      and not (o.class = 'spec_attachment' and exists (
        select 1 from spec_attachments n join spec_projects a on a.org_id = n.org_id and a.id = n.project_id and a.kind = 'private'
        where n.org_id = o.org_id and n.object_id = o.id))`),
  )

/**
 * SQL: whether the transaction's reader may have the bytes and the name of the object `o` in an export of the organisation. The policies of the
 * tables say who may read a file of Knowledge and its page; one that nothing points to any more is nobody's. A version that waits for a decision
 * about its personal data, or was refused for it, is closed for everybody (DSI-6), and what a person gave their own chat with the agent (AGT-4.2)
 * is in their own export alone.
 */
export const objectIsReadable = (tx: OrgTx): ReturnType<OrgTx['fragment']> =>
  tx.fragment`case o.class
      when 'knowledge' then exists (
        select 1 from knowledge_versions v where v.org_id = o.org_id and v.object_id = o.id and coalesce(v.personal_data, 'clear') <> all (string_to_array(${CLOSED_STATES.join(',')}, ',')))
      when 'knowledge_recording' then exists (select 1 from knowledge_recordings r where r.org_id = o.org_id and r.object_id = o.id)
      when 'spec_attachment' then exists (
        select 1 from spec_attachments a where a.org_id = o.org_id and a.object_id = o.id and (a.document_id is null or exists (
          select 1 from spec_documents d where d.org_id = a.org_id and d.id = a.document_id
            and (d.kind <> 'knowledge' or exists (select 1 from knowledge_files k where k.org_id = d.org_id and k.document_id = d.id)))))
      when 'agent_chat_attachment' then false
      else true end`
