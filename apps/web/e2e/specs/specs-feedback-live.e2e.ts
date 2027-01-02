/**
 * FDB-3, a theme that is live in the web app, on the local stack (a fresh organisation per test, SPC-16's `specsTeam`), with the
 * emails that the stack's Mailpit got:
 *
 * - Four people outside of whom three agreed, one of them twice, and a member; the item is Done and a release has it. The open page
 *   says by itself since when it is live. The draft is changed and sent once, also when the button is pressed twice on a slow server;
 *   each gets one email with those words, and the member reads it in Nexgile. A Viewer sees that it is live and how many were told.
 *   Of two people who press at the same moment the second reads that it was sent.
 * - A report of an older version is "fixed by updating"; one of a newer version brings the question back, with both versions, a
 *   notice to the person who looks after the theme, and the history of what was decided before.
 * - "Mark as live" by hand, with a day and a version that must be right; taken back again; nobody to tell.
 * - The link in the email, signed out: the address goes, and the page says so. An Editor deletes the name and address of a
 *   message; a Viewer cannot. "Send it by itself" can be allowed after a person sent one.
 * - Another organisation is told nothing.
 * - No serious or critical axe issue in light and dark; 1440 to 320 pixels, 200 % zoom and a finger, without a sideways scroll.
 * Joined themes, the versions, refused emails, the 90 days, the limits and the rights in full are in
 * `apps/platform-api/src/feedback/__tests__/live.integration.ts`.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { isPlatformApiError, type PlatformClient, type Theme, type ThemeDetail, type WorkItemDetail } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { localStack, mailMessage, mailTo, NEEDS_LOCAL_STACK, waitForMail } from '../support/notifications.ts'
import { newRequestContext, platformClient } from '../support/platform.ts'
import { signedInRequestContext } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

test.skip(!localStack(), NEEDS_LOCAL_STACK)

/** Nobody else's: they read what arrives while the page is open, and a sixth browser of one person gets no stream of notifications. */
const EDITOR = 'eddie.live@specs.test'
const SECOND = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
/** Somebody of another organisation (globex-dev). */
const OUTSIDER = 'member@globex.test'
const MARKUP = '<img src=x onerror="window.__fbHit=1">'
const SHOP_NAME = 'Rain & Lamps'
const SHOP = 'https://shop.example'

const box = (page: Page) => page.locator('[data-desk-live]')
const back = (page: Page) => page.locator('[data-desk-back]')
const pane = (page: Page, key: string) => page.locator(`[data-theme-page="${key}"]`)
const field = (page: Page, name: 'subject' | 'words') => page.locator(`[data-desk-message="${name}"]`)
const send = (page: Page) => page.locator('[data-desk-send]')
const said = (page: Page, key: string) => page.locator(`[data-desk-report="${key}"]`)
const today = () => new Date().toISOString().slice(0, 10)
/** As the page says a day: with its year when that is another one than now. */
const longDay = (iso: string) => new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', ...(iso.slice(0, 4) !== today().slice(0, 4) && { year: 'numeric' }), timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`))

interface Shop {
  team: SpecsTeam
  key: string
  projectId: string
  /** The owner's calls, and the Editor's: who makes a theme looks after it. */
  owner: PlatformClient
  editor: PlatformClient
  path(rest?: string): string
  address(name: string): string
  theme(title: string, type?: 'bug'): Promise<Theme>
  /** A message of the feedback button in the shop, put into a theme. */
  report(theme: Theme | null, text: string, more?: { email?: string; name?: string; version?: string }): Promise<string>
  work(theme: Theme, title: string): Promise<WorkItemDetail>
  finish(item: WorkItemDetail): Promise<void>
  release(name: string): Promise<void>
  themeOf(theme: Theme): Promise<ThemeDetail>
  dispose(): Promise<void>
}

async function shop(team: SpecsTeam, key: string, roles: Record<string, 'editor' | 'viewer'>): Promise<Shop> {
  const project = await createProject(team, { name: `Storefront ${key}`, key })
  for (const [email, role] of Object.entries(roles)) await addProjectMember(team, project.id, email, role)
  const owner = clientOf(team)
  const editor = clientOf(team, team.people[EDITOR]!)
  const { orgId } = team
  const at = { orgId, projectId: project.id }
  const { sender } = await editor.call('specs.feedbackSenders.create', { params: at, body: { name: 'Shop', addresses: [SHOP] } })
  const visitor = await newRequestContext()
  const run = randomBytes(4).toString('hex')
  return {
    team,
    key,
    projectId: project.id,
    owner,
    editor,
    path: (rest = '') => `${specsPaths.project(team.orgSlug, key)}/feedback${rest}`,
    address: (name) => `${name}-${run}@shop.test`,
    async theme(title, type) {
      const { theme } = await editor.call('specs.themes.create', { params: at, body: { title } })
      return type ? (await editor.call('specs.themes.update', { params: { orgId, themeId: theme.id }, body: { type } })).theme : theme
    },
    async report(theme, text, { email, name, version } = {}) {
      const before = new Set((await editor.call('specs.feedback.list', { params: at, query: {} })).items.map((i) => i.key))
      const answer = await visitor.post(`/api/v1/feedback/${sender.key}`, { headers: { origin: SHOP }, data: { text, ...(version ? { version } : {}), ...(name ? { name } : {}), ...(email ? { email } : {}), ...(name || email ? { agreed: true } : {}) } })
      expect(answer.status(), await answer.text()).toBe(201)
      const sent = (await editor.call('specs.feedback.list', { params: at, query: {} })).items.find((i) => !before.has(i.key))!
      if (theme) await editor.call('specs.feedback.update', { params: { orgId, itemId: sent.id }, body: { themeId: theme.id, updatedAt: sent.updatedAt } })
      return sent.key
    },
    async work(theme, title) {
      const item = await editor.call('specs.workItems.create', { params: at, body: { title } })
      await editor.call('specs.feedbackLinks.create', { params: { orgId }, body: { fromKind: 'theme', fromId: theme.id, toKind: 'work_item', toId: item.id } })
      return item
    },
    async finish(item) {
      const { version } = await editor.call('specs.workItems.get', { params: { orgId, key: item.key }, query: {} })
      await editor.call('specs.workItems.update', { params: { orgId, key: item.key }, body: { version, status: 'done' } })
    },
    release: async (name) => void (await owner.call('specs.releases.create', { params: at, body: { name, kind: 'release', freeze: true, date: today() } }, { idempotencyKey: `live-${run}-${name}` })),
    themeOf: async (theme) => (await editor.call('specs.themes.get', { params: { orgId, themeId: theme.id } })).theme,
    dispose: () => visitor.dispose(),
  }
}

/** The texts of the messages about something that is live, that an address got. */
async function toldBy(address: string): Promise<string[]> {
  const texts = []
  for (const mail of await mailTo(address)) texts.push(`${mail.Subject}\n${(await mailMessage(mail.ID)).Text}`)
  return texts
}

/** Holds the message that the page sends until `go` is called, and counts the presses that reached the server. */
async function holdSending(page: Page): Promise<{ sent(): number; go(): void }> {
  let sent = 0
  let go = () => {}
  const until = new Promise<void>((resolve) => (go = resolve))
  await page.route('**/live/message', async (route) => {
    sent++
    await until
    await route.continue()
  })
  return { sent: () => sent, go }
}

const refusedWith = async (run: Promise<unknown>) => run.then(() => 200, (e: unknown) => (isPlatformApiError(e) ? e.status : Promise.reject(e)))

test('FDB-3: sent, fixed, released, told once; an older version is fixed by updating, a newer one brings the question back', async ({ browser, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: SECOND, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const s = await shop(team, 'LIV', { [EDITOR]: 'editor', [SECOND]: 'editor', [VIEWER]: 'viewer' })
  const page = team.people[EDITOR]!.page
  const second = team.people[SECOND]!.page
  const viewer = team.people[VIEWER]!.page
  const [ann, ben, cleo] = [s.address('ann'), s.address('ben'), s.address('cleo')]
  try {
    // the name of a shop, as people know it; that of the tests holds eight characters by chance, which can be all digits: a number to call
    await clientOf(team).call('orgs.update', { params: { orgId: team.org.id }, body: { name: SHOP_NAME } })
    const theme = await s.theme('The basket is empty', 'bug')
    await s.report(theme, 'My basket is empty.', { email: ann, name: 'Ann', version: '4.11' })
    await s.report(theme, 'It is empty again.', { email: ann.toUpperCase(), version: '4.11' })
    await s.report(theme, `Empty ${MARKUP}`, { email: ben, version: '4.11' })
    await s.report(theme, 'Nothing in my basket.', { email: cleo, version: '4.10' })
    await s.report(theme, 'I leave no address.', { version: '4.11' })
    const mine = await clientOf(team, team.people[SECOND]!).call('specs.feedback.submit', { params: { orgId: team.orgId, projectId: s.projectId }, body: { title: 'Mine too', body: 'My own basket is empty too.' } })
    const { item: kept } = await s.editor.call('specs.feedback.get', { params: { orgId: team.orgId, itemId: mine.item.id } })
    await s.editor.call('specs.feedback.update', { params: { orgId: team.orgId, itemId: kept.id }, body: { themeId: theme.id, updatedAt: kept.updatedAt } })
    const item = await s.work(theme, 'Keep the basket for 30 days, internal: card 4711')

    await test.step('while the work goes on, everybody reads that people are told when it is live', async () => {
      await openShown(page, team, s.path(`/themes/${theme.key}`), pane(page, theme.key).locator('[data-desk-question]'))
      await expect(page.locator('[data-desk-when-live]')).toContainText(en('specs.feedback.desk.connected.whenLive'))
      await expect(box(page)).toHaveCount(0)
      await page.getByRole('region', { name: en('specs.feedback.desk.connected.title') }).screenshot({ path: test.info().outputPath('connected.png') })
    })

    /** Why the email came and when the address is deleted, as the page says it before anything is sent. */
    let reason = ''
    await test.step('Done and in a release: the open page says since when, without a reload', async () => {
      await s.finish(item)
      await s.release('4.12')
      await expect(box(page)).toContainText('Live since', { timeout: 90_000 })
      await expect(box(page)).toHaveAttribute('data-desk-live', 'release')
      await expect(box(page)).toContainText(en('specs.feedback.desk.live.sinceWith', { day: longDay(today()), version: '4.12' }))
      await expect(pane(page, theme.key).locator('[data-desk-question]')).toHaveCount(0)
      await expect(page.locator(`[data-desk-theme="${theme.key}"]`)).toContainText('Live since')
      await expect(send(page)).toHaveText('Send to 4 people')
      await expect(page.locator('[data-desk-ways]')).toHaveText('3 by email, 1 in Nexgile')
      await expect(page.locator('[data-desk-silent]')).toHaveAttribute('data-desk-silent', '1')
      // who they are, each once with the newest message they wrote, and what the email adds to the words
      await expect(page.locator('[data-desk-person]')).toHaveCount(4)
      const anns = page.locator('[data-desk-person="email"]').filter({ hasText: ann })
      await expect(anns).toContainText('Ann')
      await expect(anns.getByRole('link', { name: 'FB-2', exact: true })).toHaveAttribute('href', s.path('/FB-2'))
      await expect(page.locator('[data-desk-person="app"]')).toContainText(en('specs.feedback.desk.live.personInApp'))
      const adds = page.locator('[data-desk-email-adds]')
      reason = await adds.getByText(/deleted 90 days after this email/).innerText()
      expect(reason).toContain(SHOP_NAME)
      await expect(adds).toContainText(en('web.notifications.email.feedback.live.stop'))
      // the draft names what people said, and nothing of the team's own work
      await expect(field(page, 'words')).toHaveValue(/The basket is empty/)
      await expect(field(page, 'words')).toHaveValue(/It has been fixed since/)
      for (const name of ['subject', 'words'] as const) expect(await field(page, name).inputValue()).not.toMatch(/4711|30 days|LIV-/)
      await expectNoSeriousViolations(page)
      await page.screenshot({ path: test.info().outputPath('live.png') })
      await box(page).screenshot({ path: test.info().outputPath('live-box.png') })
    })

    await test.step('a Viewer sees that it is live, and nothing to press', async () => {
      await openShown(viewer, team, s.path(`/themes/${theme.key}`), box(viewer))
      await expect(viewer.locator('[data-desk-not-told]')).toBeVisible()
      await expect(box(viewer).locator('button, input, textarea')).toHaveCount(0)
      await expect(viewer.locator('[data-desk-mark]')).toHaveCount(0)
    })

    await openShown(second, team, s.path(`/themes/${theme.key}`), box(second))
    // they wrote themselves: whoever sends it knows
    await expect(send(second)).toHaveText('Send to 3 people')

    await test.step('empty and with a link: said at the field, nothing sent', async () => {
      await field(page, 'subject').fill('  ')
      await field(page, 'words').fill('See https://shop.example/basket')
      await send(page).click()
      await expect(field(page, 'subject')).toBeFocused()
      await expect(field(page, 'subject')).toHaveAttribute('aria-invalid', 'true')
      await expect(field(page, 'words')).toHaveAttribute('aria-invalid', 'true')
      await expect(box(page)).toContainText(en('specs.feedback.desk.live.errors.address'))
      await expectNoSeriousViolations(page)
    })

    // the second page hears of nothing for a while, as on a poor line: it still has the draft when the first one has sent it
    let hear = () => {}
    const heard = new Promise<void>((resolve) => (hear = resolve))
    await second.route((url) => url.pathname.endsWith(`/themes/${theme.id}`), async (route) => {
      await heard
      await route.continue()
    })
    const hold = await holdSending(page)
    await test.step('two presses on a slow server make one message; what was typed stays while the page reads again', async () => {
      await field(page, 'subject').fill('Your basket keeps what you put in')
      await field(page, 'words').fill(`You told us that your basket was empty.\n\nIt is fixed since today. שלום 👩‍💻 ${MARKUP}`)
      await send(page).click()
      await expect(send(page)).toHaveAttribute('aria-disabled', 'true')
      await expect(page.getByRole('status').filter({ hasText: en('specs.pieces.waiting') })).toHaveCount(1)
      await send(page).click({ force: true })
      expect(hold.sent()).toBe(1)
      hold.go()
      await expect(page.locator('[data-desk-told]')).toHaveAttribute('data-desk-told', '4')
      await expect(page.locator('[data-desk-told]')).toContainText('told 4 people')
      await expect(send(page)).toHaveCount(0)
      // the button is gone: the focus is at what was sent
      expect(await page.evaluate(() => document.activeElement?.contains(document.querySelector('[data-desk-told]')))).toBe(true)
      expect(hold.sent()).toBe(1)
    })

    await test.step('the second person, whose page still has the draft, sends nothing twice', async () => {
      team.people[SECOND]!.consoleGuard.allow(/409 \(Conflict\)/)
      await send(second).click()
      await expect(box(second)).toContainText(en('specs.feedback.desk.live.errors.toldAlready'))
      hear()
      await expect(second.locator('[data-desk-told]')).toHaveAttribute('data-desk-told', '4')
      await expect(send(second)).toHaveCount(0)
    })

    await test.step('each of the three has one email with those words; it holds nothing internal and one link to say no more', async () => {
      for (const address of [ann, ben, cleo]) {
        const mail = await waitForMail(address, /Your basket keeps what you put in/, 60_000)
        expect(mail.Text).toContain('It is fixed since today. שלום 👩‍💻')
        expect(mail.Text).toContain(MARKUP)
        // the page said before what else is in it
        expect(mail.Text.replace(/\s+/g, ' ')).toContain(reason)
        expect(mail.Text).toContain(en('web.notifications.email.feedback.live.stop'))
        expect(mail.HTML).not.toContain('<img src=x')
        expect(mail.Text).not.toMatch(/4711|30 days|LIV-|THM-|FB-\d/)
        expect(mail.Text.match(/\/unsubscribe#/g)).toHaveLength(1)
        expect(await mailTo(address)).toHaveLength(1)
        // it comes from those they wrote to, whom they know
        expect(mail.From.Name).toBe(`${SHOP_NAME} via Nexgile`)
        expect(mail.HTML).toContain('>Rain &amp; Lamps via Nexgile</p>')
      }
      // the page follows them until the last one is out
      await expect(page.locator('[data-desk-delivery]')).toHaveCount(0, { timeout: 30_000 })
      // the member reads it in Nexgile
      const { items } = await clientOf(team, team.people[SECOND]!).call('me.notifications.list', { query: { orgId: team.orgId } })
      expect(items.filter((n) => n.type === 'specs.feedback.live')).toHaveLength(1)
    })

    await test.step('a reload shows the same; the Viewer reads how many were told, not the message', async () => {
      await reloadShown(page, team, page.locator('[data-desk-told]'))
      await page.locator('[data-desk-told] summary').click()
      await expect(page.locator('[data-desk-sent]')).toContainText('Your basket keeps what you put in')
      await expect(page.locator('[data-desk-sent] img')).toHaveCount(0)
      await reloadShown(viewer, team, viewer.locator('[data-desk-told]'))
      await expect(viewer.locator('[data-desk-told]')).toContainText('told 4 people')
      await expect(viewer.locator('[data-desk-sent]')).toHaveCount(0)
    })

    await test.step('an older version is not back again: it is fixed by updating', async () => {
      const older = await s.report(theme, 'Empty again today.', { version: '4.11' })
      await expect(said(page, older).locator('[data-desk-fixed-in]')).toHaveText(en('specs.feedback.desk.said.fixedIn', { version: '4.12' }), { timeout: 60_000 })
      await expect(box(page)).toBeVisible()
      expect((await s.themeOf(theme)).live.back).toBeNull()
    })

    await test.step('a newer version brings the question back, with both versions, and tells who looks after it once', async () => {
      const newer = await s.report(theme, 'Empty, with the newest one.', { version: '4.13' })
      await expect(back(page)).toBeVisible({ timeout: 90_000 })
      await expect(page.locator('[data-desk-back-fix]')).toContainText('4.12')
      await expect(page.locator('[data-desk-back-report]')).toContainText('4.13')
      await expect(page.locator('[data-desk-back-report]').getByRole('link', { name: newer })).toHaveAttribute('href', s.path(`/${newer}`))
      await expect(pane(page, theme.key).locator('[data-desk-question]')).toBeVisible()
      await expect(box(page)).toHaveCount(0)
      await expectNoSeriousViolations(page)
      await page.screenshot({ path: test.info().outputPath('back.png') })
      await expect.poll(async () => {
        const { items } = await s.editor.call('me.notifications.list', { query: { orgId: team.orgId } })
        return items.filter((n) => n.type === 'specs.theme_live.back').map((n) => n.readAt !== null)
      }, { timeout: 30_000 }).toEqual([true]) // the theme's page is open and says it: the notification is read, and no toast covers the page
      await expect(page.locator('[data-sonner-toast]').filter({ hasText: theme.key })).toHaveCount(0)
      // nobody outside heard of it, and nobody twice
      for (const address of [ann, ben, cleo]) expect(await toldBy(address)).toHaveLength(1)
    })
    expect(await page.evaluate(() => (window as { __fbHit?: number }).__fbHit)).toBeUndefined()
  } finally {
    await s.dispose()
  }
})

test('FDB-3: "Mark as live" by hand, a wrong day and a wrong version, taken back; nobody to tell; every width, both themes, the keyboard', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const s = await shop(team, 'LIH', { [EDITOR]: 'editor' })
  const page = team.people[EDITOR]!.page
  try {
    const theme = await s.theme('Pay with a voucher')
    await s.report(theme, 'I cannot pay with my voucher.', { version: '2.0' })
    await s.report(theme, 'The voucher field is gone.', { email: s.address('dora') })
    await s.work(theme, 'Bring the voucher field back')
    await openShown(page, team, s.path(`/themes/${theme.key}`), pane(page, theme.key).locator('[data-desk-question]'))

    const dialog = page.getByRole('dialog', { name: en('specs.feedback.desk.live.mark.title') })
    await page.locator('[data-desk-mark]').click()
    await expect(dialog).toBeVisible()
    await expect(page.locator('[data-desk-mark-day]')).toHaveValue(today())
    await expectNoSeriousViolations(page)
    await page.locator('[data-desk-mark-day]').fill('2031-01-01')
    await page.locator('[data-desk-mark-version]').fill('<b>newest</b>')
    await page.locator('[data-desk-mark-give]').click()
    await expect(dialog).toContainText(en('specs.feedback.desk.live.mark.dayWrong'))
    await expect(dialog).toContainText(en('specs.feedback.desk.live.mark.versionWrong'))
    expect((await s.themeOf(theme)).live.now).toBeNull()
    // closed with Escape: nothing happened, and the focus is where it was
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-desk-mark]')).toBeFocused()

    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
    await page.keyboard.press('Enter')
    await page.locator('[data-desk-mark-day]').fill(yesterday)
    await page.locator('[data-desk-mark-version]').fill('2.1')
    await page.keyboard.press('Enter')
    await expect(box(page)).toContainText(en('specs.feedback.desk.live.sinceWith', { day: longDay(yesterday), version: '2.1' }))
    await expect(box(page)).toHaveAttribute('data-desk-live', 'person')
    await expect(send(page)).toHaveText('Send to 1 person')

    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await expectNoSeriousViolations(page)
    }
    await page.emulateMedia({ colorScheme: 'light' })
    for (const [width, height] of [[1440, 900], [1280, 800], [720, 450], [390, 844], [320, 700]] as const) {
      await page.setViewportSize({ width, height })
      await expect(send(page)).toBeVisible()
      expect(await sideways(page), `${width}`).toEqual([])
      await page.screenshot({ path: test.info().outputPath(`live-${width}.png`), fullPage: true })
    }
    await page.setViewportSize({ width: 1440, height: 900 })

    // the menu says that it is not live after all: the question is there again
    await page.locator(`[data-desk-theme-menu="${theme.key}"]`).focus()
    await page.keyboard.press('Enter')
    await page.locator('[data-desk-action="not-live"]').click()
    await expect(box(page)).toHaveCount(0)
    await expect(pane(page, theme.key).locator('[data-desk-question]')).toBeVisible()

    // a theme that nobody wrote about
    const quiet = await s.theme('Nobody wrote')
    await openShown(page, team, s.path(`/themes/${quiet.key}`), page.locator('[data-desk-mark]'))
    await page.locator('[data-desk-mark]').click()
    await page.locator('[data-desk-mark-give]').click()
    await expect(page.locator('[data-desk-nobody]')).toBeVisible()
    await expect(send(page)).toHaveCount(0)
  } finally {
    await s.dispose()
  }
})

test('"Mark as live" names the day it is where the person is, also when it is another day in UTC (#2536)', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const s = await shop(team, 'LIT', { [EDITOR]: 'editor' })
  // a day ahead (UTC+14) from 10:00 UTC, a day behind (UTC-11) before 11:00
  const timeZone = new Date().getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago'
  const here = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date())
  expect(here).not.toBe(today())
  const context = await browser.newContext({ timezoneId: timeZone, storageState: await team.people[EDITOR]!.page.context().storageState() })
  try {
    const theme = await s.theme('The day it is here')
    await s.work(theme, 'Name the day')
    const page = await context.newPage()
    await openShown(page, team, s.path(`/themes/${theme.key}`), page.locator('[data-desk-mark]'))
    await page.locator('[data-desk-mark]').click()
    const day = page.locator('[data-desk-mark-day]')
    await expect(day).toHaveValue(here)
    await expect(day).toHaveAttribute('max', here)
    await page.locator('[data-desk-mark-give]').click()
    await expect(box(page)).toContainText(en('specs.feedback.desk.live.since', { day: longDay(here) }))
    expect((await s.themeOf(theme)).live.now!.since.slice(0, 10)).toBe(here)
  } finally {
    await context.close()
    await s.dispose()
  }
})

test('FDB-3: the link in the email deletes the address; an Editor deletes a sender on request; "by itself" after the first; another organisation', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const s = await shop(team, 'LIW', { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  const page = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const owner = team.owner.page
  const [eve, finn] = [s.address('eve'), s.address('finn')]
  const settings = `${specsPaths.project(team.orgSlug, s.key)}/settings/feedback-form`
  const byItself = owner.locator('[data-form-setting="tellByItself"]')
  try {
    const theme = await s.theme('Search finds nothing')
    const ofEve = await s.report(theme, 'Search finds nothing for me.', { email: eve, name: 'Eve Example' })
    const ofFinn = await s.report(theme, 'Search is empty.', { email: finn, name: 'Finn Example' })
    const again = await s.report(null, 'And the page is slow.', { email: finn, name: 'Finn Example' })
    await s.editor.call('specs.themes.live', { params: { orgId: team.orgId, themeId: theme.id }, body: {} })

    await test.step('nothing goes out by itself before a person sent one', async () => {
      await openShown(owner, team, settings, byItself)
      await expect(byItself).toBeDisabled()
      await expect(owner.locator('[data-feedback-form-settings]')).toContainText(en('specs.feedback.formSettings.tellByItselfNotYet'))
    })

    await openShown(page, team, s.path(`/themes/${theme.key}`), box(page))
    await send(page).click()
    await expect(page.locator('[data-desk-told]')).toHaveAttribute('data-desk-told', '2')

    await test.step('Eve does not want to be written to again', async () => {
      const mail = await waitForMail(eve, /./, 60_000)
      const link = /(\S*\/unsubscribe#t=\S+)/.exec(mail.Text)![1]!
      const context = await browser.newContext()
      const stranger = await context.newPage()
      try {
        await stranger.goto(link)
        await expect(stranger.locator('body')).toContainText(en('web.notifications.unsubscribe.question.feedback', { org: team.org.name }))
        expect(new URL(stranger.url()).hash).toBe('')
        await expectNoSeriousViolations(stranger)
        await stranger.getByRole('button', { name: en('web.notifications.unsubscribe.confirmFeedback') }).click()
        await expect(stranger.locator('body')).toContainText(en('web.notifications.unsubscribe.doneFeedback'))
        // somebody outside has no settings
        await expect(stranger.locator('a[href*="/settings"]')).toHaveCount(0)
      } finally {
        await context.close()
      }
      await openShown(page, team, s.path(`/${ofEve}`), page.locator('[data-feedback-item]'))
      await expect(page.locator('body')).not.toContainText(eve)
      await expect(page.locator('body')).not.toContainText('Eve Example')
    })

    await test.step('Finn asks the team: an Editor deletes name and address from both messages, a Viewer cannot', async () => {
      await openShown(viewer, team, s.path(`/${ofFinn}`), viewer.locator('[data-feedback-item]'))
      await expect(viewer.locator('[data-feedback-forget]')).toHaveCount(0)
      await openShown(page, team, s.path(`/${ofFinn}`), page.locator('[data-feedback-forget]'))
      await page.locator('[data-feedback-forget]').click()
      const dialog = page.getByRole('dialog', { name: en('specs.feedback.item.forgetTitle') })
      await expect(dialog).toContainText(en('specs.feedback.item.forgetText'))
      await expectNoSeriousViolations(page)
      await dialog.getByRole('button', { name: en('specs.feedback.new.cancel') }).click()
      await expect(page.locator('body')).toContainText('Finn Example')
      await page.locator('[data-feedback-forget]').click()
      await page.locator('[data-feedback-forget-give]').click()
      await expect(page.locator('[data-feedback-forgotten]')).toHaveAttribute('data-feedback-forgotten', '2')
      await expect(page.locator('body')).not.toContainText('Finn Example')
      await openShown(page, team, s.path(`/${again}`), page.locator('[data-feedback-item]'))
      await expect(page.locator('body')).not.toContainText(finn)
      await expect(page.locator('[data-feedback-forget]')).toHaveCount(0)
    })

    await test.step('now the project can let the next one go by itself', async () => {
      await reloadShown(owner, team, byItself)
      await expect(byItself).toBeEnabled()
      await byItself.click()
      await expect(byItself).toHaveAttribute('aria-checked', 'true')
      await expectNoSeriousViolations(owner)
      await reloadShown(owner, team, byItself)
      await expect(byItself).toHaveAttribute('aria-checked', 'true')
    })

    await test.step('another organisation finds nothing and changes nothing', async () => {
      const { request } = await signedInRequestContext(OUTSIDER)
      const gus = platformClient(request)
      try {
        const params = { orgId: team.orgId, themeId: theme.id }
        const { live } = await s.themeOf(theme)
        expect(await refusedWith(gus.call('specs.themes.get', { params }))).toBe(404)
        expect(await refusedWith(gus.call('specs.themes.live', { params, body: {} }))).toBe(404)
        expect(await refusedWith(gus.call('specs.themes.notLive', { params }))).toBe(404)
        expect(await refusedWith(gus.call('specs.themes.tell', { params, body: { live: live.now!.id, toldAt: live.told!.at, subject: 'Hello', words: 'Hello' } }))).toBe(404)
        expect((await s.themeOf(theme)).live).toEqual(live)
      } finally {
        await request.dispose()
      }
    })

  } finally {
    await s.dispose()
  }
})
