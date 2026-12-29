/**
 * CIX-9 on the local stack: the code page of a repository's mainframe files, in the project's settings ("Mainframe
 * files"). That a workspace then reads such a file is tested in `../code-index.e2e.ts`, which needs runner containers.
 *
 * - By keyboard: a page chosen, saved with **Save**, which goes away and gives the focus back; the choice is there after a
 *   reload; axe and 320 px; a double click saves once; the project's feed names the change.
 * - A slow answer, a failed one and trying again; two tabs, where the later save counts; a repository that somebody
 *   disconnected meanwhile.
 * - Each repository has its own page.
 * - An Editor and a Viewer see no settings and get 403; another organisation's person gets 404 and nobody signed in 401;
 *   the kill switch keeps the choice.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { setFlag } from '../support/admin.ts'
import { signedInRequestContext } from '../support/people.ts'
import { newRequestContext, platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'page-editor@page.test'
const VIEWER = 'page-viewer@page.test'
const KEY = 'CP'

const setting = (page: Page, fullName: string) => page.locator(`[data-code-page-of="${fullName}"]`)
const select = (page: Page, fullName: string) => setting(page, fullName).locator('[data-code-page-select]')
const save = (page: Page, fullName: string) => setting(page, fullName).locator('[data-code-page-save]')
const notice = (page: Page, fullName: string) => setting(page, fullName).locator('[data-code-page-notice]')
const problem = (page: Page, fullName: string) => setting(page, fullName).locator('[data-specs-problem]')
const settings = (team: SpecsTeam) => specsPaths.settings(team.orgSlug, KEY, 'repositories')

test('the code page of mainframe files: keyboard, reload, slow and failed saves, two tabs, a repository that is gone, roles and the switch', async ({ page, browser, specsTeam, fakeGithub, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const installed = await fakeGithub.installApp(team.org, { repositories: ['specs-demo', 'hello-world'] })
  const [host, shop] = ['/specs-demo', '/hello-world'].map(end => installed.repositories.find(r => r.fullName.endsWith(end))!) as [typeof installed.repositories[number], typeof installed.repositories[number]]
  const project = await createProject(team, { name: 'Pay', key: KEY, visibility: 'organisation' })
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const connected = await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: host.id } })
  const other = await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: shop.id } })
  const saved = async () => Object.fromEntries((await client.call('specs.repositories.list', { params })).items.map(r => [r.id, r.codePage]))
  expect(await saved()).toEqual({ [connected.id]: null, [other.id]: null })

  // by keyboard: the list, then Save, which the focus leaves for the list again
  await openShown(page, team, settings(team), select(page, host.fullName))
  await expect(page.getByRole('heading', { name: 'Mainframe files' })).toBeVisible()
  await expect(page.getByLabel(`Code page of ${host.fullName}`)).toHaveValue('')
  await expect(page.locator('[data-code-page-save]')).toHaveCount(0)
  await select(page, host.fullName).focus()
  await page.keyboard.type('IBM-1141')
  await expect(select(page, host.fullName)).toHaveValue('ibm1141')
  await page.keyboard.press('Tab')
  await expect(save(page, host.fullName)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(notice(page, host.fullName)).toHaveText(`Saved. Each workspace reads the files of ${host.fullName} again at its next refresh, which takes some minutes.`)
  await expect(select(page, host.fullName)).toBeFocused()
  await expect(save(page, host.fullName)).toHaveCount(0)
  await expect(notice(page, shop.fullName)).toBeEmpty()
  await expectNoSeriousViolations(page)
  await page.locator('[data-code-pages]').screenshot({ path: test.info().outputPath('code-page.png') })
  expect(await saved()).toEqual({ [connected.id]: 'ibm1141', [other.id]: null })

  // there after a reload, on a phone's width too
  await page.setViewportSize({ width: 320, height: 800 })
  await reloadShown(page, team, select(page, host.fullName))
  await expect(select(page, host.fullName)).toHaveValue('ibm1141')
  await expect(select(page, host.fullName).locator('option:checked')).toHaveText('IBM-1141 (Germany, Austria, with the euro sign)')
  await expect(select(page, shop.fullName)).toHaveValue('')
  await select(page, shop.fullName).selectOption('ibm1142')
  await expect(save(page, shop.fullName)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  // the whole name is in the field, on more lines than one
  expect(await select(page, host.fullName).evaluate(field => field.scrollHeight - field.clientHeight)).toBeLessThanOrEqual(1)
  await page.locator('[data-code-pages]').screenshot({ path: test.info().outputPath('code-page-320.png') })
  // chosen back: nothing to save
  await select(page, shop.fullName).selectOption('')
  await expect(save(page, shop.fullName)).toHaveCount(0)
  await page.setViewportSize({ width: 1280, height: 800 })

  // a double click and a slow answer: one request, the list keeps what is being saved
  const writes: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().endsWith('/code-page')) writes.push(request.postData() ?? '')
  })
  let answer = () => {}
  const held = new Promise<void>((resolve) => { answer = resolve })
  await page.route(/\/code-page$/, async (route) => {
    await held
    await route.continue()
  })
  await select(page, shop.fullName).selectOption('ibm037')
  await save(page, shop.fullName).dblclick()
  await expect(save(page, shop.fullName)).toHaveText('Saving…')
  await expect(save(page, shop.fullName)).toBeDisabled()
  answer()
  await expect(notice(page, shop.fullName)).toContainText('Saved.')
  expect(writes).toEqual([JSON.stringify({ codePage: 'ibm037' })])
  await page.unroute(/\/code-page$/)

  // no connection: the choice stays, and Save works again
  consoleGuard.allow(/code-page|Failed to load resource/)
  await page.route(/\/code-page$/, route => route.abort())
  await select(page, shop.fullName).selectOption('ibm1047')
  await save(page, shop.fullName).click()
  await expect(page.getByText(en('specs.project.errors.offline'))).toBeVisible()
  await expect(select(page, shop.fullName)).toHaveValue('ibm1047')
  await page.unroute(/\/code-page$/)
  await save(page, shop.fullName).click()
  await expect(notice(page, shop.fullName)).toContainText('Saved.')
  await expect(problem(page, shop.fullName)).toHaveCount(0)
  expect(await saved()).toEqual({ [connected.id]: 'ibm1141', [other.id]: 'ibm1047' })

  // two tabs: the later save counts
  const second = await page.context().newPage()
  await openShown(second, team, settings(team), select(second, host.fullName))
  await select(page, host.fullName).selectOption('ibm500')
  await save(page, host.fullName).click()
  await expect(notice(page, host.fullName)).toContainText('Saved.')
  await expect(select(second, host.fullName)).toHaveValue('ibm1141')
  await select(second, host.fullName).selectOption('')
  await save(second, host.fullName).click()
  await expect(notice(second, host.fullName)).toHaveText(`Saved. Files of ${host.fullName} in EBCDIC are not read any more.`)
  await second.close()
  await reloadShown(page, team, select(page, host.fullName))
  await expect(select(page, host.fullName)).toHaveValue('')

  // the project's feed says who changed it
  await page.goto(specsPaths.project(team.orgSlug, KEY))
  const line = page.locator('[data-activity-verb="specs.repository.code_page_changed"]')
  await expect(line.first()).toContainText("changed the code page of a repository's mainframe files")

  // who may not change it
  for (const email of [EDITOR, VIEWER]) {
    const person = team.people[email]!
    const refused = await clientOf(team, person).call('specs.codePage.set', { params: { ...params, repositoryId: connected.id }, body: { codePage: 'ibm273' } }).then(() => null, (e: { status: number }) => e.status)
    expect([email, refused]).toEqual([email, 403])
    await person.page.goto(settings(team))
    await expect(person.page.locator('main')).toBeVisible()
    await expect(person.page.locator('[data-code-pages]')).toHaveCount(0)
  }
  const url = `/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/repositories/${connected.id}/code-page`
  const { request: outsider } = await signedInRequestContext(`outsider-${Date.now().toString(36)}@page.test`)
  const signedOut = await newRequestContext()
  try {
    await expect(platformClient(outsider).call('specs.codePage.set', { params: { ...params, repositoryId: connected.id }, body: { codePage: 'ibm273' } })).rejects.toMatchObject({ status: 404 })
    expect((await signedOut.put(url, { data: { codePage: 'ibm273' } })).status()).toBe(401)
  } finally {
    await outsider.dispose()
    await signedOut.dispose()
  }

  // the switch off: the choice is kept and nothing can be changed
  await setFlag('specs.code_files', '--deny-org', team.orgSlug)
  try {
    await expect.poll(() => client.call('specs.codePage.set', { params: { ...params, repositoryId: connected.id }, body: { codePage: 'ibm273' } }).then(() => null, (e: { code: string }) => e.code), { timeout: 30_000 }).toBe('feature_disabled')
    await openShown(page, team, settings(team), select(page, shop.fullName))
    await expect(page.locator('[data-code-pages]')).toContainText('Reading mainframe files is turned off for now. The choices are kept.')
    await expect(select(page, shop.fullName)).toBeDisabled()
    await expect(select(page, shop.fullName)).toHaveValue('ibm1047')
  } finally {
    await setFlag('specs.code_files', '--remove-deny-org', team.orgSlug)
  }

  // a repository that somebody disconnected while the page was open. The page follows within a moment (its list is read again), so
  // for the moment before that the test holds its list
  await expect.poll(() => client.call('specs.codePage.set', { params: { ...params, repositoryId: connected.id }, body: { codePage: null } }).then(() => 'on', () => 'off'), { timeout: 30_000 }).toBe('on')
  await expect.poll(async () => {
    await reloadShown(page, team, select(page, shop.fullName))
    return select(page, shop.fullName).isEnabled()
  }, { timeout: 60_000 }).toBe(true)
  const listOfBefore = await client.call('specs.repositories.list', { params, query: { limit: 100 } })
  const isList = (url: URL) => url.pathname.endsWith(`/spec-projects/${params.projectId}/repositories`)
  await page.route(isList, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: listOfBefore }) : route.fallback()))
  await client.call('specs.repositories.disconnect', { params: { ...params, repositoryId: other.id } })
  await select(page, shop.fullName).selectOption('ibm273')
  await save(page, shop.fullName).click()
  await expect(problem(page, shop.fullName)).toBeVisible()
  await page.locator('[data-code-pages]').screenshot({ path: test.info().outputPath('code-page-gone.png') })

  // disconnecting it here as well is no failure: it is out of the project, which is what was asked for
  await page.getByRole('button', { name: `Disconnect ${shop.fullName}`, exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.unroute(isList)
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText(`${shop.fullName} is disconnected.`)).toBeAttached()
  await expect(page.locator('[data-repository-name]', { hasText: shop.fullName })).toHaveCount(0)
})
