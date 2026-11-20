/**
 * The Style row in Make something new (ART-58, #295), end to end, with a scripted model.
 *
 * The agent picks a template from the request itself; the person can pick a style.
 *
 * - The Make something new dialog for Slides has a Style row, with Auto chosen and twelve styles.
 *   The arrow keys move along it.
 * - Choosing Editorial puts the style in the chat's first request, and asks the agent to set the
 *   deck's theme to it.
 * - A doc has no Style row.
 * - axe finds nothing in the Slides dialog.
 */
import { expect, test } from './support/fixtures'
import { setUpFakeModel, transcriptMessage } from './support/chat'
import { formatViolations, scanAccessibility } from './support/axe'
import { allMessagesText, startFakeLlmServer, type FakeLlmServer, type FakeResponder } from './support/fake-llm-server'
import { openArtifactsHome } from './support/artifacts'

const REPLY = 'Noted the style.'

let llm: FakeLlmServer | undefined

/** A chat started from Make something new answers at once. */
const responder: FakeResponder = body => {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  return allMessagesText(body).includes('<artifact_quickstart') ? { content: REPLY } : undefined
}

const firstRequestText = (prompt: string) =>
  allMessagesText((llm?.requests ?? []).find(r => r.method === 'POST' && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && allMessagesText(r.body).includes(prompt))!.body)

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

test('ART-58: the Style row in Make something new reaches the agent; a doc has none', async ({ launch }, testInfo) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1280, 900) })
  await setUpFakeModel(window, llm!)
  await openArtifactsHome(window)
  // The gallery has no Templates row: the agent picks the template from the request
  await expect(window.getByTestId('artifacts-templates')).toHaveCount(0)

  // ── Slides, in Editorial ──
  await window.getByTestId('artifacts-make-new-slides').click()
  const sheet = window.getByTestId('artifacts-make-new-dialog')
  const swatches = sheet.getByTestId('artifacts-style-swatches')
  await expect(swatches).toBeVisible()
  const auto = sheet.getByRole('radio', { name: 'Auto' })
  await expect(auto).toBeChecked()
  await expect(sheet.getByRole('radio')).toHaveCount(13)
  await auto.focus()
  await window.keyboard.press('ArrowRight')
  await expect(sheet.getByRole('radio', { name: 'Studio' })).toBeChecked()
  await sheet.getByTestId('artifacts-style-editorial').click()
  await expect(sheet.getByRole('radio', { name: 'Editorial' })).toBeChecked()
  await sheet.screenshot({ path: testInfo.outputPath('art58-slides-style-row.png') })
  const violations = await scanAccessibility(window, '[data-testid="artifacts-make-new-dialog"]')
  expect(violations, formatViolations(violations)).toEqual([])
  const prompt = 'A short lesson on tides STYLE_E2E'
  await sheet.getByTestId('artifacts-make-new-prompt').fill(prompt)
  await sheet.getByTestId('artifacts-make-new-start').click()
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 60_000 })
  const note = firstRequestText(prompt)
  expect(note).toContain('<artifact_quickstart type="slides" style="editorial" />')
  expect(note).toContain('set the content\'s "theme" to "editorial"')

  // ── A doc has no Style row ──
  await openArtifactsHome(window)
  await window.getByTestId('artifacts-make-new-doc').click()
  await expect(window.getByTestId('artifacts-make-new-dialog')).toBeVisible()
  await expect(window.getByTestId('artifacts-make-new-dialog').getByTestId('artifacts-style-swatches')).toHaveCount(0)
  await window.keyboard.press('Escape')

  expect(pageErrors).toEqual([])
})
