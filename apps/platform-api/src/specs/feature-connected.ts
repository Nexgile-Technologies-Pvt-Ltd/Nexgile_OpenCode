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
 * - **Work items**: the work items of those specs with their status (the category and the project's own name); with
 *   `specs.full_depth` (DPH-7) also those that were made from the page itself, after them.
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
 *
 * LNK-1: the links are read by `connections/reader.ts`, as for every other page (`specs.connections.get`), so the two
 * never say something else; what is here is how this tab groups, sorts and limits them.
 */
import type { OrgTx } from '@nexgile/db'
import { FEATURE_CONNECTED_MAX, type FeatureConnected } from '@nexgile/platform-client'
import { specFinished } from '@nexgile/spec-model/features'
import { scopesOf } from '../authz/authorize.ts'
import { scopesCover } from '../authz/scopes.ts'
import { feedbackActionsOn } from '../feedback/authz.ts'
import type { Principal } from '../http/context.ts'
import { ApiError } from '../http/errors.ts'
import { testsActionsOn } from '../testing/authz.ts'
import { walkConnections } from './connections/reader.ts'
import { idOf, kindOf } from './connections/refs.ts'
import { compareNames } from '../text-search/name-order.ts'

type Connected = FeatureConnected

/** What the person may read beyond the project's specs and documents (the route checked `specs.document.read`). */
export interface ConnectedReader {
  userId: string
  principal: Principal
  /** The Tests module (`specs.tests`) is on for the person. */
  testsOn: boolean
  /** `specs.full_depth`: work comes from the page of a feature as well. */
  onePage?: boolean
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

/** The links from the feature to a theme of a spec's or of an item's are three steps long. */
const DEPTH = 3
/** The criteria, and the rules, that a test case is listed with. */
const TEST_PLACES = 50
const VIA = ['feature', 'mention', 'spec', 'work_item'] as const

/** 404 for a document that is gone; 409 `conflict` (`not_feature`) for one that is not a feature. */
export async function featureConnected(tx: OrgTx, documentId: string, reader: ConnectedReader): Promise<{ projectId: string; connected: Connected }> {
  const [doc] = await tx.named('specs.features.connected.document')<{ id: string; name: string | null; title: string; projectId: string; kind: string; specId: string | null }>`
    select id, name, title, project_id as "projectId", kind, spec_id as "specId" from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null`
  if (!doc) throw new ApiError('not_found')
  if (doc.kind !== 'feature' || doc.specId !== null) throw new ApiError('conflict', 'Only a feature document has connected items.', { details: { reason: 'not_feature' } })
  const projectId = doc.projectId
  const [tests, feedback] = [await mayReadTests(tx, reader, projectId), await mayReadFeedback(tx, reader, projectId)]
  const { start, rows, details, project } = await walkConnections(tx, { userId: reader.userId, tests, feedback, sources: false, knowledge: false }, projectId, { kind: 'document', id: documentId }, { depth: DEPTH })
  const own = rows.filter((r) => r.f === start)

  // the specs, open ones first then by title
  const specs = [...new Set(own.flatMap((r) => (kindOf(r.t) === 'spec' && r.m === 'changed_by' ? [idOf(r.t)] : [])))]
    .flatMap((id) => {
      const s = details.specs.get(id)
      if (!s) return []
      const state = specFinished(s.workflow, s.statuses.map((status) => ({ status }))) ? ('finished' as const) : ('open' as const)
      return [{ id, slug: s.slug, title: s.title, type: s.type as Connected['specs'][number]['type'], state, finishedAt: s.finishedAt ? new Date(s.finishedAt).toISOString() : null, workItems: { total: s.total, done: s.done, canceled: s.canceled } }]
    })
    .sort((a, b) => (a.state === b.state ? compareNames(a.title, b.title) || a.id.localeCompare(b.id) : a.state === 'open' ? -1 : 1))
  const specOrder = new Map(specs.map((s, i) => [s.id, i]))
  const bySpec = (a: { specId: string }, b: { specId: string }) => (specOrder.get(a.specId) ?? 0) - (specOrder.get(b.specId) ?? 0)
  const documents = [...details.documents].map(([id, d]) => ({ id, ...d }))

  const designs = documents
    .filter((d) => d.kind === 'design' && d.specId !== null && specOrder.has(d.specId))
    .map((d) => ({ documentId: d.id, specId: d.specId!, specSlug: d.spec!, specTitle: d.specTitle!, title: d.title }))
    .sort((a, b) => bySpec(a, b) || compareNames(a.title, b.title) || a.documentId.localeCompare(b.documentId))

  // the system design documents it links to, or that link to it: by the address of its page, or by its file's path
  const systemDesigns = documents
    .flatMap((d) => {
      const links = d.kind === 'system_design' && d.specId === null ? own.filter((r) => r.t === `design:${d.id}`) : []
      const [to, from] = [links.some((r) => r.x?.from !== true), links.some((r) => r.x?.from === true)]
      return to || from ? [{ documentId: d.id, name: d.name ?? '', title: d.title, direction: to && from ? ('both' as const) : to ? ('to' as const) : ('from' as const) }] : []
    })
    .sort((a, b) => compareNames(a.title, b.title) || a.documentId.localeCompare(b.documentId))

  // DPH-7: made from the page, which stands in the context of the item; what was finished before the project was planned here is under "How it came to be" (PAS-3)
  const isOfPage = (id: string, { specId, fromPast }: { specId: string | null; fromPast: boolean }) => reader.onePage === true && specId === null && !fromPast && own.some((r) => r.t === `work_item:${id}`)
  const workItems = [...details.items]
    .flatMap(([id, i]) => ((i.specId !== null && specOrder.has(i.specId)) || isOfPage(id, i) ? [{ id, number: i.number, key: `${project.key}-${i.number}`, title: i.title, status: i.status as Connected['workItems'][number]['status'], statusName: i.statusName, specId: i.specId }] : []))
    .sort((a, b) => Number(a.specId === null) - Number(b.specId === null) || (a.specId !== null && b.specId !== null ? bySpec({ specId: a.specId }, { specId: b.specId }) : 0) || a.number - b.number)
    .map(({ number: _number, ...i }) => i)

  type CodeLink = Connected['codeLinks'][number]
  const codeLinks = own
    .flatMap((r) => (kindOf(r.t) === 'code' && typeof r.x?.linkId === 'string' ? [r.x] : []))
    .sort((a, b) => Number(a.position) - Number(b.position))
    .map((l) => ({
      id: l.linkId as string,
      href: l.href as string,
      ...(typeof l.linkRepository === 'string' ? { repository: { name: l.linkRepository, id: (l.linkRepositoryId as string | null) ?? null } } : {}),
      targetPath: (l.targetPath as string | null) ?? null,
      lineFrom: (l.lineFrom as number | null) ?? null,
      lineTo: (l.lineTo as number | null) ?? null,
      status: l.status as CodeLink['status'],
    }))

  // the test cases of its specs' criteria, and those a person linked to its rules (DBR-7)
  const placesOf = (rowsOf: typeof rows, by: (a: (typeof rows)[number], b: (typeof rows)[number]) => number) => [...new Set([...rowsOf].sort(by).map((r) => r.p!))].slice(0, TEST_PLACES)
  const testCases = !tests
    ? null
    : [...details.tests]
        .flatMap(([id, t]) => {
          const links = rows.filter((r) => r.t === `test:${id}`)
          const [criteria, rules] = [links.filter((r) => kindOf(r.f) === 'spec' && specOrder.has(idOf(r.f))), links.filter((r) => r.f === start)]
          if (criteria.length === 0 && rules.length === 0) return []
          return [{ id, number: t.number, title: t.title, status: t.status as NonNullable<Connected['testCases']>[number]['status'], criteria: placesOf(criteria, (a, b) => (a.p! < b.p! ? -1 : 1)), rules: placesOf(rules, (a, b) => Number(a.x?.position) - Number(b.x?.position)) }]
        })
        .sort((a, b) => a.number - b.number)

  // the feedback themes set to it, that it mentions, or that are linked to its specs or their work items
  const viaOf = (r: (typeof rows)[number]): (typeof VIA)[number] | null => (r.f === start ? (r.x?.mention === true ? 'mention' : 'feature') : r.x?.context === true ? null : kindOf(r.f) === 'spec' ? 'spec' : kindOf(r.f) === 'work_item' ? 'work_item' : null)
  const themes = !feedback
    ? null
    : [...details.themes]
        .flatMap(([id, h]) => {
          const found = new Set(rows.flatMap((r) => (r.t === `theme:${id}` ? (viaOf(r) ?? []) : [])))
          return found.size === 0 ? [] : [{ id, number: h.number, title: h.title, status: h.status as NonNullable<Connected['themes']>[number]['status'], via: VIA.filter((v) => found.has(v)) }]
        })
        .sort((a, b) => a.number - b.number)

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
