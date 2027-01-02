/**
 * What a chat knows of the wiki of its repository (WIS-3, docs/cloud/repository-wiki.md#in-a-chat), with a real workspace container and a scripted model:
 *
 * - The first message brings the first page and the names of the others, once; the agent finds words in the others and reads one of them.
 * - It is told once. A page that changed while the chat went on is read as it is now.
 * - With the switch off a new chat hears nothing of it, and its agent has no tool for it.
 */
import type { Page } from '@playwright/test'
import { allMessagesText, autoModeVerdict, isAutoModeReview, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, shareModel } from './support/workspace.ts'
import { noWikiByItself, setWikis, writeWiki } from './support/wikis.ts'

test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setWikis(page.request, org, false)
  await deleteWorkspaces(org)
})

const MARK = '<untrusted_repository_wiki'
const count = (text: string, piece: string) => text.split(piece).length - 1
async function newChat(page: Page, project: string): Promise<void> {
  await page.goto(project)
  await page.getByTestId('project-threads-button').click({ timeout: 30_000 })
  await page.getByTestId('threads-panel-new-chat').click({ timeout: 10_000 })
  await expect(page.locator('[contenteditable="true"]').first()).toHaveText('')
}
async function say(page: Page, text: string): Promise<void> {
  const box = page.locator('[contenteditable="true"]').first()
  await expect(box).toBeVisible({ timeout: 30_000 })
  await box.click()
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}

test('@slow a chat begins with the first page of the wiki, reads the others, and reads them as they are now', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(420_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  await setWikis(page.request, org, true)
  await noWikiByItself(page.request, org)

  const seen: Array<{ asked: string; all: string; hasTool: boolean; results: string[] }> = []
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const asked = lastUserText(body)
    // the question that names the chat has no tools
    if (!/Question (one|two|three)/.test(asked) || !((body as { tools?: unknown[] }).tools?.length)) return undefined
    const tool = offeredToolName(body, /read_repository_wiki$/)
    const results = toolResultTexts(body)
    seen.push({ asked, all: allMessagesText(body), hasTool: tool !== undefined, results })
    if (!tool) return { content: 'Answered.' }
    // the results of the first question stand in the chat too
    if (asked.includes('Question two')) return results.length === 2 ? { toolCalls: [{ name: tool, arguments: { page: 'start-here' } }] } : { content: 'It is read again.' }
    if (results.length === 0) return { toolCalls: [{ name: tool, arguments: { query: 'payments' } }] }
    if (results.length === 1) return { toolCalls: [{ name: tool, arguments: { page: 'ways-through-the-code' } }] }
    return { content: 'A way through the code is found.' }
  }, { reply: 'Ready.' })
  await shareModel(org, scripted)
  const { installed } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard }, { repository: 'shop-demo' })
  const project = page.url()
  const shop = installed.repositories[0]!
  const wiki = await writeWiki(page.request, org, shop.id)

  await newChat(page, project)
  await say(page, 'Question one: how is an order paid?')
  await expect(page.getByText('A way through the code is found.').first()).toBeVisible({ timeout: 90_000 })
  const [first, second, third] = seen
  expect(first!.hasTool).toBe(true)
  expect(count(first!.all, MARK)).toBe(1)
  expect(first!.all).toContain('# Start here')
  expect(first!.all).toContain('[[README.md:1]]')
  for (const { slug } of wiki.pages.slice(1)) expect(first!.all).toContain(`\`${slug}\``)
  expect(second!.results[0]).toContain('payments')
  expect(third!.results[1]).toContain('Ways through the code')
  // the person sees what was read
  await page.getByRole('button', { name: /Used 2 tools/ }).click()
  await expect(page.getByText('Read the Wiki')).toHaveCount(2)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/thread.png` })

  // a person changes the first page: it is not told once more, and whoever reads it finds what stands there now
  const client = platformClient(page.request)
  const at = { orgId: org.id, repositoryId: shop.id }
  const { page: start } = await client.call('wiki.page.get', { params: { ...at, page: 'start-here' } })
  await client.call('wiki.page.put', { params: { ...at, page: 'start-here' }, body: { expectedVersion: start.version, text: `${start.text}\n\n## Whom to ask\n\nAsk the people of the till before you change a price.\n` } })
  await say(page, 'Question two: and now?')
  await expect(page.getByText('It is read again.').first()).toBeVisible({ timeout: 60_000 })
  const again = seen.at(-1)!
  expect(again.asked).not.toContain(MARK)
  expect(again.results.at(-1)).toContain('Ask the people of the till')

  // the switch is off: a new chat knows nothing of it, as soon as the workspace heard of the switch (its next heartbeat, 30 s at most)
  await setWikis(page.request, org, false)
  await expect(async () => {
    const before = seen.length
    await newChat(page, project)
    await say(page, 'Question three: how is an order paid?')
    await expect.poll(() => seen.length, { timeout: 60_000 }).toBeGreaterThan(before)
    const chat = seen.at(before)!
    expect([chat.asked.includes('Question three'), chat.hasTool, chat.asked.includes(MARK)]).toEqual([true, false, false])
  }).toPass({ timeout: 90_000, intervals: [10_000] })
})
