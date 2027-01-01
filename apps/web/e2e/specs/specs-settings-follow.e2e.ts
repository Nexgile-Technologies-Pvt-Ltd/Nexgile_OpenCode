/**
 * The settings of a project are open on one screen while a colleague changes them on another (#1865): each page shows by itself what is
 * there now. Whoever believed the old setting would tell others about it, or change something that is no longer there. What the person at
 * the page typed and has not saved stays as they typed it.
 */
import type { Browser, Page } from '@playwright/test'
import type { PlatformClient } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { openStill } from './support/measure.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeamBuilder } from './support/specs-fixtures.ts'

const CHIEF = 'chief@e2e-follow.test'
const EVE = 'eve@e2e-follow.test'
const GUEST = 'guest@e2e-follow.test'

interface Case {
  tab: string
  /** The address of what the page reads, below the one of the project. */
  reads: string
  /** The part of the page, where it has parts. */
  search?: string
  /** What the person at the page does and does not save. */
  begins?(page: Page): Promise<unknown>
  /** What the colleague saves. */
  change(client: PlatformClient, at: { orgId: string; projectId: string }, users: { owner: string; eve: string }): Promise<unknown>
  follows(page: Page): Promise<unknown>
  /** Who began something is told of the other one's words. */
  tells?(page: Page): Promise<unknown>
  /** What was begun is still there. */
  stays?(page: Page): Promise<unknown>
}

const TYPED = 'Typed and not saved'
const video = (page: Page) => page.locator('[data-run-video-days]')
const urgent = (page: Page, name: string) => page.locator(`[data-urgent-setting="${name}"]`)
const drift = (page: Page, name: string) => page.locator(`[data-drift-setting="${name}"]`)
const status = (page: Page, category: string) => page.locator(`[data-status-category="${category}"] [data-status-name]`).first()
const category = (page: Page) => page.locator('[data-design-category-form="add"] [data-design-category-field="name"]')
const value = (page: Page) => page.locator('[data-test-account-field="value"]')
const intro = (page: Page) => page.locator('[data-form-intro]')
const kind = (page: Page, name: string) => page.locator(`[data-project-kind="${name}"]`)
const text = (page: Page) => page.locator('[data-template-text]')

const CASES: readonly Case[] = [
  {
    tab: 'pull-requests',
    reads: 'settings',
    begins: (page) => video(page).fill('21'),
    change: (client, at) => client.call('specs.projects.updateSettings', { params: at, body: { prSync: { commentOnPr: true }, runVideos: { pictureInPullRequest: false } } }),
    follows: async (page) => {
      await expect(page.locator('[data-pr-setting="commentOnPr"]')).toHaveAttribute('aria-checked', 'true')
      await expect(page.locator('[data-run-videos] input[type="checkbox"]')).not.toBeChecked()
    },
    stays: (page) => expect(video(page)).toHaveValue('21'),
  },
  {
    tab: 'drift-checks',
    reads: 'drift/settings',
    begins: (page) => page.locator('[data-drift-days="second"]').fill('9'),
    change: async (client, at) => {
      await client.call('specs.drift.updateSettings', { params: at, body: { conclusionOnDifference: 'failure', timeZone: 'Asia/Kolkata' } })
      await client.call('specs.newCode.settings', { params: at, body: { weekly: false, alert: { files: 7, days: 3 } } })
    },
    follows: async (page) => {
      await expect(drift(page, 'conclusionOnDifference').locator('input[value="failure"]')).toBeChecked()
      await expect(page.locator('[data-new-code-notice="weekly"]')).not.toBeChecked()
      await expect(page.locator('[data-new-code-notice="files"]')).toHaveValue('7')
    },
    stays: (page) => expect(page.locator('[data-drift-days="second"]')).toHaveValue('9'),
  },
  {
    tab: 'templates',
    reads: 'writing-standard',
    // with specs.full_depth each kind of page has a tab of its own (DPH-2)
    search: '?tab=change',
    begins: async (page) => {
      await page.locator('[data-writing-standard-section="terminology"]').check()
      await text(page).fill(TYPED)
    },
    change: async (client, at) => {
      const now = await client.call('specs.writingStandard.get', { params: at })
      await client.call('specs.writingStandard.put', { params: at, body: { ...now, language: 'de' } })
      await client.call('specs.templates.put', { params: { ...at, type: 'spec-tasks' }, body: { markdown: '# Tasks\n', updatedAt: null } })
    },
    follows: async (page) => {
      await expect(page.locator('[data-writing-standard-language-choice="de"]')).toBeChecked()
      await expect(page.locator('[data-template-type="spec-tasks"]')).toHaveAttribute('data-template-customised', '')
    },
    stays: async (page) => {
      await expect(page.locator('[data-writing-standard-section="terminology"]')).toBeChecked()
      await expect(text(page)).toHaveValue(TYPED)
    },
  },
  {
    tab: 'approvals',
    reads: 'approval-default',
    change: async (client, at) => {
      const policy = { approverRoles: ['owner' as const], approvers: [], required: 1, blockOnOpenComments: false, blockOnPendingSuggestions: true, requireRehearsal: false }
      const { id } = await client.call('specs.approvalTemplates.create', { params: { orgId: at.orgId }, body: { name: 'Bank', policy } })
      await client.call('specs.approvalDefault.put', { params: at, body: { templateId: id } })
    },
    follows: (page) => expect(page.locator('[data-approval-default-choice] option:checked')).toHaveText('Bank'),
  },
  {
    tab: 'statuses',
    reads: 'work-item-statuses',
    begins: (page) => status(page, 'blocked').fill('Stuck'),
    change: async (client, at) => {
      const list = await client.call('specs.workItemStatuses.list', { params: at })
      const statuses = list.items.map(({ id, name, category, isDefault }) => ({ ...(id ? { id } : {}), name: category === 'done' ? 'Shipped' : name || en(`specs.workItems.status.${category}`), category, isDefault }))
      await client.call('specs.workItemStatuses.replace', { params: at, body: { revision: list.revision, statuses } })
    },
    follows: (page) => expect(status(page, 'done')).toHaveValue('Shipped'),
    stays: (page) => expect(status(page, 'blocked')).toHaveValue('Stuck'),
  },
  {
    tab: 'design-categories',
    reads: 'design-categories',
    begins: (page) => category(page).fill(TYPED),
    change: (client, at) => client.call('specs.designCategories.create', { params: at, body: { name: 'Interfaces', startingText: '' } }),
    follows: (page) => expect(page.locator('[data-design-category="Interfaces"]')).toBeVisible(),
    stays: (page) => expect(category(page)).toHaveValue(TYPED),
  },
  {
    tab: 'test-accounts',
    reads: 'test-accounts',
    begins: (page) => value(page).fill(TYPED),
    change: (client, at) => client.call('specs.testAccounts.setSecret', { params: { ...at, key: 'staging.admin' }, body: { value: 'made up' } }),
    follows: (page) => expect(page.locator('[data-test-account-secret="staging.admin"]')).toBeVisible(),
    stays: (page) => expect(value(page)).toHaveValue(TYPED),
  },
  {
    tab: 'standards',
    reads: 'standards',
    begins: (page) => kind(page, 'Mobile').check(),
    change: (client, at) => client.call('specs.standards.setKinds', { params: at, body: { kinds: ['Web'] } }),
    follows: (page) => expect(kind(page, 'Web')).toBeChecked(),
    stays: (page) => expect(kind(page, 'Mobile')).toBeChecked(),
  },
  {
    tab: 'security-contacts',
    reads: 'security-contacts',
    change: (client, at, { owner }) => client.call('specs.securityContacts.set', { params: at, body: { userIds: [owner] } }),
    follows: (page) => expect(page.locator('[data-security-contacts="named"]')).toBeVisible(),
  },
  {
    tab: 'requests',
    reads: 'requests',
    change: (client, at) => client.call('specs.projectRequests.settings', { params: at, body: { allowed: true, personId: null } }),
    follows: (page) => expect(page.locator('[data-request-setting="allowed"]')).toBeChecked(),
  },
  {
    tab: 'urgent-fixes',
    reads: 'urgent-fixes',
    begins: (page) => urgent(page, 'workingDays').fill('4'),
    change: (client, at) => client.call('specs.urgentFixes.settings', { params: at, body: { label: 'right now', workingDays: 8, blockAt: 6 } }),
    follows: (page) => expect(urgent(page, 'label')).toHaveValue('right now'),
    // the other one changed the days too: they are told, and what they typed stays
    tells: (page) => expect(page.locator('[data-saved-meanwhile]')).toContainText('8'),
    stays: (page) => expect(urgent(page, 'workingDays')).toHaveValue('4'),
  },
  {
    tab: 'members',
    reads: 'members',
    change: (client, at, { eve }) => client.call('specs.members.put', { params: { ...at, userId: eve }, body: { role: 'commenter' } }),
    follows: (page) => expect(page.locator('[data-member-role="commenter"], select[data-member-role]').last()).toBeVisible(),
  },
  {
    tab: 'guests',
    reads: 'guests',
    change: (client, at) => client.call('specs.guests.invite', { params: at, body: { email: GUEST, wholeProject: true, role: 'viewer', endsOn: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) } }),
    follows: (page) => expect(page.locator('[data-project-guests]')).toContainText(GUEST),
  },
  {
    // on the new screens it stands on the page where feedback is connected
    tab: 'feedback-form',
    reads: 'feedback-form',
    begins: (page) => intro(page).fill(TYPED),
    change: (client, at) => client.call('specs.feedback.updateForm', { params: at, body: { enabled: true, intro: 'What is missing?' } }),
    follows: (page) => expect(page.locator('[data-form-setting="enabled"]')).toHaveAttribute('aria-checked', 'true'),
    tells: (page) => expect(page.locator('[data-saved-meanwhile]')).toContainText('What is missing?'),
    stays: (page) => expect(intro(page)).toHaveValue(TYPED),
  },
]

/** A project with two who lead it: one at the page, one who changes the settings elsewhere. */
async function twoAtWork(browser: Browser, specsTeam: SpecsTeamBuilder) {
  const team = await specsTeam(browser, [
    { email: CHIEF, orgRole: 'admin' },
    { email: EVE, orgRole: 'editor' },
  ])
  const project = await createProject(team, { name: 'Pager shop', key: 'PAGE' })
  await addProjectMember(team, project.id, CHIEF, 'admin')
  const client = clientOf(team)
  const { version } = await client.call('specs.standards.get', { params: { orgId: team.orgId } })
  await client.call('specs.standards.settings', { params: { orgId: team.orgId }, body: { version, enabled: true, dailyCostUsd: 5, kinds: ['Mobile', 'Web'] } })
  return { team, project, client, page: team.people[CHIEF]!.page, at: { orgId: team.orgId, projectId: project.id }, users: { owner: team.owner.userId, eve: team.people[EVE]!.userId } }
}

/** Only with `specs.full_depth`: the list of cases stands on the tab of a feature. */
const CASES_IN_DEPTH: Case = {
  tab: 'templates',
  reads: 'requirement-cases',
  search: '?tab=feature',
  change: async (client, at) => {
    const list = await client.call('specs.requirementCases.get', { params: at })
    await client.call('specs.requirementCases.put', { params: at, body: { version: list.version, cases: list.cases.map(({ id, on }) => ({ id, on: id === 'done_twice' ? false : on })) } })
  },
  follows: (page) => expect(page.locator('[data-case="done_twice"]').getByRole('switch')).not.toBeChecked(),
}

test('an open page of the settings shows by itself what a colleague saves, and what was typed there stays', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const { team, project, client, page, at, users } = await twoAtWork(browser, specsTeam)
  for (const one of CASES) {
    await test.step(one.tab, async () => {
      await openStill(page, `${specsPaths.project(team.orgSlug, project.key)}/settings/${one.tab}${one.search ?? ''}`)
      await one.begins?.(page)
      await one.change(client, at, users)
      await one.follows(page)
      await one.tells?.(page)
      await one.stays?.(page)
    })
  }

  // and what the two of them did is saved together
  await openStill(page, `${specsPaths.project(team.orgSlug, project.key)}/settings/urgent-fixes`)
  await urgent(page, 'workingDays').fill('4')
  await client.call('specs.urgentFixes.settings', { params: at, body: { label: 'at once', workingDays: 8, blockAt: null } })
  await expect(urgent(page, 'label')).toHaveValue('at once')
  await page.locator('[data-urgent-settings-save]').click()
  await expect(page.getByText(en('specs.urgentFixes.settings.saved'))).toBeVisible()
  expect((await client.call('specs.urgentFixes.list', { params: at, query: { limit: 1 } })).settings).toEqual({ label: 'at once', workingDays: 4, blockAt: null })
})

test('a colleague saves while the page still reads the setting: the answer from before, which comes last, does not stand (#2493)', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const { team, project, client, page, at, users } = await twoAtWork(browser, specsTeam)
  await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
  for (const one of [...CASES, CASES_IN_DEPTH]) {
    await test.step(`${one.tab}: ${one.reads}`, async () => {
      // what the server said before the change is on its way until `go`, and there once `come` is over
      const isIt = (address: URL) => address.pathname.endsWith(`/spec-projects/${project.id}/${one.reads}`)
      const before: { go(): void; come: Promise<void> }[] = []
      let isSlow = true
      await page.route(isIt, async (route) => {
        if (!isSlow || route.request().method() !== 'GET') return route.fallback()
        const response = await route.fetch()
        const wait = Promise.withResolvers<void>()
        const come = wait.promise.then(() => route.fulfill({ response }))
        before.push({ go: wait.resolve, come })
        await come
      })
      const hears = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/spec-projects/${project.id}/events`) && response.ok())
      await page.goto(`${specsPaths.project(team.orgSlug, project.key)}/settings/${one.tab}${one.search ?? ''}`)
      await hears
      await expect.poll(() => before.length, `the page ${one.tab} reads ${one.reads}`).toBeGreaterThan(0)
      isSlow = false
      await one.change(client, at, users)
      await one.follows(page)
      for (const answer of before) answer.go()
      await Promise.all(before.map((answer) => answer.come))
      await page.unroute(isIt)
      await holds(() => one.follows(page).then(() => true), true, 500, `the page ${one.tab} follows the change of ${one.reads}`)
    })
  }
})

test('a colleague deletes the design category that is being edited: what was written stays until its person closes it', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Pager shop', key: 'PAGE' })
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const { id } = await client.call('specs.designCategories.create', { params, body: { name: 'Interfaces', startingText: 'What we connect to.' } })
  await client.call('specs.designCategories.create', { params, body: { name: 'Security', startingText: '' } })

  const { page, consoleGuard } = team.owner
  // the browser's own note about a category that is not there
  consoleGuard.allow('the server responded with a status of 404')
  await openStill(page, `${specsPaths.project(team.orgSlug, project.key)}/settings/design-categories`)
  await page.locator('[data-design-category="Interfaces"] [data-design-category-edit]').click()
  const form = page.locator('[data-design-category-form="edit"]')
  const words = form.locator('[data-design-category-field="startingText"]')
  await words.fill(TYPED)
  await client.call('specs.designCategories.delete', { params: { orgId: team.orgId, categoryId: id } })
  await expect(form).toContainText(en('specs.designCategories.deletedMeanwhile'))
  await expect(words).toHaveValue(TYPED)
  await page.locator('[data-design-category-save="edit"]').click()
  await expect(form).toContainText(en('specs.designCategories.deletedMeanwhile'))
  await expect(words).toHaveValue(TYPED)
  await form.getByRole('button', { name: en('specs.project.cancel') }).click()
  await expect(page.locator('[data-design-category]')).toHaveCount(1)
  await expect(page.locator('[data-design-category="Security"]')).toBeVisible()
})

test('whoever is named as a security contact finds Security findings among the tools at once, and no longer when they are taken out', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EVE, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Pager shop', key: 'PAGE' })
  await addProjectMember(team, project.id, EVE, 'editor')
  const { page, userId } = team.people[EVE]!
  const set = (userIds: string[]) => clientOf(team).call('specs.securityContacts.set', { params: { orgId: team.orgId, projectId: project.id }, body: { userIds } })
  await openStill(page, `${specsPaths.project(team.orgSlug, project.key)}/tools`)
  const tool = page.locator('[data-tool="security"]')
  await expect(page.locator('[data-tool]').first()).toBeVisible()
  await expect(tool).toHaveCount(0)
  await set([team.owner.userId, userId])
  await expect(tool).toBeVisible()
  await set([team.owner.userId])
  await expect(tool).toHaveCount(0)
})
