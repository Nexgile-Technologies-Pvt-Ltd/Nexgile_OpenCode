/**
 * The settings of a project are open on one screen while a colleague changes them on another (#1865): each page shows by itself what is
 * there now. Whoever believed the old setting would tell others about it, or change something that is no longer there. What the person at
 * the page typed and has not saved stays as they typed it.
 */
import type { Page } from '@playwright/test'
import type { PlatformClient } from '@nexgile/platform-client'
import { en } from '../support/session-checks.ts'
import { openStill } from './support/measure.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test } from './support/specs-fixtures.ts'

const CHIEF = 'chief@e2e-follow.test'
const EVE = 'eve@e2e-follow.test'
const GUEST = 'guest@e2e-follow.test'

interface Case {
  tab: string
  /** The part of the page, where it has parts. */
  search?: string
  /** What the person at the page does and does not save. */
  begins?(page: Page): Promise<unknown>
  /** What the colleague saves. */
  change(client: PlatformClient, at: { orgId: string; projectId: string }, users: { owner: string; eve: string }): Promise<unknown>
  follows(page: Page): Promise<unknown>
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
    change: async (client, at) => {
      const policy = { approverRoles: ['owner' as const], approvers: [], required: 1, blockOnOpenComments: false, blockOnPendingSuggestions: true, requireRehearsal: false }
      const { id } = await client.call('specs.approvalTemplates.create', { params: { orgId: at.orgId }, body: { name: 'Bank', policy } })
      await client.call('specs.approvalDefault.put', { params: at, body: { templateId: id } })
    },
    follows: (page) => expect(page.locator('[data-approval-default-choice] option:checked')).toHaveText('Bank'),
  },
  {
    tab: 'statuses',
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
    begins: (page) => category(page).fill(TYPED),
    change: (client, at) => client.call('specs.designCategories.create', { params: at, body: { name: 'Interfaces', startingText: '' } }),
    follows: (page) => expect(page.locator('[data-design-category="Interfaces"]')).toBeVisible(),
    stays: (page) => expect(category(page)).toHaveValue(TYPED),
  },
  {
    tab: 'test-accounts',
    begins: (page) => value(page).fill(TYPED),
    change: (client, at) => client.call('specs.testAccounts.setSecret', { params: { ...at, key: 'staging.admin' }, body: { value: 'made up' } }),
    follows: (page) => expect(page.locator('[data-test-account-secret="staging.admin"]')).toBeVisible(),
    stays: (page) => expect(value(page)).toHaveValue(TYPED),
  },
  {
    tab: 'standards',
    begins: (page) => kind(page, 'Mobile').check(),
    change: (client, at) => client.call('specs.standards.setKinds', { params: at, body: { kinds: ['Web'] } }),
    follows: (page) => expect(kind(page, 'Web')).toBeChecked(),
    stays: (page) => expect(kind(page, 'Mobile')).toBeChecked(),
  },
  {
    tab: 'security-contacts',
    change: (client, at, { owner }) => client.call('specs.securityContacts.set', { params: at, body: { userIds: [owner] } }),
    follows: (page) => expect(page.locator('[data-security-contacts="named"]')).toBeVisible(),
  },
  {
    tab: 'requests',
    change: (client, at) => client.call('specs.projectRequests.settings', { params: at, body: { allowed: true, personId: null } }),
    follows: (page) => expect(page.locator('[data-request-setting="allowed"]')).toBeChecked(),
  },
  {
    tab: 'urgent-fixes',
    begins: (page) => urgent(page, 'workingDays').fill('4'),
    change: (client, at) => client.call('specs.urgentFixes.settings', { params: at, body: { label: 'right now', workingDays: 8, blockAt: 6 } }),
    follows: async (page) => {
      await expect(urgent(page, 'label')).toHaveValue('right now')
      // the other one changed the days too: they are told, and what they typed stays
      await expect(page.locator('[data-saved-meanwhile]')).toContainText('8')
    },
    stays: (page) => expect(urgent(page, 'workingDays')).toHaveValue('4'),
  },
  {
    tab: 'members',
    change: (client, at, { eve }) => client.call('specs.members.put', { params: { ...at, userId: eve }, body: { role: 'commenter' } }),
    follows: (page) => expect(page.locator('[data-member-role="commenter"], select[data-member-role]').last()).toBeVisible(),
  },
  {
    tab: 'guests',
    change: (client, at) => client.call('specs.guests.invite', { params: at, body: { email: GUEST, wholeProject: true, role: 'viewer', endsOn: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) } }),
    follows: (page) => expect(page.locator('[data-project-guests]')).toContainText(GUEST),
  },
  {
    // on the new screens it stands on the page where feedback is connected
    tab: 'feedback-form',
    begins: (page) => intro(page).fill(TYPED),
    change: (client, at) => client.call('specs.feedback.updateForm', { params: at, body: { enabled: true, intro: 'What is missing?' } }),
    follows: async (page) => {
      await expect(page.locator('[data-form-setting="enabled"]')).toHaveAttribute('aria-checked', 'true')
      await expect(page.locator('[data-saved-meanwhile]')).toContainText('What is missing?')
    },
    stays: (page) => expect(intro(page)).toHaveValue(TYPED),
  },
]

test('an open page of the settings shows by itself what a colleague saves, and what was typed there stays', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [
    { email: CHIEF, orgRole: 'admin' },
    { email: EVE, orgRole: 'editor' },
  ])
  const project = await createProject(team, { name: 'Pager shop', key: 'PAGE' })
  await addProjectMember(team, project.id, CHIEF, 'admin')
  const at = { orgId: team.orgId, projectId: project.id }
  const users = { owner: team.owner.userId, eve: team.people[EVE]!.userId }
  const client = clientOf(team)
  const { version } = await client.call('specs.standards.get', { params: { orgId: team.orgId } })
  await client.call('specs.standards.settings', { params: { orgId: team.orgId }, body: { version, enabled: true, dailyCostUsd: 5, kinds: ['Mobile', 'Web'] } })

  const { page } = team.people[CHIEF]!
  for (const one of CASES) {
    await test.step(one.tab, async () => {
      await openStill(page, `${specsPaths.project(team.orgSlug, project.key)}/settings/${one.tab}${one.search ?? ''}`)
      await one.begins?.(page)
      await one.change(client, at, users)
      await one.follows(page)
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
