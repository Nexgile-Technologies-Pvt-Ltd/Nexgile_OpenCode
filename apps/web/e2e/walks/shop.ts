/**
 * The organisation of the walks from outside to a merged pull request, with real workspace containers and the made-up services of the stack: its people with their accounts, its repository, the
 * models that it shares, and a workspace whose threads begin without asking, each on a machine of its own.
 */
import type { Browser, BrowserContext, Page } from '@playwright/test'
import type { AiModelDetails } from '@nexgile/platform-client'
import { platformScript, setFlag } from '../support/admin.ts'
import { doorOf } from '../support/door.ts'
import { expect, test, type AddMember, type FakeGithubHelpers, type TestOrg } from '../support/fixtures.ts'
import { unlinkGithub } from '../support/git-accounts.ts'
import { signInAs } from '../support/people.ts'
import { letPeopleWriteAsThemselves, linkMyGithub, setPullRequests } from '../support/pull-requests.ts'
import { slack } from '../support/slack.ts'
import { stack } from '../support/stack.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, shareModels, type ModelEndpoint } from '../support/workspace.ts'
import type { Asker } from './doors.ts'
import { LONG, worksAsAShop, type Scene } from './story.ts'

const FLAGS = ['cloud.start_outside', 'cloud.thread_machines', 'cloud.auto_review', 'cloud.previews', 'cloud.person_budgets']
/** Their accounts at the made-up GitHub, where each is one person's. */
const ASKER = 'acme-editor'
const ownerOf = (org: TestOrg) => org.owner.email.replace(/^(.+)@(.+)\.test$/, '$2-$1')

/** An organisation with everything that a story needs, but for who answers as its model. */
export interface Shop extends Omit<Scene, 'model'> {
  org: TestOrg
  asker: Asker
  workspaceId: string
  github: FakeGithubHelpers
}

const contexts: BrowserContext[] = []
export async function browserOf(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext({ baseURL: stack.web })
  contexts.push(context)
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  await signInAs(page, email, '/account')
  return page
}

type Place = Pick<Shop, 'org' | 'workspaceId'>
export const workspaceState = ({ org, workspaceId }: Place) => asOwner(org, async client => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId } })).workspace.state)
const sleeps = async (place: Place): Promise<void> => {
  if ((await workspaceState(place)) !== 'stopped') await asOwner(place.org, async client => { await client.call('workspaces.stop', { params: { orgId: place.org.id, workspaceId: place.workspaceId } }) })
  await expect.poll(() => workspaceState(place), { timeout: LONG }).toBe('stopped')
}

/** `model`: who answers, and what that costs. `files`: what is in the repository. */
export async function openShop({ page, browser, org, fakeGithub, addMember }: { page: Page; browser: Browser; org: TestOrg; fakeGithub: FakeGithubHelpers; addMember: AddMember }, { model, prices, files }: {
  model: ModelEndpoint; prices: AiModelDetails; files: Record<string, string>
}): Promise<Shop> {
  for (const flag of FLAGS) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
  await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'default', '--override', 'runners.running.max=8', '--operator', 'e2e'])
  await shareModels(org, model, { [model.model]: prices }, model.model)
  const userId = await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'member@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const { workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model }, { files })
  const repository = installed.repositories[0]!
  await worksAsAShop(page, 'org-house', true)
  await page.goto('about:blank')
  await setPullRequests(page.request, org, true)
  await letPeopleWriteAsThemselves(org, page.request)
  await asOwner(org, async (client) => {
    await client.call('reviews.repositories.update', { params: { orgId: org.id, repositoryId: repository.id }, body: { isOn: true } })
    await client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role: 'editor' } })
  })
  const theirs = await browserOf(browser, 'editor@acme.test')
  await linkMyGithub(theirs, org, ASKER)
  await fakeGithub.setCollaboratorRole(repository.fullName, ownerOf(org), 'admin')
  await linkMyGithub(page, org, ownerOf(org))
  return {
    org, slug: org.slug, page, repository, github: fakeGithub, workspaceId: workspace.id, account: ASKER, ownMachines: true,
    asker: { email: 'editor@acme.test', userId, page: theirs }, colleague: await browserOf(browser, 'member@acme.test'),
    threads: async () => (await doorOf({ orgId: org.id, userId: org.owner.userId, door: 'api' }).list()).threads,
    sleeps: () => sleeps({ org, workspaceId: workspace.id }),
    workspaceState: () => workspaceState({ org, workspaceId: workspace.id }),
    refused: async () => (await slack.state().catch(() => ({ problems: [] as unknown[] }))).problems.map(String),
  }
}

/** The organisation works without the parts of the walk again, and its workspaces are gone. */
export async function closeShop(org: TestOrg): Promise<void> {
  for (const flag of [...FLAGS, 'cloud.person_commits']) await setFlag(flag, '--remove-allow-org', org.slug)
  await deleteWorkspaces(org)
}

/** What a test does at its end: everybody's account at the Git host is free again, and their browsers are closed. */
export async function everybodyLeaves(page: Page, org: TestOrg): Promise<void> {
  await page.goto('about:blank').catch(() => {})
  for (const context of contexts) for (const open of context.pages()) await unlinkGithub(open).catch(() => {})
  await unlinkGithub(page).catch(() => {})
  for (const context of contexts.splice(0)) await context.close()
  await setPullRequests(page.request, org, false)
  await closeShop(org)
}

/** What everybody had in front of them when a story went wrong. */
export async function shots({ page, asker, colleague }: Shop, name: string): Promise<void> {
  for (const [who, one] of Object.entries({ owner: page, asker: asker.page, colleague })) {
    await one.screenshot({ path: test.info().outputPath(`${name}-${who}.png`) }).catch(() => {})
  }
}
