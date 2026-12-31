/**
 * #2413: code can be read, in light and in dark, in the default theme. In an answer (with a difference), in the preview
 * of a file, and in a creation, axe finds no text of code that is too pale. The other themes are measured by
 * `code-contrast.browser.test.ts` of packages/ui, on the same parts.
 *
 * Needs a runner container (`NEEDS_RUNNER_CONTAINERS`).
 */
import type { Page } from '@playwright/test'
import { lastMessageRole, lastUserText, offeredToolName, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

/** Comments, numbers, strings, keywords, names of types: in `github-light` most of them are under 4.5:1 */
const CODE = `// Rounds once, at the end
import { sum, type Item } from './basket'
export const LIMIT = 42.5
export class Basket<T extends Item> {
  readonly name: string = 'basket'
  total(items: T[]): number {
    if (!items.length || /^x+$/i.test(this.name)) return NaN
    return Math.round(sum(items) * 100) / LIMIT
  }
}`
const DIFF = `--- a/src/basket.ts
+++ b/src/basket.ts
@@ -1,3 +1,3 @@
-// Rounds every line
+// Rounds once, at the end
 import { sum, type Item } from './basket'
-export const LIMIT = 40
+export const LIMIT = 42.5`
const ANSWER = `The total is rounded once now, see [src/basket.ts](src/basket.ts).\n\n\`\`\`ts\n${CODE}\n\`\`\`\n\n\`\`\`diff\n${DIFF}\n\`\`\`\n`

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

/** The colours that code has in the element, once they are there. */
const colors = (page: Page, inside: string) => page.locator(`${inside} :is(.shiki .line > span, .shiki span[style*="--shiki"], [data-line] span[style*="--diffs"], .artifact-code span[style*="color"])`).evaluateAll(spans => [...new Set(spans.map(span => getComputedStyle(span).color))].sort())

async function readable(page: Page, inside: string, shot: string): Promise<void> {
  const seen: string[][] = []
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /dark/ : /^(?!.*\bdark\b)/)
    // Comments, strings and keywords have colours of their own, and others than in the scheme before
    await expect.poll(async () => { const now = await colors(page, inside); return now.length > 3 && now.join() !== seen.at(-1)?.join() }, { timeout: 20_000 }).toBe(true)
    seen.push(await colors(page, inside))
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${shot}-${colorScheme}.png` })
    await expectNoSeriousViolations(page)
  }
}

test('code can be read in an answer, in the preview of a file and in a creation, in light and in dark', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(6 * 60_000)
  const model = await scriptedModel((body): FakeTurn => {
    if (!hasTools(body) || !lastUserText(body).includes('Show me the code')) return { content: 'OK.' }
    return lastMessageRole(body) === 'user' ? { toolCalls: [{ name: offeredToolName(body, /(^|_)write$/)!, arguments: { path: 'src/basket.ts', content: CODE } }] } : { content: ANSWER }
  }, { reply: 'OK.' })
  await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
  const goTo = (route: string) => page.evaluate(to => { globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: to }, bubbles: true })) }, route)
  const made = await page.evaluate(async (code) => {
    const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string>; createSession(ws: string, options: unknown): Promise<{ id: string }>; createArtifact(ws: string, input: unknown): Promise<{ id: string }> } }).electronAPI
    const ws = await api.getWindowWorkspace()
    const chat = await api.createSession(ws, { name: 'Code' })
    const script = await api.createArtifact(ws, { type: 'code', language: 'ts', name: 'Basket', description: 'The code of the basket.', icon: 'code', content: code })
    const page = await api.createArtifact(ws, { type: 'doc', name: 'About the basket', description: 'A page with code.', icon: 'doc', content: `# About the basket\n\n\`\`\`ts\n${code}\n\`\`\`\n` })
    return { chat: chat.id, script: script.id, doc: page.id }
  }, CODE)

  await test.step('an answer', async () => {
    await goTo(`allSessions/session/${made.chat}`)
    const composer = page.locator('[contenteditable="true"]').filter({ visible: true }).first()
    await composer.fill('Show me the code')
    await composer.press('Enter')
    await expect(page.getByText('The total is rounded once now')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText('export class Basket').first()).toBeVisible()
    await readable(page, 'body', 'answer')
  })

  await test.step('the preview of a file', async () => {
    await page.getByRole('link', { name: 'src/basket.ts' }).click()
    await page.getByRole('menuitem', { name: en('fileLinkMenu.previewHere') }).click()
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 30_000 })
    await readable(page, '[role="dialog"]', 'file')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  for (const [name, id] of [['script', made.script], ['doc', made.doc]] as const) {
    await test.step(`a creation: ${name}`, async () => {
      await goTo(`artifacts/${id}`)
      await expect(page.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id, { timeout: 30_000 })
      await readable(page, '[data-testid="artifact-view"]', name)
    })
  }

  await test.step('the page while it is written', async () => {
    await page.getByTestId('artifact-more-actions').click()
    await page.getByTestId('artifact-edit-by-hand').click()
    await expect(page.locator('.tiptap-editor .shiki').first()).toContainText('Rounds once')
    await readable(page, '.tiptap-editor', 'editor')
  })
})
