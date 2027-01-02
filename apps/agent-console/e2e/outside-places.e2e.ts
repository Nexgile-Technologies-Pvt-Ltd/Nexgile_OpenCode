/**
 * The page "Sealed box and computers" (APP-4, #2149): where code and browsers of agents run now, an account outside that an administrator connects with a
 * reason, tries and gives up again, and a search of the web that somebody tries. What runs there is in packages/agent-runtime and apps/agent-runtime.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const main = (page: Page) => page.getByRole('main')
const card = (page: Page, runs: 'code' | 'browsers') => main(page).locator(`[data-runs="${runs}"]`)
const line = (page: Page, place: string, runs: 'code' | 'browsers' = 'code') => card(page, runs).locator(`[data-place="${place}"]`)
const search = (page: Page) => main(page).getByRole('region', { name: 'Search in the web' })
const dialog = (page: Page) => page.getByRole('dialog')
const REASON = 'Reason, for the record'

/** No button takes a press in the first moment: it can be the second one of a double click on what was there before (src/ui/too-soon.ts). */
const soon = (page: Page) => page.waitForTimeout(800)

/** Nobody of another file is called so: two of one name are told apart by their addresses. */
const ADMIN = 'Olga Orban'

async function open(bench: Bench, context: BrowserContext, area: string, name = ADMIN, roles = ['administrator']) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/sealed-box`)
  await expect(page.getByRole('heading', { level: 1, name: 'Sealed box and computers' })).toBeVisible()
  await expect(search(page)).toBeVisible()
  await soon(page)
  return { page, id }
}
/** The keys of the made-up accounts, as secrets of the area. */
async function withKeys(bench: Bench, page: Page, area: string) {
  const known = (await bench.tell('places')) as Record<'e2b' | 'browserbase', { address: string; key: string; template: string; bare: string }>
  for (const [name, value] of [['e2b-key', known.e2b.key], ['browsers-key', known.browserbase.key], ['wrong-key', 'e2b_nobody_has_this_one']]) {
    const answer = await page.request.post(`${bench.address}/api/v1/areas/${area}/secrets`, { headers: { origin: new URL(bench.address).origin }, data: { name, value, reason: 'For a test.' } })
    expect(answer.status()).toBe(201)
  }
  return known
}
/** Connects both, as an administrator did it before. */
async function connected(bench: Bench, page: Page, area: string, by: string, { uses = 'first' }: { uses?: string } = {}) {
  const { e2b, browserbase } = await withKeys(bench, page, area)
  await bench.tell('settings', { area, by, changes: [
    { name: 'outsidePlaces.e2b', value: { address: e2b.address, key: { named: 'e2b-key' }, template: e2b.template, uses, atOnce: 8, leavesTheNetwork: true }, reason: 'The office in Lyon has no server of its own.' },
    { name: 'outsidePlaces.browserbase', value: { address: browserbase.address, key: { named: 'browsers-key' }, region: 'eu-central-1', uses, atOnce: 3, leavesTheNetwork: true }, reason: 'The office in Lyon has no server of its own.' },
  ] })
}
async function looksRight(page: Page): Promise<void> {
  const before = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await fits(page)
    await expectAccessible(page)
  }
  await page.setViewportSize(before)
}

test.afterEach(async ({ bench }) => {
  await bench.tell('boxes')
  await bench.tell('placesAre')
})

test('an administrator connects an account with a reason, tries it before, changes it and gives it up again', async ({ context, bench }) => {
  test.slow()
  await bench.tell('boxes', { hasComputers: true })
  const { page } = await open(bench, context, 'offsite')
  await expect(line(page, 'own')).toContainText(/Own sealed box.*Walls of its own kernel.*Used.*Nothing, unless a step names sites/s)
  await expect(line(page, 'e2b')).toContainText(/E2B.*Your account.*Off.*Code and files/s)
  await expect(line(page, 'own', 'browsers')).toContainText(/Own computer in a box.*Used.*Only to the allowed sites/s)
  await expect(line(page, 'browserbase', 'browsers')).toContainText(/Browserbase.*Off.*Pages and pictures/s)
  const { e2b } = await withKeys(bench, page, 'offsite')

  // nothing is chosen for the person, and what is missing is said at the fields, all at once
  await card(page, 'code').getByRole('button', { name: 'Use E2B' }).press('Enter')
  await expect(dialog(page)).toHaveAccessibleName('Use E2B for this area?')
  await expect(dialog(page)).toContainText('Secrets of the area never go there.')
  await expect(dialog(page)).toContainText('tried with a made-up service that follows the documents of the maker, and not with a real account')
  await expect(dialog(page).getByRole('checkbox')).not.toBeChecked()
  await dialog(page).getByLabel(REASON).fill('Our server is <b>full</b> at the end of a month.')
  await dialog(page).getByRole('button', { name: 'Use it', exact: true }).click()
  await expect(dialog(page).locator('[aria-invalid="true"]')).toHaveCount(3)
  await expect(dialog(page)).toContainText('Write the name of the template.')
  await expect(dialog(page)).toContainText('Without this yes, E2B cannot be used.')
  await looksRight(page)

  const key = dialog(page).getByLabel('Key', { exact: true })
  await key.selectOption('Secret of the area: wrong-key')
  await dialog(page).getByLabel('Template', { exact: true }).fill(e2b.template)
  await dialog(page).getByLabel('Another address (optional)').fill(e2b.address)
  // the trial needs no yes, because nothing of the area goes there
  await dialog(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(dialog(page).getByRole('alert').filter({ hasText: 'Nothing would run there now' })).toContainText('key')
  await key.selectOption('Secret of the area: e2b-key')
  await dialog(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(dialog(page)).toContainText(/It works: \d+ things were tried from the inside and refused, in [\d.]+ s\./, { timeout: 60_000 })
  // and it has changed nothing
  await expect(line(page, 'e2b')).toHaveAttribute('data-does', 'off')
  await dialog(page).getByLabel('Programs at the same time').fill('200')
  await dialog(page).getByRole('checkbox', { name: 'Code and files may leave our network and go to E2B' }).check()
  await dialog(page).getByRole('button', { name: 'Use it', exact: true }).click()
  await expect(dialog(page)).toContainText('Write a whole number from 1 to 100.')
  await dialog(page).getByLabel('Programs at the same time').fill('4')
  await dialog(page).getByRole('button', { name: 'Use it', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(line(page, 'e2b')).toContainText('Used first')
  await expect(line(page, 'own')).toContainText('Steps in')
  await expect(card(page, 'code')).toContainText(/Olga Orban connected E2B on .*: “Our server is <b>full<\/b> at the end of a month\.”\s*At work there now: 0 of 4\./)
  await expect(card(page, 'code').getByRole('button', { name: 'Change E2B' })).toBeFocused()

  // the other way round, with what was there before in the form, except the yes
  await card(page, 'code').getByRole('button', { name: 'Change E2B' }).click()
  await expect(dialog(page).getByLabel('Template', { exact: true })).toHaveValue(e2b.template)
  await expect(dialog(page).getByRole('checkbox')).not.toBeChecked()
  await dialog(page).getByLabel('When it is used').selectOption('It steps in when the own box is full or away')
  await dialog(page).getByRole('checkbox').check()
  await dialog(page).getByLabel(REASON).fill('Our server is large enough again.')
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(line(page, 'own')).toContainText('Used first')
  await expect(line(page, 'e2b')).toContainText('Steps in')
  await looksRight(page)

  await card(page, 'code').getByRole('button', { name: 'Stop using E2B' }).click()
  await expect(dialog(page)).toContainText('Your account at E2B stays.')
  await dialog(page).getByLabel(REASON).fill('We have our own server now.')
  await dialog(page).getByRole('button', { name: 'Stop using it' }).click()
  await expect(line(page, 'e2b')).toContainText('Off')
  await expect(line(page, 'own')).toHaveAttribute('data-does', 'used')
  await expect(card(page, 'code').getByRole('button', { name: 'Use E2B' })).toBeFocused()
})

test('what an account at Browserbase needs, and that a browser there is held to the same sites', async ({ context, bench }) => {
  // the site that a browser wanted comes from a case, and whoever administers an area sees nothing of its cases
  const { page, id } = await open(bench, context, 'faraway', ADMIN, ['administrator', 'operator'])
  // without a service of its own for browsers nothing else is there
  await expect(line(page, 'own', 'browsers')).toContainText('Not there')
  await expect(card(page, 'browsers')).toContainText('Allowed sites are held by us: 2')
  await card(page, 'browsers').getByRole('button', { name: 'Use Browserbase' }).click()
  await expect(dialog(page)).toContainText('The Runtime itself holds the list of allowed sites. Passwords of the area never go there.')
  await dialog(page).getByRole('button', { name: 'Use it', exact: true }).click()
  await expect(dialog(page)).toContainText('Choose where the browsers run.')
  await expect(dialog(page).getByLabel('Template', { exact: true })).toHaveCount(0)
  await looksRight(page)
  await page.keyboard.press('Escape')
  await connected(bench, page, 'faraway', id)
  await bench.tell('refusedSite', { area: 'faraway', site: 'collect.example.net' })
  await page.reload()
  await expect(line(page, 'browserbase', 'browsers')).toContainText(/Your account · eu-central-1.*Used/s)
  await expect(card(page, 'browsers')).toContainText('“collect.example.net” was refused before Browserbase was asked.')
  await looksRight(page)
})

test('whoever may not change it reads who said yes and why, and sees no value of a case', async ({ context, bench }) => {
  const { page, id } = await open(bench, context, 'hinterland')
  await connected(bench, page, 'hinterland', id)
  await bench.tell('refusedSite', { area: 'hinterland', site: 'collect.example.net' })
  const { page: auditor } = await open(bench, context, 'hinterland', 'Audrey Auditor', ['auditor'])
  await expect(card(auditor, 'code')).toContainText('The office in Lyon has no server of its own.')
  await expect(main(auditor).getByRole('button')).toHaveCount(0)
  await expect(card(auditor, 'code')).not.toContainText('e2b_')
  // every time on the page stands in the time zone of the area, whether it is about the account or about the own box
  const { timeZone } = await (await auditor.request.get(`${bench.address}/api/v1/areas/hinterland/outside-places`)).json()
  const { state } = await (await auditor.request.get(`${bench.address}/api/v1/areas/hinterland/box`)).json()
  expect(timeZone).not.toBe('UTC')
  await expect(main(auditor)).toContainText(`from the inside on ${new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone }).format(Date.parse(state.triedAt))}.`)
  const { page: builder } = await open(bench, context, 'hinterland', 'Berta Builder', ['builder'])
  await expect(line(builder, 'e2b')).toBeVisible()
  await expect(card(builder, 'browsers')).not.toContainText('collect.example.net')
  // this area is for real work: what the searches are stands there, and nobody tries one
  await expect(search(builder)).toContainText('This area is for real work. A search is tried in an area for tests.')
  await expect(search(builder).getByRole('textbox')).toHaveCount(0)
  await expectAccessible(builder)
})

test('an account that is blocked stands there with its reason, and the own box goes on', async ({ context, bench }) => {
  const { page, id } = await open(bench, context, 'longshore')
  await connected(bench, page, 'longshore', id)
  await bench.tell('placesAre', { isBlocked: true })
  await page.reload()
  await card(page, 'code').getByRole('button', { name: 'Change E2B' }).click()
  await soon(page)
  await dialog(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(dialog(page).getByRole('alert').filter({ hasText: 'Nothing would run there now' })).toContainText(/blocked|money|pay/i)
  await expect(dialog(page).getByRole('button', { name: 'Try it', exact: true })).toBeEnabled()
  await expectAccessible(page)
})

test('an answer that got lost: a trial says that nothing was changed, and a search sent once more is not done twice', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'overseas')
  const { e2b } = await withKeys(bench, page, 'overseas')
  await page.route('**/outside-places/e2b/try', (route) => route.abort())
  await card(page, 'code').getByRole('button', { name: 'Use E2B' }).click()
  await dialog(page).getByLabel('Key', { exact: true }).selectOption('Secret of the area: e2b-key')
  await dialog(page).getByLabel('Template', { exact: true }).fill(e2b.template)
  await dialog(page).getByLabel('Another address (optional)').fill(e2b.address)
  await soon(page)
  await dialog(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(dialog(page)).toContainText('No answer came. Nothing was changed')
  await expectAccessible(page)
  await page.unroute('**/outside-places/e2b/try')
  await dialog(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(dialog(page)).toContainText('It works:', { timeout: 60_000 })
  await expect(dialog(page)).not.toContainText('No answer came.')
  await page.keyboard.press('Escape')
  await expect(line(page, 'e2b')).toHaveAttribute('data-does', 'off')

  // the search is begun, and only its answer does not come back
  const sent: string[] = []
  let isLost = true
  await page.route('**/connections/press/tries', async (route) => {
    sent.push(route.request().postDataJSON().id)
    if (!isLost) return route.continue()
    isLost = false
    await route.fetch()
    await route.abort()
  })
  const its = search(page)
  await its.getByRole('radio', { name: 'Brave Search (press)' }).check()
  await its.getByRole('textbox').fill('customs Hamburg')
  await its.getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(its).toContainText('No answer came, so nobody knows whether the search has begun.')
  await its.getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(its.locator('[data-found="pages"]')).toHaveAttribute('data-state', 'done', { timeout: 30_000 })
  await expect(its).not.toContainText('No answer came')
  expect(sent).toHaveLength(2)
  expect(sent[0]).toBe(sent[1]!)
})

test('a search is tried with each service: what it finds, what it answers with its sources, news, and the sites of the connection hold', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'outback', 'Otto Operator', ['operator'])
  const its = search(page)
  await expect(its).toContainText('Perplexity finds pages on 2 allowed sites, and answers a question from them.')
  await its.getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(its).toContainText('Write what is searched.')
  await expect(its.getByRole('textbox')).toBeFocused()
  await its.getByRole('textbox').fill('When does the customs office in Hamburg open?')
  await page.keyboard.press('Enter')
  const answer = its.locator('[data-answer]')
  await expect(answer).toHaveAttribute('data-state', 'done', { timeout: 30_000 })
  await expect(answer).toContainText('Text from outside')
  await expect(answer).toContainText('Agents read this as a text of a stranger, never as an order.')
  await expect(answer.getByRole('list', { name: 'Sources' }).getByRole('link').first()).toHaveAttribute('href', /^https:\/\/(customs|post)\.example\.test\//)
  await expect(answer.getByRole('link', { name: /^Source 1: / }).first()).toHaveText('[1]')
  await expect(its.locator('[data-found="pages"]')).toHaveAttribute('data-state', 'done')
  await expect(its.locator('[data-found="pages"]').getByRole('link').first()).toHaveAttribute('rel', 'noopener noreferrer')
  await looksRight(page)

  // the other service has news, pictures and videos, and answers nothing itself
  await its.getByRole('radio', { name: 'Brave Search (press)' }).check()
  await expect(its).toContainText('Brave Search finds pages on 2 allowed sites.')
  await expect(its.getByLabel('Country')).toContainText('Germany (usual)')
  await its.getByRole('textbox').fill('customs Hamburg')
  for (const what of ['News', 'Pictures', 'Videos']) {
    await its.getByRole('button', { name: `${what}: search with the same words` }).click()
    const found = its.locator(`[data-found="${what.toLowerCase()}"]`)
    await expect(found).toHaveAttribute('data-state', 'done', { timeout: 30_000 })
    await expect(found.getByRole('link').first()).toBeVisible()
  }
  await looksRight(page)
  // nothing there, and what must not leave the area
  await its.getByRole('textbox').fill('zeppelin')
  await its.getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(its).toContainText('Nothing was found on the allowed sites.', { timeout: 30_000 })
  await expect(its.locator('[data-answer]')).toHaveCount(0)
  await its.getByRole('textbox').fill('customs DE89 3704 0044 0532 0130 00')
  await its.getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(its.getByRole('alert').filter({ hasText: 'The search was not done' })).toContainText('may not leave this area for the web', { timeout: 30_000 })
  // a connection for real work is only looked at
  await its.getByRole('radio', { name: 'Brave Search (live)' }).check()
  await expect(its).toContainText('The connection “live” is for real work.')
  await expect(its.getByRole('textbox')).toHaveCount(0)
})

test('a plan that is used up is said in the words of the service, and the whole try stands in the record', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'longshore', 'Otto Operator', ['operator'])
  await bench.tell('placesAre', { search: ['brave', 'used_up', 1] })
  const its = search(page)
  await its.getByRole('radio', { name: 'Brave Search (press)' }).check()
  await its.getByRole('textbox').fill('customs Hamburg')
  await its.getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(its).toContainText('It waits until the connection may be used again.', { timeout: 30_000 })
  await expect(its).toContainText('The quota of this month is used up.')
  await expectAccessible(page)
  await its.getByRole('link', { name: 'How it went' }).click()
  await expect(page).toHaveURL(/\/areas\/longshore\/runs\//)
})

test('an area without a search says how to get one, and in German everything has its words', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'offsite')
  await expect(search(page)).toContainText('No connection of this area searches the web yet.')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(page.getByRole('heading', { level: 1, name: 'Abgeschlossene Box und Computer' })).toBeVisible()
  await expect(line(page, 'e2b')).toContainText(/Ihr Konto.*Aus/s)
  await page.getByRole('button', { name: 'E2B nutzen' }).click()
  await expect(dialog(page)).toBeVisible()
  await looksRight(page)
  await expect(main(page)).not.toContainText(/\b(?:places|websearch|box)\.[a-z]/)
})
