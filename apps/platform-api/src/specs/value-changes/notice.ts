/**
 * SOU-3: a page that changes keeps the text that it had, until somebody looked at what changed (look.ts). It is written in the transaction
 * that writes the new text, so a process that ends in between forgets nothing; saving waits for nothing else.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { uuidArray } from '../work-items/rules.ts'

export const VALUE_CHANGES_LOOK_JOB = 'specs.value_changes.look'
/** After the last letter somebody may go on typing: nobody is asked about half a number. */
export const QUIET_MS = 4_000
/** Somebody who types for longer than this is told what changed so far. */
export const LONGEST_MS = 120_000
/** Pages of a project, and not the list of terms that every organisation has, a skill or a file of the knowledge. */
export const LOOKED_AT = ['requirements', 'bugfix', 'design', 'tasks', 'product', 'steering', 'system_design', 'feature', 'contract'] as const

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the look at a change is queued in the transaction of the change only')
    },
  }),
)

let isOn: ((orgId: string) => boolean) | null = null

/** Has changes noticed for the organisations that `on` says. Returns the function that ends it. */
export function noticeChanges(on: (orgId: string) => boolean): () => void {
  isOn = on
  return () => {
    if (isOn === on) isOn = null
  }
}

/** Looks after `ms`; a look that finds nothing to look at ends at once, so one too many does no harm. */
export async function queueLook(tx: OrgTx, documentId: string, at: Date): Promise<void> {
  await IN_TX.enqueue({ kind: VALUE_CHANGES_LOOK_JOB, payload: { documentId }, maxAttempts: 5, runAt: at }, tx)
}

/** Before a page gets another text: keeps the one it has, unless an earlier one waits already. */
export async function noticeChangeInTx(tx: OrgTx, page: { documentId: string; projectId: string; kind: string; actorUserId: string | null; atOnce: boolean; suggestionIds: readonly string[] }): Promise<void> {
  if (!isOn?.(tx.orgId) || !(LOOKED_AT as readonly string[]).includes(page.kind)) return
  const [row] = await tx.named('specs.value_changes.notice')<{ isNew: boolean; at: Date }>`
    insert into value_change_looks (org_id, project_id, document_id, markdown, revision, changed_by, at_once, suggestion_ids, first_at, last_at)
    select d.org_id, d.project_id, d.id, d.markdown, d.revision, u.id, ${page.atOnce}, ${uuidArray(page.suggestionIds.filter((id) => UUID.test(id)).slice(-100))}::uuid[], clock_timestamp(), clock_timestamp()
    from spec_documents d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id and p.kind in ('project', 'programme') left join users u on u.id = ${page.actorUserId}::uuid
    where d.org_id = ${tx.orgId} and d.id = ${page.documentId} and d.markdown <> '' and octet_length(d.markdown) <= 2097152
    on conflict (org_id, document_id) do update set last_at = excluded.last_at, changed_by = coalesce(excluded.changed_by, value_change_looks.changed_by), at_once = excluded.at_once,
      suggestion_ids = (value_change_looks.suggestion_ids || excluded.suggestion_ids)[1:500]
    returning xmax = 0 as "isNew", last_at as at`
  if (row?.isNew) await queueLook(tx, page.documentId, new Date(row.at.getTime() + QUIET_MS))
}
