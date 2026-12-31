/**
 * "Class of a case or a file" (GRD-3, docs/agents/classes-of-information.md) in the content rules of an organisation, on the local stack:
 *
 * - From no rule to a version that says who reads PROTECTED: models, labels, systems, roles, the class of a case that names none, and a rule that goes.
 * - What cannot be a rule is said where it stands, a press twice is one change, two people add and change at the same moment, a server that is away.
 * - Who may only read, the same card beside the laws, the keyboard alone, a reload in the middle, a phone, 200 % and both themes.
 */
import type { Browser, Page } from '@playwright/test'
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { approveRules, askForRules, rulesNow, rulesPath, RulesRuntime, writeRules } from './support/content-rules.ts'
import { serverAway } from './support/lost-answers.ts'
import { ADMIN, as as withRequest, EDITOR, makeKey } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, pressTab, setGaps, type StudioOrg } from './support/studio.ts'

const VIEWER = 'viewer@acme.test'
const PROTECTED = { from: 'protected', models: { connections: ['own-au'] }, roles: ['case-officer'] } as const

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'saf', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'saf', false)
  await leaveStudio(page, org)
})

const words = (key: string, values: Record<string, string | number> = {}) => en(`studio.contentRules.classes.${key}`, values)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const ready = (page: Page) => expect(page.locator('[data-content-rules][data-ready]:not([data-saving])')).toBeVisible()
const open = async (page: Page, org: StudioOrg, query = '') => {
  await page.goto(rulesPath(org, query))
  await ready(page)
}
const card = (page: Page) => page.locator('[data-rules-card="classes"]')
const entry = (page: Page, from: string) => card(page).locator(`[data-rules-entry="${from}"]`)
const dialog = (page: Page) => page.getByRole('dialog')
const choice = (page: Page, name: string) => page.locator(`[data-rules-choice="${name}"]`)
const list = (page: Page, name: string) => dialog(page).locator(`[data-rules-lines="class-${name}"]`)
const press = (page: Page) => dialog(page).locator('[data-rules-save]').click()
const saved = async (page: Page) => {
  await press(page)
  await expect(dialog(page)).toHaveCount(0)
  await ready(page)
}
const rulesIn = async (page: Page, org: StudioOrg) => ((await rulesNow(page.request, org)).draft!.rules as OrganizationRules).content?.classes
const classRules = (classes: object) => ({ content: { classes: { scheme: 'pspf', ...classes } } }) as unknown as OrganizationRules
const start = (page: Page, org: StudioOrg, classes: object) => writeRules(page.request, org, classRules(classes))
async function as<T>(browser: Browser, email: string, path: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  try {
    const page = await context.newPage()
    await signInAs(page, email, path)
    return await use(page)
  } finally {
    await context.close()
  }
}

test('from no rule to a version that says who reads PROTECTED, and a Runtime takes it', async ({ page, org, addMember }) => {
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await writeRules(page.request, org, { content: { readable: ['Example Corp'] } })
  await open(page, org)
  await expect(card(page)).toContainText(words('none'))
  // the lowest one first, and each of them is a word
  await expect(card(page).locator('[data-class-mark]')).toHaveText(['UNOFFICIAL', 'OFFICIAL', 'OFFICIAL: Sensitive', 'PROTECTED', 'SECRET', 'TOP SECRET'])
  await expect(choice(page, 'class-unmarked')).toHaveCount(0)

  await card(page).locator('[data-rules-add="class"]').click()
  await expect(choice(page, 'class-from')).toHaveValue('protected')
  await list(page, 'connections').fill('own-au')
  await list(page, 'roles').fill('case-officer')
  await shot(page, 'dialog')
  await saved(page)
  await expect(entry(page, 'protected')).toContainText('PROTECTED and higher: only the model “own-au”, only the role case-officer.')
  expect(await rulesIn(page, org)).toEqual({ scheme: 'pspf', rules: [PROTECTED] } as never)

  // a second one for a lower class, with everything that a rule can say. It stands before the higher one
  await card(page).locator('[data-rules-add="class"]').click()
  await expect(choice(page, 'class-from').locator('option')).toHaveText(['UNOFFICIAL', 'OFFICIAL', 'OFFICIAL: Sensitive', 'SECRET', 'TOP SECRET'])
  await choice(page, 'class-from').selectOption('official-sensitive')
  await list(page, 'labels').fill('australia\nassessed')
  await choice(page, 'class-goes').selectOption('some')
  await list(page, 'systems').fill('mail\napi.example.com')
  await saved(page)
  await expect(card(page).locator('[data-rules-entry]')).toHaveCount(2)
  await expect(card(page).locator('[data-rules-entry]').first()).toHaveAttribute('data-rules-entry', 'official-sensitive')
  await choice(page, 'class-unmarked').selectOption('official')
  await expect.poll(() => rulesIn(page, org)).toEqual({ scheme: 'pspf', unmarked: 'official', rules: [{ from: 'official-sensitive', models: { labels: ['australia', 'assessed'] }, systems: ['mail', 'api.example.com'] }, PROTECTED] } as never)

  // a change keeps what the dialog does not touch, and what goes, goes
  await entry(page, 'protected').locator('[data-rules-change]').click()
  await expect(list(page, 'connections')).toHaveValue('own-au')
  await choice(page, 'class-goes').selectOption('none')
  await saved(page)
  await expect(entry(page, 'protected')).toContainText('no other system')
  await entry(page, 'official-sensitive').locator('[data-rules-remove]').click()
  await expect(card(page).locator('[data-rules-entry]')).toHaveCount(1)
  await ready(page)
  await shot(page, 'card')

  // it holds in a Runtime as soon as somebody else has approved it
  await askForRules(page.request, org)
  await withRequest(ADMIN, (admin) => approveRules(admin, org)).catch((error: unknown) => { throw new Error(`the Admin cannot approve: ${String(error)}`) })
  const runtime = await RulesRuntime.connect(page.request, org, 'Canberra')
  expect(await runtime.takesIt()).toBe(1)
  await open(page, org, '?version=1')
  await expect(entry(page, 'protected')).toContainText('PROTECTED and higher: only the model “own-au”, no other system, only the role case-officer.')
  await expect(card(page).locator('[data-rules-change], [data-rules-remove], [data-rules-add]')).toHaveCount(0)
  await expect(card(page)).toContainText('OFFICIAL')
})

test('what cannot be a rule is said where it stands, and a press twice is one change', async ({ page, org }) => {
  await start(page, org, { rules: [PROTECTED] })
  await open(page, org)
  await card(page).locator('[data-rules-add="class"]').click()
  await press(page)
  await expect(dialog(page).getByRole('alert')).toHaveText(words('saysNothing'))
  for (const [name, wrong] of [['connections', 'Own AU'], ['labels', '<b>au'], ['roles', 'Fallbearbeiter:in'], ['connections', 'a'.repeat(64)]] as const) {
    await list(page, name).fill(wrong)
    await press(page)
    await expect(dialog(page)).toContainText(words('nameWrong', { name: wrong }))
    await list(page, name).fill('')
  }
  await choice(page, 'class-goes').selectOption('some')
  await press(page)
  await expect(dialog(page)).toContainText(words('systemsMissing'))
  await list(page, 'systems').fill('https://api.example.com/v1')
  await press(page)
  await expect(dialog(page)).toContainText(words('systemWrong', { name: 'https://api.example.com/v1' }))
  // an empty line and the same name twice are no mistake
  await list(page, 'systems').fill('\n mail \n\nmail\n')
  const before = Number(await page.locator('[data-rules-draft]').getAttribute('data-revision'))
  await dialog(page).locator('[data-rules-save]').dblclick()
  await expect(dialog(page)).toHaveCount(0)
  await ready(page)
  expect((await rulesNow(page.request, org)).draft!.version.revision).toBe(before + 1)
  // UNOFFICIAL, the first one that is free, was offered, because PROTECTED has its rule
  expect(await rulesIn(page, org)).toEqual({ scheme: 'pspf', rules: [{ from: 'unofficial', systems: ['mail'] }, PROTECTED] } as never)
})

test('two people at one rule, a server that is away, and what was typed is still there', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of (409|502)|net::ERR_FAILED/)
  await addMember(org, ADMIN, 'admin')
  await start(page, org, { rules: [PROTECTED] })
  await open(page, org)

  // Adam adds a rule for another class while she changes this one: both are there
  await entry(page, 'protected').locator('[data-rules-change]').click()
  await list(page, 'roles').fill('case-officer\nteam-lead')
  await withRequest(ADMIN, (admin) => writeRules(admin, org, classRules({ rules: [{ from: 'official', systems: [] }, PROTECTED] })))
  await expect(entry(page, 'official')).toBeVisible({ timeout: 20_000 })
  await expect(list(page, 'roles')).toHaveValue('case-officer\nteam-lead')
  await saved(page)
  expect(await rulesIn(page, org)).toEqual({ scheme: 'pspf', rules: [{ from: 'official', systems: [] }, { ...PROTECTED, roles: ['case-officer', 'team-lead'] }] } as never)

  // he takes the rule away that she has open: hers is there again as she wrote it, because she has just said so
  await entry(page, 'protected').locator('[data-rules-change]').click()
  await list(page, 'connections').fill('own-au\nown-nz')
  await withRequest(ADMIN, (admin) => writeRules(admin, org, classRules({ rules: [{ from: 'official', systems: [] }] })))
  await expect(entry(page, 'protected')).toHaveCount(0, { timeout: 20_000 })
  await expect(dialog(page)).toBeVisible()
  await expect(list(page, 'connections')).toHaveValue('own-au\nown-nz')
  const away = await serverAway(page, /content-rules/)
  await press(page)
  await expect(dialog(page).getByRole('alert')).toBeVisible()
  await expect(list(page, 'connections')).toHaveValue('own-au\nown-nz')
  await away.back()
  await saved(page)
  expect(await rulesIn(page, org)).toEqual({ scheme: 'pspf', rules: [{ from: 'official', systems: [] }, { from: 'protected', models: { connections: ['own-au', 'own-nz'] }, roles: ['case-officer', 'team-lead'] }] } as never)
})

test('who may only read, the card beside the laws, the keyboard alone, a phone and both themes', async ({ page, org, addMember, browser }) => {
  await addMember(org, VIEWER, 'viewer')
  await addMember(org, EDITOR, 'editor')
  await start(page, org, { unmarked: 'official', rules: [{ from: 'official-sensitive', models: { labels: ['australia'] } }, { ...PROTECTED, systems: [] }] })
  for (const email of [VIEWER, EDITOR]) {
    await as(browser, email, rulesPath(org), async (theirs) => {
      await ready(theirs)
      await expect(card(theirs).locator('[data-rules-change], [data-rules-remove], [data-rules-add], select')).toHaveCount(0)
    })
  }
  // from the card beside the laws to the one where they are changed
  await open(page, org, '?view=sets')
  await expect(card(page)).toContainText('PROTECTED and higher')
  await expect(card(page).locator('[data-rules-change], [data-rules-add]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await card(page).locator('[data-rules-to="classes"]').click()
  await ready(page)

  // with the keyboard: to the button, through the dialog, and back at the button
  const add = card(page).locator('[data-rules-add="class"]')
  await entry(page, 'protected').locator('[data-rules-remove]').focus()
  for (let i = 0; i < 4 && !(await add.evaluate((button) => button === document.activeElement)); i++) await pressTab(page)
  await expect(add).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await choice(page, 'class-from').focus()
  await page.keyboard.press('s')
  await expect(choice(page, 'class-from')).toHaveValue('secret')
  await pressTab(page)
  await expect(list(page, 'connections')).toBeFocused()
  await page.keyboard.type('own-au')
  // a reload in the middle loses nothing that was typed, and Escape throws it away
  await page.reload()
  await ready(page)
  await add.click()
  await expect(list(page, 'connections')).toHaveValue('own-au')
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(add).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(list(page, 'connections')).toHaveValue('')

  for (const width of [1280, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `dialog, ${width} px`)
  }
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await shot(page, 'phone-dialog')
  await page.keyboard.press('Escape')
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `card, ${width} px`)
    for (const button of await card(page).locator('button, select, a').all()) {
      const box = (await button.boundingBox())!
      expect([await button.innerText(), box.height >= 43.5, box.width >= 43.5]).toEqual([expect.any(String), true, true])
    }
  }
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await card(page).scrollIntoViewIfNeeded()
  await shot(page, 'phone-card')
})
