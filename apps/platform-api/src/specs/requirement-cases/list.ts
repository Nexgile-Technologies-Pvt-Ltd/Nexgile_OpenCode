/**
 * The list of cases that every requirement goes through (DPH-3, docs/specs/templates.md "The cases"). The 13 of the product are
 * `@nexgile/spec-model/requirement-cases`; `requirement_case_lists` (migration 0576) holds what a project or an
 * organisation made of them. A project without a list of its own follows its organisation's, and an organisation without
 * one the product's.
 *
 * **{@link casesFor} is the one way to the list.** The agent, the check, the page and the counter ask it, and none of them
 * has cases of its own: a case that is switched off is gone for all of them from the next page on.
 *
 * - A change sends the whole list with the version it was made from. The same list once more changes nothing; another
 *   version answers 409 `stale_revision`, so that nobody takes away unseen what somebody else just saved.
 * - An own case that is no longer in the list is deleted. It is kept beside the list and comes back with its id, and with
 *   it everything that was said about it (`requirement_case_states`).
 * - Each change is an event of the project (`specs.requirement_cases.updated|reset`) or in the audit log of the organisation
 *   (`specs.org_requirement_cases.updated|reset`): how many cases, never their words.
 */
import type { OrgTx } from '@nexgile/db'
import { REQUIREMENT_CASE_LIMITS, RequirementCaseEntry, type PutOrgRequirementCasesBody, type PutRequirementCasesBody, type RequirementCaseList } from '@nexgile/platform-client'
import { DEFAULT_SPEC_LANGUAGE, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { CASE_TEXTS, caseListProblem, casesGuide, casesOf, isProductCase, REQUIREMENT_CASE_IDS, REQUIREMENT_CASES, type CaseEntry, type ProjectCase } from '@nexgile/spec-model/requirement-cases'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { getProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { projectWritingStandard, writingStandardOf } from '../templates.ts'
import { readSetting } from '../../stored-setting.ts'

const L = REQUIREMENT_CASE_LIMITS
/** The id of an own case: whoever adds one makes it. */
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** The stored entries that can be read; one that no longer fits is left out, and the case is asked with our words. */
export function storedCases(stored: unknown): CaseEntry[] | null {
  if (!Array.isArray(stored)) return null
  return stored.flatMap((entry) => {
    const read = readSetting(RequirementCaseEntry, entry).result
    return read.success ? [read.data as CaseEntry] : []
  })
}

export interface CasesForProject {
  /** The language of the project's documents, in which the cases are asked. */
  language: SpecLanguage
  /** The cases that are on, in the project's order. */
  cases: ProjectCase[]
}

/** What {@link casesFor} answers, from a row that has both lists and the project's settings already. */
export function casesOfRow(row: { settings: unknown; own: unknown; organisation: unknown }): CasesForProject {
  const { language } = writingStandardOf(row.settings)
  return { language, cases: casesOf(storedCases(row.own) ?? storedCases(row.organisation), language).filter((c) => c.on) }
}

/**
 * The cases that a requirement of this project goes through now, in its order and in the language of its documents. The one
 * list for whoever writes, checks, shows or counts.
 */
export async function casesFor(tx: OrgTx, projectId: string): Promise<CasesForProject> {
  const [row] = await tx.named('specs.requirement_cases.for')<{ settings: unknown; own: unknown; organisation: unknown }>`
    select p.settings, own.entries as own, org.entries as organisation
    from spec_projects p
    left join requirement_case_lists own on own.org_id = p.org_id and own.project_id = p.id
    left join requirement_case_lists org on org.org_id = p.org_id and org.project_id is null
    where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  return casesOfRow(row ?? { settings: null, own: null, organisation: null })
}

/** The list as an agent reads it before it writes requirements; empty when every case is switched off. */
export async function casesGuideFor(tx: OrgTx, projectId: string): Promise<string> {
  const { cases, language } = await casesFor(tx, projectId)
  return casesGuide(cases, language)
}

// ── reading and changing it ─────────────────────────────────────────────────

interface ListRow {
  id: string
  projectId: string | null
  entries: unknown
  deleted: unknown
  revision: number
  updatedAt: Date
  updatedByName: string | null
}

type DeletedCase = RequirementCaseList['deleted'][number]

const wordsOfCase = (c: Pick<ProjectCase, 'name' | 'question' | 'example' | 'notNeeded'>) => ({ name: c.name, question: c.question, example: c.example, notNeeded: c.notNeeded })

/** The deleted own cases of a row, as strictly as they were written. */
const deletedOf = (row: ListRow | undefined): DeletedCase[] =>
  Array.isArray(row?.deleted) ? row.deleted.flatMap((c: unknown) => (typeof c === 'object' && c !== null && 'id' in c && 'name' in c && 'question' in c ? [{ example: '', notNeeded: '', ...c } as DeletedCase] : [])) : []

/** The rows of the project's list and of its organisation's. */
async function rowsOf(tx: OrgTx, projectId: string | null): Promise<{ own: ListRow | undefined; organisation: ListRow | undefined }> {
  const rows = await tx.named('specs.requirement_cases.rows')<ListRow>`
    select l.id, l.project_id as "projectId", l.entries, l.deleted, l.revision, l.updated_at as "updatedAt",
      (select left(u.display_name, 200) from users u where u.id = l.updated_by) as "updatedByName"
    from requirement_case_lists l where l.org_id = ${tx.orgId} and (l.project_id is null or l.project_id = ${projectId}::uuid)`
  return { own: projectId ? rows.find((r) => r.projectId === projectId) : undefined, organisation: rows.find((r) => r.projectId === null) }
}

interface Stand {
  language: SpecLanguage
  from: RequirementCaseList['from']
  /** The row whose entries hold; none for the product's list. */
  holds: ListRow | undefined
  /** The row that a change writes. */
  row: ListRow | undefined
  entries: CaseEntry[] | null
  version: string
  above: RequirementCaseList['above']
}

async function standOf(tx: OrgTx, projectId: string | null): Promise<Stand> {
  const language = projectId ? (await projectWritingStandard(tx, projectId)).language : DEFAULT_SPEC_LANGUAGE
  const { own, organisation } = await rowsOf(tx, projectId)
  const hasOrganisation = storedCases(organisation?.entries) !== null
  const [from, holds] = storedCases(own?.entries) ? (['project', own] as const) : hasOrganisation ? (['organisation', organisation] as const) : (['product', undefined] as const)
  return {
    language,
    from,
    holds,
    row: projectId ? own : organisation,
    entries: storedCases(holds?.entries),
    version: `${from}:${holds?.revision ?? 0}`,
    above: from === 'project' ? (hasOrganisation ? 'organisation' : 'product') : from === 'organisation' ? 'product' : null,
  }
}

/** The list of a project, or of the organisation (`projectId` null). */
export async function readCaseList(tx: OrgTx, projectId: string | null, enabled: boolean): Promise<RequirementCaseList> {
  const { language, from, holds, row, entries, version, above } = await standOf(tx, projectId)
  const cases = casesOf(entries, language)
  const there = new Set(cases.map((c) => c.id))
  return {
    enabled,
    from,
    above,
    version,
    language,
    cases,
    deleted: deletedOf(row).filter((c) => !there.has(c.id)).slice(0, L.deleted),
    updatedAt: holds?.updatedAt.toISOString() ?? null,
    updatedByName: holds?.updatedByName ?? null,
  }
}

/** One change of a list of cases at a time in the organisation: a project's list is made from its organisation's. */
const lockLists = (tx: OrgTx) => tx.named('specs.requirement_cases.lock')`select pg_advisory_xact_lock(hashtextextended(${`requirement_case_lists:${tx.orgId}`}, 0))`

const invalid = (message: string, path: string, says: string) => new ApiError('validation_failed', message, { details: [{ path, message: says }] })

/**
 * The entries as they are kept. The words of ours that somebody sent as they are say nothing: the case keeps following
 * ours, in any language. A case of ours that was left out is on, at the end, as one of a newer version is.
 */
function asStored(sent: readonly RequirementCaseEntry[], language: SpecLanguage): CaseEntry[] {
  const ours = new Map<string, (typeof REQUIREMENT_CASES)[number]['texts'][SpecLanguage]>(REQUIREMENT_CASES.map((c) => [c.id, c.texts[language]]))
  const entries = [...sent, ...REQUIREMENT_CASE_IDS.filter((id) => !sent.some((e) => e.id === id)).map((id) => ({ id, on: true }) as RequirementCaseEntry)]
  return entries.map((entry) => {
    const own = ours.get(entry.id)
    const out: CaseEntry = { id: entry.id, on: entry.on }
    for (const key of CASE_TEXTS) {
      const words = entry[key]
      if (words !== undefined && words !== (own?.[key] ?? '')) out[key] = words
    }
    return out
  })
}

/** 400 with the place of what is wrong; 422 `limit_reached` past 20 own cases. */
function requireSound(ctx: SpecsContext, entries: readonly CaseEntry[], language: SpecLanguage): void {
  const unknown = entries.findIndex((e) => !isProductCase(e.id) && !UUID.test(e.id))
  if (unknown >= 0) throw invalid('There is no such case.', `cases.${unknown}.id`, 'is neither a case of the product nor an own one')
  const problem = caseListProblem(entries, language)
  if (!problem) return
  if (problem.code === 'too_many') {
    const [limit, max] = ['own_cases_per_list' as const, L.own]
    ctx.onLimit?.(limit)
    throw new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.`, { details: { limit, max } })
  }
  const at = `cases.${problem.index}`
  switch (problem.code) {
    case 'name_missing':
      throw invalid('A case needs a name.', `${at}.name`, 'must not be empty')
    case 'question_missing':
      throw invalid('A case needs a question.', `${at}.question`, 'must not be empty')
    case 'name_twice':
      throw invalid('Two cases have the same name.', `${at}.name`, 'is the name of another case')
  }
}

const requireVersion = (stand: Stand, version: string | undefined) => {
  if (version !== undefined && version !== stand.version) {
    throw new ApiError('stale_revision', 'Somebody changed this list since you opened it: look at it again, then change it.', { details: { version: stand.version } })
  }
}

const numbersOf = (cases: readonly ProjectCase[]) => ({ cases: cases.length, on: cases.filter((c) => c.on).length, own: cases.filter((c) => c.isOwn).length, reworded: cases.filter((c) => c.isReworded).length })

async function record(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string | null, what: 'updated' | 'reset', data: ReturnType<typeof numbersOf> | null): Promise<void> {
  if (projectId) {
    const at = { projectId, objectType: 'spec_project', objectId: projectId, ...eventActor(actor), meta: actor.meta } as const
    if (data) await recordSpecsEvent(tx, ctx, { ...at, verb: 'specs.requirement_cases.updated', data: { project_id: projectId, ...data } })
    else await recordSpecsEvent(tx, ctx, { ...at, verb: 'specs.requirement_cases.reset', data: { project_id: projectId } })
    return
  }
  const entry = {
    orgId: tx.orgId,
    actor: { type: 'user' as const, id: actor.userId },
    target: { type: 'organization' as const, id: tx.orgId },
    outcome: 'success' as const,
    requestId: actor.meta?.requestId ?? null,
    ip: actor.meta?.ip ?? null,
    userAgent: actor.meta?.userAgent ?? null,
  }
  if (what === 'updated' && data) await ctx.audit.record({ ...entry, action: 'specs.org_requirement_cases.updated', details: data }, tx)
  else await ctx.audit.record({ ...entry, action: 'specs.org_requirement_cases.reset', details: {} }, tx)
}

/** Writes the entries (null: the list above holds again); what is no longer there of the own cases goes beside the list. */
async function write(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string | null, stand: Stand, entries: CaseEntry[] | null): Promise<void> {
  const kept = new Set((entries ?? []).map((e) => e.id))
  const gone = casesOf(stand.entries, stand.language).filter((c) => c.isOwn && !kept.has(c.id)).map((c): DeletedCase => ({ id: c.id, ...wordsOfCase(c) }))
  const deleted = [...gone, ...deletedOf(stand.row).filter((c) => !kept.has(c.id) && !gone.some((g) => g.id === c.id))].slice(0, L.deleted)
  const at = new Date(ctx.now())
  const stored = entries === null ? null : JSON.stringify(entries)
  if (stand.row) {
    await tx.named('specs.requirement_cases.update')`
      update requirement_case_lists set entries = ${stored}::text::jsonb, deleted = ${JSON.stringify(deleted)}::text::jsonb, revision = revision + 1, updated_by = ${actor.userId}, updated_at = ${at}
      where org_id = ${tx.orgId} and id = ${stand.row.id}`
  } else {
    await tx.named('specs.requirement_cases.insert')`
      insert into requirement_case_lists (id, org_id, project_id, entries, deleted, updated_by, created_at, updated_at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${projectId}, ${stored}::text::jsonb, ${JSON.stringify(deleted)}::text::jsonb, ${actor.userId}, ${at}, ${at})`
  }
}

/** A live project of the organisation (locked), or 404. */
async function requireProject(tx: OrgTx, projectId: string): Promise<void> {
  if (!(await getProject(tx, projectId, { forUpdate: true }))) throw new ApiError('not_found')
}

async function save(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string | null, version: string, sent: readonly RequirementCaseEntry[]): Promise<RequirementCaseList> {
  const stand = await standOf(tx, projectId)
  const entries = asStored(sent, stand.language)
  requireSound(ctx, entries, stand.language)
  const cases = casesOf(entries, stand.language)
  // the same list once more, or one that says what holds anyway: nothing to do, whatever version it was made from
  if (Bun.deepEquals(cases, casesOf(stand.entries, stand.language))) return readCaseList(tx, projectId, true)
  requireVersion(stand, version)
  await write(tx, ctx, actor, projectId, stand, entries)
  await record(tx, ctx, actor, projectId, 'updated', numbersOf(cases))
  return readCaseList(tx, projectId, true)
}

/** Saves a project's own list; from then on it no longer follows its organisation's. */
export async function putProjectCases(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: PutRequirementCasesBody): Promise<RequirementCaseList> {
  await lockLists(tx)
  await requireProject(tx, projectId)
  return save(tx, ctx, actor, projectId, body.version, body.cases)
}

/** The project follows its organisation's list again, or ours. */
export async function resetProjectCases(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, version?: string): Promise<RequirementCaseList> {
  await lockLists(tx)
  await requireProject(tx, projectId)
  return reset(tx, ctx, actor, projectId, version)
}

async function reset(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string | null, version?: string): Promise<RequirementCaseList> {
  const stand = await standOf(tx, projectId)
  if (stand.from === (projectId ? 'project' : 'organisation')) {
    requireVersion(stand, version)
    await write(tx, ctx, actor, projectId, stand, null)
    await record(tx, ctx, actor, projectId, 'reset', null)
  }
  return readCaseList(tx, projectId, true)
}

/** Saves the organisation's list: every project without one of its own follows it at once. With `fromProjectId` it is that project's, which follows it from then on. */
export async function putOrgCases(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, body: PutOrgRequirementCasesBody): Promise<RequirementCaseList> {
  await lockLists(tx)
  if (!body.fromProjectId) return save(tx, ctx, actor, null, body.version, body.cases ?? [])
  await requireProject(tx, body.fromProjectId)
  const given = await standOf(tx, body.fromProjectId)
  if (given.from !== 'project') return readCaseList(tx, null, true)
  const saved = await save(tx, ctx, actor, null, body.version, (given.entries ?? []) as RequirementCaseEntry[])
  await reset(tx, ctx, actor, body.fromProjectId)
  return saved
}

/** The list of the product holds again for the organisation, and for the projects that follow it. */
export async function resetOrgCases(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, version?: string): Promise<RequirementCaseList> {
  await lockLists(tx)
  return reset(tx, ctx, actor, null, version)
}

/** SPJ-1: a copy of a project gets its list, with the deleted cases, whose ids stand in what was said about its requirements. */
export async function copyProjectCases(tx: OrgTx, from: string, to: string, userId: string, at: Date): Promise<number> {
  const [row] = await tx.named('specs.requirement_cases.copy')<{ entries: unknown }>`
    insert into requirement_case_lists (id, org_id, project_id, entries, deleted, updated_by, created_at, updated_at)
    select ${Bun.randomUUIDv7()}, l.org_id, ${to}, l.entries, l.deleted, ${userId}, ${at}, ${at}
    from requirement_case_lists l where l.org_id = ${tx.orgId} and l.project_id = ${from} and l.entries is not null
    on conflict (org_id, project_id) where project_id is not null do nothing
    returning entries`
  return storedCases(row?.entries)?.length ?? 0
}
