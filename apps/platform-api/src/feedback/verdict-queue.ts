/**
 * FDB-1: when what a theme is has to be worked out again (docs/specs/feedback.md#what-a-theme-is). Whatever changes it puts
 * one PLT-02 job for the theme in the transaction of the change: a report joined or left the theme or was declined, a quote
 * or a link was added or removed, its words changed, a work item, a spec, a document or a release it hangs on changed, a
 * pull request was merged. The job (verdict-work.ts) compares what is known now with what was known then, so a job too many
 * does nothing.
 *
 * Ids only, no text. The jobs have no dedupe key: two changes at once must not wait for each other, and a key taken by a job
 * that has just run would lose the second change.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { uuidArray, type LinkRow } from './store.ts'

export const THEME_VERDICT_JOB = 'feedback.theme_verdict'

/** Changes that come together (a merge, a triage of many items) are looked at together. */
export const VERDICT_SETTLE_MS = 10_000
/** Themes one change can touch: a release may hold every work item of a project. */
export const VERDICT_THEMES_PER_CHANGE = 500

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('theme verdicts are queued in the transaction of the change only')
    },
  }),
)

/**
 * Looks at each theme again soon (`after` ms from `now`). `moment` names a time to come that several looks can find (the day of
 * a release, FDB-3): one job waits for it.
 */
export async function queueThemeVerdicts(tx: OrgTx, themeIds: ReadonlyArray<string | null | undefined>, now: number, after = VERDICT_SETTLE_MS, moment?: string): Promise<number> {
  const ids = [...new Set(themeIds.filter((id): id is string => Boolean(id)))]
  for (const themeId of ids) await IN_TX.enqueue({ kind: THEME_VERDICT_JOB, payload: { themeId }, runAt: new Date(now + after), maxAttempts: 3, ...(moment ? { dedupeKey: `${THEME_VERDICT_JOB}:${themeId}:${moment}` } : {}) }, tx)
  return ids.length
}

/** What changed: work items, a spec, a document, or (`release`) anything that can have gone live. */
export interface VerdictSubject {
  workItemIds?: readonly string[]
  specId?: string | null
  documentId?: string | null
  releases?: boolean
}

/** The themes of the project that are linked to it (themselves or by one of their reports), or whose verdict names it. */
export async function themesAbout(tx: OrgTx, projectId: string, about: VerdictSubject): Promise<string[]> {
  const items = about.workItemIds ?? []
  const refs = [...items.map((id) => ({ kind: 'work_item', id })), ...(about.documentId ? [{ kind: 'requirement', documentId: about.documentId }] : [])]
  const specId = about.specId ?? null
  const rows = await tx.named('feedback.verdict.themes_about')<{ id: string }>`
    with specs_changed as (
      select ${specId}::uuid as id where ${specId}::uuid is not null
      union select w.spec_id from work_items w where w.org_id = ${tx.orgId} and w.id = any(${uuidArray(items)}::uuid[]) and w.spec_id is not null
    ),
    links as (
      select l.from_kind, l.from_id from feedback_links l
      where l.org_id = ${tx.orgId} and l.project_id = ${projectId}
        and ((l.to_kind = 'work_item' and (${about.releases === true} or l.to_id = any(${uuidArray(items)}::uuid[])))
          or (l.to_kind = 'spec' and (${about.releases === true} or l.to_id in (select id from specs_changed))))
    ),
    found as (
      select from_id as id from links where from_kind = 'theme'
      union select i.theme_id from links l join feedback_items i on i.org_id = ${tx.orgId} and i.id = l.from_id where l.from_kind = 'item' and i.theme_id is not null
      union select v.theme_id from feedback_theme_verdicts v
        where v.org_id = ${tx.orgId} and v.project_id = ${projectId}
          and exists (
            select 1 from (
              select ref from jsonb_array_elements(${{ refs }}::jsonb -> 'refs') r(ref)
              union all select jsonb_build_object('kind', 'requirement', 'documentId', d.id) from spec_documents d where d.org_id = ${tx.orgId} and d.spec_id = ${specId}::uuid
              union all select jsonb_build_object('kind', 'release') where ${about.releases === true}
            ) r where v.rests_on @> jsonb_build_array(r.ref))
    )
    select t.id from feedback_themes t join found f on f.id = t.id
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.status <> 'archived'
    order by t.updated_at desc, t.id limit ${VERDICT_THEMES_PER_CHANGE}`
  return rows.map((r) => r.id)
}

/** `queueThemeVerdicts` for the themes that hang on what changed. */
export async function queueVerdictsAbout(tx: OrgTx, projectId: string, about: VerdictSubject, now: number): Promise<number> {
  return queueThemeVerdicts(tx, await themesAbout(tx, projectId, about), now)
}

/** A link of a theme, or of one of its reports, was added or removed. An address outside says nothing about what the theme is. */
export async function queueVerdictOfLink(tx: OrgTx, link: Pick<LinkRow, 'fromKind' | 'fromId' | 'toKind'>, now: number): Promise<void> {
  if (link.toKind === 'external') return
  if (link.fromKind === 'theme') return void (await queueThemeVerdicts(tx, [link.fromId], now))
  const rows = await tx.named('feedback.verdict.theme_of_item')<{ id: string | null }>`select theme_id as id from feedback_items where org_id = ${tx.orgId} and id = ${link.fromId}`
  await queueThemeVerdicts(tx, [rows[0]?.id], now)
}

/** A report was declined, or counts again: for its theme and those that quote it. */
export async function queueVerdictsOfReport(tx: OrgTx, itemId: string, themeIds: ReadonlyArray<string | null>, now: number): Promise<void> {
  const rows = await tx.named('feedback.verdict.themes_quoting')<{ id: string }>`select distinct theme_id as id from feedback_quotes where org_id = ${tx.orgId} and item_id = ${itemId}`
  await queueThemeVerdicts(tx, [...themeIds, ...rows.map((r) => r.id)], now)
}
