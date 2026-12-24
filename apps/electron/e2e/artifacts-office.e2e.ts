/**
 * ART-44 (#277): a file asked for by name is delivered as that file, and the person sees it in
 * the app.
 *
 * The fake model runs the bundled `xlsx-tool build` for "an Excel file of these numbers" (two
 * sheets), and copies in a Word document and a deck the way a tool would, plus a damaged deck.
 *
 * - Under the finished turn: a card per Office file with its name, type, size and a first-page
 *   thumbnail. No artifact was made.
 * - The .xlsx previews with both sheets, the .docx with its headings and table, the .pptx (opened
 *   from a link in the answer) with each slide.
 * - Save as artifact on the .docx makes a doc with its headings.
 * - The damaged file shows the designed error with Open in system app.
 */
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, offeredToolName, startFakeLlmServer, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

const FIXTURES = fileURLToPath(new URL('../../../packages/server-core/src/services/__fixtures__/office/', import.meta.url))
const PROMPT = 'Make me an Excel file of these numbers, and the report and deck as files'

const SPEC = {
  sheets: [
    { name: 'Sales', rows: [['Month', 'Revenue'], ['Jan', 1200], ['Feb', 1500], ['Total', '=SUM(B2:B3)']], header: true },
    { name: 'Costs', rows: [['Month', 'Cost'], ['Jan', 800], ['Feb', 900]], header: true },
  ],
}

let llm: FakeLlmServer | undefined

test.afterEach(async () => {
  await llm?.close()
})

async function recordExternalOpens(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as { __opened?: string[] }).__opened = opened
    shell.openPath = (async (p: string) => { opened.push(p); return '' }) as typeof shell.openPath
  })
}

const card = (window: Page, name: string) =>
  window.getByTestId('office-file-card').filter({ hasText: name })

async function listArtifacts(window: Page) {
  return window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return api.listArtifacts(workspace!.id)
  })
}

test('ART-44: Office files a turn wrote get cards, preview in the app and save as artifacts', async ({ launch, profile }) => {
  // The first run of xlsx-tool installs its Python packages with uv.
  test.setTimeout(300_000)
  const work = join(profile.home, 'office-work').replace(/\\/g, '/')
  mkdirSync(work, { recursive: true })
  const specPath = `${work}/spec.json`
  writeFileSync(specPath, JSON.stringify(SPEC))
  const xlsx = `${work}/numbers.xlsx`
  const docx = `${work}/report.docx`
  const pptx = `${work}/deck.pptx`
  const broken = `${work}/broken.pptx`
  const fixture = (name: string) => join(FIXTURES, name).replace(/\\/g, '/')
  const commands = [
    `xlsx-tool build "${xlsx}" --spec "${specPath}" --recalc never`,
    `cp "${fixture('report.docx')}" "${docx}" && echo "Document created: ${docx}"`,
    `cp "${fixture('deck.pptx')}" "${pptx}" && echo "Saved to ${pptx}"`,
    `printf 'not a deck' > "${broken}" && echo "Wrote ${broken}"`,
  ]
  const done = `Here are your files. The deck is [deck.pptx](${pptx}).`

  llm = await startFakeLlmServer({
    reply: 'Office files',
    respond: body => {
      const shell = offeredToolName(body, /^bash$/i)
      if (!shell || !lastUserText(body).includes(PROMPT)) return undefined
      const step = toolResultTexts(body).length
      if (step < commands.length) return { toolCalls: [{ name: shell, arguments: { command: commands[step]! } }] }
      return { text: done }
    },
  })

  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await recordExternalOpens(app)

  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(PROMPT)
  await window.getByRole('button', { name: 'Send message' }).click()

  // A card per file under the finished turn, with type, size and a thumbnail
  await expect(card(window, 'numbers.xlsx')).toBeVisible({ timeout: 240_000 })
  for (const name of ['report.docx', 'deck.pptx', 'broken.pptx']) await expect(card(window, name)).toBeVisible()
  await expect(window.getByTestId('office-file-card')).toHaveCount(4)
  await expect(card(window, 'numbers.xlsx').getByTestId('office-file-meta')).toHaveText(/^Excel · \d+ KB$/)
  await expect(card(window, 'report.docx').getByTestId('office-file-meta')).toHaveText(/^Word · \d+ KB$/)
  await expect(card(window, 'deck.pptx').getByTestId('office-file-meta')).toHaveText(/^PowerPoint · \d+ KB$/)
  await expect(card(window, 'broken.pptx').getByTestId('office-file-meta')).toHaveText('PowerPoint')
  await expect(card(window, 'numbers.xlsx').frameLocator('[data-testid="office-file-thumbnail"]').getByText('Revenue').first()).toBeAttached()
  await expect(card(window, 'report.docx').frameLocator('[data-testid="office-file-thumbnail"]').getByRole('heading', { name: 'Quarterly report' })).toBeAttached()
  await card(window, 'numbers.xlsx').scrollIntoViewIfNeeded()
  await window.screenshot({ path: test.info().outputPath('art44-cards.png') })

  // The file, not an artifact
  expect(await listArtifacts(window)).toEqual([])

  // Excel: both sheets
  await card(window, 'numbers.xlsx').getByRole('button', { name: 'Open', exact: true }).click()
  const office = window.frameLocator('[data-testid="deliverable-office-frame"]')
  await expect(window.getByText('2 sheets')).toBeVisible()
  await expect(office.getByRole('heading', { name: 'Sales' })).toBeVisible()
  await expect(office.getByRole('heading', { name: 'Costs' })).toBeVisible()
  await expect(office.getByText('1500').first()).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('art44-xlsx.png') })
  await window.keyboard.press('Escape')

  // Word: headings and a table; Reveal; Save as artifact makes a doc with its headings
  await card(window, 'report.docx').getByRole('button', { name: 'Open', exact: true }).click()
  await expect(office.getByRole('heading', { name: 'Quarterly report' })).toBeVisible()
  await expect(office.getByRole('heading', { name: 'Details' })).toBeVisible()
  await expect(office.getByRole('cell', { name: 'Region' })).toBeVisible()
  await expect(window.getByTestId('deliverable-reveal')).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('art44-docx.png') })
  await window.getByTestId('deliverable-save-artifact').click()
  await expect(window.getByText('Saved as a creation')).toBeVisible()
  const artifacts = await listArtifacts(window)
  expect(artifacts).toHaveLength(1)
  expect(artifacts[0]!.type).toBe('doc')
  const version = await window.evaluate(async (id) => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return api.getArtifactVersion(workspace!.id, id)
  }, artifacts[0]!.id)
  if ('error' in version) throw new Error('The new doc could not be read')
  expect(version.content).toMatch(/^#{1,2} Quarterly report$/m)
  expect(version.content).toMatch(/^#{1,3} Details$/m)
  await window.screenshot({ path: test.info().outputPath('art44-saved.png') })
  await window.keyboard.press('Escape')

  // PowerPoint from the link in the answer: the file-link menu's Preview here shows each slide
  await window.getByRole('link', { name: 'deck.pptx' }).click()
  await window.getByRole('menuitem', { name: 'Preview here' }).click()
  await expect(window.getByText('3 slides')).toBeVisible()
  await expect(office.getByRole('heading', { name: 'Slide 3 title' })).toBeVisible()
  await expect(office.locator('section.slide')).toHaveCount(3)
  await window.screenshot({ path: test.info().outputPath('art44-pptx.png') })
  await window.keyboard.press('Escape')

  // The damaged file: the designed error with Open in system app
  await card(window, 'broken.pptx').getByRole('button', { name: 'Open', exact: true }).click()
  const error = window.getByTestId('deliverable-office-error')
  await expect(error).toContainText("Can't preview this file")
  await error.getByRole('button', { name: 'Open in system app' }).click()
  await expect.poll(() => app.evaluate(() => (globalThis as { __opened?: string[] }).__opened ?? [])).toContainEqual(expect.stringContaining('broken.pptx'))
  await window.screenshot({ path: test.info().outputPath('art44-broken.png') })
  await window.keyboard.press('Escape')

  // One that is not there any more is not damaged, and there is nothing to open elsewhere
  rmSync(pptx)
  await window.getByRole('link', { name: 'deck.pptx' }).click()
  await window.getByRole('menuitem', { name: 'Preview here' }).click()
  await expect(error).toContainText(`There is no file at ${pptx}.`)
  await expect(error.getByRole('button')).toHaveCount(0)

  expect(pageErrors).toEqual([])
})
