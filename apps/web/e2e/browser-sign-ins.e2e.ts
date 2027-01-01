/**
 * SHW-9 (#2347): a sign-in of the browser that holds for the whole organisation, with three real workspace containers and a made-up shop that asks for a sign-in.
 *
 * - The normal way: an owner signs in to the test environment in one workspace and presses **For the whole organisation**; two other workspaces open it signed in,
 *   and nobody types anything there. **End** takes the cookies out of their running browsers within a minute.
 * - The site ends its sessions while the agent of a chat is in the middle of its test: the workspace signs in again with the test account, once, and the test goes on.
 *   A site that then wants more than a password is not tried again and again, and the agent hears why.
 * - An editor sees no button and no page, and the platform refuses the calls behind them.
 * - The question when the platform fails, is slow, or another administrator was first: what was chosen stays, and **Try again** works.
 * - The page with nothing, with one and with a thousand; dark and light, on a phone, with the keyboard only.
 * - With the switch off nothing of it is there.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { BrowserSignIn } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './support/axe.ts'
import { setFlag } from './support/admin.ts'
import { expect, type TestOrg } from './support/fixtures.ts'
import { giveBack, inPage } from './support/live-view.ts'
import { signedInRequestContext, signInAs } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { addressOf, atShop, browserOf, browserSteps, goTo, rpc, runOf, shareDialog, SIGN_INS_FLAG, signInAtShop, signInBar, test, twoHoursLater, type Shops, type ShopWorkspace } from './support/shared-sign-ins.ts'
import { asOwner, runnerCall } from './support/workspace.ts'

const WIDE = { width: 1440, height: 900 }
const PAGE = 'web.settings.browserSignIns'
const settingsOf = (org: TestOrg) => `/o/${org.slug}/settings/browser-sign-ins`
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const inBrowser = (page: Page, one: ShopWorkspace, id: string) => inPage<string>(page, one, id, 'fetch(location.href, { cache: "no-store" }).then((r) => (r.redirected ? "asks for a sign-in" : "signed in"))')
const listed = (shops: Shops) => asOwner(shops.org, (client) => client.call('browserSignIns.list', { params: { orgId: shops.org.id }, query: {} }))
/** Ends what a test before it left. */
async function endAll(shops: Shops): Promise<void> {
  for (const one of (await listed(shops)).items.filter((it) => !it.ended)) await asOwner(shops.org, (client) => client.call('browserSignIns.end', { params: { orgId: shops.org.id, signInId: one.id } }))
  await atShop(runOf(shops), { end: true, riddle: false, code: false, tied: false, slowMs: 0 })
}

const withBuyer = (dialog: ReturnType<typeof shareDialog>) => dialog.getByRole('radio', { name: en('cloud.browser.forAll.again', { account: 'buyer' }) }).check()

/** Signs in to the shop in the first workspace, as its owner, and shares that; the panel stays open. */
async function share(page: Page, shops: Shops, ask: (dialog: ReturnType<typeof shareDialog>) => Promise<void> = withBuyer): Promise<string> {
  const [first] = shops.all
  const id = await browserOf(page, shops, first)
  await goTo(page, first, id, shops.shop, 'Sign in')
  await signInAtShop(page, first, id)
  await expect.poll(() => inPage<string>(page, first, id, 'document.title'), { timeout: 30_000 }).toBe('Orders')
  await giveBack(page)
  await signInBar(page).getByRole('button', { name: en('cloud.browser.signInForAll'), exact: true }).click()
  const dialog = shareDialog(page)
  await expect(dialog.getByRole('radio', { name: en('cloud.browser.forAll.day7') })).toBeChecked({ timeout: 30_000 })
  await ask(dialog)
  await dialog.getByRole('button', { name: en('cloud.browser.forAll.share'), exact: true }).click()
  await expect(dialog).toHaveCount(0, { timeout: 30_000 })
  return id
}

test.describe('sign-ins of the browser for the whole organisation (SHW-9)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.describe.configure({ mode: 'default' })
  test.beforeEach(async ({ consoleGuard, page, shops }) => {
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    await page.setViewportSize(WIDE)
    await endAll(shops)
  })

  test('shared once, two other workspaces open the environment signed in; ended, both are signed out within a minute', async ({ page, browser, shops }) => {
    test.setTimeout(420_000)
    const run = runOf(shops)
    const before = (await atShop(run)).tries.length
    const [first, ...others] = shops.all
    const id = await share(page, shops, async (dialog) => {
      await expect(dialog).toContainText(shops.shop.replace('http://', ''))
      await expect(dialog).toContainText(en('cloud.browser.forAll.sites', { sites: 'host.docker.internal' }))
      // they typed it themselves: nobody knows whose account it is
      await expect(dialog.getByRole('radio', { name: en('cloud.browser.forAll.byHand') })).toBeChecked()
      await withBuyer(dialog)
      await expectNoSeriousViolations(page, { include: 'dialog[open]' })
      await shot(page, 'question')
    })
    await expect(signInBar(page)).toHaveCount(0)

    // Nobody types anything in the other two
    const theirs: Array<{ page: Page; one: ShopWorkspace; id: string }> = []
    for (const one of others) {
      const context = await browser.newContext({ viewport: WIDE })
      const own = await context.newPage()
      const theirId = await browserOf(own, shops, one)
      await goTo(own, one, theirId, shops.shop, 'Orders')
      await expect(signInBar(own)).toHaveAttribute('data-browser-sign-in', 'for-all', { timeout: 30_000 })
      await expect(signInBar(own)).toContainText(en('cloud.browser.signInOfAll', { environment: 'staging' }))
      theirs.push({ page: own, one, id: theirId })
    }
    await shot(theirs[0]!.page, 'another-workspace')
    expect((await atShop(run)).tries).toHaveLength(before + 1)

    // The page says which workspaces opened it, and ends it
    await signInAs(page, shops.org.owner.email, settingsOf(shops.org))
    const row = page.locator('[data-browser-sign-in-row="works"]')
    await expect(row).toContainText(shops.shop.replace('http://', ''), { timeout: 30_000 })
    await row.getByRole('button', { name: new RegExp(others[1]!.workspace.name) }).click()
    const uses = page.getByRole('dialog')
    for (const one of others) await expect(uses.getByRole('link', { name: one.workspace.name })).toBeVisible()
    await expect(uses.getByRole('link', { name: first.workspace.name })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expectNoSeriousViolations(page)
    await shot(page, 'page-light')
    for (const it of theirs) expect(await inBrowser(it.page, it.one, it.id)).toBe('signed in')
    await page.locator('[data-sign-in-end]').click()
    const at = Date.now()
    await page.getByRole('dialog').getByRole('button', { name: en(`${PAGE}.end`), exact: true }).click()
    await expect(page.locator('[data-sign-in-badge="ended"]').first()).toBeVisible({ timeout: 15_000 })
    for (const it of theirs) await expect.poll(() => inBrowser(it.page, it.one, it.id), { timeout: 60_000 - (Date.now() - at), message: `${it.one.workspace.name} is signed out` }).toBe('asks for a sign-in')
    // Whoever signed in there with their own hands stays signed in
    expect((await rpc<Array<{ id: string }>>(theirs[0]!.page, first, 'browser-pane:list')).some((it) => it.id === id)).toBe(true)
    expect((await atShop(run)).sessions).toBe(1)
    for (const it of theirs) await it.page.context().close()
  })

  test('the site ends its sessions in the middle of an agent\'s test: signed in again once, and the test goes on; when the site wants more, it is not tried again and again', async ({ page, browser, shops }) => {
    test.setTimeout(420_000)
    const run = runOf(shops)
    await share(page, shops)
    await twoHoursLater(shops)
    const before = (await atShop(run)).tries.length
    const [, second, third] = shops.all
    const cue = `Order something ${randomBytes(3).toString('hex')}`
    const title = { command: ['evaluate', 'document.title + " as " + document.getElementById("who")?.textContent'] }
    const { respond, results } = browserSteps(cue, [
      { command: ['navigate', shops.shop] },
      title,
      { command: ['navigate', `${shops.shop}/order`], before: () => atShop(run, { end: true }) },
      title,
      { command: ['navigate', shops.shop], before: () => twoHoursLater(shops).then(() => atShop(run, { end: true, riddle: true })) },
      { command: ['navigate', `${shops.shop}/order`] },
      { command: ['navigate', shops.shop] },
      title,
    ])
    shops.script(respond)
    await signInAs(page, shops.org.owner.email, addressOf(shops, second))
    await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 90_000 })
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    await page.locator('[contenteditable="true"]').first().click()
    await page.keyboard.type(cue)
    await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()
    await expect.poll(() => results.length, { timeout: 180_000, message: 'the agent went through its steps' }).toBe(8)
    expect(results[1]).toContain('Orders as buyer@shop.test')
    expect(results[3]).toContain('New order as buyer@shop.test')
    // From here on the site asks for a picture as well: one try, and the agent hears it in words
    expect(results[2]).toContain('signed in again by itself with the shared test account "buyer"')
    expect(results[4]).toContain('signing in again by itself did not work: the environment asks for something else than the password')
    for (const later of results.slice(5, 7)) expect(later).not.toMatch(/organisation's sign-in|does not sign in again/)
    expect(results[7]).not.toContain('buyer@shop.test')
    expect((await atShop(run)).tries.slice(before)).toEqual([true, true])
    // Neither the password nor the cookie is in anything that the agent read
    expect(JSON.stringify(results)).not.toMatch(/made-up-shop-word|shop_session=/)

    // An administrator sees that it needs somebody
    await page.goto(settingsOf(shops.org))
    await expect(page.locator('[data-sign-in-problem]').first()).toBeVisible({ timeout: 30_000 })
    await shot(page, 'page-problem')

    // Repaired at the site, made new here: the next workspace that opens it signs in with the test account
    await atShop(run, { riddle: false })
    await page.locator('[data-sign-in-renew]').first().click()
    await page.getByRole('dialog').getByRole('button', { name: en(`${PAGE}.renew`), exact: true }).click()
    await expect(page.locator('[data-sign-in-badge="waits"]').first()).toBeVisible({ timeout: 15_000 })
    const context = await browser.newContext({ viewport: WIDE })
    const own = await context.newPage()
    const id = await browserOf(own, shops, third)
    await goTo(own, third, id, shops.shop, 'Orders')
    await expect(page.locator('[data-sign-in-badge="renewed"]').first()).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('[data-sign-in-problem]')).toHaveCount(0)
    expect((await atShop(run)).tries.slice(before)).toEqual([true, true, true])
    await context.close()
  })

  test('an editor sees no button and no page, and the platform refuses what stands behind them; nobody of another organisation learns that it exists', async ({ page, browser, shops, addMember }) => {
    test.setTimeout(300_000)
    await share(page, shops)
    const [, second] = shops.all
    const [one] = (await listed(shops)).items.filter((it) => !it.ended)
    const editorId = await addMember(shops.org, 'editor@acme.test', 'editor')
    await asOwner(shops.org, (client) => client.call('workspaces.access.set', { params: { orgId: shops.org.id, workspaceId: second.workspaceId, userId: editorId }, body: { role: 'editor' } }))
    const context = await browser.newContext({ viewport: WIDE })
    const theirs = await context.newPage()
    // Their workspace opens it signed in, as everybody's; the way to share one is not there
    const id = await browserOf(theirs, shops, second, 'editor@acme.test')
    await goTo(theirs, second, id, shops.shop, 'Orders')
    await expect(signInBar(theirs)).toHaveAttribute('data-browser-sign-in', 'for-all', { timeout: 30_000 })
    await goTo(theirs, second, id, `${shops.shop}/sign-out`, 'Sign in')
    await signInAtShop(theirs, second, id)
    await expect.poll(() => inPage<string>(theirs, second, id, 'document.title'), { timeout: 30_000 }).toBe('Orders')
    await giveBack(theirs)
    await expect(signInBar(theirs)).toHaveAttribute('data-browser-sign-in', 'offer', { timeout: 30_000 })
    await expect(theirs.locator('[data-browser-sign-in-share]')).toHaveCount(0)
    // Past the page: the channel, then the routes
    const past = await runnerCall(theirs, second, 'browser-pane:sign-in', [id, 'share'])
    expect(past.kind === 'result' && (past.result as { offer?: unknown } | null)?.offer).toBeFalsy()
    const cookies = await rpc<string>(theirs, second, 'browser-pane:evaluate', [id, 'document.cookie']).catch(() => '')
    expect(cookies).not.toContain('shop_session')
    const { request } = await signedInRequestContext('editor@acme.test')
    const stranger = await signedInRequestContext('owner@globex.test')
    const params = { orgId: shops.org.id, signInId: one!.id }
    for (const [who, status] of [[platformClient(request), 403], [platformClient(stranger.request), 404]] as const) {
      await expect(who.call('browserSignIns.list', { params: { orgId: shops.org.id }, query: {} })).rejects.toMatchObject({ status })
      await expect(who.call('browserSignIns.uses', { params, query: {} })).rejects.toMatchObject({ status })
      await expect(who.call('browserSignIns.renew', { params, body: { version: one!.version } })).rejects.toMatchObject({ status })
      await expect(who.call('browserSignIns.end', { params })).rejects.toMatchObject({ status })
    }
    await request.dispose()
    await stranger.request.dispose()
    await theirs.goto(`/o/${shops.org.slug}/settings`)
    await expect(theirs.getByRole('link', { name: en(`${PAGE}.title`), exact: true })).toHaveCount(0)
    await context.close()
    expect((await listed(shops)).items.find((it) => it.id === one!.id)).toMatchObject({ ended: null, version: one!.version })
  })

  test('the platform fails, is slow, or another administrator was first: what was chosen stays, and it is shared once', async ({ page, browser, shops, addMember, consoleGuard }) => {
    test.setTimeout(300_000)
    consoleGuard.allow(/Failed to load resource/)
    const [, second] = shops.all
    const adminId = await addMember(shops.org, 'admin@acme.test', 'admin')
    await asOwner(shops.org, (client) => client.call('workspaces.access.set', { params: { orgId: shops.org.id, workspaceId: second.workspaceId, userId: adminId }, body: { role: 'editor' } }))
    // The other administrator is signed in to the shop in a workspace of their own, and shares it later
    const context = await browser.newContext({ viewport: WIDE })
    const theirs = await context.newPage()
    const theirBrowser = await browserOf(theirs, shops, second, 'admin@acme.test')
    await goTo(theirs, second, theirBrowser, shops.shop, 'Sign in')
    await signInAtShop(theirs, second, theirBrowser)
    await expect.poll(() => inPage<string>(theirs, second, theirBrowser, 'document.title'), { timeout: 30_000 }).toBe('Orders')
    await giveBack(theirs)
    let answers: 'broken' | 'gone' | 'slow' | 'real' = 'broken'
    let sent = 0
    await page.route('**/browser-sign-ins', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      sent += 1
      if (answers === 'broken') return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x', requestId: 'r' } } })
      if (answers === 'gone') return route.abort()
      if (answers === 'slow') await new Promise((done) => setTimeout(done, 5_000))
      return route.fallback()
    })
    await share(page, shops, async (dialog) => {
      const press = dialog.getByRole('button', { name: en('cloud.browser.forAll.share'), exact: true })
      await dialog.getByRole('radio', { name: en('cloud.browser.forAll.day30') }).check()
      for (const how of ['broken', 'gone'] as const) {
        answers = how
        await press.click()
        await expect(dialog.getByRole('alert')).toBeVisible()
        await expect(dialog.getByRole('radio', { name: en('cloud.browser.forAll.day30') })).toBeChecked()
        await expect(dialog.getByRole('radio', { name: en('cloud.browser.forAll.byHand') })).toBeChecked()
      }
      await shot(page, 'question-failed')
      // Meanwhile the other administrator shares theirs
      answers = 'slow'
      const other = await rpc<{ ok: boolean; offer: { id: string }; error?: string }>(theirs, second, 'browser-pane:sign-in', [theirBrowser, 'share'])
      expect(other, other.error).toMatchObject({ ok: true })
      const { request } = await signedInRequestContext('admin@acme.test')
      await platformClient(request).call('browserSignIns.share', { params: { orgId: shops.org.id }, body: { offerId: other.offer.id, days: 1, account: null, replaces: null } })
      await request.dispose()
      sent = 0
      await press.dblclick()
      await expect(dialog.getByRole('button', { name: en('cloud.browser.forAll.sharing') })).toBeVisible()
      await expect(dialog.getByRole('alert')).toContainText(en('cloud.browser.forAll.changedMeanwhile'), { timeout: 15_000 })
      expect(sent).toBe(1)
      await expect(dialog).toContainText('Adam Admin')
      await expect(dialog.getByRole('radio', { name: en('cloud.browser.forAll.day30') })).toBeChecked()
      answers = 'real'
    })
    await context.close()
    const open = (await listed(shops)).items.filter((it) => !it.ended)
    expect(open).toMatchObject([{ account: null, by: { name: 'Olivia Owner' } }])
    expect(new Date(open[0]!.endsAt).getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000)
  })

  test('with the switch off nothing of it is there, and what a workspace held goes out of its browser', async ({ page, browser, shops }) => {
    test.setTimeout(300_000)
    await share(page, shops)
    const [first, second] = shops.all
    const context = await browser.newContext({ viewport: WIDE })
    const own = await context.newPage()
    const id = await browserOf(own, shops, second)
    await goTo(own, second, id, shops.shop, 'Orders')
    await setFlag(SIGN_INS_FLAG, '--remove-allow-org', shops.org.slug)
    try {
      await expect.poll(() => inBrowser(own, second, id), { timeout: 60_000, message: 'signed out' }).toBe('asks for a sign-in')
      await context.close()
      const mine = await browserOf(page, shops, first)
      await goTo(page, first, mine, `${shops.shop}/sign-out`, 'Sign in')
      await signInAtShop(page, first, mine)
      await expect.poll(() => inPage<string>(page, first, mine, 'document.title'), { timeout: 30_000 }).toBe('Orders')
      await giveBack(page)
      await expect(signInBar(page)).toHaveAttribute('data-browser-sign-in', 'offer', { timeout: 30_000 })
      await expect(signInBar(page).getByRole('button', { name: en('browser.signIn.save'), exact: true })).toBeVisible()
      await expect(page.locator('[data-browser-sign-in-share]')).toHaveCount(0)
      await page.goto(`/o/${shops.org.slug}/settings`)
      await expect(page.getByRole('link', { name: en(`${PAGE}.title`), exact: true })).toHaveCount(0)
      await expect(asOwner(shops.org, (client) => client.call('browserSignIns.list', { params: { orgId: shops.org.id }, query: {} }))).rejects.toMatchObject({ status: 403, code: 'feature_disabled' })
    } finally {
      await setFlag(SIGN_INS_FLAG, '--allow-org', shops.org.slug)
    }
  })

  /** A name of 200 characters, letters from right to left, and what looks like a tag. */
  const LONG = `${'Größe ändert sich 😀 '.repeat(8)}<b>x</b> שלום`.slice(0, 200)
  const madeUpOne = (n: number): BrowserSignIn => {
    const at = new Date(Date.now() - n * 60_000).toISOString()
    const who = { id: '018f0000-0000-7000-8000-000000000001', name: n % 9 === 1 ? LONG : 'Olivia Owner' }
    const isEnded = n % 10 === 9
    const problem = n % 10 === 4
    return {
      id: `018f0000-0000-7000-8000-${String(n).padStart(12, '0')}`, environment: n % 9 === 1 ? 'Kundenzufriedenheitsumfragenplus' : 'staging',
      address: n % 9 === 1 ? `https://${'kundenzufriedenheitsumfrage.'.repeat(6)}example.test/${'a-long-path/'.repeat(9)}` : `https://staging-${n}.shop.example`,
      kind: 'staging', state: isEnded ? 'ended' : problem ? 'renews' : 'works', account: n % 3 === 0 ? null : 'buyer', by: who, at, renewedAt: n % 10 === 2 ? at : null,
      endsAt: new Date(Date.now() + n * 3_600_000).toISOString(), ended: isEnded ? { at, why: 'person', by: who } : null,
      problem: problem ? { at, why: 'asks_more', stopped: true } : null,
      used: { last: n % 7 === 0 ? null : { at, workspace: { id: who.id, name: n % 9 === 1 ? LONG : 'Shop' } }, week: n % 7 === 0 ? 0 : n, workspaces: n % 7 === 0 ? 0 : 3 }, version: 1,
    }
  }
  for (const look of [{ colorScheme: 'light', width: 1440 }, { colorScheme: 'dark', width: 1280 }, { colorScheme: 'light', width: 390 }, { colorScheme: 'dark', width: 360 }] as const) {
    test(`the page with none and with a thousand, ${look.colorScheme}, ${look.width} pixels wide: at once there, nothing cut and nothing sideways`, async ({ page, shops }) => {
      let all: BrowserSignIn[] = []
      await page.route(/\/browser-sign-ins(\?.*)?$/, async (route) => {
        const url = new URL(route.request().url())
        if (!url.pathname.startsWith('/api/')) return route.fallback()
        const q = (url.searchParams.get('q') ?? '').toLowerCase()
        const found = all.filter((one) => one.address.includes(q) || one.environment.toLowerCase().includes(q))
        const from = Number(url.searchParams.get('cursor') ?? 0)
        return route.fulfill({ json: { items: found.slice(from, from + 50), nextCursor: from + 50 < found.length ? String(from + 50) : null, total: found.length, production: from === 0 && !q ? [{ environment: 'live', address: 'https://shop.example.com' }] : [] } })
      })
      await page.emulateMedia({ colorScheme: look.colorScheme })
      await page.setViewportSize({ width: look.width, height: look.width < 500 ? 844 : 900 })
      const sideways = () => page.evaluate(() => [document.documentElement, ...document.querySelectorAll('main, main *, dialog[open], dialog[open] *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && !['hidden', 'clip'].includes(getComputedStyle(e).overflowX)).map((e) => e.outerHTML.slice(0, 200)))
      await signInAs(page, shops.org.owner.email, settingsOf(shops.org))
      await expect(page.getByText(en(`${PAGE}.badge.never`), { exact: true })).toBeVisible({ timeout: 30_000 })
      expect(await sideways()).toEqual([])
      await expectNoSeriousViolations(page)
      all = Array.from({ length: 1_000 }, (_, i) => madeUpOne(i + 1))
      await page.reload()
      await expect(page.locator('[data-browser-sign-in-row]')).toHaveCount(50, { timeout: 30_000 })
      expect(await sideways()).toEqual([])
      await expectNoSeriousViolations(page)
      await shot(page, `page-${look.width}-${look.colorScheme}`)
      await page.getByRole('searchbox', { name: en(`${PAGE}.search`) }).fill('staging-777.')
      await expect(page.locator('[data-browser-sign-in-row]')).toHaveCount(1)
      await page.locator('[data-sign-in-end]').click()
      await expect(page.getByRole('dialog')).toBeVisible()
      expect(await sideways()).toEqual([])
      await expectNoSeriousViolations(page)
      if (look.width < 500) {
        const small = await page.locator('main button:visible, dialog[open] button:visible').evaluateAll((buttons) => buttons.filter((b) => b.getBoundingClientRect().height < 24).map((b) => b.outerHTML.slice(0, 160)))
        expect(small).toEqual([])
      }
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.locator('[data-sign-in-end]')).toBeFocused()
    })
  }
})
