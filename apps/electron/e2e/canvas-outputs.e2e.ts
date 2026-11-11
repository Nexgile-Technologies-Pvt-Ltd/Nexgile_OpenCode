/**
 * CW-19: the agent produces slides and designs on a canvas (gap analysis E10-3, issue #72).
 *
 * The fake model answers with a ```slides block and then a ```design block. The test checks the
 * deck renders in the chat, can be paged, presented and opened fullscreen with speaker notes,
 * and exports a real .pptx (with the chart rasterized as a picture); and that the design shows
 * its frames, opens on the pan/zoom canvas and exports a PNG.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import type { ElectronApplication } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'

const DECK = {
  title: 'Launch plan',
  theme: 'light',
  footer: 'Nexgile',
  slides: [
    { layout: 'title', title: 'Launch plan', subtitle: 'November 2026', notes: 'Open with the customer story.' },
    { title: 'Highlights', bullets: ['Beta signups doubled', 'Two design partners', { text: 'Globex and Initech', level: 2 }] },
    { title: 'Signups by week', chart: { chart: 'bar', labels: ['W1', 'W2', 'W3'], series: [{ name: 'Signups', values: [120, 180, 260] }], showValues: true }, notes: 'Growth came from the waitlist.' },
  ],
}

const DESIGN = {
  title: 'Launch banner',
  theme: 'dark',
  frames: [
    {
      name: 'Social post',
      preset: 'social-square',
      elements: [
        { type: 'shape', shape: 'roundRect', x: 60, y: 60, w: 960, h: 960, fill: '#1E293B', radius: 48 },
        { type: 'text', x: 120, y: 160, w: 840, h: 260, text: 'Nexgile Code 1.0', fontSize: 110, bold: true, color: '#F8FAFC' },
        { type: 'shape', shape: 'roundRect', x: 120, y: 820, w: 360, h: 100, fill: '#818CF8', radius: 50, text: 'Download', textColor: '#0F172A', fontSize: 36 },
      ],
    },
    { name: 'Web header', preset: 'social-landscape', background: '#4F46E5', elements: [{ type: 'text', x: 60, y: 200, w: 1080, h: 200, text: 'Ship faster', fontSize: 96, bold: true, color: '#FFFFFF' }] },
  ],
}

const DECK_PROMPT = 'Make me a launch deck'
const DESIGN_PROMPT = 'Now design a launch banner'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Done.',
    respond: body => {
      const text = lastUserText(body)
      if (text.includes(DECK_PROMPT)) return { content: `Here is the deck.\n\n\`\`\`slides\n${JSON.stringify(DECK, null, 2)}\n\`\`\`\n` }
      if (text.includes(DESIGN_PROMPT)) return { content: `Here is the banner.\n\n\`\`\`design\n${JSON.stringify(DESIGN, null, 2)}\n\`\`\`\n` }
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

/** Saves every download of the app's windows into `dir` instead of asking where. */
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
  }, { timeout: 20_000 }).toBeTruthy()
  return join(dir, found!)
}

test('renders an agent slide deck with presenter, notes and PowerPoint export, and a design canvas (CW-19)', async ({ launch, profile }, testInfo) => {
  const running = await launch()
  const { window, app } = running
  const downloads = join(profile.home, 'Downloads-e2e')
  await saveDownloadsTo(app, downloads)

  await completeOnboardingWithFakeLlm(window, llm)
  await sendPrompt(window, DECK_PROMPT)

  // The deck renders in the chat: title, current slide, thumbnails.
  const deck = window.getByTestId('slides-block')
  await expect(deck).toBeVisible({ timeout: 90_000 })
  await expect(deck.getByText('Launch plan', { exact: true })).toBeVisible()
  await expect(deck.getByText('Slide 1 of 3')).toBeVisible()
  await expect(deck.getByRole('img', { name: 'Launch plan' }).first()).toBeVisible()
  await deck.getByRole('tab', { name: 'Slide 2: Highlights' }).click()
  await expect(deck.getByText('Slide 2 of 3')).toBeVisible()
  await testInfo.attach('slides-block.png', { body: await deck.screenshot(), contentType: 'image/png' })

  // Present: full-window, arrow keys advance, Escape ends on the slide reached.
  await deck.getByRole('button', { name: 'Present' }).click()
  const presenter = window.getByTestId('slide-presenter')
  await expect(presenter).toBeVisible()
  await expect(presenter.getByText('Slide 2 of 3')).toBeAttached()
  await window.keyboard.press('ArrowRight')
  await expect(presenter.getByText('Slide 3 of 3')).toBeAttached()
  await testInfo.attach('presenter.png', { body: await window.screenshot(), contentType: 'image/png' })
  await window.keyboard.press('Escape')
  await expect(presenter).toBeHidden()
  await expect(deck.getByText('Slide 3 of 3')).toBeVisible()

  // Fullscreen viewer shows the speaker notes of the current slide.
  await deck.getByRole('button', { name: 'View Fullscreen' }).first().click()
  await expect(window.getByText('Growth came from the waitlist.')).toBeVisible()
  await window.keyboard.press('ArrowLeft')
  await expect(window.getByText('No speaker notes for this slide.')).toBeVisible()
  await testInfo.attach('slides-fullscreen.png', { body: await window.screenshot(), contentType: 'image/png' })
  await window.keyboard.press('Escape')

  // Export to PowerPoint: a real .pptx with three slides, the notes and the chart as a picture.
  await deck.getByRole('button', { name: 'Export' }).click()
  await window.getByRole('menuitem', { name: 'Download PowerPoint (.pptx)' }).click()
  const pptxPath = await waitForFile(downloads, '.pptx')
  const pptx = unzipSync(new Uint8Array(readFileSync(pptxPath)))
  expect(Object.keys(pptx).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))).toHaveLength(3)
  expect(strFromU8(pptx['ppt/slides/slide2.xml']!)).toContain('<a:t>Beta signups doubled</a:t>')
  expect(strFromU8(pptx['ppt/notesSlides/notesSlide1.xml']!)).toContain('Open with the customer story.')
  const chartPng = pptx['ppt/media/image1.png']
  expect(chartPng).toBeDefined()
  expect(Array.from(chartPng!.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47])

  // A design: frames side by side, the pan/zoom canvas, PNG export of the selected frame.
  await sendPrompt(window, DESIGN_PROMPT)
  const design = window.getByTestId('design-block')
  await expect(design).toBeVisible({ timeout: 90_000 })
  await expect(design.getByText('Frames: 2')).toBeVisible()
  await design.getByRole('button', { name: 'Select frame Web header' }).click()
  await expect(design.getByRole('button', { name: 'Select frame Web header' })).toHaveAttribute('aria-pressed', 'true')
  await testInfo.attach('design-block.png', { body: await design.screenshot(), contentType: 'image/png' })

  await design.getByRole('button', { name: 'Open canvas' }).click()
  await expect(window.getByTestId('design-canvas')).toBeVisible()
  await expect(window.getByRole('dialog').getByText('Web header · 1200×630')).toBeVisible()
  await window.waitForTimeout(400) // let zoom-to-fit settle before the screenshot
  await testInfo.attach('design-canvas.png', { body: await window.screenshot(), contentType: 'image/png' })
  await window.keyboard.press('Escape')

  await design.getByRole('button', { name: 'Export' }).click()
  await window.getByRole('menuitem', { name: 'Download frame as PNG' }).click()
  const pngPath = await waitForFile(downloads, 'Web-header.png')
  const png = readFileSync(pngPath)
  expect(Array.from(png.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47])
  // PNG IHDR: width and height at bytes 16..24, exported at 2x.
  expect(png.readUInt32BE(16)).toBe(2400)
  expect(png.readUInt32BE(20)).toBe(1260)

  expect(running.pageErrors).toEqual([])
})
