/**
 * The session cookie as the browser holds it (WEB-10 step 9, PLT-03): `HttpOnly` and `SameSite=Lax`,
 * out of reach of the page's scripts. Against staging (OPS-03's run, `E2E_STORAGE_STATE_DIR`) it is
 * the `__Host-` cookie with `Secure`.
 */
import { expect, test } from '../support/fixtures.ts'
import { stack } from '../support/stack.ts'

const secure = new URL(stack.web).protocol === 'https:'
const SESSION_COOKIE = secure ? '__Host-nexgile_session' : 'nexgile_session'

test.describe('the session cookie @security', () => {
  test('HttpOnly and SameSite=Lax, and document.cookie never shows it', async ({ page, signInAs }) => {
    await signInAs(page, 'member@acme.test')
    const cookies = await page.context().cookies(stack.web)
    const session = cookies.find(c => c.name === SESSION_COOKIE)
    expect(session, `${SESSION_COOKIE} among ${cookies.map(c => c.name).join(', ')}`).toBeDefined()
    expect(session).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/', secure })
    if (secure) {
      // `__Host-`: no Domain attribute, so the cookie is the app host's alone
      expect(session!.domain).toBe(new URL(stack.web).hostname)
    }
    // The app's own pages, after it has loaded and read the session
    await page.goto('/')
    await expect(page).toHaveURL(url => url.pathname !== '/sign-in')
    const visible = await page.evaluate(() => document.cookie)
    expect(visible).not.toContain(SESSION_COOKIE)
    expect(visible).not.toContain(session!.value)
  })
})
