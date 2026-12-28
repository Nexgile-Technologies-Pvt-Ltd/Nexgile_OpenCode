/**
 * FDB-1: the verdicts of a theme as stored (`feedback_theme_verdicts`), and what a page is told of them
 * (docs/specs/feedback.md#what-a-theme-is).
 *
 * The newest row counts, the older ones are the history. The same answer found again (the same verdict, what the agent
 * would do and what it rests on) is written on the row that is there, with a new sentence and `checked_at`; another one is
 * a new row, and the project's activity says that the verdict changed.
 *
 * `rests_on` holds ids only. Their names and texts are read when they are shown, in the reader's own transaction, so a
 * document or an item that was deleted, or that this reader may not see, is not named. A requirement whose number is gone
 * is shown as its document.
 */
import type { OrgTx } from '@nexgile/db'
import {
  isFinalAgentJobStatus,
  THEME_VERDICT_LIMITS,
  type ThemeVerdict,
  type ThemeVerdictKind,
  type ThemeVerdictProblem,
  type ThemeVerdictRead,
  type ThemeVerdictRef,
  type ThemeVerdictState,
} from '@nexgile/platform-client'
import type { DecidedVerdict, VerdictRefId } from '@nexgile/spec-model/feedback-verdict'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { recordSpecsEvent } from '../specs/activity.ts'
import type { FeedbackEnv } from './service.ts'
import { uuidArray, type ThemeRow } from './store.ts'
import { REQUIREMENT_KINDS, placeLabel } from './verdict-candidates.ts'
import { digest, releaseLiveAt, type ThemeFacts } from './verdict-facts.ts'

export const THEME_VERDICT_KIND = 'theme_verdict'

export interface VerdictRow {
  id: string
  themeId: string
  verdict: ThemeVerdictKind
  against: boolean
  sentence: string
  question: string | null
  answer: ThemeVerdict['answer']
  backDays: number | null
  backVersion: string | null
  restsOn: VerdictRefId[]
  read: ThemeVerdictRead
  facts: string
  links: string
  rests: string
  source: 'agent' | 'rule'
  madeAt: Date
  checkedAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  v.id, v.theme_id as "themeId", v.verdict, v.against, v.sentence, v.question, v.answer, v.back_days as "backDays", v.back_version as "backVersion",
  v.rests_on as "restsOn", v.read, v.facts, v.links, v.rests, v.source, v.made_at as "madeAt", v.checked_at as "checkedAt"`

/** A theme's verdicts, the one that counts first. */
export async function verdictRows(tx: OrgTx, themeId: string, limit: number): Promise<VerdictRow[]> {
  return tx.named('feedback.verdict.rows')<VerdictRow>`
    select ${COLUMNS(tx)} from feedback_theme_verdicts v
    where v.org_id = ${tx.orgId} and v.theme_id = ${themeId}
    order by v.made_at desc, v.id desc limit ${limit}`
}

/** The word of each theme that has a verdict, for a list. */
export async function verdictWords(tx: OrgTx, themeIds: readonly string[]): Promise<Map<string, ThemeVerdictKind>> {
  if (themeIds.length === 0) return new Map()
  const rows = await tx.named('feedback.verdict.words')<{ themeId: string; verdict: ThemeVerdictKind }>`
    select distinct on (v.theme_id) v.theme_id as "themeId", v.verdict from feedback_theme_verdicts v
    where v.org_id = ${tx.orgId} and v.theme_id = any(${uuidArray(themeIds)}::uuid[])
    order by v.theme_id, v.made_at desc, v.id desc`
  return new Map(rows.map((r) => [r.themeId, r.verdict]))
}

// ---- what a verdict rests on, as it is now ----

interface RestedDocument {
  id: string
  kind: string
  name: string | null
  slug: string | null
  title: string
  markdown: string
  approved: boolean
}

const cut = (text: string, max: number): string => {
  const chars = [...text]
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`
}

/** The things the refs name, by `refKey`; what is deleted, or closed to this reader, is not in it. */
export async function readRefs(tx: OrgTx, refs: readonly VerdictRefId[]): Promise<Map<string, ThemeVerdictRef>> {
  const out = new Map<string, ThemeVerdictRef>()
  const documents = [...new Set(refs.flatMap((r) => (r.kind === 'requirement' ? [r.documentId] : [])))]
  const items = [...new Set(refs.flatMap((r) => (r.kind === 'work_item' ? [r.id] : [])))]
  const releases = [...new Set(refs.flatMap((r) => (r.kind === 'release' ? [r.id] : [])))]
  if (documents.length > 0) {
    const rows = await tx.named('feedback.verdict.rests_documents')<RestedDocument>`
      select d.id, d.kind, d.name, s.slug, coalesce(s.title, d.title) as title, d.markdown, (d.lock = 'approved' or d.approved_version_id is not null) as approved
      from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(documents)}::uuid[]) and d.deleted_at is null and s.deleted_at is null`
    for (const d of rows) {
      const anchors = refs.some((r) => r.kind === 'requirement' && r.documentId === d.id && r.anchor !== null) && (REQUIREMENT_KINDS as readonly string[]).includes(d.kind) ? sourceAnchorsOf(d.markdown, d.kind) : []
      for (const r of refs) {
        if (r.kind !== 'requirement' || r.documentId !== d.id) continue
        const place = r.anchor === null ? undefined : anchors.find((a) => a.id === r.anchor)
        out.set(refKey(r), {
          kind: 'requirement',
          documentId: d.id,
          documentKind: d.kind,
          specSlug: d.slug,
          name: d.name,
          anchor: place?.id ?? null,
          label: placeLabel(d.title, place?.id ?? null),
          text: cut(place?.text ?? d.title, 1_000),
          approved: d.approved,
        })
      }
    }
  }
  if (items.length > 0) {
    const rows = await tx.named('feedback.verdict.rests_items')<{ id: string; label: string; text: string; status: string; priority: string; type: string }>`
      select w.id, p.key || '-' || w.number as label, w.title as text, w.status, w.priority, w.type
      from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id left join specs s on s.org_id = w.org_id and s.id = w.spec_id
      where w.org_id = ${tx.orgId} and w.id = any(${uuidArray(items)}::uuid[]) and s.deleted_at is null`
    for (const w of rows) out.set(refKey({ kind: 'work_item', id: w.id }), { kind: 'work_item', ...w })
  }
  if (releases.length > 0) {
    const rows = await tx.named('feedback.verdict.rests_releases')<{ id: string; name: string; frozenAt: Date; releaseDate: string | null }>`
      select id, name, frozen_at as "frozenAt", to_char(release_date, 'YYYY-MM-DD') as "releaseDate" from spec_releases
      where org_id = ${tx.orgId} and id = any(${uuidArray(releases)}::uuid[]) and deleted_at is null and frozen_at is not null`
    for (const r of rows) out.set(refKey({ kind: 'release', id: r.id }), { kind: 'release', id: r.id, label: r.name, date: new Date(releaseLiveAt(r)).toISOString() })
  }
  return out
}

export const refKey = (r: VerdictRefId): string => (r.kind === 'requirement' ? `r:${r.documentId}:${r.anchor ?? ''}` : `${r.kind === 'release' ? 'v' : 'w'}:${r.id}`)

/** What the refs say now, as a digest: a requirement reworded or approved, an item moved on or gone changes it. */
export async function restedOn(tx: OrgTx, refs: readonly VerdictRefId[]): Promise<string> {
  const now = refs.length === 0 ? new Map<string, ThemeVerdictRef>() : await readRefs(tx, refs)
  return digest(refs.map((r) => {
    const ref = now.get(refKey(r))
    if (!ref) return [refKey(r), null]
    if (ref.kind === 'requirement') return [refKey(r), ref.text, ref.approved]
    if (ref.kind === 'work_item') return [refKey(r), ref.text, ref.status, ref.priority === 'urgent']
    return [refKey(r), ref.label, ref.date]
  }).sort())
}

export async function verdictsJson(tx: OrgTx, rows: readonly VerdictRow[]): Promise<ThemeVerdict[]> {
  const refs = await readRefs(tx, rows.flatMap((r) => r.restsOn))
  return rows.map((r) => ({
    id: r.id,
    verdict: r.verdict,
    against: r.against,
    sentence: r.sentence,
    question: r.question,
    answer: r.answer,
    back: r.backDays === null ? null : { days: r.backDays, version: r.backVersion },
    restsOn: r.restsOn.flatMap((ref) => refs.get(refKey(ref)) ?? []),
    read: { items: r.read.items ?? 0, itemsGiven: r.read.itemsGiven ?? 0, requirements: r.read.requirements ?? 0, workItems: r.read.workItems ?? 0 },
    source: r.source,
    madeAt: new Date(r.madeAt).toISOString(),
    checkedAt: new Date(r.checkedAt).toISOString(),
  }))
}

// ---- storing ----

export interface NewVerdict {
  decided: DecidedVerdict
  /** What was known when it was decided (`ThemeFacts.base` and `.links`: for the agent, when its prompt was made). */
  known: Pick<ThemeFacts, 'base' | 'links'>
  read: ThemeVerdictRead
  source: 'agent' | 'rule'
  jobId: string | null
  /** Who asked for it; null when it was worked out by itself. */
  askedBy: string | null
}

const sameRefs = (a: readonly VerdictRefId[], b: readonly VerdictRefId[]): boolean => {
  const keys = (list: readonly VerdictRefId[]) => list.map(refKey).sort().join(' ')
  return keys(a) === keys(b)
}

/** Whether `next` says the same as the verdict that is there: then nothing new is put in the history. */
export function saysTheSame(current: Pick<VerdictRow, 'verdict' | 'against' | 'answer' | 'backDays' | 'question' | 'restsOn'>, next: DecidedVerdict): boolean {
  return (
    current.verdict === next.verdict &&
    current.against === next.against &&
    current.answer === next.answer &&
    current.backDays === (next.back?.days ?? null) &&
    (next.verdict !== 'not_clear' || current.question === next.question) &&
    sameRefs(current.restsOn, next.restsOn)
  )
}

/** Writes a verdict of the theme, whose row the caller has locked. Answers whether it says something new. */
export async function storeVerdict(tx: OrgTx, env: Pick<FeedbackEnv, 'audit' | 'now' | 'log' | 'onActivityJob'>, theme: Pick<ThemeRow, 'id' | 'projectId' | 'number'>, v: NewVerdict): Promise<boolean> {
  const { decided: d } = v
  const at = new Date(env.now())
  const rests = await restedOn(tx, d.restsOn)
  const [current] = await verdictRows(tx, theme.id, 1)
  if (current && saysTheSame(current, d)) {
    await tx.named('feedback.verdict.refresh')`
      update feedback_theme_verdicts set sentence = ${d.sentence}, back_version = ${d.back?.version ?? null}, read = ${v.read as unknown as Record<string, unknown>}::jsonb,
        facts = ${v.known.base}, links = ${v.known.links}, rests = ${rests}, source = ${v.source}, job_id = ${v.jobId}, asked_by = ${v.askedBy}, checked_at = greatest(checked_at, ${at})
      where org_id = ${tx.orgId} and id = ${current.id}`
    return false
  }
  await tx.named('feedback.verdict.insert')`
    insert into feedback_theme_verdicts (id, org_id, project_id, theme_id, verdict, against, sentence, question, answer, back_days, back_version, rests_on, read, facts, links, rests, source, job_id, asked_by, made_at, checked_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${theme.projectId}, ${theme.id}, ${d.verdict}, ${d.against}, ${d.sentence}, ${d.question}, ${d.answer}, ${d.back?.days ?? null}, ${d.back?.version ?? null},
      (${{ refs: d.restsOn }}::jsonb) -> 'refs', ${v.read as unknown as Record<string, unknown>}::jsonb, ${v.known.base}, ${v.known.links}, ${rests}, ${v.source}, ${v.jobId}, ${v.askedBy},
      greatest(${at}::timestamptz, (select max(made_at) + interval '1 millisecond' from feedback_theme_verdicts where org_id = ${tx.orgId} and theme_id = ${theme.id})), ${at})`
  await recordSpecsEvent(tx, { audit: env.audit, ...(env.onActivityJob ? { onActivityJob: env.onActivityJob } : {}) }, {
    projectId: theme.projectId,
    verb: 'specs.feedback.verdict_changed',
    objectType: 'feedback_theme',
    objectId: theme.id,
    source: v.askedBy ? 'person' : 'system',
    actorUserId: v.askedBy,
    data: { projectId: theme.projectId, themeId: theme.id, number: theme.number, verdict: d.verdict, before: current?.verdict ?? null, by: v.source },
  })
  env.log?.info('What a feedback theme is was worked out', { event: 'feedback.verdict_changed', project_id: theme.projectId, theme_id: theme.id, verdict: d.verdict, by: v.source })
  return true
}

// ---- the state a page shows ----

interface LookRow {
  status: string
  errorCode: string | null
  finishedAt: Date | null
}

/** The newest job that looked into the theme. */
export async function newestLook(tx: OrgTx, themeId: string): Promise<LookRow | null> {
  const rows = await tx.named('feedback.verdict.look')<LookRow>`
    select status, error_code as "errorCode", finished_at as "finishedAt" from agent_jobs
    where org_id = ${tx.orgId} and kind = 'theme_verdict' and result ->> 'themeId' = ${themeId}::text
    order by created_at desc, id desc limit 1`
  return rows[0] ?? null
}

/** Why a look ended without a verdict, in the words a page knows. */
export function problemOf(look: Pick<LookRow, 'status' | 'errorCode'>): ThemeVerdictProblem | null {
  if (look.status === 'succeeded' || look.status === 'canceled' || !isFinalAgentJobStatus(look.status as Parameters<typeof isFinalAgentJobStatus>[0])) return null
  if (look.errorCode === 'no_ai_connection') return 'no_ai_connection'
  if (look.errorCode === 'no_verdict') return 'no_answer'
  // `cost_limit` of a job is its own small cap, not the organisation's day
  return 'failed'
}

/** What can be said now of a theme nobody looked into yet: the agent has no AI connection, or the day's limit is used up. */
export type AgentProblem = () => Promise<Extract<ThemeVerdictProblem, 'no_ai_connection' | 'cost_limit'> | null>

export async function verdictState(tx: OrgTx, themeId: string, agentProblem?: AgentProblem): Promise<ThemeVerdictState> {
  const [current] = await verdictRows(tx, themeId, 1)
  const look = await newestLook(tx, themeId)
  const pending = look !== null && look.finishedAt === null
  const [verdict = null] = current ? await verdictsJson(tx, [current]) : []
  if (pending) return { verdict, pending, problem: null }
  const newer = look !== null && (!current || new Date(look.finishedAt!).getTime() >= new Date(current.checkedAt).getTime())
  const problem = newer ? problemOf(look) : null
  // what stopped it then may be repaired since, and what stops it now needs no try to be told
  if (problem === 'no_ai_connection' || (!current && problem === null)) return { verdict, pending, problem: (await agentProblem?.()) ?? null }
  return { verdict, pending, problem }
}

export async function verdictHistory(tx: OrgTx, themeId: string): Promise<ThemeVerdict[]> {
  return verdictsJson(tx, await verdictRows(tx, themeId, THEME_VERDICT_LIMITS.history))
}
