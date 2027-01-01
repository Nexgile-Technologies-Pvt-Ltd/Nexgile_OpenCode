/**
 * The made-up shop of the plan's picture as a project (MAP-2): its design documents, with a repository in which one of the places they name
 * is not there. What it says is `SHOP` of the platform's own tests.
 */
import { randomUUID } from 'node:crypto'
import { SHOP, type ShopDocument } from '../../../../platform-api/src/specs/design-map/__tests__/shop-documents.ts'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { FakeGithubHelpers } from '../../support/fixtures.ts'
import { seedDocuments } from './spec-editor.ts'
import { clientOf, createProject, createSpec, expect, specsPaths, type SpecsTeam } from './specs-fixtures.ts'

/** The code of the shop, without the program that clears old baskets. */
const CODE = Object.fromEntries(['apps/web/src/pages/index.ts', 'services/checkout/index.ts', 'services/payments/index.ts'].map((path) => [path, `export const name = '${path}'\n`]))

export interface DesignShop {
  team: SpecsTeam
  project: SpecProjectDetail
  /** The documents by name. */
  ids: Record<string, string>
  at: { orgId: string; projectId: string }
  /** Its code, where it has some, and the newest commit of it. */
  repository: { id: string; fullName: string } | null
  commit: string
  /** The page Designs, with what comes after its address. */
  url(more?: string): string
}

/** A project with these designs, stored as their authors would. */
export async function designs(team: SpecsTeam, documents: readonly ShopDocument[], { key = 'SHOP', name = 'Storefront checkout' } = {}): Promise<DesignShop> {
  const client = clientOf(team)
  const project = await createProject(team, { name, key, visibility: 'organisation' })
  const at = { orgId: team.orgId, projectId: project.id }
  const ids: Record<string, string> = {}
  for (const d of documents) ids[d.name] = (await client.call('specs.projectDocs.create', { params: at, body: { kind: 'system_design', name: d.name, title: d.title, scope: d.scope } })).id
  if (documents.length > 0) await seedDocuments(team, documents.map((d) => ({ document: ids[d.name]!, markdown: `---\ninclusion: manual\n---\n\n# ${d.title}\n\n${d.text}\n` })), { links: true })
  return { team, project, ids, at, repository: null, commit: '', url: (more = '') => `${specsPaths.project(team.orgSlug, key)}/design${more}` }
}

/** The program that clears old baskets, for a shop in which nothing is missing. */
export const JOB = 'services/checkout/src/clearing.ts'
export const JOB_CODE = `import { deleteOldBaskets } from './baskets'\n\nexport const RUNS_AT = '03:10'\nexport const run = () => deleteOldBaskets(90)\n`

/**
 * The whole shop: its code is looked up, two features have a design, and one thing must not be touched. `hasJob`: every place that the texts name is
 * in the code, and what must not be touched is in the clearing job.
 */
export async function designShop(team: SpecsTeam, fakeGithub: Pick<FakeGithubHelpers, 'installApp' | 'pushCommit'>, key = 'SHOP', { hasJob = false } = {}): Promise<DesignShop> {
  const client = clientOf(team)
  // the places in the texts are said from the top of the repository, not from the folder of the documents
  const shop = await designs(team, SHOP.map((d) => ({ ...d, text: d.text.replaceAll(/\]\((apps|services)\//g, '](/$1/') })), { key })
  const [repository] = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories
  shop.repository = repository!
  shop.commit = await fakeGithub.pushCommit(repository!.fullName, hasJob ? { ...CODE, [JOB]: JOB_CODE } : CODE, 'The shop')
  await client.call('specs.repositories.connect', { params: shop.at, body: { gitRepositoryId: repository!.id } })
  for (const documentId of Object.values(shop.ids)) {
    const params = { orgId: team.orgId, documentId }
    await client.call('specs.designDocs.check', { params })
    const isRead = async () => (await client.call('specs.designDocs.links', { params })).items.every((l) => l.kind !== 'code' || l.status !== 'unchecked')
    await expect.poll(isRead, { timeout: 60_000 }).toBe(true)
  }
  // one after the other: the map has them in the order in which they were made. A design with its headings alone would be none
  const designsOfFeatures: { document: string; markdown: string }[] = []
  for (const [feature, what] of [['Saved basket', 'The basket of a customer is kept for 90 days.'], ['Failed payment retry', 'A payment that fails is tried once more after a minute.']] as const) {
    const { documents } = await createSpec(team, shop.project.id, { name: feature, type: 'feature', flow: 'design-first' })
    designsOfFeatures.push({ document: documents.find((d) => d.kind === 'design')!.id, markdown: `# Design Document: ${feature}\n\n## Overview\n\n${what}\n` })
  }
  await seedDocuments(team, designsOfFeatures)
  await client.call('specs.openPoints.create', { params: shop.at, body: { kind: 'oddity', title: 'Clearing job runs at 03:10, not at midnight', note: 'At midnight the old price list is still loaded and baskets lose their prices.', reliedOnBy: 'Finance', code: [hasJob ? { path: JOB, lineFrom: 3, lineTo: 3 } : { path: 'services/checkout/index.ts', lineFrom: 1, lineTo: 1 }] } }, { idempotencyKey: randomUUID() })
  return shop
}
