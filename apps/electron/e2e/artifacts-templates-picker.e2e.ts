/**
 * ART-58 (#295): templates and styles in the gallery, end to end, with a scripted model.
 *
 * - The gallery's Templates section: a named card per template with its picture, a category
 *   filter, and baselines in light and dark. The section folds.
 * - Choosing "Executive dashboard" with the Midnight style starts a chat. Its first request carries
 *   the note naming both, and the model's first call reads that template and its second that
 *   style's card (both quickstarts, nothing made).
 * - The Make something new dialog for Slides has a Style row; Editorial reaches the note too.
 * - axe finds nothing in the template dialog or the Slides dialog.
 *
 * Baselines (Linux) are in `artifacts-templates-picker.e2e.ts-snapshots/`.
 */
import { expect, test } from './support/fixtures'
import { setUpFakeModel, transcriptMessage } from './support/chat'
import { formatViolations, scanAccessibility } from './support/axe'
import { allMessagesText, lastMessageRole, messageText, startFakeLlmServer, type FakeLlmServer, type FakeResponder } from './support/fake-llm-server'
import { expectLightAndDark, openArtifactsHome, sessionTool } from './support/artifacts'

const NOTE = /<artifact_quickstart type="(\w+)"(?: template="([\w-]+)")?(?: style="(\w+)")? \/>/
const REPLY = 'Read the template and the style.'

let llm: FakeLlmServer | undefined

/** A Start with a template reads it, then the style's card, then answers; one with a style alone answers. */
const responder: FakeResponder = body => {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const match = NOTE.exec(allMessagesText(body))
  if (!match) return undefined
  const [, type, template, style] = match
  const messages: any[] = Array.isArray(body.messages) ? body.messages : []
  const results = messages.filter(m => m?.role === 'tool').length
  const role = lastMessageRole(body)
  if (template && role === 'user') return { toolCalls: [{ name: sessionTool('create_artifact'), arguments: { type, template } }] }
  if (template && style && role === 'tool' && results === 1) return { toolCalls: [{ name: sessionTool('create_artifact'), arguments: { type, style } }] }
  return { content: REPLY }
}

/** The tool calls of the chat whose first message is `prompt`, with their results. */
function toolCallsOf(prompt: string): Array<{ args: any; result: string }> {
  const requests = (llm?.requests ?? []).filter(r => r.method === 'POST' && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && allMessagesText(r.body).includes(prompt))
  const messages: any[] = Array.isArray(requests.at(-1)?.body?.messages) ? requests.at(-1)!.body.messages : []
  const calls: Array<{ args: any; result: string }> = []
  for (const message of messages) {
    for (const call of Array.isArray(message?.tool_calls) ? message.tool_calls : []) {
      calls.push({ args: JSON.parse(call.function?.arguments || '{}'), result: messageText(messages.find(m => m?.role === 'tool' && m.tool_call_id === call.id)) })
    }
  }
  return calls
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

test('ART-58: Templates in the gallery, a template and a style reach the agent first, the Style row in Make something new', async ({ launch }, testInfo) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1280, 900) })
  await setUpFakeModel(window, llm!)
  await openArtifactsHome(window)

  // ── The section: 18 named cards with pictures; a category narrows them ──
  const section = window.getByTestId('artifacts-templates')
  const cards = section.getByTestId('artifacts-templates-cards').getByRole('button')
  await expect(cards).toHaveCount(18)
  await expect(section.getByTestId('artifacts-template-dashboard-executive')).toHaveAccessibleName('Executive dashboard: A board or leadership summary against plan')
  await expect.poll(() => section.locator('img').first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(640)
  await section.getByTestId('artifacts-templates-category-dashboard').click()
  await expect(section.getByTestId('artifacts-templates-category-dashboard')).toHaveAttribute('aria-pressed', 'true')
  await expect(cards).toHaveCount(3)
  await section.getByTestId('artifacts-templates-category-all').click()
  await expect(cards).toHaveCount(18)
  await section.getByTestId('artifacts-templates-cards').evaluate(el => { el.scrollLeft = 0 })
  await expectLightAndDark(app, window, section, 'art58-templates-row', { settleMs: 300 })

  // ── Executive dashboard in Midnight ──
  await section.getByTestId('artifacts-template-dashboard-executive').click()
  const dialog = window.getByTestId('artifacts-template-dialog')
  await expect(dialog).toHaveAttribute('data-template', 'dashboard-executive')
  await expect(dialog.getByRole('heading', { name: 'Executive dashboard' })).toBeVisible()
  await expect(dialog.getByTestId('artifacts-template-start')).toBeDisabled()
  const auto = dialog.getByRole('radio', { name: 'Auto' })
  await expect(auto).toBeChecked()
  await expect(dialog.getByRole('radio')).toHaveCount(13)
  // The arrow keys move along the row
  await auto.focus()
  await window.keyboard.press('ArrowRight')
  await expect(dialog.getByRole('radio', { name: 'Studio' })).toBeChecked()
  await dialog.getByTestId('artifacts-style-midnight').click()
  await expect(dialog.getByRole('radio', { name: 'Midnight' })).toBeChecked()
  await dialog.screenshot({ path: testInfo.outputPath('art58-template-dialog.png') })
  const violations = await scanAccessibility(window, '[data-testid="artifacts-template-dialog"]')
  expect(violations, formatViolations(violations)).toEqual([])
  const prompt = 'Our Q3 numbers for the board TEMPLATE_E2E'
  await dialog.getByTestId('artifacts-template-prompt').fill(prompt)
  await dialog.getByTestId('artifacts-template-start').click()
  await expect(dialog).toHaveCount(0)
  await expect(transcriptMessage(window, prompt)).toBeVisible({ timeout: 30_000 })
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 60_000 })

  expect(firstRequestText(prompt)).toContain('<artifact_quickstart type="html" template="dashboard-executive" style="midnight" />')
  const calls = toolCallsOf(prompt)
  expect(calls.map(c => c.args)).toEqual([{ type: 'html', template: 'dashboard-executive' }, { type: 'html', style: 'midnight' }])
  expect(calls[0]!.result).toContain('TEMPLATE dashboard-executive (Executive dashboard, style midnight). Nothing is made yet.')
  expect(calls[1]!.result).toContain('STYLE midnight (Midnight): kit:styles/midnight.css')

  // ── Slides from Make something new, in Editorial ──
  await openArtifactsHome(window)
  await window.getByTestId('artifacts-make-new-slides').click()
  const sheet = window.getByTestId('artifacts-make-new-dialog')
  await expect(sheet.getByTestId('artifacts-style-swatches')).toBeVisible()
  await sheet.getByTestId('artifacts-style-editorial').click()
  await sheet.screenshot({ path: testInfo.outputPath('art58-slides-style-row.png') })
  const sheetViolations = await scanAccessibility(window, '[data-testid="artifacts-make-new-dialog"]')
  expect(sheetViolations, formatViolations(sheetViolations)).toEqual([])
  const slidesPrompt = 'A short lesson on tides STYLE_E2E'
  await sheet.getByTestId('artifacts-make-new-prompt').fill(slidesPrompt)
  await sheet.getByTestId('artifacts-make-new-start').click()
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 60_000 })
  const slidesNote = firstRequestText(slidesPrompt)
  expect(slidesNote).toContain('<artifact_quickstart type="slides" style="editorial" />')
  expect(slidesNote).toContain('set the content\'s "theme" to "editorial"')

  // A doc has no Style row
  await openArtifactsHome(window)
  await window.getByTestId('artifacts-make-new-doc').click()
  await expect(window.getByTestId('artifacts-make-new-dialog').getByTestId('artifacts-style-swatches')).toHaveCount(0)
  await window.keyboard.press('Escape')

  // ── The section folds ──
  const toggle = section.getByTestId('artifacts-templates-toggle')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(section.getByTestId('artifacts-templates-cards')).toHaveCount(0)

  expect(pageErrors).toEqual([])
})
