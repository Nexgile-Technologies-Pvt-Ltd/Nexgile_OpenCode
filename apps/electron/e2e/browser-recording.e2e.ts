/**
 * BRW-08 (issue #134): GIF, video and trace recording of a browser.
 *
 * The agent traces a short visit, records a WebM video with a chapter card and then a GIF; the
 * files play (checked in a separate Chromium: the GIF decodes to several frames, the video loads
 * with a picture), the trace folder holds its viewer, HAR and pictures, and the steps link the
 * files. Then the user records a GIF from the toolbar: it pauses while they have taken over the
 * browser, goes on when they give it back, and Stop saves it with a link in the step rail.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { chromium } from 'playwright'
import { expect, test } from './support/fixtures'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'
import { startSiteServer, type SiteServer } from './support/site-server'

const MODEL = 'fake-model'
let llm: ScriptedLlmServer | undefined
let site: SiteServer | undefined

test.afterEach(async () => {
  await llm?.close()
  await site?.close()
  llm = undefined
  site = undefined
})

const pause = (ms: number) => () => new Promise<void>(resolve => setTimeout(resolve, ms))

/** The path after `prefix` on a line of a tool result. */
function pathAfter(result: string | undefined, prefix: string): string {
  const line = (result ?? '').split('\n').find(l => l.includes(prefix))
  const match = line ? new RegExp(`${prefix}\\s*(\\S+)`).exec(line) : null
  if (!match) throw new Error(`No "${prefix}" in: ${result}`)
  return match[1]!
}

/** The frames of a GIF: its image descriptors, walking the blocks. */
function gifFrameCount(gif: Buffer): number {
  let at = 13
  const flags = gif[10]!
  if (flags & 0x80) at += 3 * (1 << ((flags & 7) + 1))
  const skipSubBlocks = () => { while (gif[at]! !== 0) at += gif[at]! + 1; at += 1 }
  let frames = 0
  while (at < gif.length) {
    const block = gif[at]!
    if (block === 0x3b) break
    if (block === 0x21) { at += 2; skipSubBlocks(); continue }
    if (block !== 0x2c) throw new Error(`Unexpected GIF block 0x${block.toString(16)} at ${at}`)
    frames += 1
    const local = gif[at + 9]!
    at += 10
    if (local & 0x80) at += 3 * (1 << ((local & 7) + 1))
    at += 1 // LZW minimum code size
    skipSubBlocks()
  }
  return frames
}

/** How a separate Chromium plays the files: the picture of a GIF and of a video. */
async function playInChromium(gif: Buffer, webm: Buffer): Promise<{ gifWidth: number; videoWidth: number; videoHeight: number }> {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.setContent('<!doctype html><body></body>')
    return await page.evaluate(async ({ gifB64, webmB64 }) => {
      const bytes = (b64: string) => Uint8Array.from(atob(b64), c => c.charCodeAt(0))
      const img = new Image()
      img.src = `data:image/gif;base64,${gifB64}`
      await img.decode()
      const video = document.createElement('video')
      video.muted = true
      video.src = URL.createObjectURL(new Blob([bytes(webmB64)], { type: 'video/webm' }))
      await new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => resolve()
        video.onerror = () => reject(new Error(`video error ${video.error?.code}`))
      })
      return { gifWidth: img.naturalWidth, videoWidth: video.videoWidth, videoHeight: video.videoHeight }
    }, { gifB64: gif.toString('base64'), webmB64: webm.toString('base64') })
  } finally {
    await browser.close()
  }
}

async function openSteps(window: Page) {
  const stepsButton = window.getByRole('button', { name: 'Steps: what the agent did in this session' })
  if (!(await stepsButton.isVisible().catch(() => false))) await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(stepsButton).toBeVisible({ timeout: 30_000 })
  if ((await stepsButton.getAttribute('aria-pressed')) !== 'true') await stepsButton.click()
  const rail = window.locator('[data-browser-steps]')
  await expect(rail).toBeVisible()
  return rail
}

test('the agent records a video with chapters, a GIF and a trace; the user records a GIF that pauses while they drive (BRW-08)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const home = `${site.allowedOrigin}/home`
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', home] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['start-tracing'] } },
      { toolPattern: /browser_tool$/, arguments: { command: 'start-video webm --name home tour' } },
      { toolPattern: /browser_tool$/, arguments: { command: 'video-chapter "The home page" --description "What a visitor sees first" --duration 800' }, before: pause(600) },
      { toolPattern: /browser_tool$/, arguments: { command: ['scroll', 'down', '200'] }, before: pause(600) },
      { toolPattern: /browser_tool$/, arguments: { command: ['stop-video'] }, before: pause(1200) },
      { toolPattern: /browser_tool$/, arguments: { command: ['stop-tracing'] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['start-video'] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['scroll', 'up', '200'] }, before: pause(800) },
      { toolPattern: /browser_tool$/, arguments: { command: ['stop-video'] }, before: pause(1200) },
    ],
    finalReply: 'Recorded.',
  })

  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await sendMessage(window, 'Record a short tour of the home page')
  await expect.poll(() => llm!.toolResult(10), { timeout: 120_000 }).toBeDefined()

  // The video, with its chapter in the JSON beside it
  expect(llm.toolResult(3)).toContain('Video recording started')
  expect(llm.toolResult(4)).toContain('Chapter "The home page" added')
  const webmPath = pathAfter(llm.toolResult(6), 'Recording saved:')
  expect(webmPath).toMatch(/home-tour\.webm$/)
  expect(webmPath).toContain(join('browser', 'artifacts'))
  const sidecar = JSON.parse(readFileSync(`${webmPath}.json`, 'utf8'))
  expect(sidecar.chapters).toEqual([expect.objectContaining({ title: 'The home page', description: 'What a visitor sees first', durationMs: 800 })])

  // The trace: viewer, HAR, steps with pictures
  const viewer = pathAfter(llm.toolResult(7), 'Trace saved:')
  expect(viewer).toMatch(/index\.html$/)
  const traceDir = dirname(viewer)
  const har = JSON.parse(readFileSync(join(traceDir, 'trace.har'), 'utf8'))
  expect(har.log.version).toBe('1.2')
  const traced = JSON.parse(readFileSync(join(traceDir, 'steps.json'), 'utf8')).steps as Array<{ label: string; screenshot?: string }>
  const scrolled = traced.find(s => s.label === 'Scroll down')
  expect(scrolled?.screenshot).toBeTruthy()
  expect(existsSync(join(traceDir, scrolled!.screenshot!))).toBe(true)
  expect(readFileSync(viewer, 'utf8')).toContain('Scroll down')

  // The GIF
  const gifPath = pathAfter(llm.toolResult(10), 'Recording saved:')
  expect(gifPath).toMatch(/\.gif$/)
  const gif = readFileSync(gifPath)
  expect(gif.subarray(0, 6).toString('latin1')).toBe('GIF89a')
  const played = await playInChromium(gif, readFileSync(webmPath))
  expect(gifFrameCount(gif)).toBeGreaterThan(1)
  expect(played.gifWidth).toBeGreaterThan(100)
  expect(played.videoWidth).toBeGreaterThan(100)
  expect(played.videoHeight).toBeGreaterThan(50)

  // The steps link the files
  const rail = await openSteps(window)
  await expect(rail.locator('li', { hasText: 'Start a video recording' })).toHaveAttribute('data-step-status', 'ok')
  await expect(rail.locator('li', { hasText: 'Chapter “The home page”' })).toHaveAttribute('data-step-status', 'ok')
  const savedSteps = rail.locator('li', { hasText: 'Save the recording' })
  await expect(savedSteps).toHaveCount(2)
  await expect(savedSteps.nth(0).getByRole('button', { name: 'Open the recording' })).toHaveAttribute('title', webmPath)
  await expect(savedSteps.nth(1).getByRole('button', { name: 'Open the recording' })).toHaveAttribute('title', gifPath)
  await expect(rail.locator('li', { hasText: 'Save the trace' }).getByRole('button', { name: 'Replay the trace' })).toHaveAttribute('title', viewer)

  // The user records a GIF from the toolbar
  const recordButton = window.getByRole('button', { name: 'Record a GIF of this session' })
  await recordButton.click()
  const status = window.locator('[data-browser-record]')
  await expect(status).toHaveAttribute('data-browser-record', 'recording', { timeout: 15_000 })
  await expect(status).toContainText('· recording')
  await expect(rail.locator('li', { hasText: 'You started a GIF recording' })).toHaveAttribute('data-step-status', 'note')
  await window.waitForTimeout(1_500)

  // Paused while the user has the browser: the time stands still
  const bar = window.locator('[data-browser-session-bar]')
  await bar.getByRole('button', { name: 'Take over' }).click()
  await expect(status).toHaveAttribute('data-browser-record', 'paused')
  await expect(status).toContainText('paused while you drive')
  const pausedAt = await status.locator('[data-browser-record-time]').textContent()
  await window.waitForTimeout(2_200)
  expect(await status.locator('[data-browser-record-time]').textContent()).toBe(pausedAt)
  await bar.getByRole('button', { name: 'Give back' }).click()
  await expect(status).toHaveAttribute('data-browser-record', 'recording')
  await window.waitForTimeout(1_000)

  await window.getByRole('button', { name: 'Stop recording and save the GIF' }).click()
  await expect(window.getByText('Recording saved').first()).toBeVisible({ timeout: 15_000 })
  await expect(recordButton).toBeVisible()
  const userSaved = rail.locator('li', { hasText: 'Recording saved' }).last()
  await expect(userSaved).toHaveAttribute('data-step-status', 'note')
  const userGif = await userSaved.getByRole('button', { name: 'Open the recording' }).getAttribute('title')
  expect(userGif).toMatch(/\.gif$/)
  const userGifBytes = readFileSync(userGif!)
  expect(userGifBytes.subarray(0, 6).toString('latin1')).toBe('GIF89a')
  expect(gifFrameCount(userGifBytes)).toBeGreaterThanOrEqual(1)
  // About 2.5 s recorded; the 2 s the user drove are left out
  const userSidecar = JSON.parse(readFileSync(`${userGif}.json`, 'utf8'))
  expect(userSidecar.durationMs).toBeGreaterThan(1_500)
  expect(userSidecar.durationMs).toBeLessThan(4_200)

  // The link opens the file (the system's opener is stubbed)
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as { __openedPaths?: string[] }).__openedPaths = opened
    shell.openPath = async (path: string) => { opened.push(path); return '' }
  })
  await userSaved.getByRole('button', { name: 'Open the recording' }).click()
  await expect.poll(() => app.evaluate(() => (globalThis as { __openedPaths?: string[] }).__openedPaths ?? [])).toEqual([userGif])
  expect(pageErrors).toEqual([])
})
