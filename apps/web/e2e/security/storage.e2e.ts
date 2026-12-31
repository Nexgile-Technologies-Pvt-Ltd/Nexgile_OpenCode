/**
 * What the browser keeps (WEB-10 step 11): signed in, no value in `localStorage`, `sessionStorage`,
 * IndexedDB or Cache Storage holds the session cookie's value, the session id or the CSRF token, and
 * no service worker is registered. Signing out removes the shared app's workspace data (`craft-…`
 * keys but `craft-theme`), the tab's storage, every cache, the offline copies of spec documents and
 * the list of what the person opened last, in the tab that signed out and in the browser's other tab,
 * though neither shows a spec; the web app's own per-browser choices stay.
 *
 * (The provider key typed into an AI connection is checked in the development-runner suite,
 * `dev-runner/security.e2e.ts`: the stack has no workspace page yet.)
 */
import type { Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { browserStorageText, en, sessionSecrets } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'

const newEmail = () => `storage-${Math.random().toString(16).slice(2, 10)}@example.test`

/** Every Cache Storage entry of the page's origin, its address and body, as one text. */
async function cacheStorageText(page: Page): Promise<string> {
  return page.evaluate(async () => {
    if (typeof caches === 'undefined') return ''
    const parts: string[] = []
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        const response = await cache.match(request)
        parts.push(`${name} ${request.url}=${response ? await response.text() : ''}`)
      }
    }
    return parts.join('\n')
  })
}

/** What the shared app and the browser would have left behind while the person worked. */
async function leaveWorkspaceData(page: Page): Promise<void> {
  await page.evaluate(async () => {
    localStorage.setItem('craft-theme', 'dark')
    localStorage.setItem('craft-pages', '[{"title":"Quarterly report"}]')
    localStorage.setItem('craft-draft:ws1:session1', 'half a message about the merger')
    localStorage.setItem('nexgile.web.notifications.v1', '"granted"')
    sessionStorage.setItem('artifacts-gallery:ws1', '{"sort":"recent"}')
    localStorage.setItem('nexgile.specs.recent.user1.org1.project1', '[{"label":"The merger: Requirements"}]')
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('nexgile-spec-user1-document1', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('updates')
      request.onsuccess = () => { request.result.close(); resolve() }
      request.onerror = () => reject(request.error)
    })
    if (typeof caches !== 'undefined') await (await caches.open('web10-e2e')).put('/web10-cached', new Response('cached workspace data'))
  })
}

const specTraces = (page: Page) => page.evaluate(async () => [
  ...Object.keys(localStorage).filter(key => key.startsWith('nexgile.specs.recent.')),
  ...(await indexedDB.databases()).flatMap(({ name }) => (name?.startsWith('nexgile-spec-') ? [name] : [])),
])

const sharedAppKeys = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('craft-')).sort())

test.describe('browser storage @security', () => {
  test('signed in, storage holds no credential and no service worker runs that nobody asked for (EVR-1); signing out clears the workspace data in both tabs', async ({ page, signInNew }) => {
    await signInNew(page, newEmail(), '/account')
    const other = await page.context().newPage()
    await other.goto('/welcome')
    await expect(other.getByRole('heading', { level: 1 })).toBeVisible()

    const { sessionId, csrfToken } = await sessionSecrets(page.request)
    const cookie = (await page.context().cookies(stack.web)).find(c => c.name.endsWith('nexgile_session'))!
    for (const tab of [page, other]) {
      const stored = `${await browserStorageText(tab)}\n${await cacheStorageText(tab)}`
      for (const secret of [cookie.value, sessionId, csrfToken]) expect(stored).not.toContain(secret)
      expect(await tab.evaluate(async () => ('serviceWorker' in navigator ? (await navigator.serviceWorker.getRegistrations()).length : 0))).toBe(0)
    }

    await leaveWorkspaceData(page)
    await other.evaluate(() => sessionStorage.setItem('other-tab-state', '1'))
    expect(await sharedAppKeys(page)).toEqual(['craft-draft:ws1:session1', 'craft-pages', 'craft-theme'])
    expect(await specTraces(page)).toEqual(['nexgile.specs.recent.user1.org1.project1', 'nexgile-spec-user1-document1'])

    await page.getByRole('button', { name: en('web.signOut.action'), exact: true }).click()
    await expect(page).toHaveURL(`${stack.web}/sign-in`)
    await expect(other).toHaveURL(/\/sign-in\?returnTo=/)

    for (const tab of [page, other]) {
      expect(await sharedAppKeys(tab)).toEqual(['craft-theme'])
      expect(await specTraces(tab)).toEqual([])
      expect(await tab.evaluate(() => localStorage.getItem('nexgile.web.notifications.v1'))).toBe('"granted"')
      expect(await tab.evaluate(() => Object.keys(sessionStorage))).toEqual([])
      expect(await tab.evaluate(async () => (typeof caches === 'undefined' ? [] : caches.keys()))).toEqual([])
    }
  })
})
