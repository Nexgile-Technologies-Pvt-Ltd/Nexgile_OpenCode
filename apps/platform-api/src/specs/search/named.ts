/**
 * SPC-14: the things of a project that the search has no passages of, found by their name or their key: its feedback and
 * themes, releases and phases, change requests, sets of questions, automations, runs and bugs of tests, files and notes of
 * Knowledge, drawings, requests to other projects, urgent fixes, differences, and the projects themselves. Only the names are
 * looked at: each of these places has a search of its own for what stands in it.
 *
 * - For a person who is signed in: most of these places take no token.
 * - Everything here may be read by whoever sees the whole project (the roles of the module `authz`); the caller gives only such
 *   projects. A guest of a project (SGN-10) finds the kinds alone whose list is open to them (`GUEST_PROJECT_ROUTES`), so a new kind is
 *   closed to guests until its list is not. A file of Knowledge is asked for one by one, since somebody may have closed it (`readableKnowledgeFiles`), and
 *   the agent's draft of a drawing is seen by the person who asked for it.
 * - A place whose kill switch is off has no page that would open: the caller leaves out its kinds (`thingsOff`).
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { changeRequestKey, feedbackKey, SPECS_SEARCH_LIMITS, SPECS_SEARCH_NAMED_KINDS, themeKey, type RouteId, type SpecsSearchNamed, type SpecsSearchNamedKind } from '@nexgile/platform-client'
import { GUEST_PROJECT_ROUTES } from '../../authz/guest-project-routes.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { canBeName, isName, mayHold, namesSpec, plainName } from './names.ts'

/** The project of a result, as the search has read it. */
export interface NamedProject {
  id: string
  key: string
  name: string
  kind: string
  updatedAt: Date
  /** The person is a guest of it. */
  guest: boolean
}

interface Row {
  kind: SpecsSearchNamedKind
  id: string
  /** Null: a file of the organisation's own knowledge. */
  projectId: string | null
  number: number | null
  title: string
  updatedAt: Date
  /** A release that is not frozen yet. */
  isPlanned: boolean
}

/** The route that lists each kind: its kill switches are those of the page. */
const LISTED_BY: Readonly<Record<SpecsSearchNamedKind, RouteId>> = {
  project: 'specs.projects.list',
  knowledge: 'specs.knowledge.project.list',
  drawing: 'specs.drawings.list',
  feedback: 'specs.feedback.list',
  theme: 'specs.themes.list',
  release: 'specs.releases.list',
  phase: 'specs.phases.list',
  change_request: 'specs.changeRequests.list',
  question_set: 'specs.questionSets.list',
  automation: 'specs.automations.list',
  test_run: 'specs.testRuns.list',
  test_bug: 'specs.testBugs.list',
  project_request: 'specs.projectRequests.list',
  urgent_fix: 'specs.urgentFixes.list',
  difference: 'specs.differences.list',
}

/** The kinds whose place is switched off for the caller. */
export const thingsOff = (isOff: (route: RouteId) => boolean): SpecsSearchNamedKind[] => SPECS_SEARCH_NAMED_KINDS.filter((kind) => isOff(LISTED_BY[kind]))

/** The kinds whose list a guest of a project is refused: not even a name of them is said. The roadmap, where a phase opens, is for members too. */
const CLOSED_TO_GUESTS: ReadonlySet<SpecsSearchNamedKind> = new Set(SPECS_SEARCH_NAMED_KINDS.filter((kind) => kind === 'phase' || !GUEST_PROJECT_ROUTES.has(LISTED_BY[kind])))

/** What the database offers of each kind, and how many of one kind are shown. */
const READ_OF_KIND = 50
const SHOWN_OF_KIND = 5
/** Of so many items of feedback the names are read. */
const NEWEST_FEEDBACK = 20_000

/** The kinds that people name by a key: `FB-12`, also typed with a space or without a line. */
const KEYS: Partial<Record<SpecsSearchNamedKind, { prefix: string; keyOf(number: number): string }>> = {
  feedback: { prefix: 'FB', keyOf: feedbackKey },
  theme: { prefix: 'THM', keyOf: themeKey },
  change_request: { prefix: 'CR', keyOf: changeRequestKey },
  test_bug: { prefix: 'BUG', keyOf: (number) => `BUG-${number}` },
}
const KEY = /^([a-z]{2,3})[\s-]?([1-9]\d{0,8})$/i

/** The number typed for a kind whose keys have this prefix. */
export function typedKey(text: string): { kind: SpecsSearchNamedKind; number: number } | null {
  const m = KEY.exec(plainName(text))
  const kind = m && SPECS_SEARCH_NAMED_KINDS.find((k) => KEYS[k]?.prefix === m[1]!.toUpperCase())
  return kind ? { kind, number: Number(m[2]) } : null
}

const enc = encodeURIComponent

/** The web app's address of a thing (`apps/web/src/specs/paths.ts`). */
function pathOf(org: string, projectKey: string | null, row: Pick<Row, 'kind' | 'id' | 'number' | 'isPlanned'>): string {
  const specs = `/o/${enc(org)}/specs`
  if (projectKey === null) return `${specs}/knowledge/file/${row.id}`
  const base = `${specs}/${enc(projectKey)}`
  switch (row.kind) {
    case 'project':
      return base
    case 'knowledge':
      return `${base}/knowledge/${row.id}`
    case 'drawing':
      return `${base}/knowledge/drawings/${row.id}`
    case 'feedback':
      return `${base}/feedback/${feedbackKey(row.number!)}`
    case 'theme':
      return `${base}/feedback/themes/${themeKey(row.number!)}`
    case 'release':
      // one that is only planned holds nothing to read: its place is in the list
      return row.isPlanned ? `${base}/releases#release-${row.id}` : `${base}/releases/${row.id}`
    case 'phase':
      return `${base}/items/roadmap#phase-${row.id}`
    case 'change_request':
      return `${base}/changes/${changeRequestKey(row.number!)}`
    case 'question_set':
      return `${base}/question-sets/${row.id}`
    case 'automation':
      return `${base}/automations/${row.id}`
    case 'test_run':
      return `${base}/tests/runs/${row.id}`
    case 'test_bug':
      return `${base}/tests/bugs/${row.number}`
    case 'project_request':
      return `${base}/requests/${row.id}`
    case 'urgent_fix':
      return `${base}/urgent-fixes/${row.id}`
    case 'difference':
      return `${base}/differences/${row.number}`
  }
}

/** The rows of one kind whose name may hold what was typed, or whose number was. */
type Reads = (tx: OrgTx, of: { projects: SqlFragment; userId: string; holds(name: SqlFragment): SqlFragment; number: number | null }) => SqlFragment

const READS: Partial<Record<SpecsSearchNamedKind, Reads>> = {
  // a file of the organisation's own is no project's
  knowledge: (tx, { projects, holds }) => tx.fragment`
    select 'knowledge' as kind, t.id, t.project_id as "projectId", null::int as number, t.name as title, t.updated_at as "updatedAt" from knowledge_files t
    where t.org_id = ${tx.orgId} and (t.project_id is null or t.project_id = any(${projects})) and t.status <> 'deleted' and ${holds(tx.fragment`t.name`)}`,
  drawing: (tx, { projects, holds, userId }) => tx.fragment`
    select 'drawing' as kind, t.id, t.project_id as "projectId", null::int as number, t.title, t.updated_at as "updatedAt" from spec_drawings t
      left join spec_documents d on d.org_id = t.org_id and d.id = t.document_id left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where t.org_id = ${tx.orgId} and t.project_id = any(${projects}) and (t.document_id is null or (d.id is not null and d.deleted_at is null and s.deleted_at is null)) and ${holds(tx.fragment`t.title`)}
      and exists (select 1 from spec_drawing_versions v where v.org_id = t.org_id and v.drawing_id = t.id and (v.kept_at is not null or v.made_by = ${userId}::uuid))`,
  // an application can send any number of them: the names of the newest ones, and each one by its number
  feedback: (tx, { projects, holds, number }) => tx.fragment`
    select 'feedback' as kind, t.id, t.project_id as "projectId", t.number, t.title, t.updated_at as "updatedAt" from (
      select f.id, f.project_id, f.number, f.title, f.updated_at from feedback_items f where f.org_id = ${tx.orgId} and f.project_id = any(${projects})
      order by f.number = ${number}::int desc nulls last, f.number desc limit ${NEWEST_FEEDBACK}) t
    where t.number = ${number}::int or ${holds(tx.fragment`t.title`)}`,
  theme: (tx, { projects, holds, number }) => tx.fragment`
    select 'theme' as kind, t.id, t.project_id as "projectId", t.number, t.title, t.updated_at as "updatedAt" from feedback_themes t
    where t.org_id = ${tx.orgId} and t.project_id = any(${projects}) and (t.number = ${number}::int or ${holds(tx.fragment`t.title`)})`,
  release: (tx, { projects, holds }) => tx.fragment`
    select 'release' as kind, t.id, t.project_id as "projectId", null::int as number, t.name as title, t.updated_at as "updatedAt" from spec_releases t
    where t.org_id = ${tx.orgId} and t.project_id = any(${projects}) and t.deleted_at is null and ${holds(tx.fragment`t.name`)}`,
  phase: (tx, { projects, holds }) => tx.fragment`
    select 'phase' as kind, t.id, t.project_id as "projectId", null::int as number, t.name as title, t.updated_at as "updatedAt" from spec_project_phases t
    where t.org_id = ${tx.orgId} and t.project_id = any(${projects}) and ${holds(tx.fragment`t.name`)}`,
  change_request: (tx, { projects, holds, number }) => tx.fragment`
    select 'change_request' as kind, t.id, t.project_id as "projectId", t.number, t.title, t.updated_at as "updatedAt" from change_requests t
    where t.org_id = ${tx.orgId} and t.project_id = any(${projects}) and (t.number = ${number}::int or ${holds(tx.fragment`t.title`)})`,
  question_set: (tx, { projects, holds }) => tx.fragment`
    select 'question_set' as kind, t.id, t.project_id as "projectId", null::int as number, t.title, t.updated_at as "updatedAt" from question_sets t
    where t.org_id = ${tx.orgId} and t.project_id = any(${projects}) and ${holds(tx.fragment`t.title`)}`,
  automation: (tx, { projects, holds }) => tx.fragment`
    select 'automation' as kind, t.id, t.project_id as "projectId", null::int as number, t.name as title, t.updated_at as "updatedAt" from automations t
    where t.org_id = ${tx.orgId} and t.project_id = any(${projects}) and ${holds(tx.fragment`t.name`)}`,
  test_run: (tx, { projects, holds }) => tx.fragment`
    select 'test_run' as kind, t.id, t.project_id as "projectId", null::int as number, t.name as title, t.updated_at as "updatedAt" from test_runs t
    where t.org_id = ${tx.orgId} and t.project_id = any(${projects}) and t.deleted_at is null and ${holds(tx.fragment`t.name`)}`,
  test_bug: (tx, { projects, holds, number }) => tx.fragment`
    select 'test_bug' as kind, t.id, t.project_id as "projectId", t.number, coalesce(nullif(t.title, ''), split_part(t.description, E'\n', 1)) as title, t.updated_at as "updatedAt" from test_bugs t
    where t.org_id = ${tx.orgId} and t.project_id = any(${projects}) and t.deleted_at is null and (t.number = ${number}::int or ${holds(tx.fragment`coalesce(nullif(t.title, ''), split_part(t.description, E'\n', 1))`)})`,
  project_request: (tx, { projects, holds }) => tx.fragment`
    select 'project_request' as kind, t.id, case when t.project_id = any(${projects}) then t.project_id else t.to_project_id end as "projectId", null::int as number, t.title, t.updated_at as "updatedAt" from project_requests t
    where t.org_id = ${tx.orgId} and (t.project_id = any(${projects}) or t.to_project_id = any(${projects})) and ${holds(tx.fragment`t.title`)}`,
  urgent_fix: (tx, { projects, holds }) => tx.fragment`
    select 'urgent_fix' as kind, t.id, t.project_id as "projectId", null::int as number, t.body as title, t.updated_at as "updatedAt" from urgent_fixes t
    where t.org_id = ${tx.orgId} and t.project_id = any(${projects}) and ${holds(tx.fragment`t.body`)}`,
  difference: (tx, { projects, holds }) => tx.fragment`
    select 'difference' as kind, t.id, t.project_id as "projectId", t.number, t.question as title, t.updated_at as "updatedAt" from drift_differences t
    where t.org_id = ${tx.orgId} and t.project_id = any(${projects}) and ${holds(tx.fragment`t.question`)}`,
}

export interface NamedOptions {
  userId: string
  orgSlug: string
  /** The kinds that nobody is shown (`thingsOff`). */
  without: readonly SpecsSearchNamedKind[]
  /** Only these projects are asked for: neither the projects themselves nor what the organisation has of its own. */
  inProjects: boolean
}

/**
 * The things of `projects` whose name holds what was typed, or whose key it is: those with just this name or key first, then
 * the shortest names.
 */
export async function thingsNamed(tx: OrgTx, projects: readonly NamedProject[], text: string, options: NamedOptions): Promise<SpecsSearchNamed[]> {
  const typed = plainName(text)
  const key = typedKey(text)
  if (!key && !canBeName(typed)) return []
  const byId = new Map(projects.map((p) => [p.id, p]))
  const own = tx.fragment`${`{${projects.map((p) => p.id).join(',')}}`}::uuid[]`
  // somebody is a guest of an organisation, so of each of these projects, or of none
  const isGuest = projects.some((p) => p.guest)
  const kinds = SPECS_SEARCH_NAMED_KINDS.filter((kind) => READS[kind] !== undefined && !options.without.includes(kind) && !(isGuest && CLOSED_TO_GUESTS.has(kind)))
  const all = kinds
    .map((kind) => {
      const one = READS[kind]!(tx, {
        projects: own,
        userId: options.userId,
        holds: (name) => (canBeName(typed) ? mayHold(tx, name, typed) : tx.fragment`false`),
        number: key?.kind === kind ? key.number : null,
      })
      const isPlanned = kind === 'release' ? tx.fragment`exists (select 1 from spec_releases r where r.org_id = ${tx.orgId} and r.id = n.id and r.state = 'planned')` : tx.fragment`false`
      return tx.fragment`(select n.*, ${isPlanned} as "isPlanned" from (${one}) n order by length(n.title), n."updatedAt" desc, n.id limit ${READ_OF_KIND})`
    })
    .reduce<SqlFragment | null>((before, one) => (before ? tx.fragment`${before} union all ${one}` : one), null)
  const rows: Row[] = all ? await tx.readFilesAs({ userId: options.userId }, () => tx.named('specs.search.things')<Row>`${all}`) : []

  const known = rows.filter((r) => r.projectId === null || byId.has(r.projectId))
  const isKey = (r: Row) => key !== null && r.kind === key.kind && r.number === key.number
  const wanted = known.filter((r) => (r.projectId !== null || !options.inProjects) && (isKey(r) || namesSpec(r.title, typed)))
  const files = wanted.filter((r) => r.kind === 'knowledge')
  const readable = await readableKnowledgeFiles(tx, options.userId, files.map((r) => r.id))
  const found: Row[] = wanted.filter((r) => r.kind !== 'knowledge' || readable.has(r.id))
  if (!options.inProjects && !options.without.includes('project')) {
    for (const p of projects) if (plainName(p.key) === typed || (canBeName(typed) && namesSpec(p.name, typed))) found.push({ kind: 'project', id: p.id, projectId: p.id, number: null, title: p.name, isPlanned: false, updatedAt: p.updatedAt })
  }

  const isExact = (r: Row) => isKey(r) || isName(r.title, typed) || (r.kind === 'project' && plainName(byId.get(r.projectId!)!.key) === typed)
  const order = new Map(SPECS_SEARCH_NAMED_KINDS.map((kind, i) => [kind, i]))
  const ranked = found
    .map((row) => ({ row, exact: isExact(row) }))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.row.title.length - b.row.title.length || order.get(a.row.kind)! - order.get(b.row.kind)! || +new Date(b.row.updatedAt) - +new Date(a.row.updatedAt) || (a.row.id < b.row.id ? -1 : 1))
  const shown = new Map<SpecsSearchNamedKind, number>()
  const out: SpecsSearchNamed[] = []
  for (const { row, exact } of ranked) {
    const count = (shown.get(row.kind) ?? 0) + 1
    if (count > SHOWN_OF_KIND || out.length >= SPECS_SEARCH_LIMITS.named) continue
    shown.set(row.kind, count)
    const project = row.projectId === null ? null : byId.get(row.projectId)!
    const keyOf = KEYS[row.kind]?.keyOf
    out.push({
      kind: row.kind,
      objectId: row.id,
      projectId: project?.id ?? null,
      projectKey: project?.key ?? null,
      ...(project?.kind === 'programme' ? { programme: project.name } : {}),
      key: keyOf && row.number !== null ? keyOf(row.number) : null,
      // the text of an urgent fix and the question of a difference are longer than a name
      title: row.title.replace(/\s+/g, ' ').trim().slice(0, 300),
      exact,
      url: pathOf(options.orgSlug, project?.key ?? null, row),
      updatedAt: new Date(row.updatedAt).toISOString(),
    })
  }
  return out
}
