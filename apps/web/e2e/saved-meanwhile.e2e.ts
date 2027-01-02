/**
 * What a person saves in the editor while the agent works stays (#2305), in a real workspace with a made-up model: the agent has read the file, the person saves a line in it, and the agent
 * puts its own whole text in its place. It is told to read the file again, and the person, who allows each change here, is not asked about the one that would have taken the line away.
 * Later in the same chat, when the person has changed the file once more, it is the same. The tries one by one are `packages/pi-agent-server/src/tools/seen-files.test.ts`.
 */
import type { Page } from '@playwright/test'
import { lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { inContainer } from './support/door.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const FIRST = 'tea 3\ncoffee 4\n'
const CHANGED = /has changed since you last read or wrote it/
const composer = (page: Page) => page.locator('[contenteditable="true"]').first()
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

test('the agent writes a whole file from what it read before: the line that a person saved meanwhile stays', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.setTimeout(300_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  let at = ''
  /** What is done for each message of the person: the whole text that the agent wants to write, and what it waits for before. */
  const tasks: Record<string, { looks: boolean; blind: string; then: string; waits?: Promise<unknown> }> = {}
  const answers: string[] = []
  const model = await scriptedModel((body): FakeTurn => {
    if (askedBy(body) === 'reviewer' || !hasTools(body)) return { text: 'Prices' }
    const task = Object.entries(tasks).find(([words]) => lastUserText(body).includes(words))?.[1]
    if (!task) return { text: 'Hello.' }
    const messages = (body as { messages: Array<{ role: string }> }).messages
    const had = messages.slice(messages.findLastIndex(({ role }) => role === 'user')).filter(({ role }) => role === 'tool').length
    if (had > 0) answers.push(toolResultTexts(body).at(-1)!)
    const read = { name: offeredToolName(body, /(^|_)read$/i)!, arguments: { path: at } }
    const write = (content: string) => ({ name: offeredToolName(body, /(^|_)write$/i)!, arguments: { path: at, content } })
    const turns: FakeTurn[] = [
      ...(task.looks ? [{ toolCalls: [read] }] : []),
      { toolCalls: [write(task.blind)], ...(task.waits && { holdUntil: task.waits }) },
      { toolCalls: [read] },
      { toolCalls: [write(task.then)] },
    ]
    return turns[had] ?? { text: `Done: ${task.then.split('\n').length - 1} lines.` }
  })
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model }, { files: { 'menu/prices.txt': FIRST } })
  at = inContainer(workspace.id, 'find /data/workspace -path "*/menu/prices.txt" -not -path "*/.*" | head -n 1').trim()
  expect(at).toMatch(/^\/data\/.*\/menu\/prices\.txt$/)
  const now = () => inContainer(workspace.id, `cat '${at}'`)

  // The person has the file open beside the chat
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(composer(page)).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: en('workbench.toggle') }).click()
  const editor = page.getByRole('complementary', { name: en('workbench.title'), exact: true })
  await page.keyboard.press('Control+p')
  const quickOpen = page.getByRole('dialog', { name: en('shortcuts.action.quickOpen') })
  await quickOpen.getByRole('combobox').fill('prices.txt')
  await quickOpen.getByRole('option', { name: /prices\.txt/ }).first().click()
  const line = (words: string) => editor.locator('.view-line', { hasText: words })
  await expect(line('coffee')).toBeVisible({ timeout: 30_000 })
  /** Adds a line under the last one and saves it. */
  const saves = async (words: string) => {
    await line('tea').click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type(`${words}\n`)
    await page.keyboard.press('Control+s')
    await expect.poll(now).toContain(`${words}\n`)
  }
  const allow = page.locator('[data-tutorial="permission-allow-button"]').filter({ visible: true }).first()
  const mode = page.locator('[data-tutorial="permission-mode-dropdown"]')
  await mode.click()
  await page.getByRole('option', { name: new RegExp(`^${en('mode.ask')}(?![a-z])`) }).click()

  // While the agent is at work
  let hasSaved = () => {}
  tasks['a cake'] = { looks: true, blind: `${FIRST}cake 5\n`, then: `${FIRST}juice 2\ncake 5\n`, waits: new Promise<void>((resolve) => { hasSaved = resolve }) }
  await composer(page).fill('Please add a cake')
  await page.keyboard.press('Enter')
  await expect.poll(() => answers.length, { timeout: 90_000 }).toBe(1)
  await saves('juice 2')
  hasSaved()
  await allow.click({ timeout: 90_000 })
  await expect.poll(now).toBe(`${FIRST}juice 2\ncake 5\n`)
  expect(answers[1]).toMatch(CHANGED)
  expect(answers[2]).toContain('juice 2')
  await expect(line('cake 5'), 'the editor shows what the agent wrote').toBeVisible()
  await expect(page.getByText('Done: 4 lines.').first()).toBeVisible({ timeout: 30_000 })
  await shot(page, 'while it works')

  // And when the chat goes on after a while, from what the agent itself wrote there
  await saves('soup 6')
  tasks['shorter'] = { looks: false, blind: 'tea 3\n', then: 'tea 3\nsoup 6\n' }
  await composer(page).fill('Make it shorter')
  await page.keyboard.press('Enter')
  await allow.click({ timeout: 90_000 })
  await expect.poll(now).toBe('tea 3\nsoup 6\n')
  await expect(page.getByText('Done: 2 lines.').first()).toBeVisible({ timeout: 30_000 })
  // What the agent heard of each of its calls: one refusal in each turn, and the person was asked once in each
  expect(answers.map((text) => CHANGED.test(text))).toEqual([false, true, false, false, true, false, false])
  await expect(allow).toHaveCount(0)
  await shot(page, 'later')
})
