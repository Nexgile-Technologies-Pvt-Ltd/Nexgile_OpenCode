/**
 * Feedback and personal data (SAG-05 step 10, OPS-07). An outsider's name and email on an item, and the id their
 * application says they have there (BTN-1, with when they agreed to be answered), are personal data:
 * shown only to people who may triage, never sent to a model, logged or audited, and
 *
 * - removed from the item after FEEDBACK_SUBMITTER_RETENTION_DAYS (365) by the daily `feedback.retention` job: the
 *   organisations are found with `Db.system('retention.sweep')` (ids only, in batches) and each is changed in its own
 *   `withOrg`, where the date is checked again; the item itself stays;
 * - found by support for a deletion request with `bun run admin feedback-find --email <address>` (item ids only), and
 *   removed at once with `--erase --reason "<ticket>" --operator <email>` (`feedback.submitter_erased` per
 *   organisation, docs/runbooks/privacy-requests.md).
 *
 * When OPS-07 deletes a person's account, the deletion step `feedback.person` keeps their items (they belong to the
 * organisation) and sets the submitter's `userId` to null, so the item shows "Deleted user".
 *
 * Exports: the organisation export gets `specs/<project key>/feedback.json` (an alarm with what it has besides, BTN-4), `themes.json`, `feedback-links.json` and
 * `feedback-quotes.json` (FB-1) of every project with feedback, and `theme-cases.json`, the business cases with every
 * decision (SCP-8), `theme-verdicts.json`, what each theme was found to be (FDB-1), and `theme-answers.json`, what people
 * decided should happen with it (FDB-2) (part `feedback`; FB-2 adds each theme's type, priority,
 * feature, assignee and brief); a person's export gets `feedback.json`, the items they sent
 * themselves, through the app, a token or an MCP client (part `feedback`). The columns are
 * `EXPORTED_COLUMNS.org.feedback_*` and `.personal.feedback_items` (privacy/export-tables.ts).
 */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../audit/sink.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import { registerDeletionStep } from '../privacy/deletion-job.ts'
import { registerExportPart, type ExportPartContext } from '../privacy/export-job.ts'
import { uuidArray } from './store.ts'

export const FEEDBACK_RETENTION_JOB = 'feedback.retention'
export const FEEDBACK_DELETION_STEP = 'feedback.person'
export const FEEDBACK_EXPORT_PART = 'feedback'
/** Organisations a round of the retention job looks at, and items one statement changes. */
export const FEEDBACK_RETENTION_BATCH = 500

const iso = (v: Date | string | null | undefined): string | null => (v ? new Date(v).toISOString() : null)

// ---- retention ----

/**
 * Removes the name and email of outsiders' items created more than `retentionDays` before `nowMs`, organisation by
 * organisation. Returns how many items it changed.
 */
export async function sweepFeedbackSubmitters(db: Db, nowMs: number, retentionDays: number): Promise<number> {
  const cutoff = new Date(nowMs - retentionDays * 86_400_000)
  let changed = 0
  for (;;) {
    const orgs = await db.system(
      'retention.sweep',
      (tx) => tx.named('feedback.retention_due')<{ org_id: string }>`
        select distinct org_id from feedback_items
        where submitter->>'kind' = 'external' and (submitter ? 'name' or submitter ? 'email' or submitter ? 'personId') and created_at < ${cutoff}
        limit ${FEEDBACK_RETENTION_BATCH}`,
      { name: 'feedback.retention_due' },
    )
    if (orgs.length === 0) return changed
    let round = 0
    for (const { org_id } of orgs) {
      for (;;) {
        const rows = await db.withOrg(
          org_id,
          (tx) => tx.named('feedback.retention')<{ id: string }>`
            update feedback_items set submitter = submitter - 'name' - 'email' - 'personId' - 'agreedAt'
            where id in (
              select id from feedback_items
              where org_id = ${org_id} and submitter->>'kind' = 'external' and (submitter ? 'name' or submitter ? 'email' or submitter ? 'personId') and created_at < ${cutoff}
              limit ${FEEDBACK_RETENTION_BATCH}
            )
            returning id`,
          { name: 'feedback.retention' },
        )
        round += rows.length
        if (rows.length < FEEDBACK_RETENTION_BATCH) break
      }
    }
    changed += round
    if (round === 0) return changed
  }
}

/** The daily `feedback.retention` job (the worker role). */
export function registerFeedbackJobs(registry: JobRegistry, opts: { retentionDays: number }): void {
  if (registry.has(FEEDBACK_RETENTION_JOB)) return
  registry.register(FEEDBACK_RETENTION_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const changed = await sweepFeedbackSubmitters(ctx.db, ctx.now().getTime(), opts.retentionDays)
      ctx.log.info('Feedback submitter retention done', { event: 'feedback.retention', changed, retention_days: opts.retentionDays })
    },
  })
}

// ---- a person's account deleted ----

/** Sets the submitter's `userId` to null on every item the person sent (every organisation); returns how many. */
export async function deleteFeedbackPerson(db: Db, userId: string): Promise<number> {
  const rows = await db.system(
    'privacy.deletion',
    (tx) => tx.named('feedback.person_delete')<{ id: string }>`
      update feedback_items set submitter = jsonb_set(submitter, '{userId}', 'null'::jsonb)
      where submitter->>'kind' in ('member', 'api_token', 'mcp_client') and submitter->>'userId' = ${userId}
      returning id`,
    { name: 'feedback.person_delete' },
  )
  return rows.length
}

let deletionRegistered = false

/** Adds `feedback.person` to the deletion job's steps for people; once per process (main.ts, the worker role). */
export function registerFeedbackDeletionStep(): void {
  if (deletionRegistered) return
  registerDeletionStep(
    FEEDBACK_DELETION_STEP,
    async (ctx) => {
      if (ctx.request.subjectType !== 'user') return
      return { items_unlinked: await deleteFeedbackPerson(ctx.deps.db, ctx.request.subjectId) }
    },
    { subjects: ['user'] },
  )
  deletionRegistered = true
}

// ---- support: an outsider's items by email ----

/** The items whose outsider submitter gave `email` (any case), in every organisation: ids only, oldest first. */
export async function findFeedbackByEmail(db: Db, email: string, limit = 10_000): Promise<Array<{ orgId: string; itemId: string }>> {
  const rows = await db.system(
    'privacy.deletion',
    (tx) => tx.named('feedback.find_by_email')<{ orgId: string; itemId: string }>`
      select org_id as "orgId", id as "itemId" from feedback_items
      where submitter->>'kind' = 'external' and lower(submitter->>'email') = lower(${email.trim()})
      order by created_at, id
      limit ${limit}`,
    { name: 'feedback.find_by_email' },
  )
  return rows
}

/**
 * Removes the name and email from the items `findFeedbackByEmail` finds, organisation by organisation, with one
 * `feedback.submitter_erased` audit row each (the operator, the ticket and the count). Returns how many it changed.
 */
export async function eraseFeedbackSubmitter(db: Db, audit: AuditSink, email: string, who: { operator: string; reason: string }): Promise<number> {
  const found = await findFeedbackByEmail(db, email)
  const byOrg = new Map<string, string[]>()
  for (const f of found) byOrg.set(f.orgId, [...(byOrg.get(f.orgId) ?? []), f.itemId])
  let changed = 0
  for (const [orgId, ids] of byOrg) {
    changed += await db.withOrg(
      orgId,
      async (tx) => {
        const rows = await tx.named('feedback.submitter_erase')<{ id: string }>`
          update feedback_items set submitter = submitter - 'name' - 'email' - 'personId' - 'agreedAt'
          where org_id = ${orgId} and id = any(${uuidArray(ids)}::uuid[]) and submitter->>'kind' = 'external'
          returning id`
        await audit.record(
          {
            action: 'feedback.submitter_erased',
            orgId,
            actor: { type: 'operator', id: who.operator },
            outcome: 'success',
            details: { items: rows.length, reason: who.reason.slice(0, 200) },
          },
          tx,
        )
        return rows.length
      },
      { name: 'feedback.submitter_erase' },
    )
  }
  return changed
}

// ---- exports ----

interface ItemExportRow {
  id: string
  org_id: string
  project_id: string
  number: number
  title: string
  body: string
  source: string
  submitter: Record<string, unknown>
  metadata: Record<string, unknown>
  status: string
  theme_id: string | null
  duplicate_of: string | null
  kind?: string | null
  errors?: unknown
  times?: number
  last_at?: Date | null
  alarm?: Record<string, unknown> | null
  created_at: Date
  updated_at: Date
}

const itemExport = (r: ItemExportRow, withTriage: boolean) => ({
  id: r.id,
  orgId: r.org_id,
  projectId: r.project_id,
  key: `FB-${r.number}`,
  number: r.number,
  title: r.title,
  body: r.body,
  source: r.source,
  submitter: r.submitter,
  metadata: r.metadata,
  status: r.status,
  // BTN-1: what an application's message has besides
  ...(withTriage ? { themeId: r.theme_id, duplicateOf: r.duplicate_of, kind: r.kind ?? null, errors: r.errors ?? [], times: r.times ?? 1, lastAt: iso(r.last_at ?? r.created_at), ...(r.alarm ? { alarm: r.alarm } : {}) } : {}),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
})

/** The organisation export's part: each project's items, themes and links under `specs/<project key>/`. */
export async function feedbackOrgPart(ctx: ExportPartContext): Promise<void> {
  const orgId = ctx.orgId
  if (!orgId) return
  const projects = await ctx.db.withOrg(
    orgId,
    (tx) => tx.named('feedback.export_projects')<{ id: string; key: string }>`
      select p.id, p.key from spec_projects p
      where p.org_id = ${orgId} and (exists (select 1 from feedback_items i where i.org_id = p.org_id and i.project_id = p.id)
        or exists (select 1 from feedback_themes t where t.org_id = p.org_id and t.project_id = p.id))
      order by p.key`,
    { name: 'feedback.export_projects' },
  )
  let items = 0
  let themes = 0
  for (const p of projects) {
    if (ctx.signal.aborted) return
    const out = await ctx.db.withOrg(
      orgId,
      async (tx) => ({
        items: await tx.named('feedback.export_items')<ItemExportRow>`
          select i.id, i.org_id, i.project_id, i.number, i.title, i.body, i.source, i.submitter, i.metadata, i.status, i.theme_id, i.duplicate_of, i.kind, i.errors, i.times, i.last_at, i.created_at, i.updated_at,
            (select jsonb_build_object('tool', a.tool, 'state', a.state, 'service', a.service, 'environment', a.environment, 'severity', a.severity, 'latestText', a.latest_text, 'link', a.link,
              'beganAt', a.began_at, 'resolvedAt', a.resolved_at, 'follows', a.follows, 'merges', a.merges,
              'others', (select jsonb_agg(jsonb_build_object('title', o ->> 't', 'state', o ->> 's', 'times', o -> 'n')) from jsonb_array_elements(a.others -> 'alarms') o))
              from feedback_alarms a where a.org_id = i.org_id and a.item_id = i.id) as alarm
          from feedback_items i where i.org_id = ${orgId} and i.project_id = ${p.id} order by i.number`,
        themes: await tx.named('feedback.export_themes')<Record<string, unknown>>`
          select id, org_id, project_id, number, title, description, status, type, priority, feature_id, assignee_id, brief, created_by, created_at, updated_at
          from feedback_themes where org_id = ${orgId} and project_id = ${p.id} order by number`,
        links: await tx.named('feedback.export_links')<Record<string, unknown>>`
          select id, org_id, project_id, from_kind, from_id, to_kind, to_id, url, title, created_by, created_at
          from feedback_links where org_id = ${orgId} and project_id = ${p.id} order by created_at, id`,
        quotes: await tx.named('feedback.export_quotes')<Record<string, unknown>>`
          select id, org_id, project_id, theme_id, item_id, text, start_offset, end_offset, created_by, created_at
          from feedback_quotes where org_id = ${orgId} and project_id = ${p.id} order by created_at, id`,
        cases: await tx.named('feedback.export_cases')<Record<string, unknown>>`
          select theme_id, org_id, project_id, state, to_char(later_on, 'YYYY-MM-DD') as later_on, problem, audience, value, measure, risks, do_nothing, figures,
            shipped_at, result, result_note, result_by, result_at, created_by, updated_by, created_at, updated_at
          from feedback_theme_cases where org_id = ${orgId} and project_id = ${p.id} order by created_at, theme_id`,
        decisions: await tx.named('feedback.export_decisions')<Record<string, unknown>>`
          select id, org_id, project_id, theme_id, decision, to_char(later_on, 'YYYY-MM-DD') as later_on, reason, decided_by, decided_at
          from feedback_theme_decisions where org_id = ${orgId} and project_id = ${p.id} order by decided_at, id`,
        answers: await tx.named('feedback.export_answers')<Record<string, unknown>>`
          select id, org_id, project_id, theme_id, answer, reason, to_char(look_again_on, 'YYYY-MM-DD') as look_again_on, work_item_id, spec_id, asked, suggested, decided_by, decided_at, ended_at, returned
          from feedback_theme_answers where org_id = ${orgId} and project_id = ${p.id} order by decided_at, id`,
        verdicts: await tx.named('feedback.export_verdicts')<Record<string, unknown>>`
          select id, org_id, project_id, theme_id, verdict, against, sentence, question, answer, back_days, back_version, rests_on, read, source, asked_by, made_at, checked_at
          from feedback_theme_verdicts where org_id = ${orgId} and project_id = ${p.id} order by made_at, id`,
      }),
      { name: 'feedback.export_project' },
    )
    const dir = `specs/${p.key}`
    ctx.archive.addRedactedJson(`${dir}/feedback.json`, out.items.map((r) => itemExport(r, true)))
    ctx.archive.addRedactedJson(
      `${dir}/themes.json`,
      out.themes.map((t) => ({
        id: t.id,
        orgId: t.org_id,
        projectId: t.project_id,
        key: `THM-${t.number as number}`,
        number: t.number,
        title: t.title,
        description: t.description,
        status: t.status,
        // FB-2's fields (labels are not exported, as for work items and test cases)
        type: t.type,
        priority: t.priority,
        featureId: t.feature_id,
        assigneeId: t.assignee_id,
        brief: t.brief,
        createdBy: t.created_by,
        createdAt: iso(t.created_at as Date),
        updatedAt: iso(t.updated_at as Date),
      })),
    )
    ctx.archive.addJson(
      `${dir}/feedback-links.json`,
      out.links.map((l) => ({
        id: l.id,
        orgId: l.org_id,
        projectId: l.project_id,
        fromKind: l.from_kind,
        fromId: l.from_id,
        toKind: l.to_kind,
        toId: l.to_id,
        url: l.url ?? null,
        title: l.title ?? null,
        createdBy: l.created_by,
        createdAt: iso(l.created_at as Date),
      })),
    )
    ctx.archive.addRedactedJson(
      `${dir}/feedback-quotes.json`,
      out.quotes.map((q) => ({
        id: q.id,
        orgId: q.org_id,
        projectId: q.project_id,
        themeId: q.theme_id,
        itemId: q.item_id,
        text: q.text,
        start: q.start_offset,
        end: q.end_offset,
        createdBy: q.created_by,
        createdAt: iso(q.created_at as Date),
      })),
    )
    // SCP-8: only a project that has cases gets the file
    if (out.cases.length > 0) {
      ctx.archive.addRedactedJson(
        `${dir}/theme-cases.json`,
        out.cases.map((c) => ({
          themeId: c.theme_id,
          orgId: c.org_id,
          projectId: c.project_id,
          state: c.state,
          laterOn: c.later_on,
          problem: c.problem,
          audience: c.audience,
          value: c.value,
          measure: c.measure,
          risks: c.risks,
          doNothing: c.do_nothing,
          figures: c.figures,
          shippedAt: iso(c.shipped_at as Date | null),
          result: c.result,
          resultNote: c.result_note,
          resultBy: c.result_by,
          resultAt: iso(c.result_at as Date | null),
          createdBy: c.created_by,
          updatedBy: c.updated_by,
          createdAt: iso(c.created_at as Date),
          updatedAt: iso(c.updated_at as Date),
          decisions: out.decisions
            .filter((d) => d.theme_id === c.theme_id)
            .map((d) => ({ id: d.id, decision: d.decision, laterOn: d.later_on, reason: d.reason, decidedBy: d.decided_by, decidedAt: iso(d.decided_at as Date) })),
        })),
      )
    }
    // FDB-2: what people decided should happen with the themes, the oldest first (only a project with a decision gets the file)
    if (out.answers.length > 0) {
      ctx.archive.addRedactedJson(
        `${dir}/theme-answers.json`,
        out.answers.map((a) => ({
          id: a.id,
          orgId: a.org_id,
          projectId: a.project_id,
          themeId: a.theme_id,
          answer: a.answer,
          reason: a.reason,
          lookAgainOn: a.look_again_on,
          workItemId: a.work_item_id,
          specId: a.spec_id,
          asked: a.asked,
          suggested: a.suggested,
          decidedBy: a.decided_by,
          decidedAt: iso(a.decided_at as Date),
          endedAt: iso(a.ended_at as Date | null),
          returned: a.returned,
        })),
      )
    }
    // FDB-1: every answer a theme got, the oldest first (only a project that has some gets the file)
    if (out.verdicts.length > 0) {
      ctx.archive.addRedactedJson(
        `${dir}/theme-verdicts.json`,
        out.verdicts.map((v) => ({
          id: v.id,
          orgId: v.org_id,
          projectId: v.project_id,
          themeId: v.theme_id,
          verdict: v.verdict,
          against: v.against,
          sentence: v.sentence,
          question: v.question,
          answer: v.answer,
          backDays: v.back_days,
          backVersion: v.back_version,
          restsOn: v.rests_on,
          read: v.read,
          source: v.source,
          askedBy: v.asked_by,
          madeAt: iso(v.made_at as Date),
          checkedAt: iso(v.checked_at as Date),
        })),
      )
    }
    items += out.items.length
    themes += out.themes.length
  }
  ctx.count('feedbackItems', items)
  ctx.count('feedbackThemes', themes)
}

/** A person's export part: the items they sent, organisation by organisation, oldest first. */
export async function feedbackPersonalPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('feedback.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'feedback.export_orgs' },
  )
  const items: ItemExportRow[] = []
  for (const { org_id } of orgs) {
    items.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('feedback.export_mine')<ItemExportRow>`
          select id, org_id, project_id, number, title, body, source, submitter, metadata, status, theme_id, duplicate_of, kind, errors, times, last_at, created_at, updated_at
          from feedback_items
          where org_id = ${tx.orgId} and submitter->>'kind' in ('member', 'api_token', 'mcp_client') and submitter->>'userId' = ${ctx.userId}
          order by created_at, id`,
        { name: 'feedback.export_mine', userId: ctx.userId },
      )),
    )
  }
  ctx.archive.addRedactedJson(
    'feedback.json',
    items.map((r) => itemExport(r, false)),
  )
  ctx.count('feedback', items.length)
}

let exportRegistered = false

/** Adds the `feedback` part to every organisation and personal export; once per process (main.ts, the worker role). */
export function registerFeedbackExportParts(): void {
  if (exportRegistered) return
  registerExportPart('org', FEEDBACK_EXPORT_PART, feedbackOrgPart)
  registerExportPart('personal', FEEDBACK_EXPORT_PART, feedbackPersonalPart)
  exportRegistered = true
}
