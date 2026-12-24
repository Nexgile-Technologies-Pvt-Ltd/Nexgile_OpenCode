/**
 * PLT-06 (#1134): GitLab and another Git server on the Git settings page, on the local stack and its made-up GitLab
 * (`bun run cloud:dev --gitlab=fake`); tagged `@gitlab`, and it skips without:
 *
 * - An Admin opens the guide, and connects a GitLab. No address, a server that is no GitLab and a refused token are named under
 *   their fields until the projects are there. The token is nowhere afterwards. A new token takes the place of the old one.
 * - The webhook's secret is made and shown once: an event with it is taken, one without it is not. With a signing token
 *   of GitLab, only what is signed with it is taken.
 * - The same server as one that nothing is known of: a repository that is not there is named, one is connected with a user
 *   name, one more is added and taken out again. At 320 px nothing is cut off.
 * - An Editor sees the repositories and no controls.
 * axe on the page and the dialogs.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { request } from 'node:https'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { FAKE_GITLAB_PROJECT, fakeGitlabAnswers, fakeGitlabFiles, fakeGitlabToken, NEEDS_FAKE_GITLAB, newGitlabSigningToken, signedGitlabDelivery } from './support/gitlab.ts'
import { browserStorageText, en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

const git = (key: string, values?: Record<string, string | number>) => en(`web.settings.git.${key}`, values)
const installation = (page: Page, name: string) => page.locator(`[data-installation="${name}"]`)
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const field = (page: Page, name: 'address' | 'token' | 'username' | 'repositories') => page.locator(`[data-connection-field="${name}"]`)
const problemOf = (page: Page, name: Parameters<typeof field>[1]) => field(page, name).locator('xpath=ancestor::*[.//p][1]')
const save = (page: Page) => page.locator('[data-host-save]')
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

async function openPage(page: Page, org: TestOrg): Promise<void> {
  await page.goto(`/o/${org.slug}/settings/git`)
  await expect(page.getByRole('heading', { level: 1, name: git('title') })).toBeVisible()
}

/** One more project on the made-up GitLab, as a person makes one there. */
function newProject(name: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = request(`${stack.fakeGitlab}/projects/new`, { method: 'POST', ca: readFileSync(fakeGitlabFiles().certFile), headers: { 'content-type': 'application/x-www-form-urlencoded' } }, (res) => {
      res.resume()
      if (res.statusCode === 201) resolve(`acme/platform/${name}`)
      else reject(new Error(`the made-up GitLab made no project (${res.statusCode})`))
    })
    req.on('error', reject)
    req.end(new URLSearchParams({ namespace_id: '11', name }).toString())
  })
}

test.describe('GitLab and other Git servers @gitlab', () => {
  test.beforeAll(async () => {
    test.skip(!(await fakeGitlabAnswers()), NEEDS_FAKE_GITLAB)
  })

  test('an Admin connects a GitLab and sets up its webhook; what is wrong is named under its field, and the token is nowhere afterwards', async ({ page, org, addMember, signInAs, consoleGuard }) => {
    consoleGuard.allow(/status of 400/)
    await addMember(org, 'admin@acme.test', 'admin')
    await signInAs(page, 'admin@acme.test', `/o/${org.slug}/settings/general`)
    const token = fakeGitlabToken()
    await openPage(page, org)
    await page.locator('[data-host-connect="gitlab"]').click()
    const form = dialog(page, 'gitlab-connect')
    await expect(field(page, 'address')).toHaveValue('https://gitlab.com')
    await expect(page.locator('[data-host-guide]')).toHaveAttribute('href', '/guides/connect-gitlab')
    await field(page, 'address').fill('acme/platform')
    await save(page).click()
    await expect(problemOf(page, 'address')).toContainText(git('gitlab.problem.addressInvalid'))
    await expect(problemOf(page, 'token')).toContainText(en('web.settings.connections.form.tokenMissing'))
    await expectNoSeriousViolations(page)

    const refusedAt = async (name: 'address' | 'token', key: string, address: string, value: string) => {
      await field(page, 'address').fill(address)
      await field(page, 'token').fill(value)
      await save(page).click()
      await expect(field(page, name)).toBeFocused()
      await expect(problemOf(page, name)).toContainText(git(key))
    }
    // the address of a project in place of the server's
    await refusedAt('address', 'gitlab.problem.notGitLab', `${stack.fakeGitlab}/${FAKE_GITLAB_PROJECT}`, token)
    await refusedAt('token', 'gitlab.problem.tokenRefused', stack.fakeGitlab, `glpat-${randomUUID()}`)
    await expect(installation(page, 'acme')).toHaveCount(0)

    await field(page, 'token').fill(token)
    await save(page).dblclick()
    await expect(form).toHaveCount(0)
    const mine = installation(page, 'acme')
    await expect(mine).toHaveCount(1)
    await expect(page.locator('[data-host-saved="acme"]')).toBeVisible()
    await expect(mine.locator(`[data-repository="${FAKE_GITLAB_PROJECT}"]`)).toBeVisible()
    await expect(mine.locator('[data-connection-credential]')).toHaveAttribute('data-connection-credential', 'ok')
    await expect(mine.locator('[data-connection-function="drift"]')).toHaveAttribute('data-state', 'webhook')
    expect(await page.content()).not.toContain(token)
    expect(await browserStorageText(page)).not.toContain(token)
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('gitlab-connected.png'), fullPage: true })

    await mine.locator('[data-replace-sign-in]').click()
    await expect(field(page, 'address')).toHaveCount(0)
    await field(page, 'token').fill(`glpat-${randomUUID()}`)
    await save(page).click()
    await expect(problemOf(page, 'token')).toContainText(git('gitlab.problem.tokenRefused'))
    await field(page, 'token').fill(token)
    await save(page).click()
    await expect(dialog(page, 'gitlab-credential')).toHaveCount(0)
    await expect(mine.locator('[data-connection-credential]')).toHaveAttribute('data-connection-credential', 'ok')

    const hooks = dialog(page, 'host-hooks')
    await mine.locator('[data-hooks]').click()
    await expect(hooks).toContainText(git('gitlab.hooks.who'))
    await hooks.locator('[data-hooks-make]').click()
    const told = (name: string) => hooks.locator(`[data-told="${name}"] dd`).first().innerText()
    const url = `${stack.api}${new URL(await told('url')).pathname}`
    const secret = await told('secret')
    const body = { project: { id: 1, path_with_namespace: 'acme/other' }, ref: 'refs/heads/main' }
    const withSecret = async (value: string) => (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gitlab-event': 'Push Hook', 'idempotency-key': randomUUID(), 'x-gitlab-token': value }, body: JSON.stringify(body) })).status
    expect(await withSecret(secret)).toBe(202)
    expect(await withSecret(`${secret}x`)).toBe(401)
    await expectNoSeriousViolations(page)

    // GitLab signs: the secret from before is not taken any more
    const signing = newGitlabSigningToken()
    const typed = hooks.getByLabel(git('gitlab.hooks.signing.label'), { exact: true })
    await typed.fill(secret)
    await typed.press('Enter')
    await expect(hooks.locator('[data-signing-token]')).toContainText(git('gitlab.hooks.signing.invalid'))
    await typed.fill(signing.text)
    await hooks.locator('[data-signing-save]').click()
    await expect(hooks.locator('[data-signing-token="used"]')).toContainText(git('gitlab.hooks.signing.done'))
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('gitlab-webhook.png') })
    expect((await fetch(url, { method: 'POST', ...signedGitlabDelivery('Push Hook', body, signing.key) })).status).toBe(202)
    expect((await fetch(url, { method: 'POST', ...signedGitlabDelivery('Push Hook', body, newGitlabSigningToken().key) })).status).toBe(401)
    expect(await withSecret(secret)).toBe(401)
    await hooks.locator('[data-hooks-done]').click()
    await expect(mine.locator('[data-connection-function="drift"]')).toHaveAttribute('data-state', 'works')
  })

  test('another Git server: the refused repository is named, one is connected, one more is added and taken out; an Editor has no controls', async ({ page, org, addMember, signInAs, consoleGuard, browser }) => {
    consoleGuard.allow(/status of 400/)
    const { host } = new URL(stack.fakeGitlab)
    const cloneUrl = (path: string) => `${stack.fakeGitlab}/${path}.git`
    const more = await newProject(`label-${randomUUID().slice(0, 8)}`)
    await openPage(page, org)
    await page.locator('[data-host-connect="generic"]').click()
    const form = dialog(page, 'git-server-connect')
    await expect(page.locator('[data-host-guide]')).toHaveAttribute('href', '/guides/connect-git-server')
    await save(page).click()
    for (const name of ['repositories', 'username', 'token'] as const) await expect(field(page, name)).toHaveAttribute('aria-invalid', 'true')
    await expectNoSeriousViolations(page)

    const elsewhere = 'https://git.example.com/team/app.git'
    await field(page, 'repositories').fill(`${cloneUrl(FAKE_GITLAB_PROJECT)}\n${elsewhere}`)
    await field(page, 'username').fill('nexgile')
    await field(page, 'token').fill(fakeGitlabToken())
    await save(page).click()
    await expect(problemOf(page, 'repositories')).toContainText(git('server.problem.otherServer', { url: elsewhere, host }))
    await field(page, 'repositories').fill(`${cloneUrl(FAKE_GITLAB_PROJECT)}\n${cloneUrl('acme/platform/nothing-here')}`)
    await save(page).click()
    await expect(problemOf(page, 'repositories')).toContainText(cloneUrl('acme/platform/nothing-here'))
    await field(page, 'repositories').fill(cloneUrl(FAKE_GITLAB_PROJECT))
    await save(page).click()
    await expect(form).toHaveCount(0)
    const mine = installation(page, host)
    await expect(mine.locator('[data-repository]')).toHaveText([FAKE_GITLAB_PROJECT])
    await expect(mine.locator('[data-connection-functions]')).toHaveCount(0)

    await page.setViewportSize({ width: 320, height: 720 })
    await mine.locator('[data-add-repositories]').click()
    const adding = dialog(page, 'git-server-repositories')
    await field(page, 'repositories').fill(cloneUrl(more))
    await fits(page)
    await expectNoSeriousViolations(page)
    await save(page).click()
    await expect(adding).toHaveCount(0)
    await expect(mine.locator('[data-repositories-changed]')).toHaveText(git('server.added_one', { number: 1 }))
    await expect(mine.locator('[data-repository]')).toHaveCount(2)
    await fits(page)
    await page.screenshot({ path: test.info().outputPath('git-server-320.png'), fullPage: true })

    await addMember(org, 'editor@acme.test', 'editor')
    const context = await browser.newContext()
    try {
      const editor = await context.newPage()
      await signInAs(editor, 'editor@acme.test', `/o/${org.slug}/settings/git`)
      await expect(installation(editor, host).locator('[data-repository]')).toHaveCount(2)
      await expect(editor.locator('[data-host-connect], [data-add-repositories], [data-remove-repository], [data-replace-sign-in]')).toHaveCount(0)
    } finally {
      await context.close()
    }

    await mine.locator(`[data-remove-repository="${more}"]`).click()
    const remove = dialog(page, 'git-server-remove-repository')
    await expect(remove).toContainText(git('server.removeRepositoryHelp'))
    await remove.getByRole('button', { name: git('server.removeRepository') }).click()
    await expect(remove).toHaveCount(0)
    await expect(mine.locator('[data-repository]')).toHaveText([FAKE_GITLAB_PROJECT])
    await expect(mine.locator('[data-repositories-changed]')).toHaveText(git('server.repositoryRemoved', { name: more }))
  })
})
