/**
 * MCH-12 (#2337): the systems of the company's network on Settings, Network access, on the local stack. The relay is the real program (`apps/relay`), and
 * the company behind it is a made-up one (`infra/dev/company-network.ts`), with certificates of its own under addresses that only this test knows.
 *
 * - Not there while the switch is off, and nothing is asked. Without a relay the card says where one comes from.
 * - An Owner opens a system for all workspaces and another one for a repository, sees who opened it, and closes it. An Admin may do the same; somebody
 *   else's change in the meantime is told and not overwritten in silence. An Editor and a Viewer see nothing of it, also not by calling the routes.
 * - Where sets of rules are on, a system is opened for a set (CTL-6); the page names none while they are off.
 * - What the file changes shows by itself: an address that is another one now is closed until somebody opens it again.
 * - A slow answer, a 500 and no connection: one sentence, and what was chosen stays.
 * - By keyboard alone at 360 px, in light and dark, and with 1,000 systems and names of every kind.
 *
 * What the commands of a workspace reach is in `network-systems-workspace.e2e.ts`, with real containers.
 */
import type { Locator, Page } from '@playwright/test'
import type { NetworkSystem } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './support/axe.ts'
import { CompanySystems, SWITCH, turnSystemsOn } from './support/company-systems.ts'
import { pressUntilFocused } from './support/keys.ts'
import { gotoReady } from './support/load.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { giveSet, makeSet, ruleSetsOn } from './support/rule-sets.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { clientOf, expect, test, type SpecsTeam } from './specs/support/specs-fixtures.ts'

const [ADMIN, EDITOR, VIEWER] = ['admin@acme.test', 'editor@acme.test', 'viewer@acme.test']
const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.systems.${key}`, values)
const settings = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/network`
const card = (page: Page) => page.locator('section[aria-labelledby="settings-network-systems"]')
const allowed = (page: Page) => page.locator('section[aria-labelledby="settings-network-allowed"]')
const row = (page: Page, name: string) => page.locator('[data-settings-table="systems"] [data-row-key]').filter({ has: page.getByText(name, { exact: true }) })
const change = (page: Page, name: string) => row(page, name).locator('[data-system-change]')
const openFor = (page: Page, name: string) => row(page, name).locator('[data-system-open]:visible')
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="system-access"]')
const choice = (page: Page, value: NetworkSystem['access']['openFor']) => dialog(page).locator(`[data-choice="system:${value}"]`)
const save = (page: Page) => dialog(page).locator('[data-system-save]')
const systemsOf = async (team: SpecsTeam) => (await clientOf(team).call('network.systems.list', { params: { orgId: team.orgId }, query: {} })).items
const showCard = (page: Page, team: SpecsTeam) => gotoReady(page, settings(team), () => expect(card(page)).toBeVisible())
/** A route of the systems as this person's page calls it, without the page. */
const statusAs = async (page: Page, path: string) => (await page.request.get(path)).status()

async function openSystem(page: Page, name: string, value: NetworkSystem['access']['openFor'], pick?: string): Promise<void> {
  await change(page, name).click()
  await choice(page, value).click()
  if (pick) await dialog(page).getByRole('checkbox', { name: pick, exact: true }).check()
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
}

test('an Owner opens the systems of the network, for all workspaces and for one repository, and closes them again', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const company = new CompanySystems()
  try {
    const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const installed = await fakeGithub.installApp(team.org, { repositories: ['hello-world'] })
    const repository = `${installed.account}/hello-world`

    // off: nothing of it is there, and nothing asks for it
    const asked: string[] = []
    page.on('request', (request) => void (request.url().includes('/network/') && asked.push(request.url())))
    await gotoReady(page, settings(team), () => expect(allowed(page).locator('textarea')).toBeVisible())
    await expect(card(page)).toHaveCount(0)
    await expect(page.getByText(en('web.settings.network.description'))).toBeVisible()
    expect(asked).toEqual([])

    // on, without a relay: what to do first
    await turnSystemsOn(team)
    await showCard(page, team)
    await expect(card(page)).toContainText(words('none'))
    await expect(card(page).locator('[data-systems-connect]')).toHaveAttribute('href', `/o/${team.orgSlug}/settings/connections`)
    await expect(allowed(page).locator('textarea')).toBeVisible()
    await expectNoSeriousViolations(page)

    // a relay whose file names three: they show by themselves, and each one is closed
    await company.open()
    await company.connect(team, 'berlin-1')
    await expect(row(page, 'Packages')).toBeVisible({ timeout: 60_000 })
    await expect(card(page).locator('[data-relay-state]')).toHaveText(words('relay.connected', { name: 'berlin-1' }))
    for (const name of ['Packages', 'Orders API', 'Wiki']) await expect(openFor(page, name)).toHaveText(words('closed'))
    await expect(row(page, 'Orders API')).toContainText(`/v2, ${words('onlyReading')}`)
    // the relay's own names and secrets are its own
    expect(await page.content()).not.toContain('secret.acme.internal')

    // for all workspaces
    await change(page, 'Packages').click()
    await expect(dialog(page)).toContainText('registry.acme.internal')
    await expect(dialog(page)).toContainText(words('relaySignsIn'))
    await expect(choice(page, 'nobody')).toBeChecked()
    await expectNoSeriousViolations(page)
    await choice(page, 'all').click()
    await save(page).click()
    await expect(card(page).locator('[data-systems-notice]')).toBeFocused()
    await expect(card(page).locator('[data-systems-notice]')).toHaveText(words('opened', { name: 'Packages' }))
    await expect(openFor(page, 'Packages')).toHaveText(words('all'))

    // for one repository: nothing chosen is a sentence, and not a request
    await change(page, 'Orders API').click()
    await choice(page, 'some').click()
    await save(page).click()
    await expect(dialog(page)).toContainText(words('pick.missing'))
    await dialog(page).getByRole('searchbox').fill('no such thing')
    await expect(dialog(page).getByRole('checkbox')).toHaveCount(0)
    await dialog(page).getByRole('searchbox').fill(' HELLO ')
    await dialog(page).getByRole('checkbox', { name: repository, exact: true }).check()
    await expect(dialog(page)).not.toContainText(words('pick.missing'))
    await expectNoSeriousViolations(page)
    // twice in the same moment: it happens once
    await save(page).dblclick()
    await expect(openFor(page, 'Orders API')).toHaveText(repository)
    const orders = (await systemsOf(team)).find(({ name }) => name === 'Orders API')!
    expect(orders).toMatchObject({ access: { openFor: 'some', workspaces: [], repositories: [{ name: repository }], by: { name: 'Olivia Owner' } }, readsOnly: true, signsIn: true })

    // who opened it, and nobody used it
    await change(page, 'Orders API').click()
    await expect(dialog(page).locator('[data-system-by]')).toContainText('Olivia Owner')
    await page.keyboard.press('Escape')
    await expect(change(page, 'Orders API')).toBeFocused()
    await row(page, 'Orders API').locator('[data-system-uses]:visible').click()
    const uses = page.locator('dialog[data-settings-dialog="system-uses"]')
    await expect(uses).toContainText(words('uses.none'))
    await expectNoSeriousViolations(page)
    await uses.getByRole('button', { name: en('common.close') }).last().click()

    // an Admin does it too; the Owner's dialog of before is told, and says nothing over it in silence
    await change(page, 'Wiki').click()
    await choice(page, 'nobody').click()
    const admin = team.people[ADMIN]!.page
    await showCard(admin, team)
    await openSystem(admin, 'Wiki', 'all')
    await choice(page, 'some').click()
    await dialog(page).getByRole('checkbox', { name: repository, exact: true }).check()
    team.owner.consoleGuard.allow(/status of 409/)
    await save(page).click()
    await expect(dialog(page)).toContainText(words('changedMeanwhile', { now: words('all') }))
    await expect(dialog(page).getByRole('checkbox', { name: repository, exact: true })).toBeChecked()
    expect((await systemsOf(team)).find(({ name }) => name === 'Wiki')!.access.openFor).toBe('all')
    await save(page).click()
    await expect(openFor(page, 'Wiki')).toHaveText(repository)

    // an Editor and a Viewer: nothing on the page, and no answer without it
    for (const email of [EDITOR, VIEWER]) {
      const person = team.people[email]!
      await gotoReady(person.page, `/o/${team.orgSlug}/home`, () => expect(person.page.locator('main')).toBeVisible())
      expect(await statusAs(person.page, `/api/v1/orgs/${team.orgId}/network/systems`)).toBe(403)
      expect(await statusAs(person.page, `/api/v1/orgs/${team.orgId}/network/systems/${orders.id}/uses`)).toBe(403)
    }

    // the file changed an address: closed until somebody looks at it; taken out: it stays, and says so
    const { relay } = company.at
    company.at.relay = { ...relay, systems: relay.systems.filter((one) => (one as { ref: string }).ref !== 'wiki').map((one) => ((one as { ref: string }).ref === 'packages' ? { ...one, names: ['packages.acme.internal', 'npm.acme.internal'] } : one)) }
    await company.startAgain()
    await expect(openFor(page, 'Packages')).toHaveAttribute('data-system-open', 'changed', { timeout: 90_000 })
    await expect(row(page, 'Packages')).toContainText(words('addressChanged'))
    await expect(row(page, 'Wiki').locator('[data-system-problem="gone"]:visible')).toHaveText(words('problem.gone'))
    await expectNoSeriousViolations(page)
    await openSystem(page, 'Packages', 'all')
    await expect(openFor(page, 'Packages')).toHaveText(words('all'))

    // closed again: the notice says until when a connection may last
    await openSystem(page, 'Packages', 'nobody')
    await expect(card(page).locator('[data-systems-notice]')).toHaveText(words('closedNow', { name: 'Packages' }))
    await expect(openFor(page, 'Packages')).toHaveText(words('closed'))

    // no secret of the relay's folder and nothing of a person was needed for any of this
    expect((await company.asked()).asked.every(({ system }) => system !== 'secret')).toBe(true)

    // the switch goes off: the page is as it was
    // the page is open, the Admin's too, and may ask once more before it knows
    for (const { consoleGuard } of [team.owner, team.people[ADMIN]!]) consoleGuard.allow(/status of 403/)
    await turnSystemsOn(team, false)
    await gotoReady(page, settings(team), () => expect(allowed(page).locator('textarea')).toBeVisible())
    await expect(card(page)).toHaveCount(0)
    const off = await page.request.get(`/api/v1/orgs/${team.orgId}/network/systems`)
    expect([off.status(), ((await off.json()) as { error: { code: string } }).error.code]).toEqual([403, 'feature_disabled'])
  } finally {
    company.close()
  }
})

test('a system is opened for a set of rules, where sets are turned on', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const company = new CompanySystems()
  try {
    const team = await specsTeam(browser, [])
    await turnSystemsOn(team)
    await company.open()
    await company.connect(team, 'berlin-1')
    const org = { id: team.orgId, slug: team.orgSlug }
    await showCard(page, team)
    await expect(row(page, 'Packages')).toBeVisible({ timeout: 60_000 })
    await change(page, 'Packages').click()
    await choice(page, 'some').click()
    await expect(dialog(page).getByRole('searchbox', { name: words('pick.search'), exact: true })).toBeVisible()
    await expect(dialog(page)).toContainText(words('pick.none'))
    await page.keyboard.press('Escape')

    await ruleSetsOn(org)
    const client = clientOf(team)
    await expect.poll(async () => (await client.call('flags.org', { params: { orgId: org.id } })).flags['cloud.rule_sets'], { timeout: 30_000 }).toBe(true)
    const [payments] = [await makeSet(client, org, { name: 'Payments "all" & <b>more</b>', rules: { mergeWhenReady: false } }), await makeSet(client, org, { name: 'Strict', rules: { mergeWhenReady: false } })]
    await giveSet(client, org, payments.id, [{ kind: 'door', id: 'address' }])
    await showCard(page, team)
    await change(page, 'Packages').click()
    await choice(page, 'some').click()
    await expect(dialog(page)).toContainText(words('choice.someHintSets'))
    await save(page).click()
    await expect(dialog(page)).toContainText(words('pick.missingSets'))
    await dialog(page).getByRole('searchbox', { name: words('pick.searchSets'), exact: true }).fill(' pay ALL')
    await expect(dialog(page).getByRole('checkbox')).toHaveCount(1)
    await dialog(page).getByRole('checkbox', { name: payments.name, exact: true }).check()
    await expectNoSeriousViolations(page)
    await save(page).click()
    await expect(openFor(page, 'Packages')).toHaveText(payments.name)
    expect((await systemsOf(team)).find(({ name }) => name === 'Packages')!.access).toMatchObject({ openFor: 'some', workspaces: [], repositories: [], ruleSets: [{ id: payments.id }] })

    // the set goes, and what was open for it alone is open for nobody
    await client.call('ruleSets.delete', { params: { orgId: org.id, setId: payments.id }, query: { expectedVersion: payments.version, evenInUse: 'true' } })
    await showCard(page, team)
    await expect(openFor(page, 'Packages')).toHaveText(words('nobodyLeft'))
  } finally {
    company.close()
  }
})

test('slow, broken and offline: one sentence, and what was chosen is still there', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/status of 500|ERR_INTERNET_DISCONNECTED|Failed to load resource/)
  const company = new CompanySystems()
  try {
    await company.open()
    const team = await specsTeam(browser, [])
    await turnSystemsOn(team)
    await company.connect(team, 'berlin-1')

    // the list itself: a waiting state, then a failure with a way to try again
    let fails = true
    await page.route(/\/network\/systems(\?|$)/, async (route) => {
      if (!fails) return route.continue()
      await new Promise((done) => setTimeout(done, 1_500))
      await route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x', requestId: 'r-1' } } })
    })
    await gotoReady(page, settings(team), () => expect(card(page).getByRole('status').first()).toBeVisible())
    const again = card(page).getByRole('button', { name: en('cloud.common.retry') })
    await expect(again).toBeVisible({ timeout: 30_000 })
    await expect(allowed(page).locator('textarea')).toBeVisible()
    fails = false
    await again.click()
    await expect(row(page, 'Packages')).toBeVisible()

    // saving: the choice stays, and the next try works
    const isAccess = /\/network\/systems\/[^/]+\/access$/
    await page.route(isAccess, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x', requestId: 'r-2' } } }))
    await change(page, 'Packages').click()
    await choice(page, 'all').click()
    await save(page).click()
    await expect(dialog(page).getByRole('alert')).toBeVisible()
    await expect(choice(page, 'all')).toBeChecked()
    await expectNoSeriousViolations(page)
    await page.unroute(isAccess)
    await page.context().setOffline(true)
    await save(page).click()
    await expect(dialog(page).getByRole('alert')).toBeVisible()
    await expect(choice(page, 'all')).toBeChecked()
    await page.context().setOffline(false)
    await save(page).click()
    await expect(openFor(page, 'Packages')).toHaveText(words('all'), { timeout: 30_000 })
  } finally {
    company.close()
  }
})

/** Names of every kind, and enough of them that the list has pages. */
const HARD_NAMES = ['Ü'.repeat(100), '<b>Bestellungen</b> 🪑 größer & "alt"', 'نظام الطلبات']
const thousand = () => [
  ...HARD_NAMES.map((name, i) => ({ ref: `hard-${i}`, name, address: `https://hard-${i}.acme.internal` })),
  ...Array.from({ length: 994 }, (_, i) => ({ ref: `s-${i}`, name: `System ${String(i).padStart(4, '0')}`, address: `https://s-${i}.acme.internal:8443` })),
]

test('@speed 1,000 systems: the page shows them under a second, and a search finds one', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const company = new CompanySystems()
  try {
    await company.open()
    company.more = thousand()
    const team = await specsTeam(browser, [])
    await turnSystemsOn(team)
    await company.connect(team, 'berlin-1')
    await expect.poll(async () => (await clientOf(team).call('network.systems.list', { params: { orgId: team.orgId }, query: {} })).total, { timeout: 60_000 }).toBe(1000)
    await showCard(page, team)
    await expect(row(page, 'Packages')).toBeVisible()

    // from the click on the page's own entry of the menu to the rows, by the clock of the page
    const times: number[] = []
    for (let i = 0; i < 20; i++) {
      await page.locator(`a[href="/o/${team.orgSlug}/settings/general"]`).first().click()
      await expect(card(page)).toHaveCount(0)
      times.push(
        await page.evaluate(async (href) => {
          const start = performance.now()
          document.querySelector<HTMLElement>(`a[href="${href}"]`)!.click()
          while (document.querySelectorAll('[data-settings-table="systems"] [data-row-key]').length < 50) await new Promise(requestAnimationFrame)
          return performance.now() - start
        }, settings(team)),
      )
    }
    const p95 = percentile(times, 0.95)
    test.info().annotations.push({ type: 'p95 of 1,000 systems', description: `${p95} ms` })
    if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)

    for (const name of HARD_NAMES) {
      await card(page).getByRole('searchbox').fill(name.slice(0, 60))
      await expect(row(page, name)).toBeVisible()
    }
    await expect(page.locator('b', { hasText: 'Bestellungen' })).toHaveCount(0)
    expect(await sideways(page)).toEqual([])
    await card(page).getByRole('searchbox').fill('s-742.acme')
    await expect(page.locator('[data-settings-table="systems"] [data-row-key]')).toHaveCount(1)
    await expect(row(page, 'System 0742')).toBeVisible()
    await card(page).getByRole('searchbox').fill('no such thing')
    await expect(card(page)).toContainText(en('web.settings.table.noMatch'))
  } finally {
    company.close()
  }
})

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`at 360 px, ${colorScheme}`, () => {
    test.use({ viewport: { width: 360, height: 740 }, colorScheme })

    test('by keyboard alone: open a system for a repository, look at its use, and close it', async ({ page, browser, specsTeam, fakeGithub }) => {
      test.setTimeout(180_000)
      const company = new CompanySystems()
      try {
        await company.open()
        company.more = thousand().slice(0, 12)
        const team = await specsTeam(browser, [])
        const installed = await fakeGithub.installApp(team.org, { repositories: ['hello-world'] })
        await turnSystemsOn(team)
        await company.connect(team, 'berlin-1')
        await expect.poll(async () => (await systemsOf(team)).length, { timeout: 60_000 }).toBe(15)
        await showCard(page, team)
        await expect(row(page, 'Packages')).toBeVisible()
        await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /dark/ : /^(?!.*\bdark\b)/)
        const tabTo = async (target: Locator) => {
          await pressUntilFocused(target, 'Tab', 60)
          await expect(target).toBeFocused()
        }
        const fits = async () => {
          expect(await sideways(page)).toEqual([])
          for (const part of await page.locator('dialog[open] [data-dialog-body]').all()) expect(await part.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
          await expectNoSeriousViolations(page)
        }
        await fits()
        await tabTo(card(page).getByRole('searchbox'))
        await page.keyboard.type('orders')
        await expect(row(page, 'Packages')).toHaveCount(0)
        await tabTo(change(page, 'Orders API'))
        await page.keyboard.press('Enter')
        await tabTo(choice(page, 'nobody'))
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('ArrowDown')
        await expect(choice(page, 'some')).toBeChecked()
        await tabTo(dialog(page).getByRole('checkbox', { name: `${installed.account}/hello-world`, exact: true }))
        await page.keyboard.press('Space')
        await fits()
        await page.keyboard.press('Enter')
        await expect(dialog(page)).toHaveCount(0)
        await expect(openFor(page, 'Orders API')).toHaveText(`${installed.account}/hello-world`)
        await tabTo(row(page, 'Orders API').locator('[data-system-uses]:visible'))
        await page.keyboard.press('Enter')
        await expect(page.locator('dialog[data-settings-dialog="system-uses"]')).toContainText(words('uses.none'))
        await fits()
        await page.keyboard.press('Escape')
        await expect(row(page, 'Orders API').locator('[data-system-uses]:visible')).toBeFocused()
        await tabTo(change(page, 'Orders API'))
        await page.keyboard.press('Enter')
        await tabTo(choice(page, 'some'))
        await page.keyboard.press('ArrowUp')
        await page.keyboard.press('ArrowUp')
        await page.keyboard.press('Enter')
        await expect(openFor(page, 'Orders API')).toHaveText(words('closed'))
        // a thumb hits each of them
        for (const button of await card(page).getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(24)
      } finally {
        company.close()
      }
    })
  })
}
