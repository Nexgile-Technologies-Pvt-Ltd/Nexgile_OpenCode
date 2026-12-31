/**
 * The wikis of repositories (WIS-3) on the local stack: the switch is off by default, so a test opens it for its own organisation. The repository is a
 * copy of the made-up shop at the fake GitHub, and the stack's made-up model writes the pages from its files (`infra/dev/made-up-wiki.ts`).
 */
import { expect, type APIRequestContext } from '@playwright/test'
import type { Wiki } from '@nexgile/platform-client'
import { setFlag } from './admin.ts'
import type { FakeGithubHelpers } from './fixtures.ts'
import type { TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'
import { stack } from './stack.ts'
import { shareModel } from './workspace.ts'

export async function setWikis(request: APIRequestContext, org: Pick<TestOrg, 'id' | 'slug'>, on: boolean): Promise<void> {
  await setFlag('cloud.repository_wiki', on ? '--allow-org' : '--remove-allow-org', org.slug)
  await expect.poll(async () => (await platformClient(request).call('flags.org', { params: { orgId: org.id } })).flags['cloud.repository_wiki'], { timeout: 30_000 }).toBe(on)
}

/** The model that every wiki of the organisation is written with. */
export const shareWikiModel = (org: TestOrg): Promise<void> => shareModel(org, { baseUrl: stack.fakeLlmForRunner, model: 'nexgile-fake-wiki' })

export interface WikiRepository {
  id: string
  fullName: string
}
/** A test says when a wiki is written. */
export async function noWikiByItself(request: APIRequestContext, org: TestOrg): Promise<void> {
  const client = platformClient(request)
  const { version, settings } = await client.call('wiki.org.get', { params: { orgId: org.id } })
  if (settings.isAutomatic) await client.call('wiki.org.put', { params: { orgId: org.id }, body: { expectedVersion: version, isAutomatic: false, monthlyUsd: settings.monthlyUsd } })
}
/** The shop, connected to the organisation. */
export async function connectShop(request: APIRequestContext, org: TestOrg, fakeGithub: FakeGithubHelpers): Promise<WikiRepository> {
  await noWikiByItself(request, org)
  const { repositories: [shop] } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
  return shop!
}

export const readWiki = async (request: APIRequestContext, org: TestOrg, repositoryId: string): Promise<Wiki> => (await platformClient(request).call('wiki.get', { params: { orgId: org.id, repositoryId } })).wiki

/** Waits for the end of the run that was asked for. */
export async function written(request: APIRequestContext, org: TestOrg, repositoryId: string): Promise<Wiki> {
  await expect.poll(async () => { const { run } = await readWiki(request, org, repositoryId); return run?.endedAt ? `${run.state} ${run.problem ?? ''}`.trim() : 'not yet' }, { timeout: 120_000, intervals: [500] }).toMatch(/^(?!not yet)/)
  return readWiki(request, org, repositoryId)
}
export async function writeWiki(request: APIRequestContext, org: TestOrg, repositoryId: string): Promise<Wiki> {
  await platformClient(request).call('wiki.write', { params: { orgId: org.id, repositoryId }, body: { isAll: false } })
  const wiki = await written(request, org, repositoryId)
  expect(wiki.run?.state).toBe('done')
  return wiki
}
