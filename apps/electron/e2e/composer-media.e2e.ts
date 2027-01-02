/**
 * The composer's media, as in Claude's: a pasted image shows as a thumbnail (click opens it, ×
 * removes it) and stays in the chat's draft; the mic dictates English into the box through the
 * connection's speech-to-text endpoint (else Whisper on this computer), with a menu for the
 * microphone.
 *
 * The microphone is Chromium's fake capture device playing a WAV file, so the app records real
 * audio. The fake model server answers the transcription (OpenAI-style, or DeepSeek's
 * `/v1/tools/asr`); set WHISPER_URL to an OpenAI-compatible speech-to-text server (and SPEECH_WAV to
 * a recording of SPEECH_TEXT) to transcribe for real. LOCAL_WHISPER_E2E=1 with SPEECH_WAV and
 * SPEECH_TEXT also runs Whisper on this computer (it downloads the model, about 80 MB).
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { clipboardImageSize, clipboardPng } from './support/clipboard'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer, type TranscriptionUpload } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, E2E_API_KEY } from './support/setup'

const SHOTS = process.env.COMPOSER_MEDIA_SHOTS
/** The image menu's "Open in …" names this OS's file manager, as the app does (`getFileManagerName`) */
const REVEAL = `Open in ${process.platform === 'darwin' ? 'Finder' : process.platform === 'win32' ? 'Explorer' : 'File Manager'}`

/** A WAV of a few rising tones (16-bit mono): sound for the level meter and the recorder. */
function toneWav(seconds = 6, rate = 16000): Buffer {
  const samples = seconds * rate
  const data = Buffer.alloc(samples * 2)
  for (let i = 0; i < samples; i++) {
    const t = i / rate
    const freq = 220 + 110 * Math.floor(t * 2)
    const envelope = 0.5 + 0.5 * Math.sin(2 * Math.PI * 2 * t)
    data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * freq * t) * envelope * 0.6 * 32767), i * 2)
  }
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

/** Chromium's fake microphone, playing `wav`. */
function fakeMicrophoneArgs(wav: string): string[] {
  return [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    `--use-file-for-fake-audio-capture=${wav}`,
    // macOS: the audio service's sandbox cannot read the WAV ("Failed to read …tone.wav as input to the fake device"),
    // so the microphone was silent; run the audio service in the browser process there (DSK-12)
    ...(process.platform === 'darwin' ? ['--disable-features=AudioServiceSandbox,AudioServiceOutOfProcess'] : []),
  ]
}

const FIXED_TRANSCRIPT = 'Summarize the quarterly report and list three risks.'

/** The transcript: the real speech-to-text server when one is given, else a fixed sentence. */
async function transcribe(upload: TranscriptionUpload): Promise<string> {
  const url = process.env.WHISPER_URL
  if (!url) return FIXED_TRANSCRIPT
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(upload.audio)], { type: upload.fileType }), upload.fileName)
  for (const [key, value] of Object.entries(upload.fields)) form.append(key, value)
  const response = await fetch(url, { method: 'POST', body: form })
  const body = await response.json() as { text: string }
  return body.text
}

async function copyImageToClipboard(app: ElectronApplication, colour: [number, number, number], width = 240, height = 150): Promise<void> {
  // Electron 44 left the main process's clipboard only `write()` with W3C ClipboardItems (DSK-17)
  await app.evaluate(async ({ clipboard, ClipboardItem, nativeImage }, { colour, width, height }) => {
    const pixels = Buffer.alloc(width * height * 4)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        const stripe = Math.floor(x / 30) % 2 === 0
        // BGRA
        pixels[i] = stripe ? colour[2] : 245
        pixels[i + 1] = stripe ? colour[1] : 245
        pixels[i + 2] = stripe ? colour[0] : 245
        pixels[i + 3] = 255
      }
    }
    const png = nativeImage.createFromBitmap(pixels, { width, height }).toPNG()
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
  }, { colour, width, height })
}

const composerInput = (window: Page) => window.locator('[contenteditable="true"]').first()
const imageTiles = (window: Page) => window.getByTestId('composer-image-attachment')

/** Every image tile's picture has decoded (a real thumbnail, not the placeholder icon). */
async function decodedWidths(window: Page): Promise<number[]> {
  return imageTiles(window).locator('img').evaluateAll(images => images.map(image => (image as HTMLImageElement).naturalWidth))
}

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm?.close()
})

test('a pasted image shows as a thumbnail, opens full size, is removed with ×, and stays in the draft', async ({ launch, profile }) => {
  llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model' })
  const running = await launch()
  const { window, app } = running
  await completeOnboardingWithFakeLlm(window, llm)
  await composerInput(window).click()
  await window.keyboard.type('hello')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByRole('paragraph').filter({ hasText: 'ok' }).first()).toBeVisible({ timeout: 60_000 })

  // Paste a screenshot (the OS clipboard, Ctrl+V or Cmd+V in the box)
  await copyImageToClipboard(app, [230, 80, 20])
  await composerInput(window).click()
  await window.keyboard.press('ControlOrMeta+V')
  await expect(imageTiles(window)).toHaveCount(1)
  await expect.poll(() => decodedWidths(window)).toEqual([240])
  await expect(window.getByTestId('composer-image-attachment-placeholder')).toHaveCount(0)
  if (SHOTS) await window.screenshot({ path: join(SHOTS, '01-pasted-thumbnail.png') })

  // A second one pasted with the box not focused lands in the same draft
  await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await copyImageToClipboard(app, [30, 110, 230], 120, 200)
  await window.keyboard.press('ControlOrMeta+V')
  await expect(imageTiles(window)).toHaveCount(2)
  await expect.poll(() => decodedWidths(window)).toEqual([240, 120])

  // Click opens it full size
  await imageTiles(window).first().click()
  const overlay = window.getByRole('dialog')
  await expect(overlay.locator('img').first()).toBeVisible()
  await expect.poll(() => overlay.locator('img').first().evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(240)
  const draftImage = overlay.getByTestId('image-preview-active')
  const draftPosition = overlay.getByRole('status', { name: 'Image position' })
  await expect(draftPosition).toHaveText('1/2')
  await overlay.getByRole('button', { name: 'Next item', exact: true }).click()
  await expect(draftPosition).toHaveText('2/2')
  await expect.poll(() => draftImage.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(120)
  await window.keyboard.press('ArrowLeft')
  await expect(draftPosition).toHaveText('1/2')
  await overlay.getByRole('button', { name: 'Show image 2' }).click()
  await expect(draftPosition).toHaveText('2/2')
  await overlay.getByRole('button', { name: 'Show image 1' }).click()
  await expect.poll(() => draftImage.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(240)
  if (SHOTS) await window.screenshot({ path: join(SHOTS, 'draft-image-gallery.png') })
  const toolbar = overlay.getByTestId('image-preview-toolbar')
  await expect(toolbar.locator(':scope > div').last()).toHaveCSS('-webkit-app-region', 'no-drag')
  await expect(toolbar).not.toContainText(profile.home)
  await expect(toolbar.getByRole('button', { name: 'Open options', exact: true })).toBeVisible()
  await expect.poll(() => toolbar.getByRole('button', { name: 'Download image' }).locator('svg').evaluate(icon => icon.getBoundingClientRect().width)).toBeGreaterThanOrEqual(16)
  await toolbar.getByRole('button', { name: 'Zoom presets' }).click()
  await window.getByRole('menuitem', { name: '150%', exact: true }).click()
  await expect(toolbar.getByRole('button', { name: 'Zoom presets' })).toHaveText('150%')
  await expect.poll(() => overlay.locator('img').first().evaluate(image => Math.round(image.getBoundingClientRect().width))).toBe(360)
  await toolbar.getByRole('button', { name: /^Zoom in/ }).click()
  await expect.poll(() => overlay.locator('img').first().evaluate(image => Math.round(image.getBoundingClientRect().width))).toBe(450)
  await toolbar.getByRole('button', { name: /^Zoom out/ }).click()
  await expect.poll(() => overlay.locator('img').first().evaluate(image => Math.round(image.getBoundingClientRect().width))).toBe(360)
  await toolbar.getByRole('button', { name: 'Reset to 100%' }).click()
  await expect(toolbar.getByRole('button', { name: 'Zoom presets' })).toHaveText('100%')
  await expect.poll(() => overlay.locator('img').first().evaluate(image => Math.round(image.getBoundingClientRect().width))).toBe(240)

  const downloaded = join(profile.home, 'downloaded-image.png')
  await app.evaluate(({ session }, path) => {
    session.defaultSession.once('will-download', (_event, item) => item.setSavePath(path))
  }, downloaded)
  await toolbar.getByRole('button', { name: 'Download image' }).click()
  // The file is there before its bytes are
  await expect.poll(() => (existsSync(downloaded) ? readFileSync(downloaded).subarray(1, 4).toString() : '')).toBe('PNG')

  await toolbar.getByRole('button', { name: 'Open in side panel' }).click()
  await expect(overlay).toHaveCount(0)
  const panel = window.getByRole('region', { name: 'Image side panel' })
  await expect(panel.locator('img').first()).toBeVisible()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1040, 800))
  await expect.poll(() => panel.getByTestId('image-preview-toolbar').evaluate(header => {
    const bounds = header.getBoundingClientRect()
    return [...header.querySelectorAll('button')].every(button => {
      const rect = button.getBoundingClientRect()
      return rect.left >= bounds.left && rect.right <= bounds.right + 1
    })
  })).toBe(true)
  await panel.getByRole('button', { name: /^Zoom in/ }).click()
  await expect(panel.getByRole('button', { name: 'Zoom presets' })).toHaveText('125%')
  await panel.getByRole('button', { name: 'Reset to 100%' }).click()
  await expect(panel.getByRole('button', { name: 'Zoom presets' })).toHaveText('100%')
  await panel.getByRole('button', { name: /^Zoom out/ }).click()
  await expect(panel.getByRole('button', { name: 'Zoom presets' })).toHaveText('80%')
  await panel.getByRole('button', { name: 'Reset to 100%' }).click()
  await expect(panel.getByRole('button', { name: 'Zoom presets' })).toHaveText('100%')
  await panel.getByRole('button', { name: 'Zoom presets' }).click()
  await window.getByRole('menuitem', { name: '150%', exact: true }).click()
  await expect(panel.getByRole('button', { name: 'Zoom presets' })).toHaveText('150%')
  await panel.getByRole('button', { name: 'Reset to 100%' }).click()
  await composerInput(window).fill('Draft beside the image')
  await expect(composerInput(window)).toHaveText('Draft beside the image')
  if (SHOTS) await window.screenshot({ path: join(SHOTS, 'image-side-panel.png') })
  await panel.getByRole('button', { name: 'Expand image' }).click()
  await expect(overlay.locator('img').first()).toBeVisible()
  if (SHOTS) await window.screenshot({ path: join(SHOTS, '02-image-opened.png') })
  await window.keyboard.press('Escape')
  await expect(overlay).toHaveCount(0)
  await expect(panel).toBeVisible()
  await panel.getByRole('button', { name: /Close/ }).click()
  await expect(panel).toHaveCount(0)

  // Both survive leaving the chat and coming back (the draft kept every pasted image)
  await window.locator('[data-tutorial="new-chat-button"]').first().click()
  await expect(imageTiles(window)).toHaveCount(0)
  await window.locator('[data-session-id] > button').filter({ hasText: 'ok' }).first().click()
  await expect(imageTiles(window)).toHaveCount(2)
  await expect.poll(() => decodedWidths(window)).toEqual([240, 120])

  // × removes one
  await imageTiles(window).first().hover()
  await window.getByRole('button', { name: /^Remove: pasted-image-1/ }).click()
  await expect(imageTiles(window)).toHaveCount(1)
  if (SHOTS) await window.screenshot({ path: join(SHOTS, '03-after-remove.png') })
  expect(running.pageErrors).toEqual([])
})

test('an image the page cannot decode falls back to its thumbnail, then to the file on disk', async ({ launch, profile }) => {
  llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model' })
  const running = await launch()
  const { window, app } = running
  await completeOnboardingWithFakeLlm(window, llm)
  await expect(composerInput(window)).toBeVisible()

  // A real PNG on disk, and its bytes
  const png = await app.evaluate(({ nativeImage }) => {
    const pixels = Buffer.alloc(80 * 50 * 4, 0)
    for (let i = 0; i < 80 * 50; i++) { pixels[i * 4] = 40; pixels[i * 4 + 1] = 160; pixels[i * 4 + 2] = 40; pixels[i * 4 + 3] = 255 }
    return nativeImage.createFromBitmap(pixels, { width: 80, height: 50 }).toPNG().toString('base64')
  })
  const onDisk = join(profile.home, 'chart.png')
  writeFileSync(onDisk, Buffer.from(png, 'base64'))

  // Into the focused chat's composer (no session named)
  await window.evaluate(({ png, onDisk }) => {
    globalThis.dispatchEvent(new CustomEvent('craft:add-attachments', {
      detail: {
        attachments: [
          // Bytes that do not decode, with a good thumbnail
          { type: 'image', path: 'broken.png', name: 'broken.png', mimeType: 'image/png', base64: 'bm90IGFuIGltYWdl', thumbnailBase64: png, size: 9 },
          // Nothing inline at all, only the file on this computer
          { type: 'image', path: onDisk, name: 'chart.png', mimeType: 'image/png', size: 100 },
        ],
      },
    }))
  }, { png, onDisk })
  await expect(imageTiles(window)).toHaveCount(2)
  await expect.poll(async () => (await decodedWidths(window)).every(width => width > 0)).toBe(true)
  await expect(window.getByTestId('composer-image-attachment-placeholder')).toHaveCount(0)
  await imageTiles(window).last().click()
  const toolbar = window.getByTestId('image-preview-toolbar')
  await expect(toolbar).toContainText('chart.png')
  await expect(toolbar).not.toContainText(profile.home)
  await toolbar.getByRole('button', { name: 'Open options' }).click()
  await window.getByRole('menuitem', { name: 'Copy path' }).click()
  // Copy path writes with navigator.clipboard.writeText, which is asynchronous: wait for the text to arrive
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(onDisk)
  await expect(window.getByRole('menu')).toHaveCount(0)
  await window.getByRole('button', { name: 'Previous item', exact: true }).click()
  await expect(window.getByRole('status', { name: 'Image position' })).toHaveText('1/2')
  await expect.poll(() => window.getByTestId('image-preview-active').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(80)
  await toolbar.getByRole('button', { name: /Close/ }).click()
  await expect(window.getByRole('dialog')).toHaveCount(0)

  // A large pasted image fits on opening, and the controls stay inside a narrow toolbar.
  await copyImageToClipboard(app, [30, 110, 230], 2400, 1500)
  await composerInput(window).click()
  await window.keyboard.press('ControlOrMeta+V')
  await expect(imageTiles(window)).toHaveCount(3)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(720, 700))
  await imageTiles(window).last().click()
  const overlay = window.getByRole('dialog')
  await expect(overlay.getByTestId('image-preview-active')).toBeVisible()
  await expect(overlay.getByRole('status', { name: 'Image position' })).toHaveText('3/3')
  await expect.poll(() => overlay.getByTestId('image-preview-active').evaluate(image => {
    const bounds = image.getBoundingClientRect()
    return bounds.width <= globalThis.innerWidth && bounds.height <= globalThis.innerHeight - 96
  })).toBe(true)
  expect(await toolbar.evaluate(header => {
    const bounds = header.getBoundingClientRect()
    return [...header.querySelectorAll('button')].every(button => {
      const rect = button.getBoundingClientRect()
      return rect.left >= bounds.left && rect.right <= bounds.right + 1
    })
  })).toBe(true)
  if (SHOTS) await window.screenshot({ path: join(SHOTS, 'image-narrow-toolbar.png') })
  expect(running.pageErrors).toEqual([])
})

test('generated image previews use the same gallery controls', async ({ launch, profile }) => {
  const paths = [join(profile.home, 'generated-first.png'), join(profile.home, 'generated-second.png')]
  llm = await startFakeLlmServer({
    reply: '```image-preview\n' + JSON.stringify({ title: 'Generated gallery test', items: paths.map((src, index) => ({ src, label: `Generated ${index + 1}` })) }) + '\n```',
    model: 'fake-model',
  })
  const running = await launch()
  const { window, app } = running
  await completeOnboardingWithFakeLlm(window, llm)
  for (const [index, path] of paths.entries()) {
    await copyImageToClipboard(app, [30, 110, 230], index === 0 ? 240 : 120, 150)
    const png = await clipboardPng(app)
    if (!png) throw new Error('The clipboard holds no image')
    writeFileSync(path, png)
  }
  await composerInput(window).fill('Show the generated image previews')
  await window.getByRole('button', { name: 'Send message' }).click()
  await window.getByRole('img', { name: 'Generated 1', exact: true }).click()
  const overlay = window.getByRole('dialog', { name: 'Image preview' })
  const image = overlay.getByTestId('image-preview-active')
  const position = overlay.getByRole('status', { name: 'Image position' })
  await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(240)
  await expect(position).toHaveText('1/2')
  await expect(overlay.getByRole('group', { name: 'Image thumbnails' }).getByRole('button')).toHaveCount(2)
  await overlay.getByRole('button', { name: 'Next item', exact: true }).click()
  await expect(position).toHaveText('2/2')
  await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(120)
  await window.keyboard.press('ArrowLeft')
  await expect(position).toHaveText('1/2')
  await overlay.getByRole('button', { name: 'Show image 2' }).click()
  await expect(position).toHaveText('2/2')
  await overlay.getByRole('button', { name: 'Previous item', exact: true }).click()
  await expect(position).toHaveText('1/2')
  await expect(image).toHaveCSS('cursor', 'default')
  if (SHOTS) await window.screenshot({ path: join(SHOTS, 'generated-image-gallery.png') })
  expect(running.pageErrors).toEqual([])
})

test('sent images open as a message gallery with previous and next controls', async ({ launch }) => {
  llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model' })
  const running = await launch()
  const { window, app } = running
  await completeOnboardingWithFakeLlm(window, llm)
  for (const width of [240, 120, 300]) {
    await copyImageToClipboard(app, [30, 110, 230], width, 150)
    await composerInput(window).click()
    await window.keyboard.press('ControlOrMeta+V')
    await expect.poll(() => decodedWidths(window)).toContain(width)
  }
  await composerInput(window).fill('Compare these three images')
  await window.getByRole('button', { name: 'Send message' }).click()
  const sentImages = window.locator('[class~="group/user-message"] img')
  await expect(sentImages).toHaveCount(3)
  await expect(window.getByRole('paragraph').filter({ hasText: /^ok$/ })).toHaveCount(1)

  // A later message must not become part of the first message's gallery.
  await copyImageToClipboard(app, [230, 80, 20], 90, 90)
  await composerInput(window).click()
  await window.keyboard.press('ControlOrMeta+V')
  await expect(imageTiles(window)).toHaveCount(1)
  await composerInput(window).fill('Separate image')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(sentImages).toHaveCount(4)
  await expect(window.getByRole('paragraph').filter({ hasText: /^ok$/ })).toHaveCount(2)

  await sentImages.nth(1).click()
  const overlay = window.getByRole('dialog', { name: 'Image preview' })
  const image = overlay.getByTestId('image-preview-active')
  const previous = overlay.getByRole('button', { name: 'Previous item', exact: true })
  const next = overlay.getByRole('button', { name: 'Next item', exact: true })
  const thumbnails = overlay.getByRole('group', { name: 'Image thumbnails' })
  const position = overlay.getByRole('status', { name: 'Image position' })
  const width = () => image.evaluate(element => (element as HTMLImageElement).naturalWidth)
  await expect.poll(width).toBe(120)
  await image.hover()
  await expect(image).toHaveCSS('cursor', 'default')
  // A press is none yet: the hand closes once it pulls the picture
  const held = (await image.boundingBox())!
  const middle = { x: held.x + held.width / 2, y: held.y + held.height / 2 }
  await window.mouse.down()
  await window.mouse.move(middle.x + 20, middle.y)
  await expect(image).toHaveCSS('cursor', 'grabbing')
  await window.mouse.move(middle.x, middle.y)
  await window.mouse.up()
  await expect(image).toHaveCSS('cursor', 'default')
  await expect(position).toHaveText('2/3')
  await expect(thumbnails.getByRole('button')).toHaveCount(3)
  await expect.poll(() => thumbnails.locator('img').evaluateAll(images => images.map(img => (img as HTMLImageElement).naturalWidth))).toEqual([240, 120, 300])
  await expect(thumbnails.getByRole('button', { name: 'Show image 2' })).toHaveAttribute('aria-current', 'true')
  await expect(overlay.getByTestId('image-preview-toolbar').getByRole('button', { name: 'Previous item' })).toHaveCount(0)
  await window.keyboard.press('Shift+ArrowRight')
  await expect(position).toHaveText('2/3')
  await window.keyboard.press('ArrowLeft')
  await expect.poll(width).toBe(240)
  await window.keyboard.press('ArrowRight')
  await expect.poll(width).toBe(120)
  await expect(previous).toBeEnabled()
  await expect(next).toBeEnabled()
  await previous.click()
  await expect.poll(width).toBe(240)
  await expect(previous).toBeDisabled()
  await next.click()
  await expect.poll(width).toBe(120)
  await next.click()
  await expect.poll(width).toBe(300)
  await expect(next).toBeDisabled()
  await expect(position).toHaveText('3/3')
  await window.keyboard.press('ArrowRight')
  await expect(position).toHaveText('3/3')
  await window.keyboard.press('ArrowLeft')
  await expect.poll(width).toBe(120)
  await expect(position).toHaveText('2/3')
  await thumbnails.getByRole('button', { name: 'Show image 1' }).click()
  await expect.poll(width).toBe(240)
  await window.keyboard.press('ArrowLeft')
  await expect(position).toHaveText('1/3')
  await window.keyboard.press('ArrowRight')
  await expect.poll(width).toBe(120)
  await thumbnails.getByRole('button', { name: 'Show image 3' }).click()
  await expect.poll(width).toBe(300)

  // Arrows sit at opposite sides of the image, above the visible bottom strip.
  const leftBounds = (await previous.boundingBox())!
  const rightBounds = (await next.boundingBox())!
  const stripBounds = (await thumbnails.boundingBox())!
  expect(leftBounds.x).toBeLessThan(80)
  expect(rightBounds.x).toBeGreaterThan(stripBounds.x + stripBounds.width)
  expect(Math.abs(leftBounds.y - rightBounds.y)).toBeLessThan(2)
  expect(stripBounds.y).toBeGreaterThan(leftBounds.y + leftBounds.height)
  expect(stripBounds.y + stripBounds.height).toBeLessThanOrEqual(await window.evaluate(() => innerHeight))

  // Zoom and image actions follow the active image when navigating.
  await overlay.getByRole('button', { name: /^Zoom in/ }).click()
  await expect(overlay.getByRole('button', { name: 'Zoom presets' })).toHaveText('125%')
  await previous.click()
  await expect.poll(width).toBe(120)
  await expect(overlay.getByRole('button', { name: 'Zoom presets' })).toHaveText('100%')
  await next.click()
  await expect.poll(width).toBe(300)
  await image.click({ button: 'right' })
  await expect(window.getByRole('menu')).toBeVisible()
  await window.keyboard.press('ArrowLeft')
  // The modal menu temporarily hides the viewer from accessibility queries.
  await expect(window.locator('[aria-label="Image position"]')).toHaveText('3/3')
  if (!await window.getByRole('menuitem', { name: 'Copy image', exact: true }).isVisible()) {
    await image.click({ button: 'right' })
  }
  await window.getByRole('menuitem', { name: 'Copy image', exact: true }).click()
  await expect.poll(() => clipboardImageSize(app)).toEqual({ width: 300, height: 150 })
  if (SHOTS) await window.screenshot({ path: join(SHOTS, 'sent-image-gallery.png') })
  await window.keyboard.press('Escape')
  await expect(overlay).toHaveCount(0)

  // Single-image messages keep their ordinary preview, without gallery controls.
  await sentImages.last().click()
  await expect.poll(width).toBe(90)
  await expect(previous).toHaveCount(0)
  await expect(next).toHaveCount(0)
  await expect(thumbnails).toHaveCount(0)
  await expect(position).toHaveCount(0)
  await window.keyboard.press('Escape')
  await sentImages.nth(2).click()
  await expect.poll(width).toBe(300)
  await expect(next).toBeDisabled()
  await app.evaluate(({ BrowserWindow, nativeTheme }) => {
    nativeTheme.themeSource = 'light'
    BrowserWindow.getAllWindows()[0]!.setSize(720, 700)
  })
  await expect.poll(() => thumbnails.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight
  })).toBe(true)
  await previous.click()
  await expect(position).toHaveText('2/3')
  await expect(thumbnails.getByRole('button', { name: 'Show image 2' })).toHaveAttribute('aria-current', 'true')
  if (SHOTS) await window.screenshot({ path: join(SHOTS, 'sent-image-gallery-light-narrow.png') })
  expect(running.pageErrors).toEqual([])
})

test('image context menus follow the theme and perform image actions without sending a message', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model' })
  const running = await launch()
  const { window, app } = running
  await completeOnboardingWithFakeLlm(window, llm)
  await composerInput(window).fill('hello')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByRole('paragraph').filter({ hasText: 'ok' }).first()).toBeVisible({ timeout: 60_000 })
  await copyImageToClipboard(app, [230, 80, 20])
  await composerInput(window).click()
  await window.keyboard.press('ControlOrMeta+V')
  await expect(imageTiles(window)).toHaveCount(1)

  const menu = window.getByRole('menu')
  const colours: string[] = []
  for (const theme of ['light', 'dark'] as const) {
    await app.evaluate(({ nativeTheme }, value) => { nativeTheme.themeSource = value }, theme)
    await expect.poll(() => window.locator('html').evaluate(root => root.classList.contains('dark'))).toBe(theme === 'dark')
    await imageTiles(window).first().click({ button: 'right' })
    await expect(menu.getByRole('menuitem')).toHaveText([
      'Open image in new tab', 'Add to chat', 'Copy image', REVEAL, 'Download a copy',
    ])
    colours.push(await menu.evaluate(element => {
      const style = getComputedStyle(element)
      return `${style.backgroundColor}|${style.color}`
    }))
    if (SHOTS) await window.screenshot({ path: join(SHOTS, `image-context-${theme}.png`) })
    await window.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
  }
  expect(colours[0]).not.toBe(colours[1])

  await app.evaluate(({ clipboard }) => clipboard.clear())
  await imageTiles(window).first().click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Copy image', exact: true }).click()
  await expect.poll(() => clipboardImageSize(app)).toEqual({ width: 240, height: 150 })

  const downloaded = join(profile.home, 'context-image.png')
  await app.evaluate(({ session }, path) => {
    session.defaultSession.once('will-download', (_event, item) => item.setSavePath(path))
  }, downloaded)
  await imageTiles(window).first().click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Download a copy' }).click()
  await expect.poll(() => existsSync(downloaded) && readFileSync(downloaded).subarray(1, 4).toString()).toBe('PNG')

  // Inspect the file manager request at the platform boundary, without opening a real OS window.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('__shell:showItemInFolder')
    ipcMain.handle('__shell:showItemInFolder', (_event, path: string) => {
      ;(globalThis as any).__revealedImage = path
    })
  })
  await imageTiles(window).first().click({ button: 'right' })
  await menu.getByRole('menuitem', { name: REVEAL }).click()
  await expect.poll(() => app.evaluate(() => (globalThis as any).__revealedImage as string | undefined)).toBeTruthy()
  const revealed = await app.evaluate(() => (globalThis as any).__revealedImage as string)
  expect(existsSync(revealed)).toBe(true)
  expect(readFileSync(revealed).subarray(1, 4).toString()).toBe('PNG')

  // Left-click preview remains available; Add to chat closes it and only adds a draft image.
  await imageTiles(window).first().click()
  const overlay = window.getByRole('dialog')
  await overlay.locator('img').click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Add to chat' }).click()
  await expect(overlay).toHaveCount(0)
  await expect(imageTiles(window)).toHaveCount(2)
  await expect(composerInput(window)).toHaveText('')
  await expect(window.locator('[class~="group/user-message"]')).toHaveCount(1)

  await imageTiles(window).first().click()
  await overlay.getByRole('button', { name: 'Open in side panel' }).click()
  const panel = window.getByRole('region', { name: 'Image side panel' })
  await panel.locator('img').click({ button: 'right' })
  await expect(menu.getByRole('menuitem')).toHaveCount(5)
  await window.keyboard.press('Escape')
  await expect(panel).toBeVisible()
  await panel.getByRole('button', { name: /Close/ }).click()

  // A missing original reports an error, rather than copying an unrelated thumbnail.
  const missing = join(profile.home, 'missing-image.png')
  const png = readFileSync(downloaded).toString('base64')
  await window.evaluate(({ path, base64 }) => {
    globalThis.dispatchEvent(new CustomEvent('craft:add-attachments', { detail: { attachments: [
      { type: 'image', path, name: 'missing-image.png', mimeType: 'image/png', base64, size: 100 },
    ] } }))
  }, { path: missing, base64: png })
  await expect(imageTiles(window)).toHaveCount(3)
  await imageTiles(window).last().click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Copy image', exact: true }).click()
  await expect(window.getByText('Image action failed', { exact: true })).toBeVisible()
  await imageTiles(window).last().hover()
  await window.getByRole('button', { name: 'Remove: missing-image.png', exact: true }).click()

  // The same menu on an already-sent image reads the stored original.
  await composerInput(window).fill('Here is the image')
  await window.getByRole('button', { name: 'Send message' }).click()
  const sentImage = window.locator('[class~="group/user-message"] img').first()
  await expect(sentImage).toBeVisible({ timeout: 30_000 })
  // Session details, drawn on top of the transcript where it has no room beside it, covers the
  // message's right side, and again once the browser panel opens: close it as a person would (as
  // browser-sessions.e2e.ts does)
  const closeDetails = async () => {
    const details = window.locator('[data-session-details="overlay"]')
    if (await details.isVisible()) await details.getByRole('button', { name: 'Close session details', exact: true }).click()
  }
  await closeDetails()
  await sentImage.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Add to chat' }).click()
  await expect(imageTiles(window)).toHaveCount(1)

  await imageTiles(window).first().click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Open image in new tab' }).click()
  await expect.poll(() => window.evaluate(async () => {
    const tabs = await (window as any).electronAPI.browserPane.list()
    return tabs.some((tab: { url: string }) => tab.url.startsWith('file:///') && /\.png$/i.test(tab.url))
  })).toBe(true)
  await expect.poll(() => app.evaluate(async ({ webContents }) => {
    const imageTab = webContents.getAllWebContents().find(contents => /file:\/\/\/.*\.png$/i.test(contents.getURL()))
    return imageTab ? imageTab.executeJavaScript('document.images[0]?.naturalWidth') : 0
  })).toBe(240)
  await expect(window.getByRole('tablist', { name: 'Browser panel', exact: true })).toBeVisible()
  // Repeat from the sent thumbnail: each click must keep its new image tab alive.
  for (let count = 2; count <= 5; count++) {
    await closeDetails()
    await sentImage.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Open image in new tab' }).click()
    await expect.poll(() => window.evaluate(async () => {
      const tabs = await (window as any).electronAPI.browserPane.list()
      return tabs.filter((tab: { url: string }) => tab.url.startsWith('file:///') && /\.png$/i.test(tab.url)).length
    })).toBe(count)
  }
  await expect.poll(() => app.evaluate(async ({ webContents }) => {
    const tabs = webContents.getAllWebContents().filter(contents => /file:\/\/\/.*\.png$/i.test(contents.getURL()))
    return Promise.all(tabs.map(tab => tab.executeJavaScript('document.images[0]?.naturalWidth')))
  })).toEqual([240, 240, 240, 240, 240])
  await expect(window.getByRole('region', { name: 'Notifications alt+T' })).not.toContainText(/\(-3\) loading|about:blank/)
  expect(running.pageErrors).toEqual([])
})

test('voice input records the microphone, transcribes through the connection and types the words', async ({ launch }) => {
  llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model', transcription: transcribe })
  const dir = mkdtempSync(join(tmpdir(), 'voice-e2e-'))
  const wav = process.env.SPEECH_WAV || join(dir, 'tone.wav')
  if (!process.env.SPEECH_WAV) writeFileSync(wav, toneWav())
  const running = await launch({ args: fakeMicrophoneArgs(wav) })
  const { window } = running
  await completeOnboardingWithFakeLlm(window, llm)
  await composerInput(window).click()
  await window.keyboard.type('Draft:')

  // The mic sits beside Send; its menu lists only the microphones (dictation is in English, and
  // the connection transcribes without being picked)
  await expect(window.getByRole('button', { name: 'Dictate' })).toBeVisible()
  if (SHOTS) await window.screenshot({ path: join(SHOTS, '04-mic-beside-send.png') })
  await window.getByRole('button', { name: 'Voice input options' }).click()
  await expect(window.getByRole('menuitemradio', { name: 'System default' })).toBeChecked()
  await expect(window.getByRole('menuitemradio', { name: 'Auto-detect' })).toHaveCount(0)
  await expect(window.getByText('Transcribe with')).toHaveCount(0)
  if (SHOTS) await window.screenshot({ path: join(SHOTS, '05-voice-menu.png') })
  // Choosing closes the menu and hands the focus back to the message box, not the chevron
  // (whose focus ring would show after a mouse click)
  await window.getByRole('menuitemradio', { name: 'System default' }).click()
  await expect(window.getByRole('menuitemradio', { name: 'System default' })).toHaveCount(0)
  await expect(window.getByRole('button', { name: 'Voice input options' })).not.toBeFocused()
  await expect(composerInput(window)).toBeFocused()

  // Record: the bar shows the level and the time while the microphone plays the WAV
  await window.getByRole('button', { name: 'Dictate' }).click()
  const recording = window.getByTestId('voice-recording')
  await expect(recording).toBeVisible()
  await expect(window.getByTestId('voice-elapsed')).toHaveText('0:02', { timeout: 10_000 })
  await expect.poll(async () => Number(await window.getByTestId('voice-level').getAttribute('data-level'))).toBeGreaterThan(0.05)
  if (SHOTS) await window.screenshot({ path: join(SHOTS, '06-recording.png') })
  await expect(window.getByTestId('voice-elapsed')).toHaveText('0:05', { timeout: 10_000 })
  await window.getByRole('button', { name: 'Finish dictation' }).click()

  // The words join the draft
  const expected = process.env.SPEECH_TEXT ? new RegExp(process.env.SPEECH_TEXT, 'i') : FIXED_TRANSCRIPT
  await expect(composerInput(window)).toContainText(expected, { timeout: 60_000 })
  await expect(composerInput(window)).toContainText(/^Draft: /)
  if (SHOTS) await window.screenshot({ path: join(SHOTS, '07-transcribed.png') })

  // What reached the endpoint: the recording, the model, the language and the connection's key
  const upload = llm.requests.find(r => r.url.endsWith('/audio/transcriptions'))
  expect(upload?.headers.authorization).toBe(`Bearer ${E2E_API_KEY}`)
  expect(upload?.body.model).toBe('whisper-1')
  expect(upload?.body.language).toBe('en')
  expect(upload?.body.fileName).toBe('speech.webm')
  expect(upload?.body.fileType).toBe('audio/webm')
  // About five seconds of Opus: tens of kilobytes, starting with WebM's EBML header
  expect(upload?.body.audioBytes).toBeGreaterThan(10_000)
  expect(upload?.audio?.subarray(0, 4).toString('hex')).toBe('1a45dfa3')

  // Esc drops a recording: nothing is sent
  const before = llm.requests.length
  await window.getByRole('button', { name: 'Dictate' }).click()
  await expect(recording).toBeVisible()
  await expect(window.getByTestId('voice-elapsed')).toHaveText('0:01', { timeout: 10_000 })
  await window.keyboard.press('Escape')
  await expect(recording).toHaveCount(0)
  await window.waitForTimeout(1000)
  expect(llm.requests.slice(before).some(r => r.url.endsWith('/audio/transcriptions'))).toBe(false)
  expect(running.pageErrors).toEqual([])
})

test('voice input: press and hold the mic to record, let go to transcribe; a click waits for the check', async ({ launch }) => {
  llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model', transcription: FIXED_TRANSCRIPT })
  const dir = mkdtempSync(join(tmpdir(), 'voice-e2e-'))
  const wav = join(dir, 'tone.wav')
  writeFileSync(wav, toneWav())
  const { window, pageErrors } = await launch({ args: fakeMicrophoneArgs(wav) })
  await completeOnboardingWithFakeLlm(window, llm)
  await composerInput(window).click()

  // Hovering the mic says how it works, as Claude's does
  const mic = window.getByRole('button', { name: 'Dictate' })
  await mic.hover()
  await expect(window.getByRole('tooltip')).toHaveText('Press and hold to record')
  if (SHOTS) await window.screenshot({ path: join(SHOTS, '12-press-and-hold-hint.png') })

  // Held down it records; let go and the words arrive, with no Finish click
  const box = (await mic.boundingBox())!
  await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await window.mouse.down()
  await expect(window.getByTestId('voice-recording')).toBeVisible()
  await expect(window.getByTestId('voice-elapsed')).toHaveText('0:02', { timeout: 10_000 })
  await window.mouse.up()
  await expect(window.getByTestId('voice-recording')).toHaveCount(0)
  await expect(composerInput(window)).toContainText(FIXED_TRANSCRIPT, { timeout: 60_000 })
  expect(llm.requests.filter(r => r.url.endsWith('/audio/transcriptions'))).toHaveLength(1)

  // A quick click starts a dictation that keeps recording until the check (here Esc drops it)
  await mic.click()
  await expect(window.getByTestId('voice-elapsed')).toHaveText('0:01', { timeout: 10_000 })
  await expect(window.getByTestId('voice-recording')).toBeVisible()
  await window.keyboard.press('Escape')
  await expect(window.getByTestId('voice-recording')).toHaveCount(0)
  await window.waitForTimeout(1000)
  expect(llm.requests.filter(r => r.url.endsWith('/audio/transcriptions'))).toHaveLength(1)
  expect(pageErrors).toEqual([])
})

test('voice input goes to the model on this computer when the connection has no speech-to-text endpoint, and says why that one cannot', async ({ launch }) => {
  // No `transcription`: the server answers 404, as a chat-only endpoint does
  llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model' })
  const dir = mkdtempSync(join(tmpdir(), 'voice-e2e-'))
  const wav = join(dir, 'tone.wav')
  writeFileSync(wav, toneWav(3))
  const running = await launch({ args: fakeMicrophoneArgs(wav) })
  const { window } = running
  await completeOnboardingWithFakeLlm(window, llm)
  // The model of this computer cannot be downloaded: no network
  let asked = 0
  await window.route(/^https:\/\/([^/]+\.)?(huggingface\.co|hf\.co)\//, route => { asked++; return route.abort('internetdisconnected') })
  await composerInput(window).click()

  const transcriptions = () => llm.requests.filter(r => r.url.endsWith('/audio/transcriptions')).length
  const dictate = async () => {
    await window.getByRole('button', { name: 'Dictate' }).click()
    await expect(window.getByTestId('voice-elapsed')).toHaveText('0:01', { timeout: 10_000 })
    await window.keyboard.press('Enter')
    await expect(window.getByText(/The speech model could not be downloaded/).first()).toBeVisible({ timeout: 60_000 })
    await expect(window.getByRole('button', { name: 'Dictate' })).toBeVisible()
  }
  await dictate()
  if (SHOTS) await window.screenshot({ path: join(SHOTS, '08-no-model-error.png') })
  expect(asked).toBeGreaterThan(0)
  expect(transcriptions()).toBe(1)
  // The connection is not asked again so soon
  await dictate()
  expect(transcriptions()).toBe(1)
  // The box is left as it was
  await expect(composerInput(window)).toHaveText('')
  expect(running.pageErrors).toEqual([])
})

test('voice input reaches DeepSeek through its own speech-to-text endpoint, as 16 kHz WAV', async ({ launch, profile }) => {
  llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model', transcription: transcribe })
  const dir = mkdtempSync(join(tmpdir(), 'voice-e2e-'))
  const wav = process.env.SPEECH_WAV || join(dir, 'tone.wav')
  if (!process.env.SPEECH_WAV) writeFileSync(wav, toneWav())
  const first = await launch({ args: fakeMicrophoneArgs(wav) })
  await completeOnboardingWithFakeLlm(first.window, llm)
  await first.app.close()

  // The connection becomes a DeepSeek API key whose address is the fake server
  const configPath = join(profile.configDir, 'config.json')
  const config = JSON.parse(readFileSync(configPath, 'utf-8'))
  const connection = config.llmConnections[0]
  Object.assign(connection, { name: 'DeepSeek', providerType: 'pi', piAuthProvider: 'deepseek', authType: 'api_key' })
  delete connection.customEndpoint
  writeFileSync(configPath, JSON.stringify(config, null, 2))

  const { window, pageErrors } = await launch({ args: fakeMicrophoneArgs(wav) })
  await composerInput(window).click()
  await window.getByRole('button', { name: 'Dictate' }).click()
  await expect(window.getByTestId('voice-elapsed')).toHaveText('0:03', { timeout: 10_000 })
  await window.getByRole('button', { name: 'Finish dictation' }).click()
  const expected = process.env.SPEECH_TEXT ? new RegExp(process.env.SPEECH_TEXT, 'i') : FIXED_TRANSCRIPT
  await expect(composerInput(window)).toContainText(expected, { timeout: 60_000 })

  // DeepSeek got only the file: 16-bit mono WAV at 16 kHz, with the connection's key
  const upload = llm.requests.find(r => r.url.endsWith('/v1/tools/asr'))
  expect(upload?.headers.authorization).toBe(`Bearer ${E2E_API_KEY}`)
  const { fileName, fileType, audioBytes, ...fields } = upload!.body
  expect(fields).toEqual({})
  expect(fileName).toBe('speech.wav')
  expect(fileType).toBe('audio/wav')
  const audio = upload!.audio!
  expect(audio.subarray(0, 4).toString()).toBe('RIFF')
  expect(audio.readUInt16LE(22)).toBe(1)
  expect(audio.readUInt32LE(24)).toBe(16_000)
  expect(audio.readUInt16LE(34)).toBe(16)
  // About three seconds at 32 kB a second
  expect(audioBytes).toBeGreaterThan(80_000)
  expect(llm.requests.some(r => r.url.endsWith('/audio/transcriptions'))).toBe(false)
  expect(pageErrors).toEqual([])
})

/**
 * Real speech, transcribed by Whisper in the app when the connection has no speech service:
 * downloads the model (~80 MB) the first time, so it runs only with LOCAL_WHISPER_E2E=1,
 * SPEECH_WAV (a recording) and SPEECH_TEXT (a pattern of what it says).
 */
test('voice input transcribes on this computer with Whisper when the connection cannot, sending the audio nowhere', async ({ launch, profile }) => {
  test.skip(!process.env.LOCAL_WHISPER_E2E || !process.env.SPEECH_WAV || !process.env.SPEECH_TEXT, 'set LOCAL_WHISPER_E2E=1, SPEECH_WAV and SPEECH_TEXT')
  test.setTimeout(10 * 60_000)
  llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model', transcription: 'the connection was used' })
  const wav = process.env.SPEECH_WAV!
  const seconds = Math.ceil((readFileSync(wav).length - 44) / 32_000)
  const first = await launch({ args: fakeMicrophoneArgs(wav) })
  await completeOnboardingWithFakeLlm(first.window, llm)
  await first.app.close()

  // The connection becomes a Cerebras key, a provider with no speech service
  const configPath = join(profile.configDir, 'config.json')
  const config = JSON.parse(readFileSync(configPath, 'utf-8'))
  const connection = config.llmConnections[0]
  Object.assign(connection, { name: 'Cerebras', providerType: 'pi', piAuthProvider: 'cerebras', authType: 'api_key' })
  delete connection.customEndpoint
  writeFileSync(configPath, JSON.stringify(config, null, 2))

  const { window, pageErrors } = await launch({ args: fakeMicrophoneArgs(wav) })
  await composerInput(window).click()
  await window.getByRole('button', { name: 'Dictate' }).click()
  await expect(window.getByTestId('voice-elapsed')).toHaveText(`0:${String(seconds).padStart(2, '0')}`, { timeout: 30_000 })
  await window.getByRole('button', { name: 'Finish dictation' }).click()

  // The first time the model downloads, with its progress by the mic
  await expect(window.getByTestId('voice-transcribing')).toContainText(/Downloading speech model… \d+%|Transcribing/, { timeout: 30_000 })
  if (SHOTS) await window.screenshot({ path: join(SHOTS, '10-local-model-download.png') })
  await expect(composerInput(window)).toContainText(new RegExp(process.env.SPEECH_TEXT!, 'i'), { timeout: 8 * 60_000 })
  if (SHOTS) await window.screenshot({ path: join(SHOTS, '11-local-transcribed.png') })
  // Nothing went to the connection
  expect(llm.requests.some(r => r.url.endsWith('/audio/transcriptions'))).toBe(false)
  expect(pageErrors).toEqual([])
})
