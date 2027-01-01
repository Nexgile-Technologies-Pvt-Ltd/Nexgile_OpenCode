/**
 * What somebody has to look at on a page (PGE-6), kind by kind, for one document or for several: the cards beside the page and the lines
 * of "Waits for you" (home-waits/read.ts) are read here, so they say the same.
 *
 * - Nothing is worked out: each kind is one query of what is stored, with the person's rights, in a savepoint of its own. One that fails is
 *   named as missing, and the others are there.
 * - A kind has its **causes** by their ids. They are what "Not now" was said to (answers.ts): with another cause the alert is there again.
 * - Whether a page is written and which criteria it has are facts of it (document-facts.ts), which `behind` says are older than its text.
 */
import type { OrgTx } from '@nexgile/db'
import { PAGE_ALERT_KINDS, PAGE_ALERT_LIMITS, type FindingKind, type PageAlert, type PageAlertKind, type SpecPhase } from '@nexgile/platform-client'
import { currentPhase, type SpecWorkflowState } from '@nexgile/spec-model/flows'
import { valueKey, valuesIn } from '@nexgile/spec-model/written-values'
import { DIFFERENCES_FLAG } from '../../drift/differences/env.ts'
import { waitsSql } from '../../drift/differences/store.ts'
import type { FlagKey } from '../../flags/registry.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { Logger } from '../../observability/logger.ts'
import { designWrittenAt } from '../design-behind.ts'
import { factsBehind } from '../document-facts.ts'
import { newerPages } from '../feature-designs/newer-page.ts'
import { finishedSpecs, isBehind, isUnwritten, readDesign } from '../feature-designs/store.ts'
import { canBeWalked } from '../review-walk/store.ts'
import { changedSources } from '../source-changes/rows.ts'
import { valuesElsewhere } from '../still-says.ts'
import { behindSources, summariesOn } from '../summaries/service.ts'
import { valuesShownOn } from '../value-changes/store.ts'
import { textWrittenAt } from '../version-text-at.ts'
import { uuidArray } from '../work-items/rules.ts'
import { cut } from '../home-waits/words.ts'
import { ofToday } from '../past-work/today.ts'

const TESTS_FLAG = 'specs.tests' satisfies FlagKey

type Facts<K extends PageAlertKind> = Omit<Extract<PageAlert, { kind: K }>, 'count' | 'since' | 'mayAct' | 'told'>
/** One alert of one page, whoever reads it. */
export type FoundAlert = { [K in PageAlertKind]: Facts<K> & { documentId: string; since: Date; causes: string[] } }[PageAlertKind]

export interface AlertsReader {
  /** The kinds that are switched on for them. */
  offers: ReadonlySet<PageAlertKind>
  userId: string
  /** Somebody with a part of the project (SGN-7): a question may quote a page that they do not see. */
  seesPart: boolean
  /** The page has the panel **A value changed** (SOU-3): what it lists is not said a second time by a card. */
  hasValuePanel?: boolean
  now: Date
}

export function alertsReader(deps: Pick<AppDeps, 'flags' | 'now'>, orgId: string, who: { userId: string; seesPart: boolean }): AlertsReader {
  const at = { orgId, userId: who.userId }
  const off = new Set<PageAlertKind>([
    ...(deps.flags.isEnabled(DIFFERENCES_FLAG, { orgId }) ? [] : (['difference', 'contradiction'] as const)),
    ...(deps.flags.isEnabled(TESTS_FLAG, at) ? [] : (['untested'] as const)),
    ...(summariesOn(deps, at) ? [] : (['summary_behind'] as const)),
  ])
  return { offers: new Set(PAGE_ALERT_KINDS.filter((kind) => !off.has(kind))), userId: who.userId, seesPart: who.seesPart, now: new Date(deps.now()) }
}

interface Question {
  tx: OrgTx
  projectId: string
  ids: readonly string[]
  reader: AlertsReader
}

const byDocument = <R extends { documentId: string }>(rows: readonly R[]): R[][] => [...Map.groupBy(rows, (r) => r.documentId).values()]

// ── the kinds ───────────────────────────────────────────────────────────────

async function differences({ tx, projectId, ids, reader }: Question): Promise<FoundAlert[]> {
  const rows = await tx.named('specs.alerts.differences')<{ documentId: string; id: string; number: number; question: string; since: Date; hasCode: boolean }>`
    select x.document_id as "documentId", d.id, d.number, d.question, d.since, 'code' = any(d.sides) as "hasCode"
    from drift_differences d
    join (select distinct difference_id, document_id from drift_difference_places where org_id = ${tx.orgId} and document_id = any(${uuidArray(ids)}::uuid[]) and gone_at is null) x on x.difference_id = d.id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and ${waitsSql(tx, projectId)}
    order by d.since, d.number`
  return [true, false].flatMap((hasCode) =>
    byDocument(rows.filter((r) => r.hasCode === hasCode)).map((own) => ({
      kind: hasCode ? ('difference' as const) : ('contradiction' as const),
      documentId: own[0]!.documentId,
      since: own[0]!.since,
      causes: own.map((r) => r.id),
      number: own[0]!.number,
      question: reader.seesPart ? null : cut(own[0]!.question, 300),
    })),
  )
}

const FINDINGS_ORDER = ['contradicts', 'differs', 'missing', 'unclear', 'twice'] as const satisfies readonly FindingKind[]

async function flags({ tx, ids }: Question): Promise<FoundAlert[]> {
  const rows = await tx.named('specs.alerts.flags')<{ documentId: string; id: string; finding: FindingKind; since: Date }>`
    select t.document_id as "documentId", t.id, t.kind as finding, t.created_at as since from spec_comment_threads t
    where t.org_id = ${tx.orgId} and t.document_id = any(${uuidArray(ids)}::uuid[]) and ${canBeWalked(tx)}
    order by t.created_at, t.id`
  return byDocument(rows).map((own) => ({
    kind: 'flags',
    documentId: own[0]!.documentId,
    since: own[0]!.since,
    causes: own.map((r) => r.id),
    threadId: own[0]!.id,
    kinds: FINDINGS_ORDER.map((kind) => ({ kind, count: own.filter((r) => r.finding === kind).length })).filter((k) => k.count > 0),
  }))
}

/**
 * A rule got another value and its code was not read for it, while other places still say the one it had (QAL-2). Somebody with a part of
 * the project hears of those on this page only: the others may be on pages that they do not see.
 */
async function valueElsewhere({ tx, projectId, ids, reader }: Question): Promise<FoundAlert[]> {
  const found = await valuesElsewhere(tx, projectId, ids)
  const seen = reader.seesPart ? found.map((v) => ({ ...v, places: v.places.filter((p) => p.documentId === v.documentId) })).filter((v) => v.places.length > 0) : found
  const inPanel = new Set<string>()
  const keyOf = (documentId: string, was: string, now: string | null) => [documentId, ...[was, now ?? ''].map((v) => valuesIn(v).map(valueKey).join() || v)].join('\n')
  if (reader.hasValuePanel) for (const id of new Set(seen.map((v) => v.documentId))) for (const { was, now } of await valuesShownOn(tx, projectId, id)) inPanel.add(keyOf(id, was, now))
  return byDocument(seen.filter((v) => !inPanel.has(keyOf(v.documentId, v.was, v.now)))).map((own) => {
    const first = own[0]!
    return {
      kind: 'value_elsewhere',
      documentId: first.documentId,
      since: new Date(Math.min(...own.map((v) => v.since.getTime()))),
      causes: own.flatMap((v) => v.places.map((p) => `${v.rule.id}:${v.was}:${p.id}`)),
      rule: cut(first.rule.name, 200),
      was: cut(first.was, PAGE_ALERT_LIMITS.valueChars),
      now: first.now === null ? null : cut(first.now, PAGE_ALERT_LIMITS.valueChars),
      others: own.length - 1,
      places: first.places.slice(0, PAGE_ALERT_LIMITS.places).map((p) => ({ on: p.on, name: cut(p.name, 200), page: p.page })),
    }
  })
}

/**
 * Not before it is late: a text that people still write needs no tests. It does once somebody agreed to it, builds it, or wrote a test for
 * one of its criteria. A requirement that is "not now" is left out, as in the number of the home (home-stages.ts).
 */
async function untested({ tx, projectId, ids }: Question): Promise<FoundAlert[]> {
  // the case of a criterion by its id (`offset 0` keeps it so): right after many tests were written, before PostgreSQL has counted the rows,
  // it read every case of the organisation for each spec instead, 9 seconds for 200 specs with 1,500 cases
  const oneCase = tx.fragment`select t.project_id, t.created_at from test_cases t where t.org_id = cc.org_id and t.id = cc.case_id and t.deleted_at is null and t.status = 'active' offset 0`
  const rows = await tx.named('specs.alerts.untested')<{ documentId: string; criteria: string[]; total: number; since: Date }>`
    select n.*, coalesce(n.agreed, n.built, n.tested_at, n.updated_at) as since from (
      select d.id as "documentId", d.updated_at, (s.workflow -> 'approvals' -> d.kind ->> 'approvedAt')::timestamptz as agreed,
        (select min(w.updated_at) from work_items w where w.org_id = s.org_id and w.spec_id = s.id and w.status in ('in_progress', 'in_review', 'done') and ${ofToday(tx)}) as built,
        (select min(c.created_at) from test_case_criteria cc cross join lateral (${oneCase}) c where cc.org_id = s.org_id and cc.spec_id = s.id) as tested_at,
        k.criteria, k.total
      from spec_documents d join specs s on s.org_id = d.org_id and s.id = d.spec_id and s.deleted_at is null
      cross join lateral (
        select count(*)::int as total, coalesce(array_agg(u.id order by u.at) filter (where not exists (
            select 1 from test_case_criteria cc cross join lateral (${oneCase}) c
            where cc.org_id = d.org_id and cc.spec_id = s.id and cc.criterion_id = u.id and c.project_id = ${projectId})), '{}') as criteria
        from unnest(d.criterion_ids) with ordinality u(id, at)
        where not exists (
          select 1 from requirement_scope x where x.org_id = d.org_id and x.document_id = d.id and x.anchor_gone_at is null and x.importance = 'not_now'
            and split_part(x.anchor, '~', 1) in (u.id, regexp_replace(u.id, '\\.[0-9]+$', '')))) k
      where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(ids)}::uuid[]) and d.deleted_at is null and d.kind = case s.type when 'bugfix' then 'bugfix' else 'requirements' end
    ) n where cardinality(n.criteria) > 0 and (n.agreed is not null or n.built is not null or n.tested_at is not null)`
  return rows.map((r) => ({ kind: 'untested', documentId: r.documentId, since: r.since, causes: r.criteria, criteria: r.criteria.slice(0, PAGE_ALERT_LIMITS.criteria).map((id) => id.slice(0, 200)), of: r.total }))
}

async function sourceChanged({ tx, ids }: Question): Promise<FoundAlert[]> {
  // one that changes once more is another change
  return byDocument(await changedSources(tx, ids)).map((own) => ({ kind: 'source_changed', documentId: own[0]!.documentId, since: own[0]!.since, causes: own.map((r) => `${r.id}:${new Date(r.since).getTime()}`) }))
}

/** What a one-page summary was made from (PGE-7), as the reader sees it. One that changes once more is another change. */
async function summaryBehind({ tx, projectId, ids, reader }: Question): Promise<FoundAlert[]> {
  const found = await behindSources(tx, { userId: reader.userId, projectId, seesPart: reader.seesPart }, ids)
  return found.map(({ documentId, since, sources }) => ({
    kind: 'summary_behind',
    documentId,
    since,
    causes: sources.map((s) => `${s.key}:${s.mark}`),
    titles: sources.flatMap((s) => (s.title === null ? [] : [cut(s.title, 300)])).slice(0, PAGE_ALERT_LIMITS.sources),
    gone: sources.filter((s) => s.title === null).length,
  }))
}

/**
 * The design of a spec whose requirements were written again after it was, and after it was approved, unless they say now what they said
 * then. A design into which only a changed value was put is as old as it was before that (design-behind.ts).
 */
async function olderThanRequirements({ tx, ids }: Question): Promise<FoundAlert[]> {
  const rows = await tx.named('specs.alerts.design_behind')<{ documentId: string; since: Date; revision: string; sourceId: string; sourceKind: 'requirements' | 'bugfix'; versionId: string | null }>`
    select d.id as "documentId", r.text_changed_at as since, r.revision::text as revision, r.id as "sourceId", r.kind as "sourceKind", v.id as "versionId"
    from spec_documents d
    join specs s on s.org_id = d.org_id and s.id = d.spec_id and s.deleted_at is null
    join spec_documents r on r.org_id = d.org_id and r.spec_id = s.id and r.kind = case s.type when 'bugfix' then 'bugfix' else 'requirements' end and r.deleted_at is null
    left join lateral (select max(a.created_at) as at from spec_phase_approvals a where a.org_id = d.org_id and a.spec_id = s.id and a.phase = 'design' and a.withdrawn_at is null) a on true
    cross join lateral (select ${designWrittenAt(tx)} as at) t
    left join lateral (
      select w.id, w.markdown_sha256 from spec_document_versions w where w.org_id = r.org_id and w.document_id = r.id and ${textWrittenAt(tx, tx.fragment`w`)} <= greatest(t.at, a.at) order by w.created_at desc, w.id desc limit 1) v on true
    where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(ids)}::uuid[]) and d.kind = 'design' and d.deleted_at is null and d.is_written
      and r.text_changed_at > greatest(t.at, a.at) and v.markdown_sha256 is distinct from r.markdown_sha256`
  return rows.map((r) => ({
    kind: 'design_behind',
    documentId: r.documentId,
    since: r.since,
    causes: [`${r.sourceId}:${r.revision}`],
    because: 'requirements',
    source: { documentId: r.sourceId, kind: r.sourceKind, versionId: r.versionId },
    spec: null,
  }))
}

/** WLK: the design of a feature of which nothing is built, and whose page says something else since (feature-designs/newer-page.ts). */
async function olderThanItsPage({ tx, projectId, ids }: Question): Promise<FoundAlert[]> {
  const out: FoundAlert[] = []
  for (const page of await newerPages(tx, projectId, { designIds: ids })) {
    const design = await readDesign(tx, page.designId)
    if (!design || (await isUnwritten(tx, design))) continue
    out.push({
      kind: 'design_behind',
      documentId: page.designId,
      since: page.since,
      causes: [`${page.featureId}:${page.revision}`],
      because: 'requirements',
      source: { documentId: page.featureId, kind: 'feature', name: page.featureName, versionId: page.versionId },
      spec: null,
    })
  }
  return out
}

/** The design of a feature, a part or a piece of the system that finished specs changed since (MAP-4). */
async function olderThanFinishedSpecs({ tx, projectId, ids }: Question): Promise<FoundAlert[]> {
  const designs = await tx.named('specs.alerts.designs')<{ id: string; scope: string }>`
    select id, design_scope as scope from spec_documents
    where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and kind = 'system_design' and design_scope in ('feature', 'service', 'module') and deleted_at is null and retired_at is null order by id`
  if (designs.length === 0) return []
  const wanted = new Set(designs.map((d) => d.id))
  const ofFeatures = designs.length > 1 && designs.some((d) => d.scope === 'feature') ? await finishedSpecs(tx, { projectId }) : []
  const alone = designs.length === 1 ? designs : designs.filter((d) => d.scope !== 'feature')
  const rows = [...ofFeatures, ...(alone.length === 0 ? [] : await finishedSpecs(tx, { designIds: alone.map((d) => d.id) }))]
  const out: FoundAlert[] = []
  for (const own of Map.groupBy(rows.filter((r) => isBehind(r) && wanted.has(r.designId!)), (r) => r.designId!).values()) {
    const documentId = own[0]!.designId!
    // what nobody wrote yet lacks all of them: a first text to write, and no alert
    const design = await readDesign(tx, documentId)
    if (!design || (await isUnwritten(tx, design))) continue
    out.push({
      kind: 'design_behind',
      documentId,
      since: new Date(Math.min(...own.map((r) => new Date(r.finishedAt).getTime()))),
      causes: own.map((r) => `${r.specId}:${r.finish}`),
      because: 'finished_specs',
      source: null,
      spec: { title: cut(own[0]!.title, 200), slug: own[0]!.slug },
    })
  }
  return out
}

/** One for each design: a finished spec is what changed the product, so it is named before the page of the feature. */
async function designBehind(q: Question): Promise<FoundAlert[]> {
  const bySpecs = await olderThanFinishedSpecs(q)
  const named = new Set(bySpecs.map((a) => a.documentId))
  return [...(await olderThanRequirements(q)), ...bySpecs, ...(await olderThanItsPage(q)).filter((a) => !named.has(a.documentId))]
}

/** Work items that were begun, or are done, with other words of these requirements than they have now (work-items/begun-with.ts). */
async function workBehind({ tx, ids }: Question): Promise<FoundAlert[]> {
  const rows = await tx.named('specs.alerts.work_behind')<{ documentId: string; id: string; key: string; title: string; isDone: boolean; since: Date; criteria: string[] }>`
    select d.id as "documentId", w.id, sp.key || '-' || w.number::text as key, left(w.title, 300) as title, w.status = 'done' as "isDone", k.since, k.criteria
    from spec_documents d
    join specs s on s.org_id = d.org_id and s.id = d.spec_id and s.deleted_at is null and d.kind = case s.type when 'bugfix' then 'bugfix' else 'requirements' end
    join (
      select x.spec_id, x.work_item_id, min(x.changed_at) as since, array_agg(x.criterion_id order by x.criterion_id) as criteria from work_item_requirement_words x
      where x.org_id = ${tx.orgId} and x.is_begun and x.changed_at is not null
        and x.spec_id in (select o.spec_id from spec_documents o where o.org_id = ${tx.orgId} and o.id = any(${uuidArray(ids)}::uuid[]))
      group by x.spec_id, x.work_item_id) k on k.spec_id = s.id
    join work_items w on w.org_id = d.org_id and w.id = k.work_item_id and w.spec_id = s.id and w.status <> 'canceled' and ${ofToday(tx)}
    join spec_projects sp on sp.org_id = w.org_id and sp.id = w.project_id
    where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(ids)}::uuid[]) and d.deleted_at is null
    order by w.status = 'done', w.number`
  return byDocument(rows).map((own) => ({
    kind: 'work_behind',
    documentId: own[0]!.documentId,
    since: new Date(Math.min(...own.map((r) => r.since.getTime()))),
    // an item is one thing to look at; another criterion of it is another cause
    causes: own.map((r) => `${r.id}:${r.criteria.join(',')}`),
    items: own.slice(0, PAGE_ALERT_LIMITS.workItems).map(({ key, title, isDone }) => ({ key, title, isDone })),
  }))
}

/**
 * The document of the spec's phase of now: somebody wrote it (a plan has no such fact: one that was edited is written) and left it alone,
 * nothing waits in it, and nobody was asked, approved a step or sent it back. Whoever reads it leaves out a page with a heavier alert that
 * speaks against it (`AGAINST_READY`).
 */
async function ready({ tx, ids, reader }: Question): Promise<FoundAlert[]> {
  const quiet = new Date(reader.now.getTime() - PAGE_ALERT_LIMITS.quietMinutes * 60_000)
  const rows = await tx.named('specs.alerts.ready')<{ documentId: string; kind: SpecPhase; workflow: SpecWorkflowState; since: Date; reopened: number }>`
    select d.id as "documentId", d.kind, s.workflow, d.updated_at as since, (select count(*)::int from spec_phase_reopens o where o.org_id = s.org_id and o.spec_id = s.id and o.phase = d.kind) as reopened
    from spec_documents d join specs s on s.org_id = d.org_id and s.id = d.spec_id and s.deleted_at is null
    where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(ids)}::uuid[]) and d.deleted_at is null and d.lock = 'none' and d.updated_at <= ${quiet}
      and (d.is_written or (d.kind = 'tasks' and d.revision > 1))
      and not exists (select 1 from spec_review_requests q where q.org_id = s.org_id and q.spec_id = s.id and q.phase = d.kind and q.closed_at is null)
      and not exists (select 1 from spec_phase_approvals a where a.org_id = s.org_id and a.spec_id = s.id and a.phase = d.kind and a.withdrawn_at is null)
      and not exists (select 1 from spec_phase_reopens o where o.org_id = s.org_id and o.spec_id = s.id and o.phase = d.kind and o.cause = 'sent_back' and o.created_at >= d.updated_at)
      and not exists (select 1 from spec_suggestions g where g.org_id = d.org_id and g.document_id = d.id and g.status = 'pending')`
  return rows.flatMap((r) => (currentPhase(r.workflow) === r.kind ? [{ kind: 'ready' as const, documentId: r.documentId, since: r.since, causes: [`${r.kind}:${r.reopened}`], phase: r.kind }] : []))
}

/** What is not settled speaks against approving it. */
const AGAINST_READY: ReadonlySet<PageAlertKind> = new Set(['difference', 'contradiction', 'flags', 'source_changed', 'design_behind'])

/** `ready` is first: what speaks against it is then looked for only on the pages that could be. */
const READ: ReadonlyArray<{ kinds: readonly PageAlertKind[]; read: (q: Question) => Promise<FoundAlert[]> }> = [
  { kinds: ['ready'], read: ready },
  { kinds: ['difference', 'contradiction'], read: differences },
  { kinds: ['flags'], read: flags },
  { kinds: ['value_elsewhere'], read: valueElsewhere },
  { kinds: ['untested'], read: untested },
  { kinds: ['source_changed'], read: sourceChanged },
  { kinds: ['summary_behind'], read: summaryBehind },
  { kinds: ['work_behind'], read: workBehind },
  { kinds: ['design_behind'], read: designBehind },
]

// ── all of them ─────────────────────────────────────────────────────────────

export interface AlertsEnv {
  logger: Pick<Logger, 'warn'>
  /** Tests only: throws for the kind that should fail. */
  beforeKind?(kind: PageAlertKind): void
}

export interface FoundAlerts {
  /** The heaviest first, for each page. */
  items: FoundAlert[]
  missing: PageAlertKind[]
}

/** The alerts of these documents of one project, before anybody's "Not now". `only`: of these kinds. */
export async function findAlerts(env: AlertsEnv, tx: OrgTx, projectId: string, ids: readonly string[], reader: AlertsReader, only?: ReadonlySet<PageAlertKind>): Promise<FoundAlerts> {
  const out: FoundAlerts = { items: [], missing: [] }
  if (ids.length === 0) return out
  for (const { kinds, read } of READ) {
    const offered = kinds.filter((kind) => reader.offers.has(kind))
    const asked = offered.filter((kind) => only === undefined || only.has(kind))
    const isAsked = asked.length > 0
    // what nobody asked for is read all the same where a page could be ready: it speaks against it
    const wanted = isAsked ? asked : offered.filter((kind) => AGAINST_READY.has(kind))
    const pages = isAsked ? ids : out.items.filter((a) => a.kind === 'ready').map((a) => a.documentId)
    if (wanted.length === 0 || pages.length === 0) continue
    await tx.named('specs.alerts.begin')`savepoint page_alert`
    try {
      for (const kind of wanted) env.beforeKind?.(kind)
      const found = await read({ tx, projectId, ids: pages, reader })
      await tx.named('specs.alerts.end')`release savepoint page_alert`
      out.items.push(...found)
    } catch (err) {
      await tx.named('specs.alerts.undo')`rollback to savepoint page_alert`
      env.logger.warn('A part of what is open on a page could not be read', { event: 'specs.alerts.failed', kind: wanted[0], project_id: projectId, err })
      out.missing.push(...wanted)
    }
  }
  // nobody is told that a page is ready while it is not known what is open on it
  const isUnsure = out.missing.some((kind) => AGAINST_READY.has(kind))
  const against = new Set(out.items.filter((a) => AGAINST_READY.has(a.kind)).map((a) => a.documentId))
  out.items = out.items
    .filter((a) => (a.kind !== 'ready' || (!isUnsure && !against.has(a.documentId))) && (only === undefined || only.has(a.kind)))
    .sort((a, b) => PAGE_ALERT_KINDS.indexOf(a.kind) - PAGE_ALERT_KINDS.indexOf(b.kind))
  if (only !== undefined) out.missing = out.missing.filter((kind) => only.has(kind))
  return out
}

/** Whether what is known of these pages is older than their text (document-facts.ts). */
export async function isAnyBehind(tx: OrgTx, ids: readonly string[]): Promise<boolean> {
  if (ids.length === 0) return false
  const rows = await tx.named('specs.alerts.behind')<{ one: number }>`select 1 as one from spec_documents d where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(ids)}::uuid[]) and ${factsBehind(tx)} limit 1`
  return rows.length > 0
}
