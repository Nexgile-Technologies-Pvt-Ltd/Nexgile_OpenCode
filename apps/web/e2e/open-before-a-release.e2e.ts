/**
 * A page that was open before a release, where the site no longer has the files of its own release (scripts/deploy/kept-assets.ts keeps the last
 * nine, docs/cloud/fly.md). The page loads the schemas of a request with the first one of its kind, so from then on some requests cannot be sent, and
 * another try never helps. It says that the app was updated, what was typed stays in its box, and after "Reload" everything works.
 *
 * A page whose own code is gone: specs/specs-hard-conditions.e2e.ts.
 */
import { expect, test } from './support/fixtures.ts'
import { freshOwner } from './support/notifications.ts'
import { en } from './support/session-checks.ts'

test.use({ orgOwner: freshOwner('release') })

test('a request whose code a release took away: the page says that the app was updated, keeps what was typed, and works after a reload', async ({ page, org, consoleGuard }) => {
  const known = new Set<string>()
  const gone: string[] = []
  let isReleased = false
  const isCode = (url: URL) => /\.(?:js|ts|tsx)$/.test(url.pathname)
  page.on('request', (request) => { if (!isReleased) known.add(new URL(request.url()).pathname) })
  await page.route(isCode, async (route) => {
    const { pathname } = new URL(route.request().url())
    if (!isReleased || known.has(pathname)) return route.fallback()
    gone.push(pathname)
    await route.fulfill({ status: 404, body: 'Not found' })
  })
  await page.route((url) => url.pathname === '/', async (route) => {
    if (!isReleased || route.request().resourceType() !== 'fetch') return route.fallback()
    await route.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="module" crossorigin src="/assets/index-next.js"></script>' })
  })
  consoleGuard.allow(/404|dynamically imported module|Importing a module script failed|MIME type/)

  const addresses = page.locator('[data-invite-people]').getByLabel(en('web.settings.invite.addresses'), { exact: true })
  const notice = page.locator('[data-newer-app]')
  await page.goto(`/o/${org.slug}/settings/members`)
  const invite = page.getByRole('button', { name: en('web.settings.members.invite'), exact: true })
  await expect(invite).toBeVisible()
  isReleased = true
  await invite.click()
  await addresses.fill('zoe@acme.test')
  await expect(notice).toContainText(en('web.shell.crash.newBuildTitle'), { timeout: 20_000 })
  await expect(addresses).toHaveValue('zoe@acme.test')
  expect(gone.length).toBeGreaterThan(0)

  isReleased = false
  await notice.getByRole('button', { name: en('web.shell.crash.reload') }).click()
  // the same page, with the files of today
  await expect(page.locator('[data-invite-send]')).toBeEnabled()
  await expect(notice).toHaveCount(0)
  await addresses.fill('zoe@acme.test')
  await page.locator('[data-invite-send]').click()
  await expect(page.locator('[data-invited="zoe@acme.test"]')).toBeVisible()
  await expect(notice).toHaveCount(0)
})
