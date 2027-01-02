/**
 * The company that runs the model has a bad day (#2305, docs/cloud/ai-connections.md, "When the provider does not answer"), in a real workspace container:
 * it is away while a person writes to the coordinator, an account without money stops a thread, a key that was taken back stops another one, and a model is taken
 * out of service. Nothing that was asked gets lost, the page says what it waits for, and the work goes on by itself: once the provider answers, and at once when somebody put the connection right.
 */
import { autoModeVerdict, offeredToolName, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expect, test } from './support/fixtures.ts'
import { toolResults } from './support/live-view.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { addModelConnection, asOwner, createReadyWorkspace, deleteWorkspaces, onlySharedModels, shareModel } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.setTimeout(600_000)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const AWAY = { status: 503, message: 'The service is down for maintenance' }
const UNPAID = { status: 402, message: 'Your credit balance is too low to answer. Please add credit.' }
const MODEL_GONE = { status: 404, message: 'The model `tea-writer-1` does not exist.' }
const KEY_GONE = { status: 401, message: 'This API key was taken back.' }
/** The first wait of a thread after a refused account is a minute at the least: whatever goes on sooner did not wait for it. */
const AT_ONCE = 45_000

test('what is asked while the provider is away, without money or without a key is done once it answers again', async ({ page, org, fakeGithub, scriptedModel }) => {
  /** What the provider says instead of an answer, for the coordinator and for threads. */
  const bad: { coordinator?: FakeTurn['error']; thread?: FakeTurn['error'] } = { coordinator: AWAY }
  const model = await scriptedModel((body) => {
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    const use = (name: RegExp, args: Record<string, unknown>) => ({ toolCalls: [{ name: offeredToolName(body, name)!, arguments: args }] })
    const did = (name: RegExp) => toolResults(body as never, [offeredToolName(body, name) ?? '']).length
    if (who === 'coordinator') {
      if (bad.coordinator) return { error: bad.coordinator }
      const title = JSON.stringify(body).includes('Now the coffee') ? 'Write about coffee' : 'Write about tea'
      const started = did(/start_thread$/)
      return started < (title.endsWith('tea') ? 1 : 2) ? use(/start_thread$/, { title, task: `${title}.` }) : { content: 'It is under way.' }
    }
    if (who !== 'thread') return { content: 'Fine.' }
    if (bad.thread) return { error: bad.thread }
    return did(/report_to_project$/) > 0 ? { content: 'Done.' } : use(/report_to_project$/, { outcome: 'finished', summary: 'It is written.', did: 'Wrote it.' })
  })
  const { route } = await createReadyWorkspace(page, org, { fakeGithub, model })
  await startThreadsWithoutAsking(page, route)
  const write = async (text: string) => {
    await page.getByTestId('project-chat-input').fill(text)
    await page.getByTestId('project-chat-input').press('Enter')
  }
  const waiting = (title: string) => threadCard(page, title).getByTestId('thread-retry')

  // away: the person's message waits, the page says so once, and it is answered without another word of the person
  bad.thread = UNPAID
  await write('Something about tea, please.')
  const line = page.locator('[data-chat-kind="coordinator-failed"]')
  await expect(line).toHaveAttribute('data-ai-trouble', 'away', { timeout: 120_000 })
  await expect(line).toContainText('The coordinator asks again by itself')
  await page.screenshot({ path: test.info().outputPath('coordinator-waits.png') })
  bad.coordinator = undefined
  await expect(cardState(page, 'Write about tea')).toBeVisible({ timeout: 120_000 })
  await expect(line).toHaveCount(1)

  // an account without money: the thread waits for the person who can pay, and says what the provider said
  await expect(waiting('Write about tea')).toHaveAttribute('data-retry-kind', 'provider_limit', { timeout: 120_000 })
  await expect(waiting('Write about tea')).toContainText('The thread goes on by itself once that is repaired.')
  await page.screenshot({ path: test.info().outputPath('thread-waits-for-money.png') })
  bad.thread = undefined
  await addModelConnection(page, model)
  await expect(cardState(page, 'Write about tea')).toHaveAttribute('data-thread-state', 'finished', { timeout: AT_ONCE })
  await expect(waiting('Write about tea')).toHaveCount(0)

  // the organisation's own connection, whose key was taken back: an admin enters a new one, far from this workspace
  await shareModel(org, model)
  await onlySharedModels(page)
  bad.thread = KEY_GONE
  await write('Now the coffee.')
  await expect(waiting('Write about coffee')).toHaveAttribute('data-retry-kind', 'provider_limit', { timeout: 120_000 })
  await page.screenshot({ path: test.info().outputPath('thread-waits-for-key.png') })
  bad.thread = undefined
  await asOwner(org, async (client) => {
    const params = { orgId: org.id }
    const house = (await client.call('ai.connections.list', { params })).items.find(({ slug }) => slug === 'house')!
    await client.call('ai.connections.rotateKey', { params: { ...params, connectionId: house.id }, body: { apiKey: 'fake-key-that-is-new' } })
  })
  await expect(cardState(page, 'Write about coffee')).toHaveAttribute('data-thread-state', 'finished', { timeout: AT_ONCE })

  // a model that the provider took out of service does not come back: the coordinator says so at once, and Retry sends the message again with the next one
  // (both threads were started and both reports are answered: nothing else waits for the coordinator)
  const answers = page.getByText('It is under way.')
  await expect(answers).toHaveCount(4, { timeout: 60_000 })
  bad.coordinator = MODEL_GONE
  await write('And the cake.')
  await expect(line).toHaveCount(2, { timeout: 60_000 })
  await expect(line.last()).toContainText('The provider does not know this model.')
  await expect(line.last()).not.toHaveAttribute('data-ai-trouble')
  await page.screenshot({ path: test.info().outputPath('model-is-gone.png') })
  bad.coordinator = undefined
  await page.getByTestId('coordinator-retry').click()
  await expect(answers).toHaveCount(5, { timeout: 60_000 })
  await page.screenshot({ path: test.info().outputPath('all-done.png') })
})
