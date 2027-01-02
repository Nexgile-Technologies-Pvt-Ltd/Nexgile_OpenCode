/**
 * The pictures of a thread's own browser, in a real workspace container (#2305, docs/cloud-features.md). A thread looks at the page that it changed with
 * `screenshot --name`, and names that file in its report. The file lies among what the browsers of all chats keep, which no agent opens in the cloud: the app takes
 * it into the Library, and the report shows it to whoever looks. A report that names what another chat's browser kept is refused.
 */
import { autoModeVerdict, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import type { ElectronAPI } from '../../../packages/app-ui/src/shared/types.ts'
import { expect, test } from './support/fixtures.ts'
import { inRunner } from './support/goals.ts'
import { GUIDE_REFUSAL, toolResults } from './support/live-view.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, startThreadsWithoutAsking } from './support/scripted.ts'
import { createAndOpen, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.setTimeout(300_000)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const TITLE = 'Show the tea'
/** What the browser of another chat kept. */
const THEIRS = '/data/config/browser/artifacts/260101-other-chat/screenshots/theirs.png'

test('a picture that a thread takes of its page stands in its report and in the Library, and one of another chat is refused', async ({ page, org, fakeGithub, scriptedModel }) => {
  const said: string[] = []
  const answers: string[] = []
  const model = await scriptedModel((body) => {
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    const use = (name: RegExp, args: Record<string, unknown>) => ({ toolCalls: [{ name: offeredToolName(body, name)!, arguments: args }] })
    const did = (name: RegExp) => toolResults(body as never, [offeredToolName(body, name) ?? ''])
    if (who === 'coordinator') return did(/start_thread$/).length > 0 ? { content: 'It is under way.' } : use(/start_thread$/, { title: TITLE, task: 'Put tea on the page and show it.' })
    if (who !== 'thread') return { content: 'Fine.' }
    if (did(/^bash$/i).length === 0) return use(/^bash$/i, { command: 'echo "<title>Tea</title><h1>Green tea</h1>" > index.html' })
    if (did(/(^|_)dev_server$/).length === 0) return use(/(^|_)dev_server$/, { action: 'start', command: 'python3 -m http.server 8123' })
    const browser = did(/(^|_)browser_tool$/)
    const guide = browser.at(-1)?.startsWith(GUIDE_REFUSAL) ? /Read (\S+) first/.exec(browser.at(-1)!)?.[1] : undefined
    if (guide && did(/^read$/i).length === 0) return use(/^read$/i, { path: guide })
    const seen = browser.filter(one => !one.startsWith(GUIDE_REFUSAL))
    if (seen.length === 0) return use(/(^|_)browser_tool$/, { command: 'navigate http://localhost:8123/' })
    if (seen.length === 1) return use(/(^|_)browser_tool$/, { command: 'screenshot --name tea-shop' })
    const reports = did(/report_to_project$/)
    answers.splice(0, answers.length, ...reports)
    if (reports.length > 1) return { content: 'Done.' }
    said.splice(0, said.length, ...browser)
    const picture = /\/\S+tea-shop\.\w+/.exec(seen.at(-1)!)?.[0] ?? 'no picture'
    return use(/report_to_project$/, { outcome: 'finished', summary: 'Tea is on the page.', did: 'Changed index.html.', screenshots: reports.length === 0 ? [picture, THEIRS] : [picture] })
  })
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const { workspace, route } = await createAndOpen(page, org, { model }, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
  await startThreadsWithoutAsking(page, route)
  inRunner(workspace.id, `mkdir -p ${THEIRS.slice(0, THEIRS.lastIndexOf('/'))} && echo secret > ${THEIRS}`)

  await page.getByTestId('project-chat-input').fill('Put tea on the page.')
  await page.getByTestId('project-chat-input').press('Enter')
  await expect(cardState(page, TITLE), said.join('\n')).toHaveAttribute('data-thread-state', 'finished', { timeout: 180_000 })
  expect(answers[0]).toBe('This path is not available to the agent in the cloud.')
  const shots = page.locator('[data-chat-kind="thread-report"]').getByTestId('thread-report-screenshot')
  await expect(shots).toHaveCount(1, { timeout: 30_000 })
  await expect(shots).toHaveAttribute('data-path', /\/assets\/[^/]*tea-shop\.\w+$/)
  await expect.poll(() => shots.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(50)
  await page.screenshot({ path: test.info().outputPath('report.png') })

  const library = await page.evaluate(async (slug) => {
    const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI
    return (await api.listProjectLibrary((await api.getWorkspaces())[0]!.id, slug)).map(one => one.name)
  }, route.split('/').at(-1)!)
  expect(library).toEqual([expect.stringMatching(/tea-shop\.\w+$/)])
})
