/**
 * LST (epic #2305 of #2293): a workspace that somebody used for a year, in a real one. `full-pages.e2e.ts` fills the organisation around it; this fills the
 * workspace itself, with names as people give them (`support/year-of-work.ts`). What it found: the page of a workstream with 1,200 entries in its chat came
 * after nine seconds, and the board of 800 tasks after eight, because both drew everything at once; the name of a chat had no room at all beside a list;
 * files that begin alike, and Arabic names, could not be told apart where they were cut; the search stopped after 50 chats and did not say so.
 */
import type { Locator, Page } from '@playwright/test'
import { pdfFile } from '../../platform-api/src/doc-files/__tests__/pdf-files.ts'
import { expect, test } from './support/fixtures.ts'
import { hasLoaded } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'
import { chatNameOf, chatOf, fillWithWork } from './support/year-of-work.ts'

const CHATS = 70
const QUESTIONS = 90
const LONG = 'payment-service-integration-tests-for-the-european-market-and-for-the-subsidiaries-in-the-north'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.use({ orgOwner: freshOwner('year') })
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

/** How many letters of a name can be seen, from its first one on: none when its beginning is what was cut. */
const lettersSeen = (name: Locator): Promise<number> => name.evaluate((one) => {
  const text = document.createTreeWalker(one, NodeFilter.SHOW_TEXT).nextNode() as Text
  const edge = one.getBoundingClientRect()
  const range = document.createRange()
  let seen = 0
  for (; seen < text.length; seen++) {
    range.setStart(text, seen)
    range.setEnd(text, seen + 1)
    const { left, right } = range.getBoundingClientRect()
    if (left < edge.left - 1 || right > edge.right + 1) break
  }
  return seen
})

/** Whether the last letter of a name can be seen: the end is what tells files apart that begin alike. */
const endIsSeen = (name: Locator): Promise<boolean> => name.evaluate((one) => {
  const texts = document.createTreeWalker(one, NodeFilter.SHOW_TEXT)
  let last: Text | null = null
  while (texts.nextNode()) last = texts.currentNode as Text
  const range = document.createRange()
  range.setStart(last!, last!.length - 1)
  range.setEnd(last!, last!.length)
  return range.getBoundingClientRect().right <= one.getBoundingClientRect().right + 1
})

const question = (page: Page, n: number): Locator => page.getByText(`Question ${n} of the year?`, { exact: true })

test('a workspace that was used for a year: long chats and the board come in parts and are found and printed whole, and names are told apart @slow', async ({ page, org, fakeGithub, fakeModel, consoleGuard, browserName }) => {
  test.setTimeout(600_000)
  allowFakeGithubFavicon(consoleGuard)
  const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard })
  await page.goto('about:blank')
  await fillWithWork(org, workspace.id, route.split('/').at(-1)!, { chats: CHATS, questions: QUESTIONS, changedFiles: [1, 2, 3].map((n) => `${LONG}-${n}.ts`) })
  const open = async (to: string) => {
    await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(to)}`)
    await hasLoaded(page)
  }
  const entries = page.getByTestId('project-chat-entries').locator('> li')

  await test.step('a long chat of a workstream begins with its newest entries, and what somebody reads stays where it is when earlier ones come', async () => {
    await open(route)
    await expect(question(page, QUESTIONS)).toBeVisible()
    const first = await entries.count()
    expect(first).toBeLessThan(100)
    await expect(question(page, 1)).toHaveCount(0)
    const moved = await entries.first().evaluate(async (read) => {
      let box = read.parentElement!
      while (!/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement!
      box.scrollTop = 300
      const before = read.getBoundingClientRect().top
      const drawn = read.parentElement!.children.length
      while (read.parentElement!.children.length === drawn) await new Promise((done) => setTimeout(done, 50))
      await new Promise((done) => setTimeout(done, 200))
      return Math.abs(read.getBoundingClientRect().top - before)
    })
    expect(moved).toBeLessThan(5)
    expect(await entries.count()).toBeGreaterThan(first)
  })

  await test.step("the browser's own search finds the first question of the year", async () => {
    await open(route)
    await expect(question(page, QUESTIONS)).toBeVisible()
    await page.keyboard.press('ControlOrMeta+f')
    await expect(question(page, 1)).toBeAttached()
  })

  if (browserName === 'chromium') {
    await test.step('on paper the chat is whole', async () => {
      await open(route)
      await expect(question(page, QUESTIONS)).toBeVisible()
      const { pages } = await pdfFile(new Uint8Array(await page.pdf({ format: 'A4' })))
      const text = pages.map((sheet) => sheet.text).join(' ').replace(/\s+/g, ' ')
      for (const n of [1, 2, 45, QUESTIONS]) expect(text).toContain(`Question ${n} of the year?`)
    })
  }

  await test.step('the board draws a part of a long column, and the rest when its end comes near', async () => {
    await open('board')
    const cards = page.locator('[data-kanban-scroll]').first().getByRole('button', { name: /Kassenbuch \d+$/ })
    await expect(cards.first()).toBeVisible()
    expect(await cards.count()).toBeLessThan(CHATS)
    await cards.last().scrollIntoViewIfNeeded()
    await expect(cards).toHaveCount(CHATS)
  })

  await test.step('the search says that it shows the first 50 of them', async () => {
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('textbox', { name: en('searchPalette.placeholder'), exact: true }).fill('Kassenbuch')
    await expect(page.getByText(en('searchPalette.firstResults', { shown: 50, count: CHATS }))).toBeVisible()
    await page.keyboard.press('Escape')
  })

  await test.step('beside a list of chats the name of the open one can be read, and an Arabic name shows its beginning', async () => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await open(`flagged/session/${chatOf(0)}`)
    const name = page.locator('[data-panel-role="content"] h1').getByText(chatNameOf(0))
    await expect(name).toBeVisible()
    expect(await lettersSeen(name.locator('..'))).toBeGreaterThan(15)
    const arabic = page.locator('[data-panel-role="navigator"]').getByText(chatNameOf(2)).first()
    await arabic.scrollIntoViewIfNeeded()
    expect(await lettersSeen(arabic)).toBeGreaterThan(15)
  })

  await test.step('changed files that begin alike are told apart', async () => {
    await page.getByRole('button', { name: en('sourceControl.title') }).first().click()
    const files = page.locator('[data-source-control-name]')
    await expect(files).toHaveCount(3)
    for (const file of await files.all()) expect(await endIsSeen(file)).toBe(true)
  })
})
