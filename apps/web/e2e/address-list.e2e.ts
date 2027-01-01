/**
 * CTL-4 (#2384): an organisation that is reached only from its own addresses, on the local stack. A person who is somewhere else is a browser whose requests
 * leave from another address of this machine (`support/elsewhere.ts`).
 *
 * - Not there while the switch is off. An Owner enters ranges, many at once, reads where they are, lets the list watch, sees who would have been refused,
 *   puts them into the list, and turns it on. An Editor and a Viewer see nothing of the page.
 * - Whoever is refused reads from where they came and whom to ask, in the middle of their work too, with what they had typed. Back in the office
 *   the page is back. An Owner comes back with the link of their email, once.
 * - A list that would lock its writer out is not saved, what somebody else changed meanwhile is told, and no answer, a slow one or a sign-in that ends
 *   keeps what was typed.
 * - By keyboard alone at 360 px, in light and dark, and with 1,000 ranges.
 */
import type { Page } from '@playwright/test'
import type { SetAddressListBody } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { askFrom, goTo } from './support/elsewhere.ts'
import { pressUntilFocused } from './support/keys.ts'
import { gotoReady } from './support/load.ts'
import { mailMessage, mailTo } from './support/notifications.ts'
import { partsOn } from './support/parts.ts'
import { signInAs, signInEnds } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { en } from './support/session-checks.ts'
import { apiTokenOf, clientOf, expect, test, type SpecsTeam } from './specs/support/specs-fixtures.ts'

const SWITCH = 'cloud.ip_list'
const [ADMIN, EDITOR, VIEWER] = ['admin@acme.test', 'editor@acme.test', 'viewer@acme.test']
/** Where every browser of this machine is, and where nobody of the organisation is. */
const HERE = '127.0.0.1'
const AWAY = '127.0.0.80'
const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.addresses.${key}`, values)
const refusedWords = (key: string, values?: Record<string, string | number>) => en(`web.addressRefused.${key}`, values)
const settings = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/sign-in-data`
const card = (page: Page) => page.locator('section[aria-labelledby="settings-addresses"]')
const row = (page: Page, name: string) => card(page).locator('[data-settings-table="addresses"] [data-row-key]').filter({ has: page.getByText(name, { exact: true }) })
const entry = (page: Page) => page.locator('dialog[data-settings-dialog="address-entry"]')
const asks = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const mode = (page: Page, one: 'off' | 'watch' | 'on') => card(page).locator(`[data-mode="${one}"]`)
const said = (page: Page) => card(page).locator('[data-address-said]')
const refused = (page: Page) => page.locator('[data-address-refused]')
const showPage = (page: Page, team: SpecsTeam) => gotoReady(page, settings(team), () => expect(card(page)).toBeVisible())
const listOf = (team: SpecsTeam) => clientOf(team).call('addressList.get', { params: { orgId: team.orgId } })
const save = async (team: SpecsTeam, body: Partial<SetAddressListBody>) => {
  const { version, mode: now, entries, anywhere, ask } = await listOf(team)
  return clientOf(team).call('addressList.set', { params: { orgId: team.orgId }, body: { version, mode: now, entries, anywhere, ask, ...body } })
}
const OFFICE = { range: `${HERE}/32`, name: 'Office', for: ['people', 'tokens', 'service_tokens'] as SetAddressListBody['entries'][number]['for'] }

async function turnOn(team: SpecsTeam): Promise<void> {
  await setFlag(SWITCH, '--allow-org', team.orgSlug)
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags[SWITCH], { timeout: 30_000 }).toBe(true)
}

test('an Owner enters the ranges, lets the list watch, adds whom it would have refused, and turns it on', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  // a list that would lock its writer out is answered with 409
  consoleGuard.allow(/status of 409/)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }])
  // off: nothing of it is there
  await gotoReady(page, `/o/${team.orgSlug}/settings/general`, () => expect(page.locator('main h1').first()).toBeVisible())
  const link = page.getByRole('link', { name: en('web.settings.signInData.title'), exact: true })
  if (partsOn().length > 0) {
    await link.click()
    await expect(page.locator('main h1').first()).toHaveText(en('web.settings.signInData.title'))
    await expect(card(page)).toHaveCount(0)
  } else await expect(link).toHaveCount(0)

  await turnOn(team)
  await showPage(page, team)
  await expect(card(page)).toContainText(words('empty'))
  await expect(card(page).locator('[data-you="outside"]')).toContainText(HERE)
  await expect(card(page).locator('[data-address-refusals]')).toHaveCount(0)
  await expectNoSeriousViolations(page)

  // many at once: a line that cannot be read is named, and what was typed stays
  await card(page).locator('[data-address-add]').click()
  await entry(page).locator('[data-address-range]').fill('192.0.2.0/24 Office Berlin\n2001:db8:40::/48\nhello\n203.0.113.0/33 x')
  await entry(page).locator('[data-address-save]').click()
  await expect(entry(page).locator('[data-address-faults="2"]')).toContainText(words('fault.line', { line: 3, text: 'hello', problem: words('fault.notAnAddress') }))
  await expect(entry(page)).toContainText(words('fault.noName'))
  await expectNoSeriousViolations(page)
  await entry(page).locator('[data-address-range]').fill('192.0.2.0/24 Office Berlin\n2001:db8:40::/48')
  await entry(page).locator('[data-address-name]').fill('Office, IPv6')
  await entry(page).locator('[data-address-save]').dblclick()
  await expect(said(page)).toHaveText(words('said.added_other', { number: 2 }))
  await expect(row(page, 'Office, IPv6')).toContainText('2001:db8:40::/48')
  await expect(row(page, 'Office Berlin')).toContainText('People, tokens')

  // the page says that they would lock themselves out, and offers their own address
  await expect(card(page).locator('[data-you="outside"]')).toContainText(words('you.outside', { at: HERE }))
  await expect(card(page).locator('[data-address-missing="service_tokens"]')).toBeVisible()
  await mode(page, 'on').click()
  await asks(page, 'address-mode').getByRole('button', { name: words('onConfirm'), exact: true }).click()
  await expect(asks(page, 'address-mode').getByRole('alert')).toContainText(words('problem.groupWithoutRange', { groups: words('group.serviceTokens') }))
  await page.keyboard.press('Escape')
  await card(page).locator('[data-group="anywhere:service_tokens"]').click()
  await expect(said(page)).toHaveText(words('said.saved'))
  await mode(page, 'on').click()
  await expect(asks(page, 'address-mode')).toContainText(words('onUnwatched'))
  await asks(page, 'address-mode').getByRole('button', { name: words('onConfirm'), exact: true }).click()
  await expect(asks(page, 'address-mode').getByRole('alert')).toContainText(words('problem.locksYouOut', { address: HERE }))
  expect((await listOf(team)).mode).toBe('off')
  await page.keyboard.press('Escape')
  await card(page).locator('[data-you-add]').click()
  await entry(page).locator('[data-address-name]').fill('Office')
  await entry(page).locator('[data-address-save]').click()
  await expect(card(page).locator('[data-you="inside"]')).toHaveText(words('you.inside', { at: HERE, name: 'Office' }))

  // watching refuses nobody and writes down who would have been
  await mode(page, 'watch').click()
  await expect(said(page)).toHaveText(words('said.watch'))
  await expect(mode(page, 'watch')).toHaveAttribute('aria-pressed', 'true')
  const token = await apiTokenOf(team, EDITOR, ['org:read'])
  const program = () => askFrom(AWAY, `/api/v1/orgs/${team.orgId}`, { headers: { authorization: `Bearer ${token}`, 'user-agent': 'nightly-build/2.1' } })
  await expect.poll(async () => { await program(); return card(page).locator('[data-address-refusals]').getAttribute('data-address-refusals') }, { timeout: 60_000, intervals: [2_000] }).toBe('1')
  const would = card(page).locator('[data-settings-table="address-refusals"] [data-row-key]')
  await expect(card(page).locator('[data-address-refusals]')).toContainText(words('would.day', { number: 1 }))
  await expect(would).toContainText('nightly-build/2.1')
  await expect(would).toContainText(AWAY)
  await expectNoSeriousViolations(page)
  await would.locator('[data-refusal-add]').click()
  await expect(entry(page).locator('[data-address-range]')).toHaveValue(AWAY)
  await expect(entry(page).locator('[data-group="for:tokens"]')).toBeChecked()
  await expect(entry(page).locator('[data-group="for:people"]')).not.toBeChecked()
  await entry(page).locator('[data-address-name]').fill('Build server')
  await entry(page).locator('[data-address-save]').click()
  await expect(would.locator('[data-refusal-listed]')).toBeVisible()

  // on, for everybody at once
  await mode(page, 'on').click()
  await expect(asks(page, 'address-mode')).toContainText(words('onAnywhere', { groups: words('group.serviceTokens') }))
  await expect(asks(page, 'address-mode').locator('[data-you="inside"]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await asks(page, 'address-mode').getByRole('button', { name: words('onConfirm'), exact: true }).click()
  await expect(said(page)).toHaveText(words('said.on'))
  expect((await program()).status).toBe(200)

  // taken out again, the program is refused at once
  await row(page, 'Build server').locator('[data-address-remove]').click()
  await expect(asks(page, 'address-remove')).toContainText(words('removeOn'))
  await asks(page, 'address-remove').getByRole('button', { name: words('remove'), exact: true }).click()
  await expect(said(page)).toHaveText(words('said.removed'))
  await expect.poll(async () => (await program()).status, { timeout: 15_000 }).toBe(403)
  const { error } = JSON.parse((await program()).body.toString()) as { error: { code: string; details: unknown } }
  expect(error).toMatchObject({ code: 'address_refused', details: { address: AWAY, wayBack: false } })
  expect(JSON.stringify(error)).not.toContain('Berlin')

  // the range of the Owner themselves cannot go while the list is on
  await row(page, 'Office').locator('[data-address-remove]').click()
  await asks(page, 'address-remove').getByRole('button', { name: words('remove'), exact: true }).click()
  await expect(asks(page, 'address-remove').getByRole('alert')).toContainText(words('problem.locksYouOut', { address: HERE }))
  await page.keyboard.press('Escape')

  // an Admin has the page too, an Editor has not, also not by its address
  await showPage(team.people[ADMIN]!.page, team)
  await expect(row(team.people[ADMIN]!.page, 'Office Berlin')).toBeVisible()
  const editor = team.people[EDITOR]!.page
  await editor.goto(settings(team))
  await expect(editor.getByText('Office Berlin')).toHaveCount(0)
  expect((await editor.request.get(`/api/v1/orgs/${team.orgId}/address-list`)).status()).toBe(403)

  // off again: asked first, and everybody comes in
  await mode(page, 'off').click()
  await asks(page, 'address-mode').getByRole('button', { name: words('offConfirm'), exact: true }).click()
  await expect(said(page)).toHaveText(words('said.off'))
  await expect.poll(async () => (await program()).status, { timeout: 15_000 }).toBe(200)
  await expect(row(page, 'Office Berlin')).toBeVisible()
})

test('whoever is refused reads from where they came and whom to ask, and is back once they are in the office again; an Owner comes back with a link', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const member = team.people[EDITOR]!
  for (const guard of [consoleGuard, member.consoleGuard]) guard.allow(/status of (?:403|404|409)|net::ERR_FAILED/)
  await turnOn(team)
  await showPage(page, team)

  // whom to ask, with what is then read beside it
  await page.locator('[data-address-ask]').fill('The IT desk, phone 4711')
  await expect(page.locator('[data-address-ask-preview]')).toContainText('The IT desk, phone 4711')
  await page.locator('[data-address-ask-save]').click()
  await expect(page.locator('[data-address-ask-said]')).toHaveText(words('said.saved'))
  await save(team, { entries: [OFFICE], mode: 'on' })

  // in the middle of the work, from one moment to the next
  const work = member.page
  await gotoReady(work, `/o/${team.orgSlug}/specs`, () => expect(work.locator('main h1, h1').first()).toBeVisible())
  await expect(refused(work)).toHaveCount(0)
  const home = await goTo(work, AWAY)
  await work.goto(`/o/${team.orgSlug}/settings/general`)
  await expect(refused(work)).toBeVisible()
  await expect(refused(work).locator('h1')).toHaveText(refusedWords('title', { organisation: team.org.name }))
  await expect(refused(work).locator('h1')).toBeFocused()
  await expect(refused(work).locator(`[data-refused-address="${AWAY}"]`)).toBeVisible()
  await expect(refused(work).locator('[data-refused-ask]')).toContainText('The IT desk, phone 4711')
  await expect(refused(work).locator('[data-way-back]')).toHaveCount(0)
  expect(await work.content()).not.toContain(OFFICE.range)
  await expect(work).toHaveTitle(new RegExp(en('web.titles.addressRefused')))
  await expectNoSeriousViolations(work)
  await refused(work).locator('[data-refused-again]').click()
  await expect(refused(work)).toBeVisible()
  // their own account is theirs from everywhere
  await work.goto('/account')
  await expect(refused(work)).toHaveCount(0)
  await expect(work.locator('main h1').first()).toBeVisible()
  await work.goto(`/o/${team.orgSlug}/settings/general`)
  await expect(refused(work)).toBeVisible()
  await home()
  await refused(work).locator('[data-refused-again]').click()
  await expect(refused(work)).toHaveCount(0)
  await expect(work.locator('main h1').first()).toBeVisible()

  // the Owner is somewhere else too: one link to their own mailbox, good once
  const before = new Set((await mailTo(team.owner.email)).map(({ ID }) => ID))
  await goTo(page, AWAY)
  await page.goto(settings(team))
  await expect(refused(page)).toBeVisible()
  await expectNoSeriousViolations(page)
  await refused(page).locator('[data-way-back-send]').click()
  await expect(refused(page).locator('[data-way-back-sent]')).toBeVisible()
  await expect(refused(page).locator('[data-way-back-sent]')).not.toContainText(team.owner.email)
  // somebody who has had more than a page of messages gets others meanwhile too
  const links = async () => {
    const fresh = (await mailTo(team.owner.email)).filter(({ ID }) => !before.has(ID))
    return (await Promise.all(fresh.map(async ({ ID }) => /https?:\/\/\S+\/way-back#token=[A-Za-z0-9_-]{43}/.exec((await mailMessage(ID)).Text)?.[0]))).filter((link) => link !== undefined)
  }
  await expect.poll(async () => (await links()).length, { timeout: 30_000 }).toBe(1)
  const at = new URL((await links())[0]!)
  // nobody else can use it
  await work.goto(`${at.pathname}${at.hash}`)
  await work.locator('[data-way-back-use]').click()
  await expect(work.locator('[data-way-back-refused]')).toContainText(en('web.wayBack.notYours'))
  await page.goto(`${at.pathname}${at.hash}`)
  await expect(page.locator('[data-way-back-use]')).toBeVisible()
  expect(page.url()).not.toContain('token')
  await expectNoSeriousViolations(page)
  await page.locator('[data-way-back-use]').click()
  await expect(card(page)).toBeVisible()
  await expect(card(page).locator('[data-you="outside"]')).toContainText(AWAY)
  await card(page).locator('[data-you-add]').click()
  await entry(page).locator('[data-address-name]').fill('Home')
  await entry(page).locator('[data-address-save]').click()
  await expect(card(page).locator('[data-you="inside"]')).toBeVisible()
  await page.goto('/account')
  await page.goto(`${at.pathname}${at.hash}`)
  await page.locator('[data-way-back-use]').click()
  await expect(page.locator('[data-way-back-refused]')).toContainText(en('web.wayBack.over'))
  await expect(page.locator('[data-way-back-use]')).toHaveCount(0)
})

test('what somebody else changed meanwhile is told, and a failure keeps what was typed', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of (?:409|500|401)|net::ERR_/)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }])
  await turnOn(team)
  await save(team, { entries: [OFFICE] })
  await showPage(page, team)
  await card(page).locator('[data-address-add]').click()
  await entry(page).locator('[data-address-range]').fill('198.51.100.0/24 Branch')
  // an Admin is faster
  const admin = team.people[ADMIN]!.page
  await showPage(admin, team)
  await admin.locator('[data-address-add]').click()
  await entry(admin).locator('[data-address-range]').fill('203.0.113.0/24 VPN')
  await entry(admin).locator('[data-address-save]').click()
  await expect(row(admin, 'VPN')).toBeVisible()
  await entry(page).locator('[data-address-save]').click()
  await expect(entry(page).getByRole('alert')).toHaveText(words('problem.changedMeanwhile'))
  await expect(entry(page).locator('[data-address-range]')).toHaveValue('198.51.100.0/24 Branch')
  await entry(page).locator('[data-address-save]').click()
  await expect(entry(page)).toHaveCount(0)
  expect((await listOf(team)).entries.map((one) => one.name)).toEqual(['Branch', 'Office', 'VPN'])
  await expect(row(page, 'VPN')).toBeVisible()

  // the platform fails, and then there is no connection: one sentence, and nothing typed is lost
  const put = /\/address-list$/
  await card(page).locator('[data-address-add]').click()
  await entry(page).locator('[data-address-range]').fill('192.0.2.0/24 Lab')
  for (const answer of ['500', 'offline'] as const) {
    await page.route(put, (route) => (route.request().method() !== 'PUT' ? route.fallback() : answer === '500' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'req_e2e' } }) }) : route.abort()))
    await entry(page).locator('[data-address-save]').click()
    await expect(entry(page).getByRole('alert')).toBeVisible()
    await expect(entry(page).locator('[data-address-range]')).toHaveValue('192.0.2.0/24 Lab')
    await page.unroute(put)
  }
  await entry(page).locator('[data-address-save]').click()
  await expect(row(page, 'Lab')).toBeVisible()

  // a name keeps what it is: a script in it is text, and a very long one breaks its line
  await row(page, 'Lab').locator('[data-address-change]').click()
  await entry(page).locator('[data-address-name]').fill(`<img src=x onerror=alert(1)> ${'مكتب'.repeat(20)}`)
  await entry(page).locator('[data-address-save]').click()
  await expect(said(page)).toHaveText(words('said.saved'))
  await expect(card(page).locator('img')).toHaveCount(0)
  expect((await onPhone(page)).wide).toEqual([])

  // a slow answer: it says that it saves, and pressed twice it is one request
  let sent = 0
  let answer!: () => void
  const held = new Promise<void>((resolve) => { answer = resolve })
  await page.route(put, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    sent += 1
    await held
    return route.fallback()
  })
  await mode(page, 'watch').click()
  await expect(said(page)).toHaveText(en('web.settings.network.saving'))
  await mode(page, 'watch').click({ force: true })
  answer()
  await expect(said(page)).toHaveText(words('said.watch'))
  expect(sent).toBe(1)
  await page.unroute(put)

  // the sign-in ends: nothing is saved, and after a new one the words are there again
  const typed = '192.0.2.128/25 Warehouse\n2001:db8:77::/48 Depot'
  await card(page).locator('[data-address-add]').click()
  await entry(page).locator('[data-address-range]').fill(typed)
  await signInEnds(page, entry(page).locator('[data-address-save]'))
  await signInAs(page, team.owner.email, settings(team))
  await expect(page.locator('[data-kept-typing] [data-kept-words]')).toHaveText([typed])
  await page.locator('[data-kept-small]').click()
  await card(page).locator('[data-address-add]').click()
  await expect(entry(page).locator('[data-address-range]')).toHaveValue(typed)
  await entry(page).locator('[data-address-save]').click()
  await expect(row(page, 'Depot')).toBeVisible()
  await expect(page.locator('[data-kept-typing]')).toHaveCount(0)
})

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true })

  test('@speed by keyboard alone at 360 px, in light and dark, and with 1,000 ranges', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
    await turnOn(team)
    await page.setViewportSize({ width: 360, height: 740 })
    await showPage(page, team)
    await pressUntilFocused(card(page).locator('[data-address-add]'), 'Tab', 60)
    await page.keyboard.press('Enter')
    await expect(entry(page).locator('[data-address-range]')).toBeFocused()
    await page.keyboard.type(`${HERE} Office`)
    await pressUntilFocused(entry(page).locator('[data-group="for:service_tokens"]'), 'Tab', 10)
    await page.keyboard.press('Space')
    await pressUntilFocused(entry(page).locator('[data-address-save]'), 'Tab', 10)
    await page.keyboard.press('Enter')
    await expect(row(page, 'Office')).toBeVisible()
    await expect(entry(page)).toHaveCount(0)
    await pressUntilFocused(mode(page, 'on'), 'Shift+Tab', 60)
    await page.keyboard.press('Enter')
    await expect(asks(page, 'address-mode')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(mode(page, 'on')).toBeFocused()
    await expect(mode(page, 'off')).toHaveAttribute('aria-pressed', 'true')
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      for (const width of [360, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 })
        for (const part of [card(page).locator('h2').first(), card(page).locator('[data-settings-table="addresses"]'), page.locator('[data-address-ask-save]')]) {
          await part.scrollIntoViewIfNeeded()
          expect({ colorScheme, width, ...(await onPhone(page)) }).toMatchObject({ wide: [], ...(width < 640 && { small: [] }) })
        }
      }
      await expectNoSeriousViolations(page)
    }

    // a thousand, as large companies have them: shown in parts, found at once
    const many = Array.from({ length: 999 }, (_, i) => ({ range: `10.${i >> 8}.${i & 255}.0/24`, name: `Site ${String(i).padStart(3, '0')}`, for: ['people' as const] }))
    await save(team, { entries: [OFFICE, ...many] })
    const times: number[] = []
    await page.setViewportSize({ width: 1280, height: 800 })
    for (let i = 0; i < 10; i++) {
      await page.locator('[data-settings-nav="general"]').click()
      await expect(card(page)).toHaveCount(0)
      const from = Date.now()
      await page.locator('[data-settings-nav="sign-in-data"]').click()
      await expect(row(page, 'Office')).toBeVisible()
      times.push(Date.now() - from)
    }
    test.info().annotations.push({ type: 'page with 1,000 ranges, ms', description: times.join(', ') })
    if (await budgetCounts(page)) expect(percentile(times, 0.95)).toBeLessThan(1_000)
    await expect(card(page).locator('[data-address-found="1000"]')).toBeVisible()
    await expect(card(page).locator('[data-address-add]')).toBeDisabled()
    const search = card(page).getByRole('searchbox', { name: words('search') })
    const found: number[] = []
    // each word counts, in any order: "99" stands in some ranges too
    const with99 = many.filter(({ name, range }) => name.includes('99') || range.includes('99')).length
    for (const [text, count] of [['99 Site', with99], ['Site 998', 1], ['10.2.17.9', 1], ['office', 1], ['nothing like it', 0]] as const) {
      const from = Date.now()
      await search.fill(text)
      await expect(card(page).locator(`[data-address-found="${count}"]`)).toBeVisible()
      found.push(Date.now() - from)
    }
    if (await budgetCounts(page)) expect(percentile(found, 0.95)).toBeLessThan(1_000)
    // a Viewer has no such page
    await team.people[VIEWER]!.page.goto(settings(team))
    await expect(card(team.people[VIEWER]!.page)).toHaveCount(0)
  })
})
