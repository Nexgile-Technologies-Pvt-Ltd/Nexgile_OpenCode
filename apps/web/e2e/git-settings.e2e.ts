/**
 * WEB-07's Git settings page on the local stack with the fake GitHub, in Chromium, Firefox and WebKit: an installation
 * made through PLT-05's real flow (WEB-11's `fakeGithub.installApp`) is listed with its two repositories; Remove after
 * typing the account login removes it and shows where to uninstall the App on GitHub; PLT-05's callback parameters
 * (`?installed=1`, `?error=<code>`) are said once and taken out of the address (moved here from WEB-04's install
 * return page); editors and viewers read only; Refresh list and its 5-minute wait; a suspended installation; axe at
 * 1280 and 390 px.
 */
import type { Page, Route } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { allowFakeGithubFavicon, asOwner } from './support/workspace.ts'

const gitPage = (org: TestOrg, query = '') => `/o/${org.slug}/settings/git${query}`

function installation(page: Page, account: string) {
  return page.locator(`[data-installation="${account}"]`)
}

/** The repositories table of one installation: its rows' `owner/name`. */
async function repositoriesOf(page: Page, account: string): Promise<string[]> {
  const table = installation(page, account).locator(`[data-settings-table="repositories-${account}"]`)
  await expect(table.locator('[data-repository]').first()).toBeVisible()
  return (await table.locator('[data-repository]').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-repository') ?? ''))).sort()
}

test('an installation through the fake install flow is listed with its two repositories; Remove after typing the login shows the uninstall URL', async ({ page, org, fakeGithub }) => {
  const installed = await fakeGithub.installApp(org)
  await page.goto(gitPage(org))
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.git.title') })).toBeVisible()
  const section = installation(page, installed.account)
  await expect(section.getByRole('heading', { level: 2, name: installed.account })).toBeVisible()
  expect(await repositoriesOf(page, installed.account)).toEqual([`${installed.account}/hello-world`, `${installed.account}/specs-demo`].sort())
  const search = section.getByRole('searchbox', { name: en('web.settings.git.search') })
  await search.fill(' SPECS-DEMO ')
  expect(await repositoriesOf(page, installed.account)).toEqual([`${installed.account}/specs-demo`])
  await search.fill('no-matching-repository')
  await expect(section).toContainText(en('web.settings.table.noMatch'))
  await search.clear()
  await expect(section.locator('[data-repository]')).toHaveCount(2)
  await expect(page.getByRole('button', { name: en('web.settings.git.installAnother') })).toBeVisible()
  await expectNoSeriousViolations(page)

  await section.getByRole('button', { name: en('web.settings.git.removeOf', { account: installed.account }) }).click()
  const dialog = page.locator('dialog[data-settings-dialog="remove-installation"]')
  await expect(dialog).toBeVisible()
  const confirm = dialog.getByRole('button', { name: en('web.settings.git.remove'), exact: true })
  const typed = dialog.getByLabel(en('web.settings.git.removeType'))
  for (const wrong of [installed.account.toUpperCase(), ` ${installed.account}`, installed.account.slice(0, -1)]) {
    await typed.fill(wrong)
    await expect(confirm).toBeDisabled()
  }
  await typed.fill(installed.account)
  await expectNoSeriousViolations(page)
  await confirm.click()
  await expect(dialog).toHaveCount(0)

  const removed = page.locator('[data-git-removed]')
  await expect(removed).toHaveText(en('web.settings.git.removed_other', { account: installed.account, count: 2 }))
  const link = page.getByRole('link', { name: en('web.settings.git.uninstallLink') })
  await expect(link).toHaveAttribute('href', new RegExp(`/settings/installations/${installed.githubInstallationId}$`))
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(installation(page, installed.account)).toHaveCount(0)
  const left = await asOwner(org, client => client.call('git.installations.list', { params: { orgId: org.id } }))
  expect(left.items.map(i => i.id)).not.toContain(installed.installationId)
})

test('?installed=1: the banner and Create a workspace, once; the query leaves the address', async ({ page, org, fakeGithub, addMember, signInAs }) => {
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await page.goto(gitPage(org, `?installed=1&account=${installed.account}`))
  const banner = page.locator('[data-git-installed]')
  await expect(banner).toContainText(en('cloud.github.installed.titleOn', { account: installed.account }))
  await expect(page).toHaveURL(`${stack.web}${gitPage(org)}`)
  await expect(installation(page, installed.account)).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.reload()
  await expect(installation(page, installed.account)).toBeVisible()
  await expect(banner).toHaveCount(0)

  // an account that is not connected here is not repeated from the address
  await page.goto(gitPage(org, '?installed=1&account=somebody-else'))
  await expect(installation(page, installed.account)).toBeVisible()
  await expect(banner).toContainText(en('cloud.github.installed.title'))
  await expect(banner).not.toContainText('somebody-else')
  await banner.getByRole('button', { name: en('cloud.github.createWorkspace') }).click()
  await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/agents/new`)

  // A viewer cannot create a workspace: the banner has no button
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'viewer@acme.test', gitPage(org, '?installed=1'))
  await expect(banner).toContainText(en('cloud.github.installed.title'))
  await expect(banner.getByRole('button')).toHaveCount(0)
})

test('right after a connection the page says that the repositories are being read, and shows them without a reload', async ({ page, org, fakeGithub }) => {
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  // The background job has not read them yet: the first two answers are empty
  let answers = 0
  await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/repositories`, async route => {
    answers += 1
    if (answers > 2) return route.continue()
    return route.fulfill({ json: { items: [], nextCursor: null } })
  })
  await page.goto(gitPage(org, '?installed=1'))
  const section = installation(page, installed.account)
  await expect(section.getByText(en('web.settings.git.firstReading', { host: 'GitHub' }))).toBeVisible()
  await expect(section.getByText(en('web.settings.git.noRepositories'))).toHaveCount(0)
  await expect(section.locator(`[data-repository="${installed.account}/hello-world"]`)).toBeVisible({ timeout: 15_000 })
  await expect(section.getByText(en('web.settings.git.firstReading', { host: 'GitHub' }))).toHaveCount(0)
})

test('?error=<code>: each of PLT-05\'s codes has its words with Try again, never the raw value', async ({ page, org }) => {
  await page.goto(gitPage(org, '?error=already_attached&account=other-org'))
  await expect(page.getByRole('alert')).toContainText(en('cloud.github.installError.already_attached'))
  await expect(page.getByRole('alert')).toContainText('other-org')
  await expect(page.getByRole('button', { name: en('cloud.common.tryAgain') })).toBeVisible()
  await expect(page).toHaveURL(`${stack.web}${gitPage(org)}`)
  await expectNoSeriousViolations(page)

  await page.goto(gitPage(org, '?error=github_unavailable'))
  await expect(page.getByRole('alert')).toHaveText('GitHub did not answer. Try again in a moment.')
  await expect(page.getByRole('button', { name: en('cloud.common.tryAgain') })).toBeVisible()

  for (const code of ['cancelled', 'not_owner', 'state_invalid'] as const) {
    await page.goto(gitPage(org, `?error=${code}`))
    await expect(page.getByRole('alert')).toHaveText(en(`cloud.github.installError.${code}`))
  }

  // GitHub asked the owners of the account: nothing failed, and the install is offered as before
  await page.goto(gitPage(org, '?error=approval_requested'))
  await expect(page.getByText(en('cloud.github.installError.approval_requested'))).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('button', { name: en('cloud.github.connect') })).toBeVisible()

  const raw = '<b>meteor_strike</b>'
  await page.goto(gitPage(org, `?error=${encodeURIComponent(raw)}`))
  await expect(page.getByRole('alert')).toHaveText(en('cloud.github.installError.other'))
  await expect(page.locator('body')).not.toContainText('meteor_strike')
})

test('editors and viewers read the installations and repositories with no change controls; an admin manages them', async ({ page, org, fakeGithub, addMember, signInAs }) => {
  const installed = await fakeGithub.installApp(org)
  for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
    await addMember(org, email, role)
    await signInAs(page, email, gitPage(org))
    expect(await repositoriesOf(page, installed.account), role).toHaveLength(2)
    await expect(installation(page, installed.account).getByRole('button')).toHaveCount(0)
    await expect(page.getByRole('button', { name: en('web.settings.git.installAnother') })).toHaveCount(0)
    await expectNoSeriousViolations(page)
  }
  await page.goto(gitPage(org, '?error=not_owner'))
  await expect(page.getByRole('alert')).toHaveText(en('cloud.github.installError.not_owner'))
  await expect(page.getByRole('button', { name: en('cloud.common.tryAgain') })).toHaveCount(0)

  await addMember(org, 'admin@acme.test', 'admin')
  await signInAs(page, 'admin@acme.test', gitPage(org))
  await expect(installation(page, installed.account).getByRole('button', { name: en('web.settings.git.removeOf', { account: installed.account }) })).toBeVisible()
  await expect(installation(page, installed.account).getByRole('button', { name: en('web.settings.git.syncOf', { account: installed.account }) })).toBeVisible()
})

test('no installation yet: the owner is offered the install, or to ask the colleague who looks after the code', async ({ page, org, fakeGithub }) => {
  await page.goto(gitPage(org))
  await expect(page.locator('[data-git-empty]')).toContainText(en('cloud.github.installations.none'))
  // two ways of the same weight, for nobody but the person knows which one it is (QAL-1); each stands there once
  await expect(page.locator('[data-git-ask-colleague]')).toContainText(en('web.settings.git.start.colleague'))
  await expect(page.locator('[data-git-connect-myself]')).toContainText(en('web.settings.git.start.myself'))
  await expect(page.locator('[data-git-connect-myself]').getByRole('button', { name: en('cloud.github.connect') })).toBeVisible()
  await expect(page.getByRole('button', { name: en('cloud.github.connect') })).toHaveCount(1)
  await expectNoSeriousViolations(page)

  // QAL-1: somebody else looks after the code: the panel that hands this step over is open, at the address of the colleague
  await page.locator('[data-git-ask-colleague]').getByRole('link').click()
  await expect(page.locator('[data-setup-step="git"]')).toBeVisible()
  await expect(page.getByRole('heading', { name: en('web.setup.panel.title', { step: en('web.home.setup.git.name') }) })).toBeVisible()
  await expect(page.getByLabel(en('web.setup.panel.email'))).toBeFocused()

  // the page that waits shows what the colleague connected, once the person comes back to it, without a reload
  await page.goBack()
  await expect(page.locator('[data-git-ask-colleague]')).toBeVisible()
  await fakeGithub.installApp(org)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('[data-git-empty]')).toHaveCount(0, { timeout: 20_000 })
})

test('no installation yet: an editor is told to ask an owner or admin, and is offered nothing', async ({ page, org, addMember, signInAs }) => {
  await addMember(org, 'editor@acme.test', 'editor')
  await signInAs(page, 'editor@acme.test', gitPage(org))
  await expect(page.locator('[data-git-empty]')).toContainText(en('web.settings.git.askAdmin'))
  await expect(page.locator('[data-git-ask-colleague]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: en('cloud.github.connect') })).toHaveCount(0)
})

test('Refresh list queues a sync (202); a 429 shows the wait and keeps the button disabled; a typed mismatch keeps the Remove dialog', async ({ page, org, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/status of (429|400)/)
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await page.goto(gitPage(org))
  const section = installation(page, installed.account)
  const refresh = section.getByRole('button', { name: en('web.settings.git.syncOf', { account: installed.account }) })
  const syncs: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/repositories/sync')) syncs.push(request.postData() ?? '')
  })
  await refresh.click()
  await expect(section.getByText(en('web.settings.git.syncQueued', { host: 'GitHub' }))).toBeVisible()
  expect(syncs.map(body => JSON.parse(body))).toEqual([{ installationId: installed.installationId }])
  // The list is read again once the queued sync has had time to run
  await expect(section.locator('[data-repository]')).toHaveCount(1)
  // and then the notice is gone: nothing is being read any more
  await expect(section.getByText(en('web.settings.git.syncQueued', { host: 'GitHub' }))).toBeHidden({ timeout: 20_000 })

  // PLT-05 answers a second sync within 5 minutes with 429 (the local stack scales rate limits, so it is forced here)
  await page.route('**/repositories/sync', route => route.fulfill({
    status: 429,
    headers: { 'content-type': 'application/json', 'retry-after': '240' },
    body: JSON.stringify({ error: { code: 'rate_limited', message: 'Too many requests', requestId: 'req_e2e_429', details: { retryAfterSeconds: 240 } } }),
  }))
  await refresh.click()
  await expect(section.locator('[data-sync-wait]')).toHaveText(/in 4 minutes\.$/)
  await expect(refresh).toBeDisabled()
  await expectNoSeriousViolations(page)

  await page.route('**/git/installations/*', (route: Route) => route.request().method() === 'DELETE'
    ? route.fulfill({ status: 400, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: { code: 'confirm_mismatch', message: 'mismatch', requestId: 'req_e2e_400' } }) })
    : route.fallback())
  await section.getByRole('button', { name: en('web.settings.git.removeOf', { account: installed.account }) }).click()
  const dialog = page.locator('dialog[data-settings-dialog="remove-installation"]')
  await dialog.getByLabel(en('web.settings.git.removeType')).fill(installed.account)
  await dialog.getByRole('button', { name: en('web.settings.git.remove'), exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText(en('web.settings.git.confirmMismatch'))
  await expect(dialog.getByLabel(en('web.settings.git.removeType'))).toHaveValue(installed.account)
})

test('a suspended installation says so with GitHub\'s settings link on its host', async ({ page, org, fakeGithub, consoleGuard }) => {
  allowFakeGithubFavicon(consoleGuard)
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  // The fake GitHub has no suspend control: the real answer, marked suspended
  await page.route('**/git/installations', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { items: Array<{ id: string; suspended: boolean }> }
    await route.fulfill({ response, json: { items: body.items.map(i => (i.id === installed.installationId ? { ...i, suspended: true } : i)) } })
  })
  await page.goto(gitPage(org))
  const suspended = installation(page, installed.account).locator('[data-installation-suspended]')
  await expect(suspended).toContainText(en('cloud.github.suspended'))
  const fix = suspended.getByRole('link', { name: en('web.settings.git.suspendedFix') })
  await expect(fix).toHaveAttribute('href', new RegExp(`^${stack.fakeGithub.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}/(organizations/${installed.account}/)?settings/installations$`))
  await expectNoSeriousViolations(page)
})

test.describe('at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the Git page and its Remove dialog pass axe; wide-only columns fold away', async ({ page, org, fakeGithub }) => {
    const installed = await fakeGithub.installApp(org)
    await page.goto(gitPage(org))
    expect(await repositoriesOf(page, installed.account)).toHaveLength(2)
    await expect(page.getByRole('columnheader', { name: en('web.settings.git.columnDefaultBranch') })).toBeHidden()
    await expectNoSeriousViolations(page)
    await installation(page, installed.account).getByRole('button', { name: en('web.settings.git.removeOf', { account: installed.account }) }).click()
    await expect(page.locator('dialog[data-settings-dialog="remove-installation"]')).toBeVisible()
    await expectNoSeriousViolations(page)
  })
})
