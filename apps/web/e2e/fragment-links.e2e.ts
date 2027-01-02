/**
 * The links whose fragment carries a token or a code, opened in a tab that already shows their page: only the fragment
 * changes then, so the browser loads nothing (`shell/fragment-link.ts`). Someone opens the email's button in the very
 * tab that waits for the code; each page takes the new link, and the address bar never keeps it. The invitation pages
 * are in `invitations.e2e.ts`.
 */
import { randomBytes } from 'node:crypto'
import { openFirst } from '@nexgile/ui/opened-first'
import { expect, test } from './support/fixtures.ts'
import { localStack, NEEDS_LOCAL_STACK, waitForMail } from './support/notifications.ts'
import { waitForSignedIn } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

test('the links of the subprocessor list are read when they are opened a second time', async ({ page }) => {
  for (const action of ['confirm', 'unsubscribe'] as const) {
    await page.goto(`/legal/subprocessors/${action}`)
    await expect(page.locator('[data-subprocessor-list-expired]')).toBeVisible()
    await page.goto(`/legal/subprocessors/${action}#t=a-token-of-this-test`)
    await expect(page.locator('[data-subprocessor-list-question]')).toBeVisible()
    await expect(page).toHaveURL(`${stack.web}/legal/subprocessors/${action}`)
  }
})

test('a link that a program wrote anew on its way is itself again, and the address bar keeps nothing of it', async ({ page, consoleGuard }) => {
  // the secret is made up, so the last request is refused
  consoleGuard.allow(/status of 400/)
  const secret = 'a-token_of-this-test'
  for (const way of [`confirm%23t=${secret}`, `confirm%23t%3D${secret}`, `confirm#t=${secret}).`, `unsubscribe%23t=${secret}%3E`]) {
    await page.goto('about:blank')
    await page.goto(`/legal/subprocessors/${way}`)
    await expect(page.locator('[data-subprocessor-list-question]')).toBeVisible()
    await expect(page).toHaveURL(`${stack.web}/legal/subprocessors/${/^[a-z]+/.exec(way)![0]}`)
  }
  // what the page sends is the whole secret, and nothing that stood behind it
  const sent = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/legal/subprocessors/unsubscribe'))
  await page.getByRole('button', { name: en('web.legal.subprocessorList.unsubscribe.action') }).click()
  expect((await sent).postDataJSON()).toEqual({ t: secret })
})

test("the email's button signs in, in the tab that waits for the code", async ({ browser }) => {
  test.skip(!localStack(), NEEDS_LOCAL_STACK)
  const email = `same-tab-${randomBytes(4).toString('hex')}@example.test`
  const context = await browser.newContext()
  const tab = await context.newPage()
  await tab.goto('/sign-in')
  await tab.getByLabel(en('web.signIn.email.label')).fill(email)
  await tab.getByRole('button', { name: en('web.signIn.email.continue'), exact: true }).click()
  await expect(tab.getByLabel(en('web.signIn.code.label'))).toBeVisible()
  const link = /http\S+\/sign-in#code=\d{8}/.exec((await waitForMail(email, /sign-in code$/)).Text)?.[0]
  expect(link, 'the email has a link with the code').toBeTruthy()
  // A mail system opens it first, in a browser of its own: the code is still there for the person
  await openFirst(browser, [link!])
  await tab.goto(link!)
  // Someone new lands on the page that sets their company up: signed in
  await expect(tab.getByRole('heading', { level: 1, name: en('web.firstRun.create.heading') })).toBeVisible()
  expect(tab.url()).not.toContain('code=')
  await waitForSignedIn(context.request, email)
  await context.close()
})
