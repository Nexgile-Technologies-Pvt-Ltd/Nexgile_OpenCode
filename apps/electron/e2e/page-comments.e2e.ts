/**
 * Comments on a page a turn wrote, as Creations' (and the Nexgile Coding Agent's):
 *
 * - The Preview shows the whole page: it fills the overlay and the page scrolls itself (it used to
 *   show only its first screen, the size report having turned the page's scrolling off).
 * - **Comment** turns comment mode on, as the Coding Agent's: the element under the pointer gets the
 *   teal box, a click opens the comment card beside it naming the element (`<p> “…”`), and a drag
 *   picks an area ("A region, 220 × 120").
 * - **Send now** sends the comment to the chat, naming the element and quoting its text.
 * - **Add to the review** holds it: Comment shows the count, **Send the review (n)** sends the held
 *   ones as one message. Escape in the card closes the card, not the preview.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, toolCallsOnPrompt, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

// A tall first screen, as the BRSR guide's hero, then sections far below it.
const PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>Guide</title>
<style>body { margin: 0; font-family: sans-serif } header { height: 1400px; background: #0a1b3d; color: #fff; padding: 40px }
section { padding: 40px; min-height: 600px }</style></head>
<body>
<header><h1 id="title">Test scenarios</h1><p id="lead">Every page of the studio explained, and the scenarios to test each flow.</p></header>
<main>
<section id="start"><h2 id="start-title">Run it, then test it</h2><p>Start the app once.</p></section>
<section id="sources"><h2 id="sources-title">Sources</h2><p id="last">The end of the page.</p></section>
</main>
</body></html>
`

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

/** The person's messages the agent was sent after the page was made. */
/**
 * Clicks a button of the comment card over the page. On the macOS runner a click soon after the card appeared went to
 * the page's frame under it (run 48861475829, both attempts: the card took the page's <header> as its new target and
 * stayed open), so the button is clicked once it has the pointer.
 */
async function pressCardButton(window: Page, testId: string): Promise<void> {
  const button = window.getByTestId(testId)
  await expect(async () => {
    await button.hover()
    expect(await button.evaluate(el => el.matches(':hover'))).toBe(true)
  }).toPass({ timeout: 15_000 })
  await button.click()
}

function sentTexts(server: FakeLlmServer): string[] {
  return server.requests
    .filter(r => r.method === 'POST' && Array.isArray(r.body?.tools) && r.body.tools.length > 0)
    .map(r => lastUserText(r.body))
}

test('a page a turn wrote scrolls whole, and takes comments that go to the chat', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const project = join(profile.home, 'project')
  mkdirSync(join(project, 'site'), { recursive: true })

  llm = await startFakeLlmServer({
    reply: 'Done.',
    respond: toolCallsOnPrompt({
      MAKE_GUIDE: [{ name: 'write', arguments: { path: 'site/guide.html', content: PAGE } }],
    }),
  })

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()

  await sendPrompt(window, 'write the guide MAKE_GUIDE')
  const button = window.locator('[data-html-preview="site/guide.html"]')
  await expect(button).toHaveText('Preview guide.html', { timeout: 60_000 })
  await button.click()

  // ── The whole page: the frame fills the overlay, and the page scrolls to its end ──
  const frameElement = window.getByTestId('deliverable-frame')
  await expect(frameElement).toBeVisible({ timeout: 30_000 })
  const frame = window.frameLocator('[data-testid="deliverable-frame"]')
  await expect(frame.locator('#title')).toHaveText('Test scenarios')
  const viewport = window.viewportSize() ?? (await window.evaluate(() => ({ width: innerWidth, height: innerHeight })))
  const box = (await frameElement.boundingBox())!
  expect(box.height).toBeGreaterThan(viewport.height * 0.75)
  expect(await frame.locator('html').evaluate(el => getComputedStyle(el).overflow)).not.toBe('hidden')
  await frame.locator('#last').scrollIntoViewIfNeeded()
  expect(await frame.locator('html').evaluate(() => document.scrollingElement!.scrollTop)).toBeGreaterThan(1000)
  await expect(frame.locator('#last')).toBeInViewport()
  await screenshot(window, 'page-comments-1-scrolled')
  await frame.locator('html').evaluate(() => document.scrollingElement!.scrollTo(0, 0))

  // ── Comment mode: the tip, the teal box under the pointer ──
  const toggle = window.getByTestId('page-comments-toggle')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(window.getByTestId('page-comments-tip')).toBeVisible()
  await frame.locator('#lead').hover()
  await expect(frame.locator('[data-nexgile-pick-marker]')).toHaveCount(1)

  // ── A click opens the card beside the element; Send now sends it to this chat ──
  await frame.locator('#lead').click()
  const card = window.getByTestId('artifact-comment-composer')
  await expect(card).toBeVisible()
  await expect(window.getByTestId('artifact-comment-on')).toContainText('<p> “Every page of the studio')
  await expect(window.getByTestId('artifact-comment-input')).toBeFocused()
  await window.getByTestId('artifact-comment-input').fill('Make this lead shorter.')
  await screenshot(window, 'page-comments-2-card')
  const before = llm.requests.length
  await pressCardButton(window, 'artifact-comment-send')
  await expect(card).toHaveCount(0)
  await expect.poll(() => sentTexts(llm!).slice(-1)[0] ?? '', { timeout: 60_000 }).toContain('Make this lead shorter.')
  expect(llm.requests.length).toBeGreaterThan(before)
  const sent = sentTexts(llm).slice(-1)[0]!
  expect(sent).toContain('Review comments on `')
  expect(sent).toContain('site')
  expect(sent).toContain('guide.html')
  expect(sent).toContain('On the `<p>` element with this text:')
  expect(sent).toContain('> Every page of the studio explained, and the scenarios to test each flow.')
  // The preview stays open, still in comment mode
  await expect(frameElement).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')

  // ── Escape in the card closes the card, not the preview ──
  await frame.locator('#title').click()
  await expect(card).toBeVisible()
  await expect(window.getByTestId('artifact-comment-on')).toContainText('<h1> “Test scenarios”')
  await window.getByTestId('artifact-comment-input').press('Escape')
  await expect(card).toHaveCount(0)
  await expect(frameElement).toBeVisible()

  // ── A drag picks an area, as the Coding Agent's: "A region, W × H" ──
  const frameBox = (await frameElement.boundingBox())!
  await window.mouse.move(frameBox.x + 300, frameBox.y + 300)
  await window.mouse.down()
  await window.mouse.move(frameBox.x + 520, frameBox.y + 420, { steps: 6 })
  await window.mouse.up()
  await expect(card).toBeVisible()
  await expect(card).toHaveAttribute('data-target-kind', 'region')
  await expect(window.getByTestId('artifact-comment-on')).toHaveText(/^A region, 2[12]\d × 1[12]\d$/)
  await expect(frame.locator('[data-nexgile-pick-marker]')).toHaveCount(1)
  await window.getByTestId('artifact-comment-input').fill('Too much empty space here.')
  await pressCardButton(window, 'artifact-comment-send')
  await expect(card).toHaveCount(0)
  await expect.poll(() => sentTexts(llm!).slice(-1)[0] ?? '', { timeout: 60_000 }).toContain('Too much empty space here.')
  expect(sentTexts(llm).slice(-1)[0]).toMatch(/On an area of the page, 2[12]\d × 1[12]\d px:/)
  await expect(frame.locator('[data-nexgile-pick-marker]')).toHaveCount(0)

  // ── Add to the review: held, counted, then sent together ──
  await frame.locator('#title').click()
  await window.getByTestId('artifact-comment-input').fill('Say what the guide is for.')
  await pressCardButton(window, 'artifact-comment-hold')
  await expect(card).toHaveCount(0)
  await expect(window.getByTestId('page-comments-count')).toHaveText('1')
  await frame.locator('#start-title').scrollIntoViewIfNeeded()
  await frame.locator('#start-title').click()
  await expect(window.getByTestId('artifact-comment-on')).toContainText('<h2> “Run it, then test it”')
  await window.getByTestId('artifact-comment-input').fill('Name the port.')
  await pressCardButton(window, 'artifact-comment-hold')
  await expect(window.getByTestId('page-comments-count')).toHaveText('2')
  const sendReview = window.getByTestId('page-comments-send-review')
  await expect(sendReview).toHaveText('Send the review (2)')
  await screenshot(window, 'page-comments-3-review')
  await sendReview.click()
  await expect.poll(() => sentTexts(llm!).slice(-1)[0] ?? '', { timeout: 60_000 }).toContain('Name the port.')
  const review = sentTexts(llm).slice(-1)[0]!
  expect(review).toContain('(2 comments)')
  expect(review).toContain('1. On the `<h1>` element with this text:')
  expect(review).toContain('Say what the guide is for.')
  expect(review).toContain('2. On the `<h2>` element with this text:')
  await expect(window.getByTestId('page-comments-count')).toHaveCount(0)
  await expect(sendReview).toHaveCount(0)

  // ── Comment off: the page is the page again ──
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(window.getByTestId('page-comments-tip')).toHaveCount(0)
  await frame.locator('#lead').hover()
  await expect(frame.locator('[data-nexgile-pick-marker]')).toHaveCount(0)
  await window.keyboard.press('Escape')
  await expect(frameElement).toHaveCount(0)
  expect(pageErrors).toEqual([])
})
