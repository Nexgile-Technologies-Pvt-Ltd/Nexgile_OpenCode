/**
 * The first try of somebody who has just taken a ready project (LIB): the input of one of its tests in two presses, and boxes in the place of a
 * list as JSON. A made-up Runtime takes the try, so the test sees what arrives there.
 *
 * - With the keyboard: a test is chosen, its input stands in the fields, and exactly that goes to the Runtime.
 * - What somebody typed before can be put back, and a field that is changed afterwards makes the input their own.
 * - A box that is needed and empty has the focus. 320 px, 200 %, axe in both themes. The switch off: as it was before.
 */
import { filesOfReady, type ReadyId } from '@nexgile/agent-spec/app-store'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { makeProject } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'
import { triesPath, TryRuntime } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'lib', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'lib', false)
  await leaveStudio(page, org)
})

const text = new TextDecoder()
const ready = async (id: ReadyId) => [...(await filesOfReady(id))].map(([path, bytes]) => ({ path, content: text.decode(bytes) }))
const choice = (page: Page) => page.locator('[data-test-input]')
const field = (page: Page, id: string) => page.locator(`[data-input-field="${id}"]`)
const covers = (page: Page) => field(page, 'contract.covers')
const start = (page: Page) => page.locator('[data-start-try]')
const WINDOW = 'A broken window with everything that we need'
const HURT = 'Somebody was hurt, and a person calls within the hour'

test('the input of a test stands in the fields after two presses, and goes to the Runtime as it is', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Claims', await ready('incoming-claims'))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  await page.goto(triesPath(org, project))
  await expect(choice(page)).toBeVisible()
  await expect(choice(page).locator('option').first()).toHaveText('Choose one of 9 tests')
  await expect(page.getByLabel(en('studio.try.examples.label'))).toHaveAccessibleDescription(en('studio.try.examples.about'))
  await expect(page.locator('main')).not.toContainText('as JSON:')
  await expectNoSeriousViolations(page)

  // Nothing filled in: the first box is one of the fields that are missing
  for (const [id, value] of [['claimId', 'mine-1'], ['today', '2026-11-10'], ['report', 'A cup fell.']] as const) await field(page, id).fill(value)
  await start(page).click()
  await expect(covers(page).getByRole('checkbox', { name: 'water' })).toBeFocused()
  await expect(covers(page)).toContainText(en('studio.try.input.missing'))
  await page.keyboard.press('Space')
  await expect(covers(page)).toHaveAttribute('data-choices', '1')
  // the last box taken away: this list has to be there, so it is an empty one
  await page.keyboard.press('Space')
  await expect(covers(page)).toContainText(en('studio.try.input.emptyList'))

  // Only with the keyboard
  await choice(page).focus()
  await page.keyboard.type('A broken')
  await expect(choice(page).locator('option:checked')).toHaveText(WINDOW)
  await expect(field(page, 'claimId')).toHaveValue('s-601')
  for (const [name, isOn] of [['water', true], ['fire', true], ['theft', false], ['glass', true], ['storm', true], ['to-others', false]] as const) {
    await expect(covers(page).getByRole('checkbox', { name, exact: true })).toBeChecked({ checked: isOn })
  }
  await expect(field(page, 'contract.paid')).toHaveValue('true')
  await page.screenshot({ path: test.info().outputPath('example.png'), fullPage: true })

  // Another one, and what somebody typed themselves is not lost by either
  await choice(page).selectOption({ label: HURT })
  await expect(field(page, 'claimId')).not.toHaveValue('s-601')
  await page.locator('[data-put-back]').click()
  await expect(choice(page)).toBeFocused()
  await expect(field(page, 'claimId')).toHaveValue('mine-1')
  await expect(field(page, 'report')).toHaveValue('A cup fell.')
  await expect(page.locator('[data-put-back]')).toHaveCount(0)

  // A test with something else in one field is an input of their own, and it survives a reload
  await choice(page).selectOption({ label: WINDOW })
  await field(page, 'claimId').fill('s-602')
  await expect(choice(page)).toHaveValue('')
  await page.reload()
  await expect(field(page, 'claimId')).toHaveValue('s-602')
  await expect(covers(page)).toHaveAttribute('data-choices', '4')

  await choice(page).selectOption({ label: WINDOW })
  await start(page).click()
  const [order] = await runtime.take()
  const [test_] = Object.values((await import('@nexgile/agent-spec/files')).readPackage(await filesOfReady('incoming-claims')).package.model.tests).filter(({ title }) => title === WINDOW)
  expect(order!.input).toEqual(test_!.input as never)
})

test('on a small phone and at 200 %, for an agent alone, and with the switch off', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Claims', await ready('incoming-claims'))
  await TryRuntime.connect(page.request, org, 'Berlin')
  for (const [width, height] of [[320, 640], [720, 450]] as const) {
    await page.setViewportSize({ width, height })
    await page.goto(triesPath(org, project))
    await choice(page).selectOption({ label: WINDOW })
    await expect(covers(page)).toHaveAttribute('data-choices', '4')
    await choice(page).scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `at ${width}`)
    await page.screenshot({ path: test.info().outputPath(`small-${width}.png`) })
  }
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  // an agent has tests of its own, and none of the workflow
  await page.locator('[data-try-what]').selectOption('agent:claim-reader')
  await expect(choice(page).getByRole('option', { name: WINDOW })).toHaveCount(0)
  await expect(field(page, 'claimId')).toHaveCount(0)
  // what was chosen for the workflow is still there
  await page.locator('[data-try-what]').selectOption('workflow:claim')
  await expect(field(page, 'claimId')).toHaveValue('s-601')

  await setGaps(page.request, org, 'lib', false)
  await page.reload()
  await expect(start(page)).toBeVisible()
  await expect(choice(page)).toHaveCount(0)
  await expect(covers(page)).toHaveValue('["water","fire","glass","storm"]')
})
