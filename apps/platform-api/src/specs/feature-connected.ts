/**
 * DOC-6: what is connected to a feature document, for its **Connected** tab (`GET …/documents/:documentId/connected`,
 * `specs.features.connected`), assembled from the tables that already hold each link:
 *
 * - **Specs**: the live specs linked to it (`spec_feature_links`, DOC-1), open ones first then by title, each with its
 *   type, whether it is finished (`specFinished`) and its work item counts.
 * - **Designs**: those specs' live `design` documents, in the order of the specs.
 * - **System design documents**: the project's live `system_design` documents the feature links to (its stored
 *   document links, SPC-09) or that link to it, by title, each saying which way. A feature has no file in the
 *   repository, so a document links to it by the address of its page in the web app
 *   (`https://…/o/<org>/specs/<KEY>/features/<name>`, any of the organisation's slugs), stored as an external link.
 * - **Work items**: the work items of those specs with their status (the category and the project's own name).
 * - **Code links**: the feature's own `code` links with the status of their last check.
 * - **Test cases**: the live test cases linked to a criterion of those specs (`test_case_criteria`, TST-1) or to a rule of the
 *   feature (`test_case_rules`, DBR-7), only for a
 *   person with `tests.read` (a token's scopes count) while the Tests module is on (`specs.tests`); null otherwise.
 * - **Feedback themes**: the themes set to the feature (FB-2's `feedback_themes.feature_id`), that the feature's text
 *   mentions (`spec_document_mentions`, DOC-4) or that are linked to one of those specs or their work items
 *   (`feedback_links`), only with `feedback.read`; null otherwise.
 *
 * The route checks `specs.document.read` on the feature without its shares, so a person with only a share of it gets
 * 404 (as for its links and backlinks): everything here is the project's. Each group lists at most
 * `FEATURE_CONNECTED_MAX` rows and `counts` has the whole numbers. Nothing is written; ids, keys, titles and statuses
 * only, never a document's text.
 */
import type { OrgTx } from '@nexgile/db'
import { FEATURE_CONNECTED_MAX, type FeatureConnected } from '@nexgile/platform-client'
import { specFinished, type FinishItemStatus } from '@nexgile/spec-model/features'
import { scopesOf } from '../authz/authorize.ts'
import { scopesCover } from '../authz/scopes.ts'
import { feedbackActionsOn } from '../feedback/authz.ts'
import type { Principal } from '../http/context.ts'
import { ApiError } from '../http/errors.ts'
import { testsActionsOn } from '../testing/authz.ts'
import { ACCEPTED_LINKS } from '../testing/rule-rows.ts'
import { documentLinks } from './design-docs/store.ts'
import { uuidArray } from './work-items/rules.ts'

type Connected = FeatureConnected

/** What the person may read beyond the project's specs and documents (the route checked `specs.document.read`). */
export interface ConnectedReader {
  userId: string
  principal: Principal
  /** The Tests module (`specs.tests`) is on for the person. */
  testsOn: boolean
}

const THEME_REF = /^THM-([1-9][0-9]{0,8})$/

interface SpecRow {
  id: string
  slug: string
  title: string
  type: Connected['specs'][number]['type']
  workflow: Parameters<typeof specFinished>[0]
  finishedAt: Date | null
  total: number
  done: number
  canceled: number
  statuses: FinishItemStatus[]
}

/** Whether the reader may see, or write, the project's test cases (a token's scopes count). */
export async function mayWithTests(tx: OrgTx, reader: ConnectedReader, projectId: string, action: 'tests.read' | 'tests.write'): Promise<boolean> {
  if (!reader.testsOn) return false
  const actions = await testsActionsOn(tx, reader.userId, projectId)
  if (!actions?.has(action)) return false
  const scopes = scopesOf(reader.principal)
  return !scopes || scopesCover(scopes, action)
}
export const mayReadTests = (tx: OrgTx, reader: ConnectedReader, projectId: string): Promise<boolean> => mayWithTests(tx, reader, projectId, 'tests.read')

async function mayReadFeedback(tx: OrgTx, reader: ConnectedReader, projectId: string): Promise<boolean> {
  const actions = await feedbackActionsOn(tx, reader.userId, projectId)
  if (!actions?.has('feedback.read')) return false
  const scopes = scopesOf(reader.principal)
  return !scopes || scopesCover(scopes, 'feedback.read')
}

/** True when `href` is the address of the feature's page in the web app, under one of the organisation's slugs. */
export function namesFeaturePage(href: string, slugs: ReadonlySet<string>, projectKey: string, name: string): boolean {
  if (!/^https?:\/\//i.test(href)) return false
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return false
  }
  const parts = url.pathname.split('/').slice(1)
  if (parts.at(-1) === '') parts.pop()
  let s: string[]
  try {
    s = parts.map((p) => decodeURIComponent(p))
  } catch {
    return false
  }
  return s.length === 6 && s[0] === 'o' && slugs.has(s[1]!) && s[2] === 'specs' && s[3] === projectKey && s[4] === 'features' && s[5] === name
}

const likeEscape = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`)

/** The project's live system design documents with a link to the feature's page (see the file comment). */
export async function linkedFrom(tx: OrgTx, projectId: string, projectKey: string, name: string | null): Promise<Array<{ id: string; name: string | null; title: string }>> {
  if (!name) return []
  const rows = await tx.named('specs.features.connected.linked_from')<{ id: string; name: string | null; title: string; href: string }>`
    select d.id, d.name, d.title, l.href
    from spec_document_links l
    join spec_documents d on d.org_id = l.org_id and d.id = l.document_id and d.deleted_at is null and d.kind = 'system_design' and d.spec_id is null
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.kind = 'external'
      and l.href like ${`%/specs/${likeEscape(projectKey)}/features/%`}
    order by d.id, l.position
    limit 5000`
  if (rows.length === 0) return []
  const [where] = await tx.named('specs.features.connected.slugs')<{ slugs: string[] }>`
    select array(select s.slug from org_slugs s where s.org_id = ${tx.orgId} union select o.slug from organizations o where o.id = ${tx.orgId}) as slugs`
  const slugs = new Set(where?.slugs ?? [])
  const out = new Map<string, { id: string; name: string | null; title: string }>()
  for (const r of rows) if (!out.has(r.id) && namesFeaturePage(r.href, slugs, projectKey, name)) out.set(r.id, { id: r.id, name: r.name, title: r.title })
  return [...out.values()]
}

/** 404 for a document that is gone; 409 `conflict` (`not_feature`) for one that is not a feature. */
export async function featureConnected(tx: OrgTx, documentId: string, reader: ConnectedReader): Promise<{ projectId: string; connected: Connected }> {
  const [doc] = await tx.named('specs.features.connected.document')<{ id: string; name: string | null; title: string; projectId: string; kind: string; specId: string | null; projectKey: string }>`
    select d.id, d.name, d.title, d.project_id as "projectId", d.kind, d.spec_id as "specId", p.key as "projectKey"
    from spec_documents d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null`
  if (!doc) throw new ApiError('not_found')
  if (doc.kind !== 'feature' || doc.specId !== null) throw new ApiError('conflict', 'Only a feature document has connected items.', { details: { reason: 'not_feature' } })
  const projectId = doc.projectId

  // the specs, open ones first then by title
  const specRows = await tx.named('specs.features.connected.specs')<SpecRow>`
    select s.id, s.slug, s.title, s.type, s.workflow, s.finished_at as "finishedAt",
           coalesce(w.total, 0)::int as total, coalesce(w.done, 0)::int as done, coalesce(w.canceled, 0)::int as canceled,
           coalesce(w.statuses, '{}') as statuses
    from spec_feature_links l
    join specs s on s.org_id = l.org_id and s.id = l.spec_id and s.deleted_at is null and s.project_id = ${projectId}
    left join lateral (
      select count(*) as total, count(*) filter (where i.status = 'done') as done, count(*) filter (where i.status = 'canceled') as canceled,
             array_agg(distinct i.status) as statuses
      from work_items i where i.org_id = s.org_id and i.spec_id = s.id
    ) w on true
    where l.org_id = ${tx.orgId} and l.document_id = ${documentId}`
  const specs = specRows
    .map((r) => ({
      id: r.id,
      slug: r.slug,
      title: r.title,
      type: r.type,
      state: specFinished(r.workflow, r.statuses.map((status) => ({ status }))) ? ('finished' as const) : ('open' as const),
      finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
      workItems: { total: r.total, done: r.done, canceled: r.canceled },
    }))
    .sort((a, b) => (a.state === b.state ? a.title.localeCompare(b.title, 'en') || a.id.localeCompare(b.id) : a.state === 'open' ? -1 : 1))
  const specIds = specs.map((s) => s.id)
  const specOrder = new Map(specIds.map((id, i) => [id, i]))
  const bySpec = <T extends { specId: string }>(a: T, b: T) => (specOrder.get(a.specId) ?? 0) - (specOrder.get(b.specId) ?? 0)
  const specOf = new Map(specs.map((s) => [s.id, s]))

  // the specs' design documents
  const designRows = specIds.length
    ? await tx.named('specs.features.connected.designs')<{ documentId: string; specId: string; title: string }>`
        select id as "documentId", spec_id as "specId", title from spec_documents
        where org_id = ${tx.orgId} and spec_id = any(${uuidArray(specIds)}::uuid[]) and kind = 'design' and deleted_at is null
        order by title, id`
    : []
  const designs = designRows
    .sort(bySpec)
    .map((d) => ({ documentId: d.documentId, specId: d.specId, specSlug: specOf.get(d.specId)!.slug, specTitle: specOf.get(d.specId)!.title, title: d.title }))

  // the system design documents it links to, or that link to it
  const links = await documentLinks(tx, documentId)
  const linkedTo = [...new Set(links.filter((l) => l.kind === 'document' && l.targetDocumentId).map((l) => l.targetDocumentId!))]
  const toRows = linkedTo.length
    ? await tx.named('specs.features.connected.system_designs')<{ id: string; name: string | null; title: string }>`
        select id, name, title from spec_documents
        where org_id = ${tx.orgId} and id = any(${uuidArray(linkedTo)}::uuid[]) and project_id = ${projectId} and kind = 'system_design' and spec_id is null and deleted_at is null`
    : []
  const systemDesignsById = new Map<string, Connected['systemDesigns'][number]>()
  for (const r of toRows) systemDesignsById.set(r.id, { documentId: r.id, name: r.name ?? '', title: r.title, direction: 'to' })
  for (const b of await linkedFrom(tx, projectId, doc.projectKey, doc.name)) {
    const known = systemDesignsById.get(b.id)
    systemDesignsById.set(b.id, known ? { ...known, direction: 'both' } : { documentId: b.id, name: b.name ?? '', title: b.title, direction: 'from' })
  }
  const systemDesigns = [...systemDesignsById.values()].sort((a, b) => a.title.localeCompare(b.title, 'en') || a.documentId.localeCompare(b.documentId))

  // the specs' work items with their status
  const itemRows = specIds.length
    ? await tx.named('specs.features.connected.work_items')<{ id: string; number: number; title: string; status: Connected['workItems'][number]['status']; statusName: string | null; specId: string }>`
        select i.id, i.number, i.title, i.status, st.name as "statusName", i.spec_id as "specId"
        from work_items i left join spec_work_item_statuses st on st.org_id = i.org_id and st.id = i.status_id
        where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.spec_id = any(${uuidArray(specIds)}::uuid[])
        order by i.number`
    : []
  const workItems = itemRows.sort((a, b) => bySpec(a, b) || a.number - b.number).map((i) => ({ id: i.id, key: `${doc.projectKey}-${i.number}`, title: i.title, status: i.status, statusName: i.statusName, specId: i.specId }))

  // its own code links
  const codeLinks = links
    .filter((l) => l.kind === 'code')
    .map((l) => ({ id: l.id, href: l.href, ...(l.repository ? { repository: l.repository } : {}), targetPath: l.targetPath, lineFrom: l.lineFrom, lineTo: l.lineTo, status: l.status }))

  // the test cases of its specs' criteria, and those a person linked to its rules (DBR-7)
  let testCases: Connected['testCases'] = null
  if (await mayReadTests(tx, reader, projectId)) {
    const cases = await tx.named('specs.features.connected.test_cases')<NonNullable<Connected['testCases']>[number]>`
      select c.id, c.number, c.title, c.status, coalesce(a.criteria, '{}') as criteria, coalesce(r.rules, '{}') as rules
      from test_cases c
      left join (
        select cc.case_id, (array_agg(distinct cc.criterion_id order by cc.criterion_id))[1:50] as criteria
        from test_case_criteria cc where cc.org_id = ${tx.orgId} and cc.spec_id = any(${uuidArray(specIds)}::uuid[]) group by cc.case_id
      ) a on a.case_id = c.id
      left join (
        select l.case_id, (array_agg(coalesce(f.ref, left(f.text, 80)) order by f.position, f.id))[1:50] as rules
        from ${ACCEPTED_LINKS(tx, { retired: true })} where l.org_id = ${tx.orgId} and f.document_id = ${documentId} group by l.case_id
      ) r on r.case_id = c.id
      where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.deleted_at is null and (a.case_id is not null or r.case_id is not null)
      order by c.number`
    testCases = [...cases]
  }

  // the feedback themes it mentions or that are linked to its specs or their work items
  let themes: Connected['themes'] = null
  if (await mayReadFeedback(tx, reader, projectId)) {
    const mentioned = (
      await tx.named('specs.features.connected.theme_mentions')<{ ref: string }>`
        select target_ref as ref from spec_document_mentions where org_id = ${tx.orgId} and document_id = ${documentId} and target_kind = 'theme'`
    )
      .map((m) => THEME_REF.exec(m.ref)?.[1])
      .filter((n): n is string => n !== undefined)
      .map(Number)
    const itemIds = itemRows.map((i) => i.id)
    const rows = await tx.named('specs.features.connected.themes')<{ id: string; number: number; title: string; status: NonNullable<Connected['themes']>[number]['status']; via: string }>`
      select t.id, t.number, t.title, t.status, 'feature' as via
      from feedback_themes t where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.feature_id = ${documentId}::uuid
      union all
      select t.id, t.number, t.title, t.status, 'mention' as via
      from feedback_themes t where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.number = any(${`{${mentioned.join(',')}}`}::int[])
      union all
      select t.id, t.number, t.title, t.status, fl.to_kind as via
      from feedback_links fl join feedback_themes t on t.org_id = fl.org_id and t.id = fl.from_id and t.project_id = ${projectId}
      where fl.org_id = ${tx.orgId} and fl.from_kind = 'theme'
        and ((fl.to_kind = 'spec' and fl.to_id = any(${uuidArray(specIds)}::uuid[])) or (fl.to_kind = 'work_item' and fl.to_id = any(${uuidArray(itemIds)}::uuid[])))`
    const order = ['feature', 'mention', 'spec', 'work_item'] as const
    const byId = new Map<string, NonNullable<Connected['themes']>[number]>()
    for (const r of rows) {
      const via = order.find((v) => v === r.via)
      if (!via) continue
      const known = byId.get(r.id)
      if (known) {
        if (!known.via.includes(via)) known.via = order.filter((v) => v === via || known.via.includes(v))
      } else byId.set(r.id, { id: r.id, number: r.number, title: r.title, status: r.status, via: [via] })
    }
    themes = [...byId.values()].sort((a, b) => a.number - b.number)
  }

  const max = FEATURE_CONNECTED_MAX
  return {
    projectId,
    connected: {
      feature: { id: doc.id, name: doc.name ?? '', title: doc.title },
      specs: specs.slice(0, max.specs),
      designs: designs.slice(0, max.designs),
      systemDesigns: systemDesigns.slice(0, max.systemDesigns),
      workItems: workItems.slice(0, max.workItems),
      codeLinks: codeLinks.slice(0, max.codeLinks),
      testCases: testCases === null ? null : testCases.slice(0, max.testCases),
      themes: themes === null ? null : themes.slice(0, max.themes),
      counts: {
        specs: specs.length,
        designs: designs.length,
        systemDesigns: systemDesigns.length,
        workItems: workItems.length,
        codeLinks: codeLinks.length,
        testCases: testCases === null ? null : testCases.length,
        themes: themes === null ? null : themes.length,
      },
    },
  }
}
