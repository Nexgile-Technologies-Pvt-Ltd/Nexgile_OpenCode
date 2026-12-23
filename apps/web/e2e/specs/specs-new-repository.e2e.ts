/**
 * SCP-9, a repository created from a template, in the web app on the local stack (a fresh organisation and an
 * installation of the fake GitHub App per test):
 *
 * - An owner puts a repository on the list of templates in the Git settings, from its pasted address; the host says
 *   that it is no template until it is marked as one; the rule for names is checked while it is typed.
 * - A project's admin, who is no admin of the organisation, starts a repository: a name against the rule and a taken
 *   one are said before they leave the page. GitHub's page opens with everything filled in and refuses while its
 *   account allows nobody to create; then it creates. Back in Nexgile, Connect gives the state of the default branch,
 *   the pull request with the product and steering documents and the first work item. All of it in under three
 *   minutes, with no right for Nexgile to create a repository.
 * - An address with a template and a name (what the agent hands over) opens the form filled in. What waits survives a
 *   reload, is shown to the other admins, and can be given up.
 * - Serious or critical axe issues: none on both pages; 320 px: no sideways scroll.
 * GitLab, the rights of every role, the limits and the switch are in
 * `apps/platform-api/src/specs/__tests__/repository-templates.integration.ts`.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ADMIN = 'editor@acme.test'
const SECOND = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
/** The page's time from Start to connected, from the issue. */
const LIMIT_MS = 3 * 60_000

type Args = Parameters<Parameters<typeof test>[2]>[0]
const panel = (page: Page) => page.locator('[data-repository-templates]')
const dialog = (page: Page) => page.locator('[data-settings-dialog="repository-template"]')
const section = (page: Page) => page.locator('[data-new-repository]')
const form = (page: Page) => page.locator('[data-new-repository-form]')
const nameField = (page: Page) => form(page).getByLabel(en('specs.newRepository.name'), { exact: true })
const waiting = (page: Page, fullName: string) => page.locator(`[data-repository-creation="${fullName}"]`)

async function noSidewaysScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
}

async function world({ browser, specsTeam, fakeGithub }: Pick<Args, 'browser' | 'specsTeam' | 'fakeGithub'>, key: string) {
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'editor' }, { email: SECOND, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const installed = await fakeGithub.installApp(team.org, { repositories: ['hello-world', 'specs-demo'] })
  const project = await createProject(team, { name: 'New repository', key })
  for (const [email, role] of [[ADMIN, 'admin'], [SECOND, 'admin'], [VIEWER, 'viewer']] as const) await addProjectMember(team, project.id, email, role)
  const template = `${installed.account}/specs-demo`
  const dev = async (path: string, body: unknown) => {
    const res = await fetch(`${fakeGithub.url}/_dev/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect(res.status, await res.text()).toBe(200)
  }
  return {
    team, installed, project, template, dev,
    markTemplate: () => dev(`repos/${template}/template`, { template: true }),
    openGit: (page: Page) => openShown(page, team, `/o/${encodeURIComponent(team.orgSlug)}/settings/git`, panel(page)),
    openRepositories: (page: Page, query = '') => openShown(page, team, `${specsPaths.settings(team.orgSlug, project.key, 'repositories')}${query}`, section(page)),
  }
}

/** Adds the template as the owner does over the API, for a test that is about what comes after. */
const addTemplate = (team: SpecsTeam, installationId: string, fullName: string, usableBy: 'project_admins' | 'org_admins' = 'project_admins') =>
  clientOf(team).call('specs.repositoryTemplates.create', { params: { orgId: team.orgId }, body: { installationId, fullName, purpose: 'Services with an API', usableBy } })

test('SCP-9: an owner lists a template and a rule for names; a project admin creates a repository on GitHub from it and connects it in under 3 minutes', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const { team, installed, project, template, dev, markTemplate, openGit, openRepositories } = await world({ browser, specsTeam, fakeGithub }, 'NRE')
  const owner = team.owner.page

  // the list of templates: an address is taken, both fields are needed, and the host says whether it is a template
  await openGit(owner)
  await expect(panel(owner)).toContainText(en('web.settings.git.templates.empty'))
  await panel(owner).getByRole('button', { name: en('web.settings.git.templates.add') }).click()
  await dialog(owner).getByRole('button', { name: en('web.settings.git.templates.save') }).click()
  await expect(dialog(owner).locator('[data-error-summary]')).toContainText(en('web.settings.git.templates.errors.purposeRequired'))
  await dialog(owner).getByLabel(en('web.settings.git.templates.path'), { exact: true }).fill(`${fakeGithub.url}/${template}.git`)
  await dialog(owner).getByLabel(en('web.settings.git.templates.purpose')).fill('Services with an API <b>and</b> a database')
  await expectNoSeriousViolations(owner)
  await owner.keyboard.press('Enter')
  await expect(dialog(owner)).toHaveCount(0)
  await expect(panel(owner).getByRole('alert')).toHaveText(en('web.settings.git.templates.savedNotATemplate', { name: template }))
  const row = panel(owner).locator(`[data-repository-template="${template}"]`)
  await expect(row).toContainText('Services with an API <b>and</b> a database')
  await markTemplate()
  await row.getByRole('button', { name: en('web.settings.git.templates.editOf', { name: template }) }).click()
  await dialog(owner).getByRole('button', { name: en('web.settings.git.templates.save') }).click()
  await expect(panel(owner).getByRole('status').first()).toHaveText(en('web.settings.git.templates.saved', { name: template }))

  // the rule for names
  const rule = panel(owner).getByLabel(en('web.settings.git.templates.nameRule'))
  await rule.fill('{shop,billing')
  await expect(panel(owner)).toContainText(en('web.settings.git.templates.errors.ruleBraces'))
  await expect(panel(owner).getByRole('button', { name: en('web.settings.git.templates.saveRule') })).toBeDisabled()
  await rule.fill('{shop,billing}-*')
  await expect(panel(owner)).toContainText(en('web.settings.git.templates.ruleExample', { example: 'shop-name' }))
  await panel(owner).getByRole('button', { name: en('web.settings.git.templates.saveRule') }).click()
  await expect(panel(owner).locator('[data-name-rule="{shop,billing}-*"]')).toHaveCount(1)
  await expectNoSeriousViolations(owner)
  await owner.setViewportSize({ width: 320, height: 720 })
  await noSidewaysScroll(owner)
  await owner.setViewportSize({ width: 1280, height: 800 })

  // a Viewer reads the list and the rule, and changes neither
  const viewer = team.people[VIEWER]!.page
  await openGit(viewer)
  await expect(panel(viewer)).toContainText(en('web.settings.git.templates.nameRuleIs', { rule: '{shop,billing}-*' }))
  await expect(panel(viewer).getByRole('button')).toHaveCount(0)

  // the form: a name against the rule, and a taken one, are said before the person leaves the page
  await fetch(`${fakeGithub.url}/new`, { method: 'POST', body: new URLSearchParams({ template, owner: installed.account, name: 'shop-taken', visibility: 'private', grant: 'on' }) })
  const admin = team.people[ADMIN]!.page
  // connecting before the repository is there answers 409
  team.people[ADMIN]!.consoleGuard.allow(/\/repository-creations\/[^/]+\/connect$/)
  await openRepositories(admin)
  const startedAt = Date.now()
  await section(admin).locator('[data-new-repository-start]').click()
  await expect(form(admin).getByLabel(en('specs.newRepository.template'), { exact: true })).toBeFocused()
  await expect(form(admin).locator('[data-template-purpose]')).toContainText('Services with an API <b>and</b> a database')
  await nameField(admin).fill('orders')
  await nameField(admin).blur()
  await expect(form(admin)).toContainText(en('specs.newRepository.errors.nameRule', { rule: '{shop,billing}-*' }))
  await nameField(admin).fill('shop-taken')
  await expect(form(admin)).toContainText(en('specs.newRepository.errors.nameTaken', { name: `${installed.account}/shop-taken`, host: 'GitHub' }))
  await form(admin).locator('[data-new-repository-continue]').click()
  await expect(form(admin).locator('[data-error-summary]')).toBeVisible()
  await nameField(admin).fill('shop-orders')
  const fullName = `${installed.account}/shop-orders`
  await expect(form(admin)).toContainText(en('specs.newRepository.notes.nameFree', { name: fullName }))
  await form(admin).getByLabel(en('specs.newRepository.descriptionField')).fill('Orders & returns')
  await expectNoSeriousViolations(admin)
  await admin.setViewportSize({ width: 320, height: 720 })
  await noSidewaysScroll(admin)
  await admin.setViewportSize({ width: 1280, height: 800 })
  await form(admin).getByLabel(en('specs.newRepository.descriptionField')).press('Enter')

  // the steps, which survive a reload; connecting before it is there says so
  const card = waiting(admin, fullName)
  await expect(card.locator('[data-open-host]')).toBeFocused()
  await reloadShown(admin, team, card)
  await expect(form(admin)).toHaveCount(0)
  await card.locator('[data-connect-new-repository]').click()
  await expect(card).toContainText(en('specs.newRepository.errors.notThere', { host: 'GitHub', name: fullName }))
  await expectNoSeriousViolations(admin)
  await admin.setViewportSize({ width: 320, height: 720 })
  await noSidewaysScroll(admin)
  await admin.setViewportSize({ width: 1280, height: 800 })

  // GitHub's page: everything is filled in; its refusal is in its own words, and Nexgile says what to do about it
  await dev(`accounts/${installed.account}/repository-creation`, { allowed: false })
  const [host] = await Promise.all([admin.context().waitForEvent('page'), card.locator('[data-open-host]').click()])
  await expect(host.getByLabel('Repository template')).toHaveValue(template)
  await expect(host.getByLabel('Owner')).toHaveValue(installed.account)
  await expect(host.getByLabel('Repository name')).toHaveValue('shop-orders')
  await expect(host.getByLabel('Description')).toHaveValue('Orders & returns')
  await expect(host.getByLabel('Visibility')).toHaveValue('private')
  await host.getByRole('button', { name: 'Create repository' }).click()
  await expect(host.getByRole('alert')).toContainText('permission to create repositories')
  await card.locator('[data-not-created] summary').click()
  await expect(card).toContainText(en('specs.newRepository.steps.notAllowedGitHub'))
  await dev(`accounts/${installed.account}/repository-creation`, { allowed: true })
  await host.getByRole('button', { name: 'Create repository' }).click()
  await expect(host.getByRole('status')).toHaveText(`Created ${fullName}.`)
  await host.close()

  // connected: the branch, the pull request, the work item, and the row in the project's list
  await card.locator('[data-connect-new-repository]').click()
  const done = admin.locator(`[data-repository-connected="${fullName}"]`)
  await expect(done.getByRole('heading')).toBeFocused()
  expect(Date.now() - startedAt).toBeLessThan(LIMIT_MS)
  await expect(card).toHaveCount(0)
  await expect(done.locator('[data-branch-protection="off"] a')).toHaveAttribute('href', new RegExp(`/${fullName}/settings/branches$`))
  await expect(done).not.toContainText('was not made from')
  await expect(admin.getByRole('table').getByText(fullName, { exact: true })).toBeVisible()
  await expect(done.locator('[data-export-state="opened"] a')).toHaveAttribute('href', /\/pull\/\d+$/, { timeout: 60_000 })
  expect((await fakeGithub.pullRequests(fullName)).length).toBe(1)
  await expectNoSeriousViolations(admin)
  await done.getByRole('link', { name: /^NRE-1:/ }).click()
  await expect(admin).toHaveURL(new RegExp(`/specs/${project.key}/items/NRE-1$`))
  await expect(admin.getByRole('heading', { name: 'Fill in what the template leaves open' }).first()).toBeVisible()
})

test('SCP-9: an address fills the form in; what waits is there for the other admins and can be given up; a template for admins only is not offered', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const { team, installed, template, markTemplate, openRepositories } = await world({ browser, specsTeam, fakeGithub }, 'NRA')
  await markTemplate()
  const admin = team.people[ADMIN]!.page
  const second = team.people[SECOND]!.page

  // no template yet: the owner gets the way to the Git settings, a project admin is told who adds one
  await openRepositories(admin)
  await expect(section(admin).locator('[data-new-repository-none]')).toHaveText(en('specs.newRepository.none'))
  await openRepositories(team.owner.page)
  await expect(section(team.owner.page).getByRole('link', { name: en('specs.newRepository.gitSettings') })).toHaveAttribute('href', /\/settings\/git$/)

  const saved = await addTemplate(team, installed.installationId, template, 'org_admins')
  await openRepositories(admin)
  await expect(section(admin).locator('[data-new-repository-none]')).toHaveText(en('specs.newRepository.noneForYou'))
  await clientOf(team).call('specs.repositoryTemplates.update', { params: { orgId: team.orgId, templateId: saved.id }, body: { installationId: installed.installationId, fullName: template, purpose: 'Services', usableBy: 'project_admins', revision: saved.revision } })

  // the agent's address: the form is open and filled in, and the address is clean once it was used
  await openRepositories(admin, `?template=${saved.id}&name=shop-returns#new-repository`)
  await expect(nameField(admin)).toHaveValue('shop-returns')
  await expect(form(admin).getByLabel(en('specs.newRepository.template'), { exact: true })).toHaveValue(saved.id)
  await form(admin).getByRole('button', { name: en('specs.newRepository.cancel') }).click()
  await expect(form(admin)).toHaveCount(0)
  await expect(section(admin).getByRole('heading', { name: en('specs.newRepository.title') })).toBeFocused()
  await section(admin).locator('[data-new-repository-start]').click()
  await expect(nameField(admin)).toHaveValue('shop-returns')
  // a double click starts one
  await form(admin).locator('[data-new-repository-continue]').dblclick()
  const fullName = `${installed.account}/shop-returns`
  await expect(waiting(admin, fullName)).toHaveCount(1)
  expect(new URL(admin.url()).search).toBe('')

  // the other admin sees it, with who started it, and gives it up; the first one's card then says that it no longer waits
  await openRepositories(second)
  await expect(waiting(second, fullName)).toContainText('Eddie Editor')
  await waiting(second, fullName).locator('[data-give-up]').click()
  const confirm = second.locator('[data-settings-dialog="give-up-repository"]')
  await expect(confirm).toContainText(en('specs.newRepository.steps.giveUpDescription', { host: 'GitHub' }))
  await confirm.getByRole('button', { name: en('specs.newRepository.steps.giveUp') }).click()
  await expect(waiting(second, fullName)).toHaveCount(0)
  await expect(section(second).getByRole('heading', { name: en('specs.newRepository.title') })).toBeFocused()
  team.people[ADMIN]!.consoleGuard.allow(/\/repository-creations\/[^/]+\/connect$/)
  await waiting(admin, fullName).locator('[data-connect-new-repository]').click()
  await expect(waiting(admin, fullName)).toContainText(en('specs.newRepository.steps.gone'))
  await waiting(admin, fullName).getByRole('button', { name: en('specs.newRepository.steps.close') }).click()
  await expect(waiting(admin, fullName)).toHaveCount(0)
})
