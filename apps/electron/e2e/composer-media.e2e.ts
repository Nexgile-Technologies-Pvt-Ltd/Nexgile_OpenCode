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
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer, type TranscriptionUpload } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, E2E_API_KEY } from './support/setup'

const SHOTS = process.env.COMPOSER_MEDIA_SHOTS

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
  return ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`]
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
  await app.evaluate(({ clipboard, nativeImage }, { colour, width, height }) => {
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
    clipboard.writeImage(nativeImage.createFromBitmap(pixels, { width, height }))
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

test('a pasted image shows as a thumbnail, opens full size, is removed with ×, and stays in the draft', async ({ launch }) => {
  llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model' })
  const running = await launch()
  const { window, app } = running
  await completeOnboardingWithFakeLlm(window, llm)
  await composerInput(window).click()
  await window.keyboard.type('hello')
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect(window.getByRole('paragraph').filter({ hasText: 'ok' }).first()).toBeVisible({ timeout: 60_000 })

  // Paste a screenshot (the OS clipboard, Ctrl+V in the box)
  await copyImageToClipboard(app, [230, 80, 20])
  await composerInput(window).click()
  await window.keyboard.press('Control+V')
  await expect(imageTiles(window)).toHaveCount(1)
  await expect.poll(() => decodedWidths(window)).toEqual([240])
  await expect(window.getByTestId('composer-image-attachment-placeholder')).toHaveCount(0)
  if (SHOTS) await window.screenshot({ path: join(SHOTS, '01-pasted-thumbnail.png') })

  // A second one pasted with the box not focused lands in the same draft
  await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await copyImageToClipboard(app, [30, 110, 230], 120, 200)
  await window.keyboard.press('Control+V')
  await expect(imageTiles(window)).toHaveCount(2)
  await expect.poll(() => decodedWidths(window)).toEqual([240, 120])

  // Click opens it full size
  await imageTiles(window).first().click()
  const overlay = window.getByRole('dialog')
  await expect(overlay.locator('img').first()).toBeVisible()
  await expect.poll(() => overlay.locator('img').first().evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(240)
  if (SHOTS) await window.screenshot({ path: join(SHOTS, '02-image-opened.png') })
  await window.keyboard.press('Escape')
  await expect(overlay).toHaveCount(0)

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

test('voice input says why when the connection has no speech-to-text endpoint', async ({ launch }) => {
  // No `transcription`: the server answers 404, as a chat-only endpoint does
  llm = await startFakeLlmServer({ reply: 'ok', model: 'fake-model' })
  const dir = mkdtempSync(join(tmpdir(), 'voice-e2e-'))
  const wav = join(dir, 'tone.wav')
  writeFileSync(wav, toneWav(3))
  const running = await launch({ args: fakeMicrophoneArgs(wav) })
  const { window } = running
  await completeOnboardingWithFakeLlm(window, llm)
  await composerInput(window).click()

  await window.getByRole('button', { name: 'Dictate' }).click()
  await expect(window.getByTestId('voice-elapsed')).toHaveText('0:01', { timeout: 10_000 })
  await window.keyboard.press('Enter')
  await expect(window.getByText(/has no speech-to-text endpoint \(404\)/)).toBeVisible({ timeout: 30_000 })
  if (SHOTS) await window.screenshot({ path: join(SHOTS, '08-no-endpoint-error.png') })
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
