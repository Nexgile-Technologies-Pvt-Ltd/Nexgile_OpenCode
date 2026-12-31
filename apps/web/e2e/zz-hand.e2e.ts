/** Scratch: PRQ-5 by hand. Never committed. */
import { appendFileSync, writeFileSync } from 'node:fs'
import { setFlag } from './support/admin.ts'
import { test, expect } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { connectShops, fillShop, openChange, setPullRequests, shareExplainer } from './support/pull-requests.ts'
import { allowFakeGithubFavicon } from './support/workspace.ts'
import { stack } from './support/stack.ts'
const OUT = '/tmp/hand.txt'
const say = (...words: unknown[]) => appendFileSync(OUT, `${words.map(w => (typeof w === 'string' ? w : JSON.stringify(w))).join(' ')}\n`)
test('by hand', async ({ page, org, fakeGithub, consoleGuard, requestGuard }) => {
  test.setTimeout(280_000)
  writeFileSync(OUT, '')
  allowFakeGithubFavicon(consoleGuard)
  consoleGuard.allow(/.*/)
  requestGuard.allow('https://host.docker.internal:4112')
  page.on('console', (m) => { if (m.type() === 'error') say('console', m.text().slice(0, 300)) })
  page.on('pageerror', (e) => say('pageerror', String(e.stack).slice(0, 600)))
  page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) void r.text().then((t) => say('http', r.status(), r.request().method(), r.url().replace(/.*\/api\/v1/, '').slice(0, 140), t.slice(0, 200))).catch(() => {}) })
  await setPullRequests(page.request, org, true)
  await setFlag('cloud.person_commits', '--allow-org', org.slug)
  const [shop] = await connectShops(org, fakeGithub)
  await fillShop(fakeGithub, shop!)
  await shareExplainer(org)
  const number = await openChange(fakeGithub, shop!, { author: 'acme-editor' } as never)
  await platformClient(page.request).call('git.settings.update', { params: { orgId: org.id }, body: { commits: { identity: 'person', required: false } } } as never).catch((e: unknown) => say('settings', String(e)))
  await page.goto('/account/git-accounts')
  const account = page.locator(`[data-commit-accounts="${org.slug}"] [data-commit-account]`)
  await account.locator('[data-commit-link]').click()
  await expect(account).toHaveAttribute('data-state', 'works', { timeout: 30_000 })
  await page.setViewportSize({ width: 1440, height: 900 })
  const step = async (name: string, run: () => Promise<unknown>) => { try { await run() } catch (e) { say('FAILED', name, String(e).slice(0, 700)) } await page.screenshot({ path: `/tmp/shots/${name}.png` }) }
  page.setDefaultTimeout(12_000)
  await page.goto(`/o/${org.slug}/agents/pull-requests/${shop!.id}/${number}`)
  await expect(page.locator('[data-one-pull-request][data-ready]')).toBeVisible()
  // STEPS
  const file = page.locator('[data-file="src/checkout.ts"]')
  await page.setViewportSize({ width: 390, height: 800 })
  await step('s-link', async () => {
    await page.locator('[data-open-ask]').click()
    await page.locator('[data-ask-field]').fill('Is it rounded once?')
    await page.locator('[data-ask-send]').click()
    await expect(page.locator('[data-answered]')).toHaveCount(1, { timeout: 40_000 })
    await page.locator('[data-answered] [data-place=""]').first().click()
    for (const wait of [700, 100]) {
      await page.waitForTimeout(wait)
      await page.locator('[data-finish]').click()
      await page.waitForTimeout(300)
      say(wait, 'sheet', await page.locator('[data-panel="sheet"]').count(), await page.evaluate(() => scrollY))
      await page.keyboard.press('Escape')
      await page.locator('[data-open-ask]').click({ timeout: 2000 }).catch(() => {})
      await page.waitForTimeout(700)
      await page.locator('[data-answered] [data-place=""]').first().click()
    }
  })
})
