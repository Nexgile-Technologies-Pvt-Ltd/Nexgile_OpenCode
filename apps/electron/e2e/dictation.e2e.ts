/**
 * EVR-3 on the desktop (docs/cloud/dictation.md), behind NEXGILE_FEATURE_DICTATION_LANGUAGES: the words appear while one speaks, in the message box and in a
 * long field of a dialog. The microphone is Chromium's fake device that plays words as tones; the speech service of the AI connection writes them down
 * (`infra/dev/made-up-speech.ts`), so each word can be counted. LOCAL_WHISPER_E2E=1 also fetches the real model for this computer (80 MB) and turns a
 * German recording into text with it, twice: the second time nothing is fetched. All else about dictation is in apps/web/e2e/dictation.e2e.ts.
 */
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { hearTones, sayInTones, type MadeUpSentence, samplesOfWav, writtenDown } from '../../../infra/dev/made-up-speech'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'

const RATE = 48_000
const CHANGE: MadeUpSentence = ['de', 0, 1, 2, 3, 4, 5, 6, 7]
const START: MadeUpSentence = ['de', 8, 9, 10, 11]
const SWITCH = { NEXGILE_FEATURE_DICTATION_LANGUAGES: '1' }

/** A microphone that hears this once, and then nothing. */
function microphone(samples: Float32Array): string[] {
  const values = new Int16Array(samples.length + RATE * 120)
  samples.forEach((value, i) => { values[i + RATE] = Math.round(value * 32_767) })
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + values.byteLength, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(RATE, 24)
  header.writeUInt32LE(RATE * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(values.byteLength, 40)
  const wav = join(mkdtempSync(join(tmpdir(), 'dictation-e2e-')), 'words.wav')
  writeFileSync(wav, Buffer.concat([header, Buffer.from(values.buffer)]))
  return [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    `--use-file-for-fake-audio-capture=${wav}`,
    // As in composer-media.e2e.ts: the audio service's sandbox of macOS cannot read the file
    ...(process.platform === 'darwin' ? ['--disable-features=AudioServiceSandbox,AudioServiceOutOfProcess'] : []),
  ]
}

const composer = (window: Page) => window.locator('[contenteditable="true"]').first()
const mic = (window: Page) => window.locator('[data-dictation-mic]')
const bar = (window: Page) => window.locator('[data-dictation-bar]')
const listens = (window: Page) => expect(bar(window)).toHaveAttribute('data-dictation-bar', 'listening', { timeout: 30_000 })

let llm: FakeLlmServer
test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    model: 'fake-model',
    transcription: ({ audio }) => {
      const wav = samplesOfWav(audio)
      return wav ? hearTones(wav.samples, wav.sampleRate).map(({ word }) => word).join(' ') : ''
    },
  })
})
test.afterEach(() => llm.close())

test('the words appear while somebody speaks, in the message box and in a long field of a dialog', async ({ launch }) => {
  const { window, pageErrors } = await launch({ args: microphone(sayInTones([CHANGE, START], { sampleRate: RATE })), env: SWITCH })
  await completeOnboardingWithFakeLlm(window, llm)
  await composer(window).click()
  await window.keyboard.type('Note:')
  await mic(window).click()
  await listens(window)
  await expect(composer(window)).toHaveAttribute('data-pending', /Bitte ändere/, { timeout: 30_000 })
  await expect(composer(window)).toHaveText(`Note: ${writtenDown([CHANGE, START]).join(' ')}`, { timeout: 30_000 })
  await listens(window)
  await window.locator('[data-dictation-stop]').click()
  await expect(bar(window)).toHaveCount(0)
  await expect(composer(window)).toBeFocused()

  await window.getByRole('button', { name: 'Send feedback' }).click()
  const field = window.getByRole('dialog').locator('textarea').first()
  await field.click()
  await mic(window).last().click()
  await listens(window)
  await expect(field).toHaveValue(writtenDown([CHANGE, START]).join(' '), { timeout: 30_000 })
  // Esc ends the dictation, not the dialog
  await window.keyboard.press('Escape')
  await expect(bar(window)).toHaveCount(0)
  await expect(field).toHaveValue(writtenDown([CHANGE, START]).join(' '))
  expect(pageErrors).toEqual([])
})

test('without the switch the microphone of before is there, and none at another field', async ({ launch }) => {
  const { window } = await launch({ args: microphone(sayInTones([CHANGE], { sampleRate: RATE })) })
  await completeOnboardingWithFakeLlm(window, llm)
  await expect(window.getByRole('button', { name: 'Dictate' })).toBeVisible()
  await expect(window.getByRole('button', { name: 'Voice input options' })).toBeVisible()
  await window.getByRole('button', { name: 'Send feedback' }).click()
  await window.getByRole('dialog').locator('textarea').first().click()
  await expect(mic(window)).toHaveCount(0)
})

test('the real model on this computer, fetched once', async ({ launch }) => {
  test.skip(process.env.LOCAL_WHISPER_E2E !== '1', 'fetches 80 MB: set LOCAL_WHISPER_E2E=1')
  test.setTimeout(6 * 60_000)
  const recording = join(import.meta.dirname, '../../web/e2e/fixtures/dictation/de-4.ogg')
  const sound = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', recording, '-f', 's16le', '-ac', '1', '-ar', String(RATE), '-'], { maxBuffer: 1e8 })
  const args = microphone(Float32Array.from(new Int16Array(sound.buffer.slice(sound.byteOffset, sound.byteOffset + sound.length)), (value) => value / 32_768))
  // A machine whose proxy the app does not trust gives the files from a folder (DICTATION_MODEL_DIR, `<folder>/<model>/<path>`); the app compares their sums
  const folder = process.env.DICTATION_MODEL_DIR
  const files = createServer((request, answer) => {
    answer.setHeader('access-control-allow-origin', '*')
    createReadStream(join(folder ?? '', 'small', new URL(request.url ?? '', 'http://files').pathname)).on('error', () => answer.writeHead(404).end()).pipe(answer)
  }).listen(0, '127.0.0.1')
  await once(files, 'listening')
  const mirror = folder ? `http://127.0.0.1:${(files.address() as AddressInfo).port}/` : null
  for (const isFirst of [true, false]) {
    const { app, window } = await launch({ args, env: SWITCH })
    await app.evaluate(({ session }, mirror) => {
      const seen = globalThis as unknown as { fetched: number }
      seen.fetched = 0
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://huggingface.co/*'] }, ({ url }, answer) => {
        seen.fetched += 1
        answer(mirror ? { redirectURL: mirror + url.split('/resolve/')[1]?.split('/').slice(1).join('/') } : {})
      })
    }, mirror)
    if (isFirst) await completeOnboardingWithFakeLlm(window, llm)
    await composer(window).click()
    await mic(window).click()
    await listens(window)
    if (isFirst) {
      await bar(window).getByRole('button', { name: 'Where speech is turned into text, and the microphone' }).click()
      await window.locator('[data-dictation-options] select').first().selectOption('browser:small')
    }
    await expect(window.locator('[data-dictation-note]')).toContainText('on this computer', { timeout: 4 * 60_000 })
    await window.locator('[data-dictation-stop]').click()
    await expect(bar(window)).toHaveCount(0, { timeout: 60_000 })
    await window.keyboard.press('ControlOrMeta+a')
    await window.keyboard.press('Delete')
    await mic(window).click()
    await listens(window)
    await expect(composer(window)).toContainText('Wenn ein Kunde zwei Gutscheine hat', { timeout: 60_000 })
    const fetched = await app.evaluate(() => (globalThis as unknown as { fetched: number }).fetched)
    if (isFirst) expect(fetched).toBeGreaterThan(0)
    else expect(fetched).toBe(0)
    await app.close()
  }
  files.close()
})
