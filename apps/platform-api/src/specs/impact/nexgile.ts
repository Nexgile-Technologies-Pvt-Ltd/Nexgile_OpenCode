/**
 * What Nexgile has on the code a report touches (IMP-1 step 3), for the whole organisation: what looks wrong there and
 * whether it is kept on purpose (IMP-7), rules whose evidence is in
 * the files, with whether a test holds them (IMP-2), their features and those that link the files, designs, open specs and their work items on the same features,
 * the test cases of the rules, and the other projects that are connected to the same repositories. Each entry keeps the
 * project it is in; who may see it is decided when the report is read (`read.ts`).
 */
import type { OrgTx } from '@nexgile/db'
import { IMPACT_LIMITS, type ImpactTarget, type ImpactWay } from '@nexgile/platform-client'
import { ACCEPTED_LINKS } from '../../testing/rule-rows.ts'
import { linksCovering } from '../design-docs/linking.ts'
import { openSpecs } from '../overlaps/store.ts'
import { RULES, wordingKey } from '../rule-certainty.ts'
import { placesInFiles, warnedOf, type Warned, type WarnedPlace } from '../open-points/warned.ts'
import { uuidArray } from '../work-items/rules.ts'
import { groupOf, inOrder, keyOf, nearness, type StoredEntry, type StoredGroup, type TouchedFiles } from './join.ts'
import type { Starts } from './starts.ts'

/** Connections of other projects to one of the repositories that are looked through. */
const CONNECTIONS = 60

export type NexgileGroups = Record<'oddities' | 'rules' | 'features' | 'designs' | 'specs' | 'work_items' | 'test_cases' | 'projects', StoredGroup>

interface Project {
  id: string
  key: string
  name: string
}

const cut = (text: string) => (Array.from(text).length > IMPACT_LIMITS.textChars ? `${Array.from(text).slice(0, IMPACT_LIMITS.textChars - 1).join('')}…` : text)

export type NearRules = Map<string, { row: RuleRow; steps: number; how: ImpactWay }>

/**
 * The places in these files that the rules of the features rest on, for a `with`: `place`. Each table is read once, for the reason
 * that `CODE_OF_RULES` gives.
 */
export const RULE_PLACES = (tx: OrgTx, touched: TouchedFiles) => {
  const files = [...touched].flatMap(([repository, paths]) => [...paths.keys()].map((path) => ({ repository, path })))
  return tx.fragment`
    given as (select * from jsonb_to_recordset((${{ files }}::jsonb) -> 'files') as g(repository uuid, path text)),
    code as materialized (
      select x.source_id, c.project_id, c.git_repository_id, coalesce(x.now_path, x.path) as path, coalesce(x.now_line_from, x.line_from) as line_from, coalesce(x.now_line_to, x.line_to) as line_to
      from given g
      join spec_project_repositories c on c.org_id = ${tx.orgId} and c.git_repository_id = g.repository
      join requirement_source_code x on x.org_id = c.org_id and x.repository_id = c.id and coalesce(x.now_path, x.path) = g.path and x.state in ('unchecked', 'checked', 'changed')
    ), sources as materialized (
      select s.id, s.document_id, s.anchor from requirement_sources s
      where s.org_id = ${tx.orgId} and s.id = any(array(select source_id from code)) and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null
    ), place as materialized (
      select d.project_id, x.project_id as project_of_repository, s.document_id, s.anchor, x.git_repository_id, x.path, x.line_from, x.line_to
      from code x join sources s on s.id = x.source_id
      join spec_documents d on d.org_id = ${tx.orgId} and d.id = s.document_id and d.kind = 'feature' and d.deleted_at is null and d.retired_at is null
    )`
}

/** The rules the spec changes, and those that rest on lines of files that are touched, each by its nearest place. */
export async function rulesTouched(tx: OrgTx, changedRules: ReadonlySet<string>, touched: TouchedFiles): Promise<NearRules> {
  const rows = await tx.named('specs.impact.rules')<RuleRow>`
    with ${RULE_PLACES(tx, touched)}
    select r.id, r.document_id as "documentId", r.ref, r.text, p.git_repository_id as "gitRepositoryId", p.path, p.line_from as "from", p.line_to as "to"
    from (${RULES(tx, tx.fragment`f.document_id in (select document_id from place) or f.id = any(${uuidArray([...changedRules])}::uuid[])`)}) r
    left join place p on p.document_id = r.document_id and p.anchor = r.anchor
    where p.path is not null or r.id = any(${uuidArray([...changedRules])}::uuid[])
    order by r.document_id, r.position, r.id, p.path, p.line_from, p.line_to`
  const near: NearRules = new Map()
  for (const row of rows) {
    const at = row.gitRepositoryId && nearness(touched, row.gitRepositoryId, row.path!, { from: row.from!, to: row.to! })
    const found = changedRules.has(row.id) ? { row, steps: 0, how: 'changes' as const } : at ? { row, steps: at.steps, how: at.inside ? ('evidence' as const) : ('same_file' as const) } : null
    const known = near.get(row.id)
    if (found && (!known || (known.how === 'same_file' && found.how === 'evidence') || (known.how === found.how && found.steps < known.steps))) near.set(row.id, found)
  }
  return near
}

/** `oddities`: whether the organisation has them (`specs.oddities`). `testsInCode`: how many pieces of test code reach the code of a rule; a rule that is not in it was not looked at. */
export async function nexgileGroups(tx: OrgTx, spec: { id: string; projectId: string }, starts: Pick<Starts, 'changedRules' | 'linkedFeatures'>, touched: TouchedFiles, testsInCode: ReadonlyMap<string, number>, opts: { oddities: boolean } = { oddities: true }): Promise<{ groups: NexgileGroups; rulesWithoutTest: number; rulesTestUnknown: number }> {
  const connections = await tx.named('specs.impact.connections')<{ id: string; gitRepositoryId: string; fullName: string; project: Project }>`
    select c.id, c.git_repository_id as "gitRepositoryId", r.full_name as "fullName", jsonb_build_object('id', p.id, 'key', p.key, 'name', p.name) as project
    from spec_project_repositories c join spec_projects p on p.org_id = c.org_id and p.id = c.project_id and p.archived_at is null join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.git_repository_id = any(${uuidArray([...touched.keys()])}::uuid[])
    order by (c.project_id <> ${spec.projectId}), p.key, c.created_at, c.id limit ${CONNECTIONS}`
  const projects = new Map<string, Project>(connections.map((c) => [c.project.id, c.project]))
  const [own] = await tx.named('specs.impact.project')<Project>`select id, key, name from spec_projects where org_id = ${tx.orgId} and id = ${spec.projectId}`
  if (own) projects.set(own.id, own)

  const entry = (project: Project, identity: string, print: string, e: Pick<StoredEntry, 'name' | 'what' | 'how' | 'steps'> & Partial<StoredEntry>, target: Omit<ImpactTarget, 'project'>): StoredEntry => {
    const isOther = project.id !== spec.projectId
    return {
      through: null, in: null, repository: null, file: null, line: null, url: null, tested: null, testsInCode: null, from: [], gitRepositoryId: null,
      ...e,
      name: cut(e.name),
      key: keyOf(target.kind, identity),
      target: { ...target, project: project.key },
      project: isOther ? { key: project.key, name: project.name } : null,
      projectId: isOther ? project.id : null,
      print,
    }
  }
  /** Of what is found in more than one way, the first in a list's order. */
  const best = (found: readonly StoredEntry[]): StoredEntry[] => {
    const by = new Map<string, StoredEntry>()
    for (const e of [...found].sort(inOrder)) if (!by.has(e.key)) by.set(e.key, e)
    return [...by.values()]
  }
  const group = (entries: readonly StoredEntry[]) => groupOf(entries, (e) => e.projectId ?? spec.projectId)

  const files = [...touched].flatMap(([repository, paths]) => [...paths.keys()].map((path) => ({ repository, path })))
  const near = await rulesTouched(tx, starts.changedRules, touched)
  const tests = await testCasesOf(tx, [...near.keys()])
  const tested = new Set(tests.map((t) => t.ruleId))
  const odd = opts.oddities ? await odditiesNear(tx, files, near, touched) : []

  // ── documents ─────────────────────────────────────────────────────────────
  /** How near a document is, and how that is known. */
  const documents = new Map<string, { steps: number; how: ImpactWay }>()
  const note = (id: string, how: ImpactWay, steps: number) => {
    const known = documents.get(id)
    if (!known || steps < known.steps) documents.set(id, { how, steps })
  }
  for (const id of starts.linkedFeatures) note(id, 'linked', 0)
  for (const { row, steps, how } of near.values()) if (how !== 'changes') note(row.documentId, how, steps)
  const nearest = (repository: string, target: string) => {
    let least = Infinity
    for (const [path, places] of touched.get(repository)!) if (path === target || path.startsWith(`${target}/`)) for (const p of places) least = Math.min(least, p.steps)
    return least
  }
  for (const c of connections) {
    for (const link of await linksCovering(tx, { projectId: c.project.id, repositoryId: c.id, paths: [...touched.get(c.gitRepositoryId)!.keys()] })) {
      const steps = nearest(c.gitRepositoryId, link.target)
      if (Number.isFinite(steps)) note(link.documentId, 'links', steps)
    }
  }
  const named = await tx.named('specs.impact.named_files')<{ specId: string; gitRepositoryId: string; path: string }>`
    select f.spec_id as "specId", f.git_repository_id as "gitRepositoryId", f.path from spec_design_files f
    join jsonb_to_recordset((${{ files }}::jsonb) -> 'files') as g(repository uuid, path text) on f.git_repository_id = g.repository and f.path = g.path
    where f.org_id = ${tx.orgId} and f.spec_id <> ${spec.id} order by f.spec_id, f.position`
  const naming = new Map<string, number>()
  for (const n of named) naming.set(n.specId, Math.min(naming.get(n.specId) ?? Infinity, nearest(n.gitRepositoryId, n.path)))

  const documentRows = await tx.named('specs.impact.documents')<DocumentRow>`
    select d.id, d.kind, d.name, d.title, d.markdown_sha256 as print, d.project_id as "projectId", d.spec_id as "specId"
    from spec_documents d where d.org_id = ${tx.orgId} and d.deleted_at is null
      and (d.id = any(${uuidArray([...documents.keys()])}::uuid[]) or (d.kind = 'design' and d.spec_id = any(${uuidArray([...naming.keys()])}::uuid[])))`
  const features = documentRows.filter((d) => d.kind === 'feature')
  const featureIds = features.map((d) => d.id)

  // ── specs ─────────────────────────────────────────────────────────────────
  const working = await tx.named('specs.impact.specs_on_features')<{ specId: string; documentId: string }>`
    select l.spec_id as "specId", l.document_id as "documentId" from spec_feature_links l where l.org_id = ${tx.orgId} and l.document_id = any(${uuidArray(featureIds)}::uuid[])
    union
    select c.spec_id, r.document_id from spec_rule_changes c join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id
    where c.org_id = ${tx.orgId} and c.status = 'active' and c.criterion_gone_at is null and r.document_id = any(${uuidArray(featureIds)}::uuid[])`
  const open = await openSpecs(tx, [...working.map((w) => w.specId), ...naming.keys(), ...documentRows.flatMap((d) => (d.specId ? [d.specId] : []))].filter((id) => id !== spec.id))
  for (const s of open.values()) projects.set(s.projectId, { id: s.projectId, key: s.projectKey, name: s.projectName })
  const missingProjects = [...new Set([...documentRows, ...odd.map((o) => o.point)].map((d) => d.projectId))].filter((id) => !projects.has(id))
  for (const p of await tx.named('specs.impact.projects')<Project>`select id, key, name from spec_projects where org_id = ${tx.orgId} and archived_at is null and id = any(${uuidArray(missingProjects)}::uuid[])`) projects.set(p.id, p)

  const documentOf = new Map(documentRows.map((d) => [d.id, d]))
  const specTarget = (s: { id: string; slug: string }) => ({ kind: 'spec' as const, id: s.id, documentKind: null, name: null, spec: s.slug, number: null })
  const documentEntry = (d: DocumentRow, at: { steps: number; how: ImpactWay }): StoredEntry[] => {
    const project = projects.get(d.projectId)
    const of = d.specId ? open.get(d.specId) : null
    if (!project || (d.specId && !of)) return []
    return [entry(project, d.id, d.print, { name: of ? of.title : d.title, what: d.kind, ...at }, { kind: 'document', id: d.id, documentKind: d.kind, name: d.name, spec: of?.slug ?? null, number: null })]
  }
  const rules = [...near.values()].flatMap(({ row, steps, how }): StoredEntry[] => {
    const feature = documentOf.get(row.documentId)
    const project = feature && projects.get(feature.projectId)
    if (!project) return []
    const place = row.path === null ? {} : { repository: connections.find((c) => c.gitRepositoryId === row.gitRepositoryId)?.fullName ?? null, gitRepositoryId: row.gitRepositoryId, file: row.path, line: row.from }
    const inCode = testsInCode.get(row.id) ?? null
    return [entry(project, row.id, wordingKey(row.text), { name: row.text, what: row.ref ?? '', how, steps, in: cut(feature.title), tested: tested.has(row.id) ? true : inCode === null ? null : inCode > 0, testsInCode: inCode, ...place }, { kind: 'document', id: feature.id, documentKind: 'feature', name: feature.name, spec: null, number: null })]
  })
  const oddities = odd.flatMap(({ point, how, steps, place }): StoredEntry[] => {
    const project = projects.get(point.projectId)
    if (!project) return []
    const at = place ? { repository: place.repository, gitRepositoryId: place.gitRepositoryId, file: place.path, line: place.lineFrom } : {}
    const said = [point.title, point.note, point.verdict, point.decision, point.reason, point.reliedOnBy, point.dueOn]
    return [entry(project, point.id, wordingKey(said.map((s) => s ?? '').join('\n')), { name: point.title, what: point.verdict ?? '', how, steps, in: point.reliedOnBy ? cut(point.reliedOnBy) : null, ...at }, { kind: 'open_point', id: point.id, documentKind: null, name: null, spec: null, number: point.number })]
  })
  const stepsOf = (documentId: string) => documents.get(documentId)?.steps ?? 0
  const specs = best([...open.values()].flatMap((s): StoredEntry[] => {
    const found = [
      ...working.filter((w) => w.specId === s.id).map((w) => ({ how: 'same_feature' as const, steps: stepsOf(w.documentId), in: cut(documentOf.get(w.documentId)?.title ?? '') })),
      ...(naming.has(s.id) ? [{ how: 'links' as const, steps: naming.get(s.id)!, in: null }] : []),
    ]
    return found.map((f) => entry(projects.get(s.projectId)!, s.id, wordingKey(s.title), { name: s.title, what: '', ...f }, specTarget(s)))
  }))
  // also those of a spec that is listed for a file it names, which is nearer
  const shared = new Map<string, number>()
  for (const { specId, documentId } of working) if (open.has(specId)) shared.set(specId, Math.min(shared.get(specId) ?? Infinity, stepsOf(documentId)))
  const items = await tx.named('specs.impact.work_items')<{ id: string; number: number; title: string; status: string; specId: string; print: string }>`
    select i.id, i.number, i.title, i.status, i.spec_id as "specId", md5(i.title || E'\\n' || i.purpose || E'\\n' || i.acceptance::text) as print from work_items i
    where i.org_id = ${tx.orgId} and i.spec_id = any(${uuidArray([...shared.keys()])}::uuid[]) and i.status not in ('done', 'canceled') order by i.spec_id, i.number`
  const workItems = items.map((i) => {
    const of = open.get(i.specId)!
    return entry(projects.get(of.projectId)!, i.id, i.print, { name: i.title, what: i.status, how: 'same_feature', steps: shared.get(of.id)!, in: cut(of.title) }, { kind: 'work_item', id: i.id, documentKind: null, name: null, spec: of.slug, number: i.number })
  })
  const testCases = best(tests.flatMap((t) => {
    const project = projects.get(t.projectId)
    const rule = near.get(t.ruleId)!.row
    return project ? [entry(project, t.id, String(t.version), { name: t.title, what: '', how: 'checks', steps: near.get(t.ruleId)!.steps, in: rule.ref ?? cut(rule.text) }, { kind: 'test_case', id: t.id, documentKind: null, name: null, spec: null, number: t.number })] : []
  }))
  const others = best(connections.filter((c) => c.project.id !== spec.projectId).map((c) => entry(c.project, c.project.id, '', { name: c.project.name, what: '', how: 'same_repository', steps: 1, repository: c.fullName }, { kind: 'project', id: c.project.id, documentKind: null, name: null, spec: null, number: null })))
  const designs = documentRows.filter((d) => d.kind !== 'feature' && d.specId !== spec.id).flatMap((d) => documentEntry(d, documents.get(d.id) ?? { how: 'links', steps: naming.get(d.specId!)! }))
  return {
    groups: {
      oddities: group(oddities),
      rules: group(rules),
      features: group(features.flatMap((d) => documentEntry(d, documents.get(d.id)!))),
      designs: group(designs),
      specs: group(specs),
      work_items: group(workItems),
      test_cases: group(testCases),
      projects: group(others),
    },
    rulesWithoutTest: rules.filter((r) => r.tested === false).length,
    rulesTestUnknown: rules.filter((r) => r.tested === null).length,
  }
}

interface NearOddity {
  point: Warned
  how: ImpactWay
  steps: number
  place: Pick<WarnedPlace, 'repository' | 'gitRepositoryId' | 'path' | 'lineFrom'> | null
}

/** IMP-7: what looks wrong in the files that are touched: an oddity by its nearest place, a rule as the rule itself is near. */
async function odditiesNear(tx: OrgTx, files: ReadonlyArray<{ repository: string; path: string }>, rules: NearRules, touched: TouchedFiles): Promise<NearOddity[]> {
  const places = Map.groupBy(await placesInFiles(tx, files), (p) => p.pointId)
  const points = await warnedOf(tx, { ids: [...places.keys()], ruleIds: [...rules.keys()] })
  const names = await tx.named('specs.impact.repository_names')<{ id: string; fullName: string }>`
    select id, full_name as "fullName" from repositories where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set([...rules.values()].flatMap((r) => r.row.gitRepositoryId ?? []))])}::uuid[])`
  return points.flatMap((point): NearOddity[] => {
    const rule = point.ruleId ? rules.get(point.ruleId) : undefined
    if (rule) {
      const { path, gitRepositoryId, from } = rule.row
      const repository = names.find((n) => n.id === gitRepositoryId)?.fullName
      return [{ point, how: rule.how, steps: rule.steps, place: path !== null && repository ? { repository, gitRepositoryId, path, lineFrom: from } : null }]
    }
    const found = (places.get(point.id) ?? []).flatMap((place) => {
      const at = nearness(touched, place.gitRepositoryId!, place.path, { from: place.lineFrom ?? 1, to: place.lineTo ?? Number.MAX_SAFE_INTEGER })
      return at ? [{ point, how: at.inside ? ('evidence' as const) : ('same_file' as const), steps: at.steps, place }] : []
    })
    // in touched code before beside it, then the nearest
    return found.sort((a, b) => Number(a.how === 'same_file') - Number(b.how === 'same_file') || a.steps - b.steps).slice(0, 1)
  })
}

interface RuleRow {
  id: string
  documentId: string
  ref: string | null
  text: string
  gitRepositoryId: string | null
  path: string | null
  from: number | null
  to: number | null
}

interface DocumentRow {
  id: string
  kind: NonNullable<ImpactTarget['documentKind']>
  name: string | null
  title: string
  print: string
  projectId: string
  specId: string | null
}

/** The live test cases that check a criterion which changes one of the rules, in any spec, also a finished one, those that hold a rule by hand (IMP-2), and those a person linked to it (DBR-7). */
export async function testCasesOf(tx: OrgTx, ruleIds: readonly string[]): Promise<Array<{ ruleId: string; id: string; number: number; title: string; version: number; projectId: string }>> {
  if (ruleIds.length === 0) return []
  return tx.named('specs.impact.test_cases')<{ ruleId: string; id: string; number: number; title: string; version: number; projectId: string }>`
    select r.rule_id as "ruleId", t.id, t.number, t.title, t.version, t.project_id as "projectId"
    from spec_rule_changes r
    join specs s on s.org_id = r.org_id and s.id = r.spec_id and s.deleted_at is null
    join test_case_criteria c on c.org_id = r.org_id and c.spec_id = r.spec_id and c.criterion_id = r.criterion_id
    join test_cases t on t.org_id = c.org_id and t.id = c.case_id and t.deleted_at is null
    where r.org_id = ${tx.orgId} and r.status = 'active' and r.criterion_gone_at is null and r.rule_id = any(${uuidArray([...ruleIds])}::uuid[])
    union
    select h.rule_id, t.id, t.number, t.title, t.version, t.project_id
    from spec_rule_holds h
    join work_items w on w.org_id = h.org_id and w.id = h.item_id and w.status <> 'canceled'
    join test_cases t on t.org_id = h.org_id and t.id = h.case_id and t.deleted_at is null
    where h.org_id = ${tx.orgId} and h.rule_id = any(${uuidArray([...ruleIds])}::uuid[])
    union
    select l.rule_id, c.id, c.number, c.title, c.version, c.project_id from ${ACCEPTED_LINKS(tx)}
    where l.org_id = ${tx.orgId} and l.rule_id = any(${uuidArray([...ruleIds])}::uuid[])
    order by number, id, "ruleId"`
}
