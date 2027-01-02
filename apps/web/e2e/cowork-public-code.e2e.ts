/**
 * "Copied from public code?" of Cowork (SCN-7, docs/cloud/public-code-check.md) on the local stack, with checks that `seed-public-code.ts` makes up:
 *
 * - The card on Searches as in the picture of the issue, and from there to all checks: search, filters that stand in the address, a passage in full, the table.
 * - An owner turns it on, changes the rules with the keyboard, hears of an admin who was faster, and what was typed is still there. The outside service: what goes there,
 *   the yes, a key that no other server gets, taking it away.
 * - Nobody who compares is never "nothing found". Who only reads has nothing to press. A service that is away, and an answer that is slow.
 * - The switch: alone, beside the searches of whole repositories, and turned off while the page is open. A phone, both themes, long names, axe.
 */
import type { Page } from '@playwright/test'
import { platformScript, setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signedInRequestContext, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const FLAG = 'cloud.public_code_check'
const SEARCHES = ['cloud.findings', 'cloud.weakness_search'] as const
const p = (key: string, values?: Record<string, string | number>) => en(`web.publicCode.${key}`, values)
const pathOf = (org: Pick<TestOrg, 'slug'>, rest = '') => `/o/${org.slug}/agents/searches${rest}`
const LIST = '/public-code'
const card = (page: Page) => page.locator('section[data-public-code]')
const whole = (page: Page) => page.locator('[data-public-code-page]')
const checks = (page: Page) => page.locator('[data-check]')
const dialog = (page: Page, name = 'settings') => page.locator(`dialog[data-settings-dialog="public-code-${name}"]`)
const save = (page: Page, name?: string) => dialog(page, name).locator('[data-save]')
const seed = (org: Pick<TestOrg, 'id'>, ...made: object[]) => platformScript(['scripts/seed-public-code.ts', '--org', org.id, '--checks', JSON.stringify(made)])
/** For the closing comment: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}
async function open(page: Page, org: TestOrg, rest = LIST): Promise<void> {
  await page.goto(pathOf(org, rest))
  await expect(page.locator('[data-public-code-page][data-ready]')).toBeVisible()
}
const flagIs = (page: Page, org: TestOrg, key: string, on: boolean) => expect.poll(async () => (await platformClient(page.request).call('flags.org', { params: { orgId: org.id } })).flags[key] === true, { timeout: 30_000 }).toBe(on)
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
const RULES = { permissive: 'note', weak: 'note', strong: 'rewrite', unknown: 'note' } as const
/** What an owner chose, without the dialog. */
const choose = (page: Page, org: TestOrg, more: object = {}) => platformClient(page.request).call('publicCode.settings', { params: { orgId: org.id }, body: { isOn: true, rules: RULES, waitsForCheck: false, allowed: [], version: 0, ...more } })
/** As in the picture of the issue. */
const PICTURE = {
  repository: 'made-up/shop-demo', branch: 'feature/throttle', pullRequest: 219, newLines: 60, hoursAgo: 1,
  hits: [{ path: 'src/lib/throttle.ts', from: 12, to: 57, alike: 97, project: 'waiting-line', version: '2.1.0', licence: 'GPL-3.0', url: 'https://waiting-line.example.test', theirPath: 'lib/throttle.js', lines: ['function throttle(fn, wait, opts) {', '  let last = 0, timer = null'] }],
}

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch and makes up rows, which the staging run may not')
  await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
  await flagIs(page, org, FLAG, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const key of [FLAG, ...SEARCHES]) await setFlag(key, '--remove-allow-org', org.slug)
})

test('the card on Searches says what was found, and leads to all checks', async ({ page, org }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  for (const key of SEARCHES) await setFlag(key, '--enabled', 'true', '--allow-org', org.slug)
  await flagIs(page, org, SEARCHES[1], true)
  await choose(page, org)
  await seed(org, { repository: 'made-up/shop-demo', branch: 'feature/orders', pullRequest: 220 }, PICTURE)
  await page.goto(pathOf(org))
  const found = card(page).locator('[data-found]')
  await expect(found).toHaveText(`#219 · ${p('card.hit_other', { number: 46, file: 'throttle.ts', licence: 'GPL-3.0' })}`)
  await expect(card(page).locator('[data-line="12"]')).toContainText('function throttle(fn, wait, opts) {')
  await expect(card(page).locator('[data-line="13"]')).toContainText('let last = 0, timer = null')
  await expect(card(page).locator('[data-rule]')).toHaveText(p('action.rewrite'))
  await expect(card(page).locator('[data-against]')).toHaveText(p('against.set'))
  await expect(found.locator('a')).toHaveAttribute('href', 'https://github.com/made-up/shop-demo/pull/219')
  // it stands below what to look for, in the column at the right
  const [box, above] = [await card(page).boundingBox(), await page.locator('section:has([data-kind="weaknesses"])').last().boundingBox()]
  expect(box!.x).toBeGreaterThan(700)
  expect(box!.y).toBeGreaterThanOrEqual(above!.y + above!.height - 1)
  await inBothThemes(page)
  await shot(page, 'public-code-card')

  await card(page).locator('[data-all-checks]').click()
  await expect(page.locator('[data-public-code-page][data-ready]')).toBeVisible()
  await expect(whole(page).getByRole('heading', { level: 1 })).toBeFocused()
  await expect(checks(page)).toHaveCount(2)
  await expect(checks(page).nth(1).locator('[data-outcome]')).toHaveText(p('outcome.rewrite'))
  await checks(page).nth(1).locator('summary').click()
  const hit = checks(page).nth(1).locator('[data-hit]')
  await expect(hit.locator('[data-licence]')).toHaveText('GPL-3.0')
  await expect(hit.locator('[data-project] a')).toHaveAttribute('href', 'https://waiting-line.example.test')
  await inBothThemes(page)
  await shot(page, 'public-code-page')
  await page.locator('[data-back]').click()
  await expect(card(page)).toBeVisible()
})

test('finds a check among many, keeps the filter in the address, and saves the table that is shown', async ({ page, org }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await choose(page, org)
  await seed(org, { repository: 'made-up/shop-demo', branch: 'feature/orders', times: 60 }, { ...PICTURE, hoursAgo: 3 }, { repository: 'made-up/web', branch: 'fix/dates', state: 'not_checked', whys: ['no_set'], hoursAgo: 4 },
    { repository: 'made-up/web', branch: 'fix/pairs', hoursAgo: 5, hits: [{ path: 'src/pairs.ts', project: '=HYPERLINK("https://evil.test")', licence: 'MIT', to: 30 }] })
  await open(page, org)
  await expect(checks(page)).toHaveCount(50)
  await page.locator('[data-more]').click()
  await expect(checks(page)).toHaveCount(63)
  await expect(page.locator('[data-more]')).toHaveCount(0)

  await page.locator('[data-find]').fill('gpl-3')
  await expect(checks(page)).toHaveCount(1)
  await expect(page).toHaveURL(/\?words=gpl-3$/)
  await page.reload()
  await expect(checks(page)).toHaveCount(1)
  await expect(page.locator('[data-find]')).toHaveValue('gpl-3')
  await page.locator('[data-find]').fill('100% _nobody_')
  await expect(page.locator('[data-no-checks]')).toContainText(p('list.noneSuch'))
  await page.locator('[data-show-all]').click()
  await expect(checks(page)).toHaveCount(50)
  await page.locator('[data-show]').selectOption('not_checked')
  await expect(checks(page)).toHaveCount(1)
  await expect(checks(page).locator('[data-outcome]')).toHaveText(p('outcome.notChecked'))
  await expect(checks(page).locator('[data-against]')).toContainText(p('why.no_set'))
  await page.locator('[data-show]').selectOption('hits')
  await expect(checks(page)).toHaveCount(2)
  const loaded = page.waitForEvent('download')
  await page.locator('[data-save-file]').click()
  const file = await loaded
  expect(file.suggestedFilename()).toMatch(new RegExp(`^${org.slug}-public-code-checks-\\d{4}-\\d\\d-\\d\\d\\.csv$`))
  const chunks: Buffer[] = []
  for await (const chunk of await file.createReadStream()) chunks.push(chunk as Buffer)
  const lines = Buffer.concat(chunks).toString('utf8').trimEnd().split('\r\n')
  expect(lines).toHaveLength(3)
  expect(lines[0]).toContain(p('file.licence'))
  expect(lines[1]).toContain('waiting-line')
  // a spreadsheet does not run what a project calls itself
  expect(lines[2]).toContain(`"'=HYPERLINK(""https://evil.test"")`)
})

test('an owner turns it on and says what happens, and hears of somebody who was faster', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await page.setViewportSize({ width: 1280, height: 900 })
  await open(page, org)
  await expect(page.locator('[data-rules="off"]')).toContainText(p('rules.off'))
  await expect(page.locator('[data-set="no_set"]')).toContainText(p('set.missing'))
  const button = page.locator('[data-open-settings]')
  await button.focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).locator('[data-rule-of="strong"]')).toHaveValue('rewrite')
  await inBothThemes(page)
  await dialog(page).getByRole('switch', { name: p('settings.on') }).press('Space')
  await dialog(page).locator('[data-rule-of="weak"]').selectOption('rewrite')
  await dialog(page).locator('[data-allowed]').fill('our own tools')
  await save(page).click()
  await expect(dialog(page).getByText(p('refused.allowed', { number: 200 }))).toBeVisible()
  await expect(dialog(page).locator('[data-allowed]')).toHaveAttribute('aria-invalid', 'true')
  await dialog(page).locator('[data-allowed]').fill('acme-tools\norg.example:shop-core')
  // an admin saves meanwhile
  await addMember(org, 'admin@acme.test', 'admin')
  const other = await signedInRequestContext('admin@acme.test')
  await platformClient(other.request).call('publicCode.settings', { params: { orgId: org.id }, body: { isOn: false, rules: { ...RULES, permissive: 'nothing' }, waitsForCheck: true, allowed: [], version: 0 } })
  await other.request.dispose()
  await save(page).click()
  await expect(dialog(page).locator('[data-refused]')).toBeVisible()
  await expect(dialog(page).locator('[data-allowed]')).toHaveValue('acme-tools\norg.example:shop-core')
  // what the admin chose is taken over where nothing was chosen here
  await expect(dialog(page).locator('[data-rule-of="permissive"]')).toHaveValue('nothing')
  await expect(dialog(page).locator('[data-rule-of="weak"]')).toHaveValue('rewrite')
  await shot(page, 'public-code-settings')
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(button).toBeFocused()
  await expect(page.locator('[data-rules="on"]')).toContainText('acme-tools, org.example:shop-core')
  await expect(page.locator('[data-rules] [data-kind="weak"] [data-rule]')).toHaveAttribute('data-rule', 'rewrite')
  await expect(page.locator('[data-rules]')).toContainText(p('rules.waits'))
  expect((await platformClient(page.request).call('publicCode.overview', { params: { orgId: org.id } })).settings).toMatchObject({ isOn: true, waitsForCheck: true, version: 2, rules: { permissive: 'nothing', weak: 'rewrite', strong: 'rewrite', unknown: 'note' } })
  // it is on, and nobody can compare: that is said above all
  await expect(whole(page).locator('[data-nobody-compares]')).toHaveText(p('set.none'))
})

test('an outside service is asked only after a yes, and its key goes to no other server', async ({ page, org, signInAs, consoleGuard }) => {
  consoleGuard.allow(/status of 400/)
  await page.setViewportSize({ width: 1280, height: 900 })
  await signInAs(page, org.owner.email, pathOf(org, LIST), { fresh: true })
  await expect(page.locator('[data-public-code-page][data-ready]')).toBeVisible()
  await page.locator('[data-open-service]').click()
  const form = dialog(page, 'service')
  await expect(form).toContainText(p('service.whatGoes'))
  await inBothThemes(page)
  await form.locator('[data-service-address]').fill('http://codes.fabrikam.test')
  await save(page, 'service').click()
  await expect(form.getByText(p('refused.address'))).toBeVisible()
  await expect(form.getByText(p('refused.agree'))).toBeVisible()
  await form.locator('[data-service-address]').fill('https://codes.fabrikam.test/api')
  await form.locator('[data-service-key]').fill('made-up-key-1234567890')
  await form.locator('[data-agree]').check()
  await shot(page, 'public-code-service')
  await save(page, 'service').click()
  await expect(form).toHaveCount(0)
  await expect(page.locator('[data-service="fine"]')).toContainText('codes.fabrikam.test')
  await expect(page.locator('body')).not.toContainText('made-up-key-1234567890')

  // another address needs its key again; the one that is kept is never sent there
  await page.locator('[data-open-service]').click()
  await expect(form.locator('[data-service-key]')).toHaveValue('')
  await expect(form).toContainText(p('service.keyKept'))
  await expect(form.locator('[data-agree]')).not.toBeChecked()
  await form.locator('[data-service-address]').fill('https://codes.elsewhere.test')
  await expect(form).toContainText(p('service.keyHint'))
  await form.locator('[data-agree]').check()
  await save(page, 'service').click()
  await expect(form).toHaveCount(0)
  expect((await platformClient(page.request).call('publicCode.overview', { params: { orgId: org.id } })).settings.service).toMatchObject({ address: 'https://codes.elsewhere.test', hasKey: false })

  await page.locator('[data-remove-service]').click()
  await expect(dialog(page, 'remove-service')).toContainText(p('service.removeTitle', { host: 'codes.elsewhere.test' }))
  await dialog(page, 'remove-service').locator('[data-remove]').click()
  await expect(dialog(page, 'remove-service')).toHaveCount(0)
  await expect(page.locator('[data-service="none"]')).toContainText(p('service.none'))
})

test('who only reads sees everything and changes nothing', async ({ page, org, addMember, signInAs, consoleGuard }) => {
  consoleGuard.allow(/status of 403/)
  await choose(page, org, { allowed: ['acme-tools'] })
  await seed(org, PICTURE)
  for (const role of ['editor', 'viewer'] as const) {
    await addMember(org, `${role}@acme.test`, role)
    await signInAs(page, `${role}@acme.test`, pathOf(org, LIST))
    await expect(page.locator('[data-public-code-page][data-ready]')).toBeVisible()
    await expect(checks(page)).toHaveCount(1)
    await expect(page.locator('[data-rules="on"]')).toContainText('acme-tools')
    await expect(page.locator('[data-open-settings], [data-open-service], [data-remove-service]')).toHaveCount(0)
    await expect(page.locator('[data-save-file]')).toBeEnabled()
    expect((await page.request.put(`/api/v1/orgs/${org.id}/public-code/settings`, { data: { isOn: false, rules: RULES, waitsForCheck: false, allowed: [], version: 1 } })).status()).toBe(403)
  }
  await expectNoSeriousViolations(page)
})

test('what could not be read is said, and a slow answer moves nothing', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 503|ERR_FAILED|Failed to load/)
  await choose(page, org)
  await seed(org, PICTURE)
  await page.route('**/orgs/*/public-code', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"away"}}' }))
  await page.goto(pathOf(org, LIST))
  await expect(whole(page).locator('[data-not-read]')).toBeVisible()
  // the list is a question of its own, and has its answer
  await expect(checks(page)).toHaveCount(1)
  await page.unroute('**/orgs/*/public-code')
  await whole(page).locator('[data-try-again]').click()
  await expect(page.locator('[data-rules="on"]')).toBeVisible()

  await page.route('**/checks/file**', (route) => route.abort())
  await page.locator('[data-save-file]').click()
  await expect(page.locator('.web-request-error')).toBeVisible()
  await page.unroute('**/checks/file**')

  let answer = () => {}
  const held = new Promise<void>((done) => { answer = done })
  await page.route('**/checks?**', async (route) => { await held; await route.continue() })
  await page.locator('[data-find]').fill('nothing like it')
  await expect(page.locator('ul[aria-busy="true"] [data-check]')).toHaveCount(1)
  answer()
  await expect(page.locator('[data-no-checks]')).toBeVisible()
  await page.unroute('**/checks?**')
})

test('the switch alone: Searches is this page; turned off while it is open, it is gone', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 403/)
  await page.goto(`/o/${org.slug}/agents`)
  await page.locator('[data-open-searches]').click()
  await expect(page.locator('[data-public-code-page][data-ready]')).toBeVisible()
  await expect(page).toHaveURL(pathOf(org))
  await expect(page.locator('[data-searches-page]')).toHaveCount(0)
  await page.locator('[data-back]').click()
  await expect(page).toHaveURL(`/o/${org.slug}/agents`)
  await open(page, org)
  await setFlag(FLAG, '--remove-allow-org', org.slug)
  await flagIs(page, org, FLAG, false)
  await page.locator('[data-open-settings]').click()
  await dialog(page).getByRole('switch', { name: p('settings.on') }).click()
  await save(page).click()
  await expect(dialog(page).locator('[data-refused]')).toBeVisible()
  await page.reload()
  await expect(whole(page)).toHaveCount(0)
  await page.goto(`/o/${org.slug}/agents`)
  await expect(page.locator('[data-open-security], [data-new-thread], main').first()).toBeVisible()
  await expect(page.locator('[data-open-searches]')).toHaveCount(0)
})

test('with the switch off, Searches has no card and nothing asks for it', async ({ page, org }) => {
  for (const key of SEARCHES) await setFlag(key, '--enabled', 'true', '--allow-org', org.slug)
  await setFlag(FLAG, '--remove-allow-org', org.slug)
  await flagIs(page, org, SEARCHES[1], true)
  await flagIs(page, org, FLAG, false)
  await seed(org, PICTURE)
  const asked: string[] = []
  page.on('request', (request) => { if (/\/orgs\/[^/]+\/public-code/.test(request.url())) asked.push(request.url()) })
  await page.goto(pathOf(org))
  await expect(page.locator('[data-searches-page][data-ready]')).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  expect(asked).toEqual([])
})

test('on a phone, with long names and words from outside', async ({ page, org }) => {
  await choose(page, org, { allowed: Array.from({ length: 30 }, (_, i) => `a-project-with-a-rather-long-name-${i}`) })
  const long = `${'very-long-name-'.repeat(12)}end`
  await seed(org, { ...PICTURE, branch: `feature/${long}`.slice(0, 200), hits: [{ ...PICTURE.hits[0], path: `src/${long}/${long}.ts`, project: `<b>${long}</b>\u202Eevil`, licence: `Our own licence ${long}`, lines: [`const ${long.replaceAll('-', '_')} = 1`, ''], also: [{ project: long, licence: 'MIT' }] }] })
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, org)
  await checks(page).locator('summary').click()
  await expect(checks(page).locator('[data-project]')).toContainText('<b>very-long-name')
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `the checks at ${width} px`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await inBothThemes(page)
  await shot(page, 'public-code-phone')
  await page.locator('[data-open-settings]').click()
  await expect(dialog(page)).toBeVisible()
  await expectNoSidewaysScroll(page, 'the rules at 390 px')
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-open-settings]')).toBeFocused()
})
