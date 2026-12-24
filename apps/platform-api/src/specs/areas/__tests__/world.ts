/**
 * SGN-7: a shop with two parts, for the tests of a role on one of them. **Shipping** (with Parcels under it) and **Pricing** (with
 * Discounts under it) each have a spec with documents, a work item, a test case, a knowledge file, comments, a suggestion and an
 * attachment; "Free shipping" changes a feature of both; the rest of the project belongs to neither.
 *
 * Every text of Pricing and of what belongs to no part holds {@link SECRET}, and `outside` has their ids, so a test can look for
 * them in whatever somebody is told.
 */
import { createHash } from 'node:crypto'
import type { SpecsAreaRole, SpecsRole } from '@nexgile/platform-client'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createLink } from '../../../knowledge/links.ts'
import { createTestCase, addTestCaseComment, type TestsEnv } from '../../../testing/service.ts'
import { createThread, type CommentsEnv } from '../../comments.ts'
import { setSpecFeatures } from '../../features.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { indexSpec, indexTestCase, indexThread, indexWorkItem } from '../../search/indexer.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { createWorkItem, type WorkItemsContext } from '../../work-items/service.ts'
import { useAreasSwitch } from '../reach.ts'

export const SECRET = 'Zarquon'
/** In every text of "Free shipping", which both parts see. */
export const SHARED = 'Slartibart'
/** In every text of Shipping. */
export const OURS = 'Heartgold'

export interface Part {
  specId: string
  slug: string
  /** Document ids by kind. */
  docs: Record<string, string>
  itemId: string
  itemKey: string
  caseId: string
  caseKey: string
  fileId: string
  threadId: string
  attachmentId: string
}

export interface AreaWorld {
  w: OrgsWorld
  c: TwoOrgContext
  A: string
  sctx: SpecsContext
  /**
   * `owner` and `admin` are the organisation's; `lead` is an Owner of the project and `whole` an Editor of all of it. `sue` is an
   * Editor of Shipping, `com` a Commenter, `vic` a Viewer; `pia` is an Editor of Pricing, `two` of both. `lou` may only view in the
   * organisation and was given an Editor's part. `nora` has no role on the project.
   */
  P: Record<'owner' | 'admin' | 'lead' | 'whole' | 'sue' | 'com' | 'vic' | 'pia' | 'two' | 'lou' | 'nora' | 'outsider', Person>
  project: { id: string; key: string }
  features: Record<'shipping' | 'parcels' | 'pricing' | 'discounts', string>
  shipping: Part
  pricing: Part
  /** Changes a feature of each. */
  both: Part
  /** Changes none: only for people with a role on the project. */
  loose: Part
  /** The project's product document. */
  productId: string
  /** What somebody with Shipping only must never be told: the ids of Pricing and of what belongs to no part. */
  outside: string[]
  org(path?: string): string
  of(path?: string): string
  give(who: Person, role: SpecsAreaRole, documentIds: string[]): Promise<void>
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex')

export async function areaWorld(config: Parameters<typeof orgsWorld>[0] = {}): Promise<AreaWorld> {
  const w = await orgsWorld({ ...config, config: { rateLimitFactor: 1000, ...config.config } })
  const c = await twoOrgs(w, 'area')
  const A = c.orgA.id
  const P = { owner: c.members.A.owner, admin: c.members.A.admin, outsider: c.members.B.owner } as AreaWorld['P']
  const run = Date.now().toString(36)
  for (const [who, name, role] of [
    ['lead', 'Lena Lead', 'editor'], ['whole', 'Wes Whole', 'editor'], ['sue', 'Sue Supplier', 'editor'], ['com', 'Cory Comment', 'editor'], ['vic', 'Vic View', 'editor'],
    ['pia', 'Pia Price', 'editor'], ['two', 'Tia Two', 'editor'], ['lou', 'Lou Look', 'viewer'], ['nora', 'Nora None', 'editor'],
  ] as const) {
    P[who] = await w.signIn(`area-${who}-${run}@a.test`)
    await addMember(w, A, P[who], role)
    await w.t.admin`update users set display_name = ${name} where id = ${P[who].userId}`
  }
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }
  const noop = { inc() {} }
  const comments: CommentsEnv = { db: w.t.db, events: { audit: w.deps.auditSink }, now: () => w.clock.now, metrics: { created: noop, orphaned: noop, refused: noop }, logger: w.deps.logger }
  const items: WorkItemsContext = { audit: w.deps.auditSink, now: () => w.clock.now }
  const tests: TestsEnv = { audit: w.deps.auditSink, now: () => w.clock.now }
  const by = { userId: P.lead.userId, source: 'person' as const }
  const as = <T>(run: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, run, { userId: P.lead.userId })

  const project = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, { userId: P.owner.userId, source: 'person' }, { name: 'Shop', key: 'SHOP', visibility: 'private', description: `The whole ${SECRET} shop` })
      for (const [who, role] of [['lead', 'owner'], ['whole', 'editor']] as Array<[keyof AreaWorld['P'], SpecsRole]>) await putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, P[who].userId, role)
      return { id: p.id, key: 'SHOP' }
    },
    { userId: P.owner.userId },
  )
  const { features, productId } = await as(async (tx) => {
    const feature = async (name: string, title: string) => (await createProjectDoc(tx, sctx, by, project.id, { kind: 'feature', name, title })).id
    const made = {
      shipping: await feature('shipping', `Shipping ${OURS}`),
      parcels: await feature('parcels', `Parcels ${OURS}`),
      pricing: await feature('pricing', `Pricing ${SECRET}`),
      discounts: await feature('discounts', `Discounts ${SECRET}`),
    }
    await tx.named('test.areas.tree')`update spec_documents set parent_id = ${made.shipping} where org_id = ${A} and id = ${made.parcels}`
    await tx.named('test.areas.tree')`update spec_documents set parent_id = ${made.pricing} where org_id = ${A} and id = ${made.discounts}`
    const product = await createProjectDoc(tx, sctx, by, project.id, { kind: 'product', name: 'product', title: `Product ${SECRET}` })
    return { features: made, productId: product.id }
  })

  const part = async (name: string, word: string, changes: string[]): Promise<Part> => {
    const fileId = await addKnowledgeFile(w.t.admin, {
      orgId: A,
      projectId: project.id,
      name: `${name}-${word}.md`.toLowerCase().replaceAll(' ', '-'),
      createdBy: by.userId,
      chunks: [{ path: [word], text: `${word} in a file of ${name}` }],
    })
    const made = await as(async (tx) => {
      const { spec, documents } = await createSpec(tx, sctx, by, project.id, {
        name: `${name} ${word}`,
        type: 'feature',
        flow: 'requirements-first',
        description: `${word} described`,
        markdown: {
          requirements: `# Requirements\n\n### Requirement 1: ${word}\n\n1. WHEN a parcel leaves THEN the ${word} system SHALL say so\n`,
          // nobody approves a design that holds its template only
          design: '# Design\n\n## Overview\n\nA label is printed.\n',
        },
      })
      if (changes.length > 0) await setSpecFeatures(tx, sctx, by, spec.id, changes)
      const docs = Object.fromEntries(documents.map((d) => [d.kind, d.id])) as Record<string, string>
      const item = await createWorkItem(tx, items, by, project.id, { title: `${name} item ${word}`, specId: spec.id, labels: [`label-${word.toLowerCase()}`], description: { purpose: `${word} purpose` } })
      const kase = await createTestCase(tx, tests, by, project.id, { title: `${name} case ${word}`, description: `${word} case`, steps: [{ action: `${word} act`, expected: `${word} result` }], status: 'active', labels: [`tests-${word.toLowerCase()}`], workItems: [item.id], criteria: [`${spec.slug}:1.1`] })
      await addTestCaseComment(tx, tests, by, kase.id, { body: `${word} on the case` })
      await createLink(tx, { audit: w.deps.auditSink }, { userId: by.userId }, { type: 'document', id: docs.requirements!, projectId: project.id }, fileId)
      const attachmentId = Bun.randomUUIDv7()
      await tx.named('test.areas.attachment')`
        insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, width, height, created_by, ready_at)
        values (${attachmentId}, ${A}, ${project.id}, 'document', ${docs.requirements!}, ${docs.requirements!}, ${`picture-${word}.png`}, 'image/png', 1024, ${sha(word)}, 'ready', 10, 10, ${by.userId}, now())`
      return { specId: spec.id, slug: spec.slug, docs, itemId: item.id, itemKey: `${project.key}-${item.number}`, caseId: kase.id, caseKey: `TC-${kase.number}`, fileId, attachmentId }
    })
    const thread = await createThread(comments, by, A, made.docs.requirements!, { anchor: { type: 'document' }, body: `${word} in a comment` })
    await as(async (tx) => {
      await indexSpec(tx, made.specId)
      await indexWorkItem(tx, made.itemId)
      await indexTestCase(tx, made.caseId)
      await indexThread(tx, thread.id)
    })
    return { ...made, threadId: thread.id }
  }
  const shipping = await part('Track a parcel', OURS, [features.parcels])
  const pricing = await part('Seasonal prices', SECRET, [features.discounts])
  const both = await part('Free shipping', SHARED, [features.shipping, features.discounts])
  const loose = await part('Clean up', SECRET, [])

  const org = (path = '') => `/api/v1/orgs/${A}${path}`
  const of = (path = '') => org(`/spec-projects/${project.id}${path}`)
  const give = async (who: Person, role: SpecsAreaRole, documentIds: string[]) => {
    const res = await w.call(P.lead, 'PUT', of(`/area-members/${who.userId}`), { role, documentIds })
    if (res.status !== 200) throw new Error(`area ${res.status}: ${res.text.slice(0, 300)}`)
  }
  await give(P.sue, 'editor', [features.shipping])
  await give(P.com, 'commenter', [features.shipping])
  await give(P.vic, 'viewer', [features.shipping])
  await give(P.lou, 'editor', [features.shipping])
  await give(P.pia, 'editor', [features.pricing])
  await give(P.two, 'editor', [features.shipping, features.pricing])

  const idsOf = (p: Part) => [p.specId, ...Object.values(p.docs), p.itemId, p.caseId, p.fileId, p.threadId, p.attachmentId]
  return {
    w, c, A, sctx, P, project, features, shipping, pricing, both, loose, productId,
    outside: [features.pricing, features.discounts, productId, ...idsOf(pricing), ...idsOf(loose)],
    org, of, give,
  }
}

/** Everything of the other part that an answer tells: the word all its texts hold, and its ids. `[]` is what it should be. */
export function traces(world: AreaWorld, text: string, said = ''): string[] {
  const all = text.toLowerCase()
  const asked = said.toLowerCase()
  return [SECRET.toLowerCase(), ...world.outside, world.pricing.itemKey.toLowerCase() + '"', world.loose.itemKey.toLowerCase() + '"'].filter((v) => all.includes(v) && !asked.includes(v))
}

/** The same platform with the switch `specs.areas` off. A process has one switch, so what asks for it by itself (`areas/reach.ts`) hears "off" only while `during` runs. */
export async function areasOff(w: AreaWorld['w']): Promise<{ app: WorldApp; during<T>(run: () => Promise<T>): Promise<T> }> {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.areas', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  const app = w.app({ deps: { flags } })
  useAreasSwitch(() => true)
  return {
    app,
    async during(run) {
      useAreasSwitch(() => false)
      try {
        return await run()
      } finally {
        useAreasSwitch(() => true)
      }
    },
  }
}
