/**
 * How each requirement of a page stands with each case (DPH-3): answered by these criteria, an open question, not needed
 * (who said so, and why), missing, or nobody looked yet.
 *
 * `requirement_case_states` holds up to two rows for one case of one requirement: what an agent found and what a person
 * said. An agent only ever writes its own, so **what a person said is never overwritten**; taking it back shows again what
 * the agent had found. Which one counts ({@link countsOf}):
 * - a person's "not needed", always: it is never asked again;
 * - a person's question, until an agent finds the criteria that answer it;
 * - else what the agent found last.
 *
 * What was said about a case that is switched off or deleted stays, and is there again when the case is
 * (`docs/specs/templates.md`, "The cases").
 */
import type { OrgTx } from '@nexgile/db'
import { REQUIREMENT_CASE_LIMITS, type CasedRequirementStates, type DocumentCaseStates, type PutCaseStateBody, type RequirementCaseState } from '@nexgile/platform-client'
import { casedRequirementsOf, hasCases, type CasedCriterion, type CasedRequirement } from '@nexgile/spec-model/cased-requirements'
import { casesOfWords } from '@nexgile/spec-model/requirement-cases'
import { sameAnchorWords } from '@nexgile/spec-model/source-anchors'
import { parseStableRequirementId } from '@nexgile/spec-model'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { casesOfRow, type CasesForProject } from './list.ts'
import { readSha, requirementSha, type AnsweringCriterion } from './rows.ts'

const L = REQUIREMENT_CASE_LIMITS

/** A row as the page's one query answers it. */
interface StateRow {
  id: string
  anchor: string
  caseId: string
  state: 'answered' | 'question' | 'not_needed' | 'missing'
  criteria: AnsweringCriterion[]
  reason: string
  threadId: string | null
  source: 'agent' | 'person'
  textSha: string | null
  byName: string | null
  at: string
}

export interface CasedPage extends CasesForProject {
  projectId: string
  specId: string | null
  kind: string
  revision: number
  requirements: CasedRequirement[]
  /** The rows of a requirement's case, by {@link keyOf}. */
  rows: ReadonlyMap<string, StateRow[]>
}

/** What says how a case stands: enough to count it (`depth/facts.ts`). */
export type CountedRow = Pick<StateRow, 'state' | 'criteria' | 'source' | 'at'>

export const keyOf = (anchor: string, caseId: string) => `${anchor} ${caseId}`

/** The page, its project's list and what was said, in one query. 404 for a document that is gone; a kind without cases has no requirements. */
export async function readCasedPage(tx: OrgTx, documentId: string): Promise<CasedPage> {
  const [row] = await tx.named('specs.case_states.page')<{ projectId: string; specId: string | null; kind: string; markdown: string | null; revision: number; settings: unknown; own: unknown; organisation: unknown; states: StateRow[] }>`
    select d.project_id as "projectId", d.spec_id as "specId", d.kind, d.markdown, d.revision::float8 as revision, p.settings, own.entries as own, org.entries as organisation,
      coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'anchor', s.anchor, 'caseId', s.case_id, 'state', s.state, 'criteria', s.criteria, 'reason', case when s.thread_id is null or t.id is not null then s.reason else '' end, 'threadId', t.id, 'source', s.source,
          'textSha', s.text_sha, 'byName', case s.source when 'person' then (select left(u.display_name, 200) from users u where u.id = s.decided_by) end, 'at', to_char(s.decided_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) order by s.decided_at desc, s.id desc)
        from requirement_case_states s
        -- the words of a question are the comment's: whoever may not read that comment (one for members only) does not read them here
        left join spec_comment_threads t on t.org_id = s.org_id and t.id = s.thread_id
        where s.org_id = d.org_id and s.document_id = d.id and s.anchor_gone_at is null), '[]'::jsonb) as states
    from spec_documents d
    left join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
    left join requirement_case_lists own on own.org_id = d.org_id and own.project_id = d.project_id
    left join requirement_case_lists org on org.org_id = d.org_id and org.project_id is null
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null`
  if (!row) throw new ApiError('not_found')
  const { projectId, specId, kind, revision } = row
  // a guest's own transaction opens neither the project, nor its list, nor what was said: the function answers for their document, without who and why
  if (tx.guestUserId) {
    const [open] = await tx.named('specs.case_states.guest')<Pick<typeof row, 'settings' | 'own' | 'organisation' | 'states'>>`select settings, own, organisation, states from guest_requirement_cases(${documentId}::uuid)`
    if (!open) throw new ApiError('not_found')
    Object.assign(row, open)
  }
  return { projectId, specId, kind, revision, ...casesOfRow(row), requirements: hasCases(kind) ? casedRequirementsOf(row.markdown ?? '', kind) : [], rows: Map.groupBy(row.states, (s) => keyOf(s.anchor, s.caseId)) }
}

/** Which of the rows counts (the newest first). */
export function countsOf<Row extends CountedRow>(rows: readonly Row[] | undefined): Row | null {
  if (!rows) return null
  const said = rows.find((r) => r.source === 'person')
  const found = rows.find((r) => r.source === 'agent')
  if (said?.state === 'not_needed' || !found) return said ?? null
  if (said && !(answeredBy(found).length > 0 && found.at > said.at)) return said
  return found
}

/** The criteria of an answer that are still in the text. */
const answeredBy = (row: CountedRow): string[] => (row.state === 'answered' ? [...new Set(row.criteria.filter((c) => !c.gone).map((c) => c.anchor))] : [])

/** What the row that counts says now: an answer is missing again once every criterion that gave it was taken out of the text. */
export const saysNow = (row: CountedRow): CountedRow['state'] => (row.state === 'answered' && answeredBy(row).length === 0 ? 'missing' : row.state)

const NOTHING = { state: 'unchecked', criteria: [], reason: null, source: null, byName: null, at: null, threadId: null, isOutdated: false } as const

/** How one requirement stands with the cases that are on. */
export function statesOf(page: Pick<CasedPage, 'cases' | 'rows'>, requirement: CasedRequirement): RequirementCaseState[] {
  let sha: string | null = null
  const own = new Set(requirement.criteria.map((c) => c.anchor))
  const shaOf = (row: StateRow) => (row.state === 'answered' && row.criteria.some((c) => !c.gone && !own.has(c.anchor)) ? readSha(requirement, row.criteria) : (sha ??= requirementSha(requirement)))
  const appliesTo = casesOfWords({ title: requirement.title, story: requirement.story, criteria: requirement.criteria.map((c) => c.text) })
  return page.cases.map((one): RequirementCaseState => {
    const applies = appliesTo(one.id)
    const row = countsOf(page.rows.get(keyOf(requirement.anchor, one.id)))
    if (!row) return { caseId: one.id, applies, ...NOTHING, criteria: [] }
    return {
      caseId: one.id,
      state: saysNow(row),
      applies,
      criteria: answeredBy(row),
      reason: row.reason || null,
      source: row.source,
      byName: row.byName,
      at: row.at,
      threadId: row.state === 'question' ? row.threadId : null,
      isOutdated: row.source === 'agent' && row.textSha !== null && row.textSha !== shaOf(row),
    }
  })
}

const requirementJson = (page: CasedPage, requirement: CasedRequirement): CasedRequirementStates => ({
  anchor: requirement.anchor,
  title: requirement.title,
  criteria: requirement.criteria.length,
  cases: statesOf(page, requirement),
})

/** The whole page, for whoever shows it. */
export async function documentCaseStates(tx: OrgTx, documentId: string, enabled: boolean): Promise<DocumentCaseStates & { projectId: string }> {
  const page = await readCasedPage(tx, documentId)
  return {
    projectId: page.projectId,
    enabled,
    revision: page.revision,
    cases: page.cases.map(({ id, isOwn, name, question }) => ({ id, isOwn, name, question })),
    requirements: page.requirements.map((r) => requirementJson(page, r)),
  }
}

/** The requirement a page showed: by its number while the words are the same or the number is its own for good, else by its words. */
function findCased(requirements: readonly CasedRequirement[], place: { anchor: string; title: string }): CasedRequirement | null {
  const own = requirements.find((r) => r.anchor === place.anchor)
  if (own && (sameAnchorWords(own.title, place.title) || parseStableRequirementId(own.anchor))) return own
  const same = requirements.filter((r) => sameAnchorWords(r.title, place.title))
  return same.length === 1 ? same[0]! : null
}

const stale = (message: string, details: Record<string, unknown>) => new ApiError('stale_revision', message, { details })

/** The numbers of the page (`depth/facts.ts`) are added up again by whoever counts next. Its document is locked. */
const countAgain = (tx: OrgTx, documentId: string) => tx.named('specs.case_states.count_again')`update spec_documents set depth_revision = null where org_id = ${tx.orgId} and id = ${documentId}`

/** The page with its document locked: no requirement moves in its text meanwhile. */
async function lockPage(tx: OrgTx, documentId: string): Promise<CasedPage> {
  await tx.named('specs.case_states.lock')`select 1 from spec_documents where org_id = ${tx.orgId} and id = ${documentId} for no key update`
  return readCasedPage(tx, documentId)
}

/**
 * What a person says of one case of one requirement: not needed and why, a question, or (null) nothing any more. 404 for a case that the
 * project's list does not have now; 409 `stale_revision` when the requirement is gone or somebody said something else since.
 */
export async function putCaseState(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, caseId: string, body: PutCaseStateBody): Promise<CasedRequirementStates & { projectId: string }> {
  const page = await lockPage(tx, documentId)
  if (!page.cases.some((c) => c.id === caseId)) throw new ApiError('not_found')
  const requirement = findCased(page.requirements, body.requirement)
  if (!requirement) throw stale('The requirement is not there any more, or its text is not saved yet: look again in a moment.', { reason: 'requirement_gone', anchor: body.requirement.anchor })
  const rows = page.rows.get(keyOf(requirement.anchor, caseId)) ?? []
  const said = rows.filter((r) => r.source === 'person')
  const reason = body.reason ? await enforceText(tx, body.reason, L.reasonChars) : ''
  const answer = async () => ({ projectId: page.projectId, ...requirementJson(await readCasedPage(tx, documentId), requirement) })
  // the same said twice: it is so already
  if (body.state === null ? said.length === 0 : said[0]?.state === body.state && said[0].reason === reason && said[0].threadId === (body.threadId ?? null)) return answer()
  const shown = countsOf(rows)
  if ((shown?.at ?? null) !== body.from) throw stale('Somebody said something else about this case since: look at it again.', { reason: 'state_changed', at: shown?.at ?? null })
  if (body.threadId) await requireThread(tx, documentId, body.threadId)
  await tx.named('specs.case_states.take_back')`delete from requirement_case_states where org_id = ${tx.orgId} and id = any(${uuids(said.map((r) => r.id))}::uuid[])`
  if (body.state !== null) {
    const at = new Date(ctx.now())
    await tx.named('specs.case_states.say')`
      insert into requirement_case_states (id, org_id, project_id, document_id, anchor, anchor_text, case_id, state, reason, thread_id, source, text_sha, decided_by, decided_at, created_at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${page.projectId}, ${documentId}, ${requirement.anchor}, ${requirement.title}, ${caseId}, ${body.state}, ${reason}, ${body.threadId ?? null}, 'person', ${requirementSha(requirement)}, ${actor.userId}, ${at}, ${at})`
  }
  await countAgain(tx, documentId)
  await recordSpecsEvent(tx, ctx, {
    projectId: page.projectId,
    ...(page.specId ? { specId: page.specId } : {}),
    documentId,
    verb: 'specs.requirement_case.said',
    objectType: 'spec_document',
    objectId: documentId,
    ...eventActor(actor),
    data: { project_id: page.projectId, anchor: requirement.anchor, case_id: caseId, state: body.state ?? 'open' },
    meta: actor.meta,
  })
  return answer()
}

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

async function requireThread(tx: OrgTx, documentId: string, threadId: string): Promise<void> {
  const [thread] = await tx.named('specs.case_states.thread')<{ id: string }>`select id from spec_comment_threads where org_id = ${tx.orgId} and document_id = ${documentId} and id = ${threadId}`
  if (!thread) throw new ApiError('validation_failed', 'The comment is not on this page.', { details: [{ path: 'threadId', message: 'is not a comment of this page' }] })
}

// ── what an agent found ─────────────────────────────────────────────────────

/** What recording needs of the service: where an event goes, and the time. */
export type CasesContext = Pick<SpecsContext, 'audit' | 'onActivityJob' | 'now'>

/** What an agent found for one case of one requirement, read with these words (`requirementSha`). */
export interface FoundCase {
  anchor: string
  caseId: string
  state: 'answered' | 'question' | 'not_needed' | 'missing'
  /** The criteria that answer it, by their numbers in the text that was read: its own, or ones of another requirement of the page that hold for it too. */
  criteria?: readonly string[]
  /** Why it is not needed, or what is asked. */
  reason?: string
  threadId?: string | null
  /** What only suggestions have yet: criteria that answer the case once they are accepted, or the whole requirement. */
  suggested?: { requirement: CasedRequirement; criteria: readonly CasedCriterion[]; isWhole: boolean }
}

export interface RecordedCases {
  /** Rows written. */
  recorded: number
  /** Left out: the case is not on the list, the requirement is gone, or it was written anew since it was read. */
  skipped: number
}

interface FoundRow {
  anchor: string
  text: string
  caseId: string
  state: string
  threadId: string | null
  isWhole: boolean
  [more: string]: unknown
}

/** Who finds that a case is asked about already does not say in which comment: the one that was named before stays, as long as it is open. */
async function keepThreads(tx: OrgTx, documentId: string, rows: readonly FoundRow[]): Promise<void> {
  const asked = rows.filter((r) => r.state === 'question' && r.threadId === null)
  if (asked.length === 0) return
  const before = await tx.named('specs.case_states.asked_in')<{ anchor: string; text: string; caseId: string; threadId: string }>`
    select s.anchor, s.anchor_text as text, s.case_id as "caseId", s.thread_id as "threadId" from requirement_case_states s
      join spec_comment_threads t on t.org_id = s.org_id and t.id = s.thread_id and t.status = 'open'
    where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.source = 'agent' and s.state = 'question' and s.case_id = any(${`{${[...new Set(asked.map((r) => r.caseId))].join(',')}}`}::text[])
    order by s.decided_at desc, s.id desc`
  for (const r of asked) r.threadId = before.find((b) => b.caseId === r.caseId && b.text === r.text && (r.isWhole || b.anchor === r.anchor))?.threadId ?? null
}

/**
 * Keeps what an agent found about the requirements of a page. An answer counts only with a criterion that is in the text,
 * also under another requirement of the page (a rule for all of them stands once); one without is `missing`, and so is
 * "not needed" without a reason. A requirement whose words are other ones than those that were read (`read`, by anchor)
 * is left out. What a person said stays as it is. What is only suggested yet (`suggested`) is kept with it, and counts
 * once the suggestion is accepted.
 */
export async function recordFoundCases(tx: OrgTx, ctx: CasesContext, actor: SpecsChangeActor, documentId: string, found: readonly FoundCase[], read?: ReadonlyMap<string, string>): Promise<RecordedCases> {
  const page = await lockPage(tx, documentId)
  const byAnchor = new Map(page.requirements.map((r) => [r.anchor, { requirement: r, sha: requirementSha(r) }]))
  const known = new Set(page.cases.map((c) => c.id))
  const written = page.requirements.flatMap((r) => r.criteria)
  const rows = new Map<string, FoundRow>()
  for (const f of found) {
    const isWhole = f.suggested?.isWhole === true
    const at = isWhole ? { requirement: f.suggested!.requirement, sha: requirementSha(f.suggested!.requirement) } : byAnchor.get(f.anchor)
    if (!at || !known.has(f.caseId) || (read && !isWhole && read.get(f.anchor) !== at.sha)) continue
    const inText = f.state === 'answered' && !isWhole ? written.filter((c) => f.criteria?.includes(c.anchor)) : []
    // as if they had been taken out of the text: they answer the case from the moment on in which a suggestion brings their words (`followRememberedAnchors`)
    const later = f.state === 'answered' ? (f.suggested?.criteria ?? []).map(({ anchor, text }) => ({ anchor, text, gone: true as const })) : []
    const criteria = [...inText, ...later].slice(0, L.criteria)
    const reason = f.state === 'answered' || f.state === 'missing' ? '' : await enforceText(tx, Array.from((f.reason ?? '').replace(/\s+/g, ' ').trim()).slice(0, L.reasonChars).join(''), L.reasonChars)
    const state = (f.state === 'answered' && criteria.length === 0) || (f.state === 'not_needed' && reason === '') ? 'missing' : f.state
    const sha = later.length > 0 && inText.length === 0 ? requirementSha(f.suggested!.requirement) : isWhole ? at.sha : readSha(at.requirement, inText)
    rows.set(`${isWhole} ${keyOf(f.anchor, f.caseId)}`, { id: Bun.randomUUIDv7(), anchor: f.anchor, text: at.requirement.title, caseId: f.caseId, state, criteria, reason, threadId: f.threadId ?? null, sha, isWhole })
  }
  if (rows.size === 0) return { recorded: 0, skipped: found.length }
  const at = new Date(ctx.now())
  await keepThreads(tx, documentId, [...rows.values()])
  const v = { v: [...rows.values()] }
  await tx.named('specs.case_states.found_before')`
    delete from requirement_case_states s using jsonb_to_recordset((${v}::jsonb) -> 'v') as c(anchor text, text text, "caseId" text, "isWhole" boolean)
    where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.source = 'agent' and s.case_id = c."caseId"
      and case when c."isWhole" then s.anchor_gone_at is not null and s.gone_sha is null and s.anchor_text = c.text else s.anchor_gone_at is null and s.anchor = c.anchor end`
  await tx.named('specs.case_states.found')`
    insert into requirement_case_states (id, org_id, project_id, document_id, anchor, anchor_text, anchor_gone_at, case_id, state, criteria, reason, thread_id, source, text_sha, decided_by, decided_at, created_at)
    select c.id, ${tx.orgId}, ${page.projectId}, ${documentId}, c.anchor, c.text, case when c."isWhole" then ${at}::timestamptz end, c."caseId", c.state, c.criteria, c.reason,
      (select t.id from spec_comment_threads t where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and t.id = c."threadId"), 'agent', c.sha, ${actor.userId}, ${at}, ${at}
    from jsonb_to_recordset((${v}::jsonb) -> 'v') as c(id uuid, anchor text, text text, "caseId" text, state text, criteria jsonb, reason text, "threadId" uuid, sha text, "isWhole" boolean)`
  await countAgain(tx, documentId)
  const count = (state: string) => [...rows.values()].filter((r) => r.state === state).length
  await recordSpecsEvent(tx, ctx, {
    projectId: page.projectId,
    ...(page.specId ? { specId: page.specId } : {}),
    documentId,
    verb: 'specs.requirement_case.checked',
    objectType: 'spec_document',
    objectId: documentId,
    ...eventActor(actor),
    data: {
      project_id: page.projectId,
      requirements: new Set([...rows.values()].map((r) => r.anchor)).size,
      answered: count('answered'),
      questions: count('question'),
      not_needed: count('not_needed'),
      missing: count('missing'),
    },
    meta: actor.meta,
  })
  return { recorded: rows.size, skipped: found.length - rows.size }
}

