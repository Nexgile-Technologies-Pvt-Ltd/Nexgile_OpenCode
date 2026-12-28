/**
 * CWK-2: what was said in the meetings that an item comes from, for the agents that read before a cloud run builds: they work in
 * the checkout and have no tools of Specs, so it goes with the start as text (`WorkItemThreadInput.meetings`, files under
 * `.nexgile/run/meetings/`).
 *
 * A meeting is a knowledge file whose text was written down from a recording (DRD-14) or that is a transcript (`.vtt`, `.srt`). Those
 * count that are linked to the run's items, that a requirement of the spec names as its source (TRC-1), or that are linked to one of
 * the spec's documents, in that order. The person who asked must be able to read the knowledge of the project, but other people of the
 * workspace see its files too: so a file that only some people may open, or that is in somebody's private area, does not go, nor one
 * that its label keeps from models. A file that was withdrawn or replaced does not count.
 */
import type { OrgTx } from '@nexgile/db'
import { UNKNOWN_MODEL } from '@nexgile/db'
import { WORK_ITEM_MEETING_MAX, WORK_ITEM_MEETINGS_MAX, type WorkItemThreadInput } from '@nexgile/shared/threads/work-items'
import { knowledgeReadScopes } from '../knowledge/authz.ts'
import { inScopes } from '../knowledge/shared/rule.ts'
import { stateMarksOf } from '../knowledge/states/read.ts'
import { knowledgeFileText } from '../knowledge/text.ts'
import { textArray } from '../modules/oauth/clients.ts'

/** Files looked at: more than go, because one may have no text or be replaced. */
const LOOKED_AT = 30

export async function runMeetings(tx: OrgTx, input: { projectId: string; requestedBy: string; itemIds: readonly string[]; specId: string | null }): Promise<Pick<WorkItemThreadInput, 'meetings' | 'meetingsLeftOut'>> {
  const scopes = await knowledgeReadScopes(tx, input.requestedBy, input.projectId)
  if (!scopes.org && !scopes.projectId) return {}
  return tx.readForModel(UNKNOWN_MODEL, () => tx.readFilesAs('nobody', async () => {
    const files = await tx.named('handoff.meetings')<{ id: string; name: string; day: string }>`
      with named as (
        select l.file_id, 1 as place, l.created_at as at from knowledge_links l
          where l.org_id = ${tx.orgId} and l.target_type = 'work_item' and l.target_id = any(${textArray(input.itemIds)}::uuid[])
        union all
        select s.file_id, 2, s.created_at from requirement_sources s join spec_documents d on d.id = s.document_id and d.org_id = s.org_id
          where s.org_id = ${tx.orgId} and d.spec_id = ${input.specId}::uuid and d.deleted_at is null and s.file_id is not null
            and s.activated_at is not null and s.removed_at is null and s.anchor_gone_at is null
        union all
        select l.file_id, 3, l.created_at from knowledge_links l join spec_documents d on d.id = l.target_id and d.org_id = l.org_id
          where l.org_id = ${tx.orgId} and l.target_type = 'document' and d.spec_id = ${input.specId}::uuid and d.deleted_at is null
      )
      select f.id, f.name, to_char(f.created_at at time zone 'UTC', 'YYYY-MM-DD') as day
      from (select file_id, min(place) as place, min(at) as at from named group by file_id) n
        join knowledge_files f on f.id = n.file_id and f.org_id = ${tx.orgId}
      where f.status = 'ready' and f.source_state is distinct from 'withdrawn' and ${inScopes(tx, scopes, input.projectId)}
        and (f.name ~* '\\.(vtt|srt)$' or exists (select 1 from knowledge_recordings r
             where r.org_id = f.org_id and r.file_id = f.id and r.version = f.current_version and r.finished_at is not null))
      order by n.place, n.at, f.id limit ${LOOKED_AT}`
    const states = await stateMarksOf(tx, files.map((f) => f.id))
    const meetings: Array<NonNullable<WorkItemThreadInput['meetings']>[number]> = []
    const leftOut: string[] = []
    for (const file of files) {
      const state = states.get(file.id)
      if (state?.state === 'replaced' && !state.likely) continue
      if (meetings.length >= WORK_ITEM_MEETINGS_MAX) {
        leftOut.push(file.name)
        continue
      }
      const text = (await knowledgeFileText(tx, file.id))?.markdown.trim()
      if (!text) continue
      meetings.push({
        title: file.name,
        date: `added ${file.day}`,
        markdown: text.length > WORK_ITEM_MEETING_MAX ? `${text.slice(0, WORK_ITEM_MEETING_MAX)}\n[… ${text.length - WORK_ITEM_MEETING_MAX} more characters are not here]` : text,
      })
    }
    return { ...(meetings.length > 0 ? { meetings } : {}), ...(leftOut.length > 0 ? { meetingsLeftOut: leftOut } : {}) }
  }))
}
