/**
 * What to test before an upgrade (IMP-9 step 4), from the components that it touches or may touch: the cases of the features that
 * their code belongs to, and what no case checks. It is worked out when it is asked for, so it follows the documents.
 *
 * A feature belongs to a component when one of its rules rests on lines of the component's files, or when it links one of them. Only
 * features of this project count.
 */
import type { OrgTx } from '@nexgile/db'
import { PLATFORM_LIMITS as LIMITS, testCaseKey, type PlatformRisk, type PlatformTestPlan } from '@nexgile/platform-client'
import { linksCovering } from '../design-docs/linking.ts'
import { syncProjectRules } from '../feature-rules.ts'
import type { TouchedFiles } from '../impact/join.ts'
import { rulesTouched, testCasesOf } from '../impact/nexgile.ts'
import { RULES } from '../rule-certainty.ts'
import { uuidArray } from '../work-items/rules.ts'
import * as store from './store.ts'

/** Components a plan is made from, the first of the list. */
const OBJECTS = 2_000
const RISKS: readonly PlatformRisk[] = ['high', 'medium', 'low']

interface Near {
  verdict: 'touched' | 'maybe'
  risk: PlatformRisk
}
const order = (n: Near) => (n.verdict === 'touched' ? 0 : 10) + RISKS.indexOf(n.risk)
const nearer = (a: Near | undefined, b: Near): Near => (a && order(a) <= order(b) ? a : b)
const cut = (text: string, max: number) => (Array.from(text).length > max ? `${Array.from(text).slice(0, max - 1).join('')}…` : text)

export async function testPlanOf(tx: OrgTx, projectId: string, of: store.ObjectsOf | null, at: Date): Promise<PlatformTestPlan> {
  await syncProjectRules(tx, projectId, at)
  const risks = store.riskTable(await store.risksOf(tx, projectId))
  const objects: Array<store.ObjectRow & { near: Near }> = []
  if (of) for (const verdict of ['touched', 'maybe'] as const) for (const o of (await store.readObjects(tx, of, risks, { list: verdict }, { limit: OBJECTS, after: null })).rows) objects.push({ ...o, near: { verdict, risk: RISKS[o.rank]! } })

  const touched: TouchedFiles = new Map()
  const nearPath = new Map<string, Near>()
  for (const o of objects) {
    const paths = touched.get(o.repositoryId) ?? new Map<string, Array<{ start: number; end: number; steps: number }>>()
    for (const path of o.files) {
      paths.set(path, [{ start: 1, end: Number.MAX_SAFE_INTEGER, steps: 0 }])
      nearPath.set(`${o.repositoryId} ${path}`, nearer(nearPath.get(`${o.repositoryId} ${path}`), o.near))
    }
    touched.set(o.repositoryId, paths)
  }

  // ── features: by the evidence of a rule, and by a link ────────────────────
  const nearRule = new Map<string, Near>()
  const nearFeature = new Map<string, Near>()
  /** Files that a feature knows. */
  const known = new Set<string>()
  if (touched.size > 0) {
    for (const [id, { row }] of await rulesTouched(tx, new Set(), touched)) {
      const near = nearPath.get(`${row.gitRepositoryId} ${row.path}`)!
      nearRule.set(id, near)
      nearFeature.set(row.documentId, nearer(nearFeature.get(row.documentId), near))
    }
    for (const place of await placesOf(tx, projectId, touched)) known.add(`${place.repositoryId} ${place.path}`)
    const connections = await tx.named('specs.platform_upgrades.connections')<{ id: string; gitRepositoryId: string }>`
      select id, git_repository_id as "gitRepositoryId" from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${projectId} and git_repository_id = any(${uuidArray([...touched.keys()])}::uuid[])`
    for (const c of connections) {
      const paths = [...touched.get(c.gitRepositoryId)!.keys()]
      for (const link of await linksCovering(tx, { projectId, repositoryId: c.id, paths })) {
        if (link.kind !== 'feature') continue
        for (const path of paths) {
          if (path !== link.target && !path.startsWith(`${link.target}/`)) continue
          known.add(`${c.gitRepositoryId} ${path}`)
          nearFeature.set(link.documentId, nearer(nearFeature.get(link.documentId), nearPath.get(`${c.gitRepositoryId} ${path}`)!))
        }
      }
    }
  }
  const features = new Map(
    (
      await tx.named('specs.platform_upgrades.features')<{ id: string; name: string; title: string }>`
        select id, name, title from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and deleted_at is null and retired_at is null and id = any(${uuidArray([...nearFeature.keys()])}::uuid[])`
    ).map((d) => [d.id, { documentId: d.id, name: d.name, title: cut(d.title, 300) }]),
  )

  // ── their rules and cases ─────────────────────────────────────────────────
  const rules = await tx.named('specs.platform_upgrades.rules')<{ id: string; documentId: string; ref: string | null; text: string }>`
    select r.id, r.document_id as "documentId", r.ref, r.text from (${RULES(tx, tx.fragment`f.document_id = any(${uuidArray([...features.keys()])}::uuid[])`)}) r order by r.document_id, r.position, r.id`
  const ruleOf = new Map(rules.map((r) => [r.id, r]))
  const cases = new Map<string, { id: string; number: number; title: string; near: Near; ownRule: boolean; documentId: string }>()
  const checked = new Set<string>()
  const withCase = new Set<string>()
  for (const c of await testCasesOf(tx, rules.map((r) => r.id))) {
    const rule = ruleOf.get(c.ruleId)!
    checked.add(c.ruleId)
    withCase.add(rule.documentId)
    if (c.projectId !== projectId) continue
    const ownRule = nearRule.has(c.ruleId)
    const near = nearRule.get(c.ruleId) ?? nearFeature.get(rule.documentId)!
    const before = cases.get(c.id)
    // a case of a rule in touched code before one of another rule of the feature
    if (!before || Number(before.ownRule) < Number(ownRule) || (before.ownRule === ownRule && order(near) < order(before.near))) cases.set(c.id, { id: c.id, number: c.number, title: c.title, near, ownRule, documentId: rule.documentId })
  }
  const active = new Set(
    (await tx.named('specs.platform_upgrades.active')<{ id: string }>`select id from test_cases where org_id = ${tx.orgId} and status = 'active' and deleted_at is null and id = any(${uuidArray([...cases.keys()])}::uuid[])`).map((c) => c.id),
  )
  const listed = <T extends { near: Near }>(rows: T[]) => rows.sort((a, b) => order(a.near) - order(b.near))
  const inOrder = listed([...cases.values()].sort((a, b) => Number(b.ownRule) - Number(a.ownRule) || a.number - b.number))
  const without = listed(rules.flatMap((r) => (nearRule.has(r.id) && !checked.has(r.id) ? [{ ...r, near: nearRule.get(r.id)! }] : [])))
  const bare = listed([...features.values()].flatMap((f) => (withCase.has(f.documentId) ? [] : [{ ...f, near: nearFeature.get(f.documentId)! }])))
  const unknown = listed(objects.filter((o) => !o.files.some((path) => known.has(`${o.repositoryId} ${path}`))))
  return {
    cases: inOrder.slice(0, LIMITS.planned).map((c) => ({ id: c.id, key: testCaseKey(c.number), title: cut(c.title, 500), active: active.has(c.id), feature: features.get(c.documentId)!, ...c.near })),
    casesInAll: inOrder.length,
    rulesWithoutCase: without.slice(0, LIMITS.planned).map((r) => ({ ref: r.ref === null ? null : cut(r.ref, 40), text: cut(r.text, 400), feature: features.get(r.documentId)!, ...r.near })),
    rulesWithoutCaseInAll: without.length,
    featuresWithoutCase: bare.slice(0, LIMITS.planned).map(({ near, ...f }) => ({ ...f, ...near })),
    featuresWithoutCaseInAll: bare.length,
    objectsWithoutFeature: unknown.slice(0, LIMITS.planned).map((o) => ({ id: o.id, type: o.type, name: o.name, ...o.near })),
    objectsWithoutFeatureInAll: unknown.length,
  }
}

/** The files among `touched` that a rule of a feature of the project rests on. */
const placesOf = (tx: OrgTx, projectId: string, touched: TouchedFiles) => {
  const files = [...touched].flatMap(([repository, paths]) => [...paths.keys()].map((path) => ({ repository, path })))
  return tx.named('specs.platform_upgrades.places')<{ repositoryId: string; path: string }>`
    select distinct g.repository as "repositoryId", g.path from jsonb_to_recordset((${{ files }}::jsonb) -> 'files') as g(repository uuid, path text)
    join spec_project_repositories c on c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.git_repository_id = g.repository
    join requirement_source_code x on x.org_id = c.org_id and x.repository_id = c.id and coalesce(x.now_path, x.path) = g.path and x.state in ('unchecked', 'checked', 'changed')
    join requirement_sources s on s.org_id = x.org_id and s.id = x.source_id and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null
    join spec_documents d on d.org_id = s.org_id and d.id = s.document_id and d.project_id = c.project_id and d.kind = 'feature' and d.deleted_at is null and d.retired_at is null`
}
