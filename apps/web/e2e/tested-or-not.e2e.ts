/**
 * "Finished", and what the app saw of the tests (#2305, docs/cloud/working-in-a-workspace.md), in a real workspace container. Three threads change the same code:
 * one never runs its tests and says so to nobody, one reports although a test fails, and one runs them when it hears that nobody saw them. Under the first two
 * reports stands what the app saw, and nothing under the third.
 */
import { autoModeVerdict, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { expect, test } from './support/fixtures.ts'
import { toolResults } from './support/live-view.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, startThreadsWithoutAsking } from './support/scripted.ts'
import { createAndOpen, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.setTimeout(300_000)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const SILENT = 'Raise the tax'
const RED = 'Round the sum'
const HEARS = 'Name the currency'
const TITLES = [SILENT, RED, HEARS]
const SUMMARY: Readonly<Record<string, string>> = { [SILENT]: 'The tax is 20 percent now.', [RED]: 'Sums are rounded now.', [HEARS]: 'Every price names its currency.' }

const shop = (works: boolean) => `mkdir -p src test && echo '{"name":"shop","type":"module","scripts":{"test":"node --test test/tax.test.js"}}' > package.json && echo 'export const tax = ${works ? 20 : 19}' > src/tax.js && printf '%s\\n' "import { test } from 'node:test'" "import assert from 'node:assert/strict'" "import { tax } from '../src/tax.js'" "test('the tax', () => assert.equal(tax, 20))" "test('a number', () => assert.equal(typeof tax, 'number'))" > test/tax.test.js`

test('a report says beside the words of the agent whether its tests failed or never ran', async ({ page, org, fakeGithub, scriptedModel }) => {
  const heard = new Map<string, string[]>()
  const model = await scriptedModel((body) => {
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    const call = (name: RegExp, args: Record<string, unknown>) => ({ name: offeredToolName(body, name)!, arguments: args })
    const did = (name: RegExp) => toolResults(body as never, [offeredToolName(body, name) ?? ''])
    if (who === 'coordinator') return did(/start_thread$/).length > 0 ? { content: 'All three are under way.' } : { toolCalls: TITLES.map((title) => call(/start_thread$/, { title, task: `${title} in src/tax.js.` })) }
    const title = TITLES.find((one) => JSON.stringify(body).includes(`${one} in src/tax.js.`))
    if (who !== 'thread' || !title) return { content: 'Fine.' }
    const commands = did(/^bash$/i).length
    const reports = did(/report_to_project$/)
    heard.set(title, reports)
    const report = { toolCalls: [call(/report_to_project$/, { outcome: 'finished', summary: SUMMARY[title], did: 'Changed src/tax.js.' })] }
    if (commands === 0) return { toolCalls: [call(/^bash$/i, { command: shop(title !== RED) })] }
    if (title === RED && commands === 1) return { toolCalls: [call(/^bash$/i, { command: 'npm test' })] }
    if (reports.length === 0) return report
    if (title === HEARS && commands === 1) return { toolCalls: [call(/^bash$/i, { command: 'npm test' })] }
    return reports.length === 1 ? report : { content: 'Done.' }
  })
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const { route } = await createAndOpen(page, org, { model }, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
  await startThreadsWithoutAsking(page, route, { threadsAtOnce: 3 })

  await page.getByTestId('project-chat-input').fill('Please do these three things.')
  await page.getByTestId('project-chat-input').press('Enter')
  for (const title of TITLES) await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 180_000 })

  const check = (title: string) => page.locator('[data-chat-kind="thread-report"]').filter({ hasText: SUMMARY[title]! }).getByTestId('thread-report-app-check')
  await expect(check(SILENT)).toHaveText('Finished, but not testedThere are tests for what was changed, but the app saw no run of them.')
  await expect(check(RED)).toHaveText('Finished, but tests failIn the last run of the tests that the app saw, 1 of 2 failed.')
  await expect(page.locator('[data-chat-kind="thread-report"]').filter({ hasText: SUMMARY[HEARS]! })).toBeVisible()
  await expect(check(HEARS)).toHaveCount(0)

  // Each was asked once, while it could still run them
  for (const title of TITLES) {
    expect(heard.get(title), title).toHaveLength(2)
    expect(heard.get(title)![0]).toContain('Then call report_to_project once more.')
    expect(heard.get(title)![1]).toContain('End your turn now.')
  }
  await check(RED).scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('reports.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  await check(RED).scrollIntoViewIfNeeded()
  await expect(check(RED)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('reports-phone.png') })
})
