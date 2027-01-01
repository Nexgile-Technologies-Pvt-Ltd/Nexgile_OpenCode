/**
 * A proposed fix after failed tests (#1767) on the local stack. The model is played by the test, and what it does goes through the real tools: so
 * the tests with an answer need `NEXGILE_DEV_RUNNERS=provider`. With a real model: `infra/studio-scenarios/scenarios/fix.ts`.
 *
 * - From the page Releases to a draft: the box has the question, the assistant reads the report, and a test changes only with a reason that the
 *   person reads before they take it.
 * - What a person has begun to write to the assistant stays.
 * - A viewer is not offered it.
 * - The keyboard, axe in both themes, 320 px.
 */
import type { Page } from '@playwright/test'
import { toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { assistant, propose } from './support/assistant.ts'
import { shareModel } from './support/model.ts'
import { example, makeProject } from './support/projects.ts'
import { addReport, changed, filesOf, releasesPath } from './support/releases.ts'
import { leaveStudio, expectNoSidewaysScroll, openStudio } from './support/studio.ts'

test.beforeEach(async ({ page, org, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const SMALL = 'tests/small-refund.yaml'
const RULE = 'ontology/rules/refund-allowed.yaml'
const ASKED = 'One test of version 1 did not pass. Find out why, and propose a change that puts it right.'
const fix = (page: Page) => page.getByRole('button', { name: 'Propose a fix' })
const box = (page: Page) => page.locator('[data-assistant-text]')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('from failed tests to a draft: the assistant reads why, and a test changes only with a reason that the person reads', async ({ page, org, scriptedModel }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(300_000)
  const files = example('refund')
  const rule = changed(files, RULE, 'at_most: "5000.00"', 'at_most: "4000.00"').find(({ path }) => path === RULE)!
  const other = changed(files, SMALL, 'amount: "120.00"', 'amount: "130.00"').find(({ path }) => path === SMALL)!
  const model = await scriptedModel(assistant({
    'did not pass': [
      { call: { name: 'read_test_report', arguments: {} } },
      propose('The limit is 4,000 euros.', [rule, other]),
      propose('The limit is 4,000 euros.', [other], { tests_because: 'The invoice of this test is about 130 euros in the policy.' }),
      { content: 'The limit was wrong. Run the tests again.' },
    ],
  }))
  await shareModel(page.request, org, model)
  const project = await makeProject(page.request, org, 'Refund a customer', files)
  await addReport(page.request, org, project, { failed: ['small-refund'] })

  await page.goto(releasesPath(org, project))
  await expect(page.locator('[data-not-passed-one="small-refund"]')).toContainText('ended as "refused"')
  await expectAccessible(page)
  await shot(page, 'report')
  await fix(page).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/assistant$/)
  // Nothing is sent before the person does
  await expect(box(page)).toHaveValue(ASKED)
  expect(model.requests).toHaveLength(0)
  await page.locator('[data-assistant-send]').click()

  await expect(page.locator('[data-assistant-message="assistant"]').last()).toContainText('Run the tests again.', { timeout: 180_000 })
  const said = toolResultTexts(model.requests.at(-1)!.body)
  expect(said[0]).toContain(`${SMALL}: "A small refund is booked without a person"`)
  // The first proposal without a reason left the test as it was
  expect(said[1]).toContain('put right what it tests')

  const notice = page.locator('[data-draft-tests="1"]')
  await expect(notice).toContainText('asks for something else')
  await expect(page.locator('[data-draft-tests-why]')).toContainText('The invoice of this test is about 130 euros in the policy.')
  await expectAccessible(page)
  await shot(page, 'draft')
  await page.setViewportSize({ width: 320, height: 640 })
  await expectNoSidewaysScroll(page, 'the draft')
  await shot(page, 'draft-phone')
  await page.setViewportSize({ width: 1280, height: 800 })
  await notice.getByRole('link').click()
  await expect(page).toHaveURL(/show=files/)
  await expect(page.locator('[data-assistant-draft]')).toContainText('130.00')
  // Only the rule is taken, and the test stays
  await page.locator('[data-draft-choice] summary').click()
  await page.locator(`[data-draft-file="${SMALL}"]`).uncheck()
  await page.locator('[data-draft-take="1"]').click()
  await expect(page.locator('[data-assistant-saved="2"]')).toBeVisible()
  const now = new Map((await filesOf(page.request, org, project)).files.map(({ path, content }) => [path, content]))
  expect(now.get(RULE)).toContain('4000.00')
  expect(now.get(SMALL)).toBe(files.find(({ path }) => path === SMALL)!.content)
})

test('what a person has begun to write stays, and the same question is not there twice', async ({ page, org, scriptedModel }) => {
  await shareModel(page.request, org, await scriptedModel(assistant({})))
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await addReport(page.request, org, project, { failed: ['small-refund'] })
  await page.goto(`/o/${org.slug}/studio/projects/${project.id}/assistant`)
  await box(page).fill('Write shorter letters.')
  for (let time = 0; time < 2; time++) {
    await page.goto(releasesPath(org, project))
    await fix(page).click()
    await expect(box(page)).toHaveValue(`Write shorter letters.\n${ASKED}`)
  }
})

test('a viewer reads why the tests failed, and is not offered a fix', async ({ page, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await addReport(page.request, org, project, { failed: ['small-refund'] })
  await signInAs(page, 'viewer@acme.test', '/unsubscribe')
  await page.goto(releasesPath(org, project))
  await expect(page.locator('[data-not-passed-one="small-refund"]')).toBeVisible()
  await expect(fix(page)).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 640 })
  await expectNoSidewaysScroll(page, 'the report')
})
