/**
 * What the long walk from outside to a merged pull request (../story.ts) needs in an installation for one customer: who asks, who looks on and who may only read, each with a browser and an account of their own, a second
 * repository with an app, its workspace on the machine of the installation, and the model that plays the story, which the walk answers itself.
 */
import type { Browser, Page } from '@playwright/test'
import { expect } from '@playwright/test'
import type { FlagKey } from '@nexgile/platform-client'
import { COMPANY, MORE_PEOPLE, STORYTELLER } from '../../../../../infra/single-customer/walk/names.ts'
import { startFakeLlmServer } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { fakeGithubHelpers } from '../../support/fixtures.ts'
import { slack } from '../../support/slack.ts'
import { LONG, SHOP, worksAsAShop, type Scene } from '../story.ts'
import { PRICES, storyModel } from '../story-model.ts'
import type { Company } from './doors.ts'
import { client, letIn, workspaceIdOf } from './people.ts'
import { makeWorkspace } from './steps.ts'

/** What of the product the story goes through. */
export const SHOP_FLAGS = ['cloud.start_outside', 'cloud.chat_programs', 'cloud.ticket_agents', 'cloud.auto_review', 'cloud.previews', 'cloud.pull_request_page', 'cloud.person_commits'] as const satisfies readonly FlagKey[]
const [ASKER, OWNER] = ['acme-editor', 'acme-owner']
const MODEL = 'acme-story'

/** They link this account at the company's GitHub, as they do it on the page of their accounts. */
async function linkMyGithub(page: Page, slug: string, login: string): Promise<void> {
  const signIn = `https://${COMPANY.github}/login/oauth/authorize**`
  await page.context().route(signIn, (route) => {
    const url = new URL(route.request().url())
    url.searchParams.set('login', login)
    return route.continue({ url: url.href })
  })
  await page.goto('/account/git-accounts')
  const account = page.locator(`[data-commit-accounts="${slug}"] [data-commit-account]`)
  await account.locator('[data-commit-link]').click()
  await expect(account).toHaveAttribute('data-state', 'works', { timeout: 30_000 })
  await page.context().unroute(signIn)
}

export interface Shop extends Company {
  scene: Scene
  /** The organisation is as it was before, for whatever comes next. */
  close(): Promise<void>
}

export async function openShop({ browser, page, slug, repo, asked }: { browser: Browser; page: Page; slug: string; repo: string; asked: Set<string> }): Promise<Shop> {
  const can = client(page)
  const orgId = (await can.call('orgs.list', {})).items.find((one) => one.slug === slug)!.id
  const params = { orgId }
  await expect.poll(async () => {
    const { flags } = await can.call('flags.org', { params })
    return SHOP_FLAGS.filter((flag) => !flags[flag])
  }, { timeout: 60_000 }).toEqual([])

  // one workspace at a time is enough for one machine, and the next page that shows another one wakes it
  for (const { id, state } of (await can.call('workspaces.list', { params })).items) if (state !== 'stopped') await can.call('workspaces.stop', { params: { ...params, workspaceId: id } })

  const model = storyModel()
  const server = await startFakeLlmServer({ ...STORYTELLER, model: MODEL, reply: 'Ready.', respond: model.respond, autoModeReview: 'allow' })
  await can.call('ai.connections.create', {
    params, body: { slug: 'story', name: 'The storyteller', presetId: 'custom', providerType: 'pi_compat', baseUrl: `https://${COMPANY.storyteller}/v1`, models: [MODEL], modelDetails: { [MODEL]: PRICES }, defaultModel: MODEL, apiKey: 'made-up-model-key', workspaceScope: 'all' },
  })
  const asksFirst = async (slugOfModel: string | null) => {
    const { policy: { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug } } = await can.call('ai.policy.get', { params })
    await can.call('ai.policy.put', { params, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: slugOfModel } })
    return defaultConnectionSlug
  }
  const before = await asksFirst('story')

  const [asker, colleague, reader] = [
    await letIn(browser, page, asked, orgId, { ...MORE_PEOPLE.asker, role: 'editor' }), await letIn(browser, page, asked, orgId, { ...MORE_PEOPLE.colleague, role: 'editor' }),
    await letIn(browser, page, asked, orgId, { ...MORE_PEOPLE.reader, role: 'viewer' }),
  ]
  const github = fakeGithubHelpers()
  await github.helpers.pushCommit(repo, SHOP, 'The shop')
  const workspaceId = workspaceIdOf(await makeWorkspace(page, slug, repo))
  await worksAsAShop(page, 'org-story', false)
  await page.goto('about:blank')
  const at = { params: { ...params, workspaceId } }
  const repositoryId = (await asker.can.call('repositories.list', { params })).items.find((one) => one.fullName === repo)!.id
  await can.call('git.settings.update', { params, body: { commits: { identity: 'person', required: false } } })
  await can.call('reviews.repositories.update', { params: { ...params, repositoryId }, body: { isOn: true } })
  await can.call('workspaces.access.set', { params: { ...at.params, userId: asker.id }, body: { role: 'editor' } })
  await linkMyGithub(asker.page, slug, ASKER)
  await github.helpers.setCollaboratorRole(repo, OWNER, 'admin')
  await linkMyGithub(page, slug, OWNER)

  const workspaceState = async () => (await can.call('workspaces.get', at)).workspace.state
  const repository = { id: repositoryId, fullName: repo }
  return {
    slug, orgId, page, asker: { page: asker.page, userId: asker.id }, reader: reader.page, repository,
    scene: {
      slug, page, colleague: colleague.page, repository, account: ASKER, ownMachines: false, model, github: github.helpers, workspaceState,
      threads: async () => (await asker.can.call('threads.list', { params })).items,
      sleeps: async () => {
        if ((await workspaceState()) !== 'stopped') await can.call('workspaces.stop', at)
        await expect.poll(workspaceState, { timeout: LONG }).toBe('stopped')
      },
      refused: async () => (await slack.state()).problems.map(String),
    },
    close: async () => {
      await asksFirst(before)
      await can.call('reviews.repositories.update', { params: { ...params, repositoryId }, body: { isOn: false } })
      await can.call('workspaces.stop', at)
      await github.dispose()
      await server.close()
      for (const one of [asker, colleague, reader]) await one.page.context().close()
    },
  }
}
