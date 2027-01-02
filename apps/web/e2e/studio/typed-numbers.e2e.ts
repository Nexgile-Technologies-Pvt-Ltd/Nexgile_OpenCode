/**
 * Numbers typed the way people write them, outside of Specs (#2524): in the forms of Studio and of the company map, on the local stack.
 *
 * In each of them: `1,500` can be read in two ways, which is said below the field, in sight, and nothing is sent; `2,50` is 2.5, or is refused where only whole
 * numbers count; the arrow keys count. With the keyboard only, in the dark on a phone and in the light on a screen, without a mistake that axe finds.
 * What each of them makes of a text is in the unit tests beside the forms, and the field itself is in packages/ui/src/lib/__tests__/typed-number.browser.test.ts.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { entriesPath, openForm, ORDER, sendDrafts } from '../support/company-map.ts'
import { setCompanyMap } from '../support/company-map-ask.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { isShown as judgesAreThere, judgesPath } from './support/judges.ts'
import { makeProject } from './support/projects.ts'
import { openFilter, openRegistry } from './support/registry.ts'
import { numbered, save } from './support/releases.ts'
import { helpDesk, isShown as roundsAreThere, simulatePath } from './support/rounds.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org, { every: true })
})
test.afterEach(async ({ page, org }) => {
  await leaveStudio(page, org)
})

test.use({ actionTimeout: 15_000 })

const LOGO = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
/** The words that a screen reader has for the field, beside its name. */
const wordsOf = (field: Locator) => field.evaluate((input) => (input.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim())
const write = async (page: Page, field: Locator, text: string) => {
  await field.focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await page.keyboard.type(text)
}
const SIZES = [{ width: 1440, height: 900, colorScheme: 'light' }, { width: 390, height: 844, colorScheme: 'dark' }] as const

/** The same of every field: what can be read in two ways, what is no number, and a number with a part. `counts`: the arrow keys make it one more. */
async function typed(page: Page, name: string, field: Locator, { isWhole = false, counts = true }: { isWhole?: boolean; counts?: boolean } = {}): Promise<void> {
  for (const { width, height, colorScheme } of SIZES) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ colorScheme })
    await write(page, field, '1,500')
    await expect(field, `${name}: 1,500`).toHaveAttribute('aria-invalid', 'true')
    await expect.poll(() => wordsOf(field), name).toContain('1,500')
    await expect(field, 'the letters stay as they were typed').toHaveValue('1,500')
    const words = page.getByText('“1,500” can be read in two ways', { exact: false }).filter({ visible: true }).first()
    await expect(words, name).toBeInViewport({ ratio: 0.9 })
    expect(await page.locator('main').innerText(), 'no words of the format').not.toMatch(/expected (?:number|int)/)
    await expectNoSidewaysScroll(page, `${name} at ${width}`)
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath(`${name}-${width}.png`) })
    // what stands below the field comes and goes without the keyboard losing its place
    await write(page, field, '2,50')
    await expect(field).toBeFocused()
    if (isWhole) await expect.poll(() => wordsOf(field), name).toContain('2,50')
    else await expect(field, `${name}: 2,50`).not.toHaveAttribute('aria-invalid', 'true')
    if (isWhole) await page.screenshot({ path: test.info().outputPath(`${name}-whole-${width}.png`) })
    await write(page, field, '20')
    if (counts) {
      await page.keyboard.press('ArrowUp')
      await expect(field, `${name}: the arrow`).toHaveValue('21')
      await expect(field).not.toHaveAttribute('aria-invalid', 'true')
    }
  }
}

test('a limit of a unit, and what the agents of a register cost', async ({ page, org }) => {
  const { unit } = await platformClient(page.request).call('studio.units.create', { params: { orgId: org.id }, body: { name: 'Europe', parentId: null } })
  await page.goto(`/o/${org.slug}/studio/units/${unit.id}`)
  await page.locator('[data-limit-new]').click()
  await page.locator('[data-limit-what]').selectOption('money')
  const amount = page.locator('[data-limit-amount]')
  // an amount has two places after its sign at most, so `1,500` is clear here, and the page says how it has read it
  for (const [text, read] of [['2,50', '2.50 USD'], ['2.5', '2.50 USD'], ['1,500', '1,500 USD']] as const) {
    await write(page, amount, text)
    await expect(page.locator('[data-limit-read]'), text).toContainText(read)
  }
  await write(page, amount, '1.500')
  for (const { width, height, colorScheme } of SIZES) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ colorScheme })
    await amount.press('Enter')
    await expect(amount).toBeFocused()
    await expect.poll(() => wordsOf(amount)).toBe(en('studio.unit.rule.budget.wrong'))
    await expect(page.getByText(en('studio.unit.rule.budget.wrong')).first()).toBeInViewport({ ratio: 0.9 })
    await expectNoSidewaysScroll(page, `a limit at ${width}`)
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath(`unit-limit-${width}.png`) })
  }
  await expect(page.locator('dialog[data-settings-dialog="studio-unit-rule-limit"]')).toBeVisible()

  await makeProject(page.request, org, 'Help desk', helpDesk())
  await page.setViewportSize({ width: 1440, height: 900 })
  await openRegistry(page, org)
  const cost = await openFilter(page, 'cost')
  await write(page, cost.locator('[data-between="from"]'), '1,500')
  await page.keyboard.press('Enter')
  await expect(cost.getByRole('alert')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('register.png') })
})

test('a judge of our own in percent, and how bad its findings are', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Help desk', helpDesk())
  await page.goto(judgesPath(org, project, { judge: 'new' }))
  await judgesAreThere(page)
  await page.locator('[data-judge-scale]').selectOption('percent')
  await typed(page, 'judge', page.locator('[data-judge-good-from]'), { isWhole: true })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.locator('[data-judges-part="new"] input').first().fill('Polite')
  await write(page, page.locator('[data-judge-good-from]'), '1,500')
  await page.locator('[data-make-judge]').click()
  await expect(page.locator('[data-judge-good-from]')).toHaveAttribute('aria-invalid', 'true')
  expect(await page.locator('main').innerText()).not.toMatch(/expected (?:number|int)/)
  await page.screenshot({ path: test.info().outputPath('judge-all.png'), fullPage: true })
})

test('the next round, and two versions beside each other', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Help desk', helpDesk())
  await page.goto(simulatePath(org, project))
  await roundsAreThere(page)
  await page.screenshot({ path: test.info().outputPath('next.png'), fullPage: true })

  await save(page.request, org, project, (files) => numbered(files, '2.0.0'))
  await page.goto(`/o/${org.slug}/studio/projects/${project.id}/versions`)
  const from = page.locator('[data-choose-versions] input').first()
  await from.scrollIntoViewIfNeeded()
  await typed(page, 'versions', from, { isWhole: true, counts: false })
  // what is said below the first field moves neither the second one nor the button
  await page.setViewportSize({ width: 1440, height: 900 })
  const places = () => page.locator('[data-choose-versions]').locator('input, button').evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ left, top }) => ({ left: Math.round(left), top: Math.round(top) })))
  await write(page, from, '1')
  const before = await places()
  expect(new Set(before.map(({ top }) => top)).size, 'in one line').toBe(1)
  await write(page, from, '1,500')
  await expect(from).toHaveAttribute('aria-invalid', 'true')
  expect(await places()).toEqual(before)
  await write(page, from, '1,500')
  await page.keyboard.press('Enter')
  await expect(from).toBeFocused()
  expect(new URL(page.url()).searchParams.get('from')).toBeNull()
})

test('the width of the picture of a mail design', async ({ page, org }) => {
  await page.goto(`/o/${org.slug}/settings/mail-designs`)
  await page.locator('[data-design-new]').click()
  await page.getByLabel(en('studio.mailDesigns.name'), { exact: true }).fill('For suppliers')
  await page.locator('[data-design-make]').click()
  await page.locator('[data-design-picture="logo"] input[type="file"]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(LOGO, 'base64') })
  await typed(page, 'mail-design', page.getByLabel(en('studio.mailDesigns.picture.width'), { exact: true }), { isWhole: true })
})

test('a thing of the company map: how much may be missing, and how long its key is', async ({ page, org }) => {
  test.slow()
  await setCompanyMap(page, org, true)
  await sendDrafts(page, org, [
    { kind: 'object', content: { ...ORDER } },
    { kind: 'thing', content: { id: 'purchase', title: 'Purchase', description: 'What somebody bought.', in: { shop: { object: 'shop-order', key: 'id' }, books: { object: 'shop-order', key: 'id' } }, leading: 'shop' } },
  ])
  await page.goto(entriesPath(org, 'entry=thing/purchase'))
  await openForm(page, 'change').click()
  await page.locator('[data-missing-fields] summary').first().click()
  await typed(page, 'missing', page.locator('[data-missing]').first(), { isWhole: true })
  await page.locator('[data-key-rule] summary').first().click()
  await page.locator('[data-key-step="zeros"]').first().selectOption('to')
  await typed(page, 'key-rule', page.locator('[data-key-step="length"]').first(), { isWhole: true })
})
