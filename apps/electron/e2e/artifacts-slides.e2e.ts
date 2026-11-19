/**
 * Slides (ART-33, #266), end to end, on the deck of canvas-outputs.e2e.ts.
 *
 * Until the artifact tools (ART-13) and the artifact viewer (ART-16) are on main, the deck reaches
 * the slides viewer from a ```slides block (View Fullscreen); the viewer is the one a `slides`
 * artifact opens in. The test checks:
 * - the filmstrip lists the 3 slides, with each slide's id;
 * - Present is fullscreen and keyboard operable (arrows, Esc), and its live status names the slide;
 * - the speaker-notes toggle;
 * - PowerPoint export has 3 slides (unzipped and counted), PDF export has 3 pages;
 * - light and dark screenshots of the viewer.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import type { ElectronApplication } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'

const DECK = {
  title: 'Launch plan',
  theme: 'light',
  footer: 'Nexgile',
  slides: [
    { id: 'intro', layout: 'title', title: 'Launch plan', subtitle: 'November 2026', notes: 'Open with the customer story.' },
    { title: 'Highlights', bullets: ['Beta signups doubled', 'Two design partners', { text: 'Globex and Initech', level: 2 }] },
    { title: 'Signups by week', chart: { chart: 'bar', labels: ['W1', 'W2', 'W3'], series: [{ name: 'Signups', values: [120, 180, 260] }], showValues: true }, notes: 'Growth came from the waitlist.' },
  ],
}

const DECK_PROMPT = 'Make me a launch deck SLIDES_E2E'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Done.',
    respond: body => {
      if (lastUserText(body).includes(DECK_PROMPT)) return { content: `Here is the deck.\n\n\`\`\`slides\n${JSON.stringify(DECK, null, 2)}\n\`\`\`\n` }
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

async function saveDownloadsTo(app: ElectronApplication, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true })
  await app.evaluate(({ session, BrowserWindow }, target) => {
    const sessions = new Set([session.defaultSession, ...BrowserWindow.getAllWindows().map(w => w.webContents.session)])
    for (const ses of sessions) {
      ses.on('will-download', (_event, item) => item.setSavePath(`${target}/${item.getFilename()}`))
    }
  }, dir)
}

async function waitForFile(dir: string, suffix: string): Promise<string> {
  let found: string | undefined
  await expect.poll(() => {
    found = readdirSync(dir).find(name => name.endsWith(suffix))
    return found && existsSync(join(dir, found)) && readFileSync(join(dir, found)).length > 0
  }, { timeout: 30_000 }).toBeTruthy()
  return join(dir, found!)
}

test('slides viewer: filmstrip, Present, notes, PowerPoint with 3 slides and a 3-page PDF (ART-33)', async ({ launch, profile }, testInfo) => {
  test.setTimeout(240_000)
  const running = await launch()
  const { window, app } = running
  const downloads = join(profile.home, 'Downloads-e2e')
  await saveDownloadsTo(app, downloads)

  await completeOnboardingWithFakeLlm(window, llm)
  await sendPrompt(window, DECK_PROMPT)
  const deck = window.getByTestId('slides-block')
  await expect(deck).toBeVisible({ timeout: 90_000 })

  // The viewer: 3 slides in the filmstrip, each with its id
  await deck.getByRole('button', { name: 'View Fullscreen' }).first().click()
  const viewer = window.getByTestId('slides-viewer')
  await expect(viewer).toBeVisible()
  await expect(viewer).toHaveAttribute('data-slide-count', '3')
  const filmstrip = viewer.getByTestId('slides-filmstrip')
  await expect(filmstrip.getByRole('button')).toHaveCount(3)
  expect(await filmstrip.getByRole('button').evaluateAll(buttons => buttons.map(b => b.getAttribute('data-slide-id')))).toEqual(['intro', 'slide-2', 'slide-3'])
  await expect(viewer.getByTestId('slides-position')).toHaveText('Slide 1 of 3: Launch plan')
  await expect(viewer.getByText('Open with the customer story.')).toBeVisible()

  // Keyboard and the filmstrip move between slides; the position is a live status
  await window.keyboard.press('ArrowRight')
  await expect(viewer.getByTestId('slides-position')).toHaveText('Slide 2 of 3: Highlights')
  await filmstrip.getByRole('button', { name: 'Slide 3: Signups by week' }).click()
  await expect(filmstrip.getByRole('button', { name: 'Slide 3: Signups by week' })).toHaveAttribute('aria-current', 'true')
  await expect(viewer.getByText('Growth came from the waitlist.')).toBeVisible()
  await expect(viewer.getByTestId('slides-position')).toHaveAttribute('role', 'status')

  // Speaker notes toggle
  const notesToggle = viewer.getByRole('button', { name: 'Speaker notes' })
  await expect(notesToggle).toHaveAttribute('aria-pressed', 'true')
  await notesToggle.click()
  await expect(viewer.getByTestId('slides-notes')).toHaveCount(0)
  await notesToggle.click()
  await expect(viewer.getByTestId('slides-notes')).toBeVisible()

  // Light and dark baselines of the viewer
  await window.screenshot({ path: testInfo.outputPath('slides-viewer-light.png') })
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await window.waitForTimeout(400)
  await window.screenshot({ path: testInfo.outputPath('slides-viewer-dark.png') })
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'system' })

  // Exports: PowerPoint with 3 slides
  await viewer.getByRole('button', { name: 'Export' }).click()
  await window.getByRole('menuitem', { name: 'Download PowerPoint (.pptx)' }).click()
  const pptx = unzipSync(new Uint8Array(readFileSync(await waitForFile(downloads, '.pptx'))))
  expect(Object.keys(pptx).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))).toHaveLength(3)

  // PDF: one page a slide, printed on the slide's size
  const pdfPath = join(downloads, 'Launch-plan.pdf')
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: target })) as typeof dialog.showSaveDialog
  }, pdfPath)
  await viewer.getByRole('button', { name: 'Export' }).click()
  await window.getByRole('menuitem', { name: 'Download PDF' }).click()
  const pdf = readFileSync(await waitForFile(downloads, '.pdf')).toString('latin1')
  expect(pdf.startsWith('%PDF-')).toBe(true)
  expect(pdf.match(/\/Type\s*\/Page(?!s)/g)).toHaveLength(3)
  // 13.333 x 7.5 in = 960 x 540 pt
  expect(pdf).toMatch(/\/MediaBox\s*\[\s*0\s+0\s+960(\.\d+)?\s+540(\.\d+)?\s*\]/)

  // Present: fullscreen, arrows, Esc; the status names the slide for screen readers
  await viewer.getByRole('button', { name: 'Present' }).click()
  const presenter = window.getByTestId('slide-presenter')
  await expect(presenter).toBeVisible()
  const status = presenter.getByTestId('presenter-position')
  await expect(status).toHaveAttribute('role', 'status')
  await expect(status).toHaveAttribute('aria-live', 'polite')
  await expect(status).toHaveText('Slide 3 of 3: Signups by week')
  await window.keyboard.press('ArrowLeft')
  await expect(status).toHaveText('Slide 2 of 3: Highlights')
  await window.keyboard.press('Home')
  await expect(status).toHaveText('Slide 1 of 3: Launch plan')
  await window.screenshot({ path: testInfo.outputPath('slides-present.png') })
  await window.keyboard.press('Escape')
  await expect(presenter).toBeHidden()
  await expect(deck.getByText('Slide 1 of 3')).toBeVisible()

  expect(running.pageErrors).toEqual([])
})
