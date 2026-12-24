/**
 * BRN-4 on the local stack with the fake GitHub: a person links their GitHub account from Account settings, Git
 * accounts (the App's user authorization through PLT-05's one callback), the return is said once and taken out of the
 * address, a cancel on GitHub says so, a double click starts one link, and Unlink in one tab leaves the other tab
 * saying it was already unlinked; the organisation's switch "Agents read only repositories the person can open on the
 * Git host" on the Git settings page (off by default, saved at once, kept on reload, Space switches it; a viewer reads
 * it in words). Keyboard, 320 px and axe on both pages.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

const ACCOUNT = '/account/git-accounts'
const LINK_ROUTE = '/api/v1/me/git-identities/github'
/** The fake's first user, whom its authorize page signs in when no `login` is asked for. */
const LOGIN = 'acme-owner'

/** Unlinks the signed-in person's GitHub account as the app does (Origin and the session's CSRF token): 204, or 404 when none. */
async function unlinkAsThePage(page: Page): Promise<number> {
  const me = await page.request.get(`${stack.web}/api/v1/me`)
  if (me.status() !== 200) return me.status()
  const { csrfToken } = (await me.json()) as { csrfToken: string }
  const res = await page.request.delete(`${stack.web}${LINK_ROUTE}`, { headers: { origin: new URL(stack.web).origin, 'x-csrf-token': csrfToken } })
  return res.status()
}

/** Nothing wider than the window: no sideways scrolling at a phone's width. */
async function expectNoSidewaysScroll(page: Page, width: number): Promise<void> {
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(scrollWidth).toBeLessThanOrEqual(width)
}

test.describe('Git accounts (BRN-4)', () => {
  test.describe.configure({ mode: 'serial' })

  test.afterEach(async ({ page }) => {
    // owner@acme.test is shared: leave it unlinked (204, or 404 when already)
    expect([204, 404]).toContain(await unlinkAsThePage(page))
  })

  test('link through the fake GitHub with the keyboard: said once, kept on reload and back; unlink in one tab, the other says it was already unlinked', async ({ page, context, signInAs }) => {
    await signInAs(page, 'owner@acme.test', ACCOUNT)
    expect([204, 404]).toContain(await unlinkAsThePage(page))
    await page.goto(ACCOUNT)
    await expect(page.getByRole('heading', { level: 2, name: en('web.account.gitAccounts.heading') })).toBeVisible()
    const row = page.locator('[data-git-account="github"]')
    await expect(row).toHaveAttribute('data-linked', 'no')
    await expect(row).toContainText(en('web.account.gitAccounts.notLinked'))
    await expectNoSeriousViolations(page)

    // Enter on the focused Link: GitHub's authorization, the callback, and back here with the query taken out
    const link = page.getByRole('button', { name: en('web.account.gitAccounts.link') })
    await link.focus()
    await expect(link).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-git-link-return="linked"]')).toHaveText(en('web.account.gitAccounts.linkedNow'))
    await expect(page).toHaveURL(`${stack.web}${ACCOUNT}`)
    await expect(row).toHaveAttribute('data-linked', 'yes')
    await expect(page.locator(`[data-git-account-login="${LOGIN}"]`)).toContainText(LOGIN)
    await expectNoSeriousViolations(page)

    // a reload and back do not say it again, and it stays linked
    await page.reload()
    await expect(page.locator(`[data-git-account-login="${LOGIN}"]`)).toBeVisible()
    await expect(page.locator('[data-git-link-return]')).toHaveCount(0)
    await page.goBack()
    await page.goto(ACCOUNT)
    await expect(page.locator(`[data-git-account-login="${LOGIN}"]`)).toBeVisible()
    await expect(page.locator('[data-git-link-return]')).toHaveCount(0)

    // a second tab of the same person
    const second = await context.newPage()
    await second.goto(ACCOUNT)
    await expect(second.locator(`[data-git-account-login="${LOGIN}"]`)).toBeVisible()

    // the first tab unlinks through its dialog
    await page.getByRole('button', { name: en('web.account.gitAccounts.unlinkOf', { login: LOGIN }) }).click()
    const dialog = page.locator('dialog[data-settings-dialog="unlink-github"]')
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(en('web.account.gitAccounts.unlinkTitle', { login: LOGIN }))
    await expectNoSeriousViolations(page)
    // Escape keeps it linked
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(row).toHaveAttribute('data-linked', 'yes')
    await page.getByRole('button', { name: en('web.account.gitAccounts.unlinkOf', { login: LOGIN }) }).click()
    await dialog.locator('[data-git-unlink-confirm]').click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-git-unlinked="now"]')).toHaveText(en('web.account.gitAccounts.unlinkedNow'))
    await expect(row).toHaveAttribute('data-linked', 'no')

    // the second tab still shows the link; its Unlink says it was already unlinked, and the row follows
    await second.getByRole('button', { name: en('web.account.gitAccounts.unlinkOf', { login: LOGIN }) }).click()
    await second.locator('dialog[data-settings-dialog="unlink-github"] [data-git-unlink-confirm]').click()
    await expect(second.locator('[data-git-unlinked="already"]')).toHaveText(en('web.account.gitAccounts.alreadyGone'))
    await expect(second.locator('[data-git-account="github"]')).toHaveAttribute('data-linked', 'no')
    await second.close()

    // unlinked right after the link: "is linked" does not stand beside "is unlinked"
    await page.getByRole('button', { name: en('web.account.gitAccounts.link') }).click()
    await expect(page.locator('[data-git-link-return="linked"]')).toBeVisible()
    await page.getByRole('button', { name: en('web.account.gitAccounts.unlinkOf', { login: LOGIN }) }).click()
    await dialog.locator('[data-git-unlink-confirm]').click()
    await expect(page.locator('[data-git-unlinked="now"]')).toBeVisible()
    await expect(page.locator('[data-git-link-return]')).toHaveCount(0)
  })

  test('a cancel on GitHub says nothing was linked; a double click starts one link; an unknown error code is never shown as it came; 320 px', async ({ page, signInAs }) => {
    await signInAs(page, 'owner@acme.test', ACCOUNT)
    expect([204, 404]).toContain(await unlinkAsThePage(page))
    await page.goto(ACCOUNT)
    // GitHub's page answers as when the person presses Cancel: the callback gets error=access_denied and the state
    await page.route(`${stack.fakeGithub}/login/oauth/authorize**`, async (route) => {
      const res = await route.fetch({ maxRedirects: 0 })
      const back = new URL(res.headers().location!)
      back.searchParams.delete('code')
      back.searchParams.set('error', 'access_denied')
      // A page that sends the browser on, not a 302: Playwright's WebKit cannot fulfil a request with a redirect (#822)
      const to = back.toString().replaceAll('&', '&amp;').replaceAll('"', '&quot;')
      await route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><title>GitHub</title><meta http-equiv="refresh" content="0;url=${to}">` })
    })
    const starts: string[] = []
    page.on('request', (r) => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === LINK_ROUTE) starts.push(r.url())
    })
    await page.getByRole('button', { name: en('web.account.gitAccounts.link') }).dblclick()
    await expect(page.locator('[data-git-link-return="cancelled"]')).toHaveText(en('web.account.gitAccounts.error.cancelled'))
    await expect(page).toHaveURL(`${stack.web}${ACCOUNT}`)
    expect(starts).toHaveLength(1)
    await expect(page.locator('[data-git-account="github"]')).toHaveAttribute('data-linked', 'no')
    await page.unroute(`${stack.fakeGithub}/login/oauth/authorize**`)

    // a made-up code reads as an expired link, never as the words that came
    await page.goto(`${ACCOUNT}?error=${encodeURIComponent('<b>Your account is closed</b>')}`)
    await expect(page.locator('[data-git-link-return="state_invalid"]')).toHaveText(en('web.account.gitAccounts.error.stateInvalid'))
    await expect(page.locator('body')).not.toContainText('Your account is closed')
    await expect(page).toHaveURL(`${stack.web}${ACCOUNT}`)

    await page.setViewportSize({ width: 320, height: 720 })
    await page.reload()
    await expect(page.getByRole('button', { name: en('web.account.gitAccounts.link') })).toBeVisible()
    await expectNoSidewaysScroll(page, 320)
    await expectNoSeriousViolations(page)
  })
})

test("the organisation's switch: off by default, Space turns it on, saved at once and kept on reload; a viewer reads it in words; 320 px and axe", async ({ page, org, addMember, signInAs }) => {
  const gitPage = `/o/${org.slug}/settings/git`
  await page.goto(gitPage)
  const section = page.locator('[data-person-access]')
  await expect(section).toHaveAttribute('data-person-access', 'off')
  await expect(section.getByRole('heading', { level: 2, name: en('web.settings.git.personAccess.title') })).toBeVisible()
  const toggle = section.getByRole('switch', { name: en('web.settings.git.personAccess.label') })
  await expect(toggle).not.toBeChecked()
  await expect(section.getByRole('link', { name: en('web.settings.git.personAccess.linkAccount') })).toHaveAttribute('href', ACCOUNT)
  await expectNoSeriousViolations(page)

  await toggle.focus()
  await page.keyboard.press('Space')
  await expect(section).toHaveAttribute('data-person-access', 'on')
  await expect(section).toContainText(en('web.settings.git.personAccess.savedOn'))
  await expect(toggle).toBeChecked()
  await expect(toggle).toBeEnabled()
  await page.reload()
  await expect(page.locator('[data-person-access]')).toHaveAttribute('data-person-access', 'on')
  await expect(page.locator('[data-person-access]')).not.toContainText(en('web.settings.git.personAccess.savedOn'))

  await page.setViewportSize({ width: 320, height: 720 })
  await expect(page.locator('[data-person-access]')).toBeVisible()
  await expectNoSidewaysScroll(page, 320)
  await expectNoSeriousViolations(page)

  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'viewer@acme.test', gitPage)
  await expect(page.locator('[data-person-access-read-only]')).toHaveText(en('web.settings.git.personAccess.onReadOnly'))
  await expect(page.locator('[data-person-access]').getByRole('switch')).toHaveCount(0)
  await expectNoSidewaysScroll(page, 320)
  await expectNoSeriousViolations(page)
})
