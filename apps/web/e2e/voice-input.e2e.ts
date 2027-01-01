/**
 * Voice input in a cloud workspace: the composer's mic, a recording, and the words an AI connection makes of it.
 *
 * The microphone is a tone the page makes itself (no device and no permission question, in every browser); the
 * recording, its way to the runner and the runner's request to the speech service are real. The speech service is the
 * test's own server, which the runner reaches through the fake model's front (`/_dev/sites`).
 *
 * - The words come after what is typed; the request holds the recording and names the model.
 * - A chat left while its words are being transcribed: they go into that chat's box, never into the one that is open
 *   now, and the chat is still there although nothing was typed in it.
 * - A connection that refuses, and one without a speech service: the reason, and what the person can do.
 */
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { gate } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { holds } from './support/waits.ts'
import { createSettledWorkspace, deleteWorkspaces, trustAndOpen } from './support/workspace.ts'

interface SpeechAnswer { status?: number; body: unknown; after?: Promise<void> }

/** A speech service (`POST …/v1/audio/transcriptions`) that answers what `next` holds, and keeps what it was sent. */
async function speechService() {
  const seen: Array<{ bytes: number; text: string }> = []
  const state: { next: SpeechAnswer } = { next: { body: { text: '' } } }
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      void (async () => {
        const body = Buffer.concat(chunks)
        if (!req.url?.endsWith('/audio/transcriptions')) {
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [{ id: 'dictation-chat', object: 'model' }] }))
          return
        }
        seen.push({ bytes: body.length, text: body.toString('latin1') })
        const answer = state.next
        await answer.after
        res.writeHead(answer.status ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify(answer.body))
      })()
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const site = `site-${randomBytes(4).toString('hex')}`
  const registered = await fetch(`${stack.fakeLlm}/_dev/sites`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ site, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }),
  })
  expect(registered.ok, 'the fake model takes the speech service').toBe(true)
  return {
    baseUrl: `${new URL(stack.fakeLlmForRunner).origin}/_dev/sites/${site}/v1`,
    seen,
    answers(next: SpeechAnswer) { state.next = next },
    async close() {
      await fetch(`${stack.fakeLlm}/_dev/sites/${site}`, { method: 'DELETE' }).catch(() => {})
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    },
  }
}

/** The page's microphone: a quiet tone. */
async function toneAsMicrophone(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!navigator.mediaDevices) return // a frame that is no secure context
    MediaDevices.prototype.getUserMedia = async () => {
      const context = new AudioContext()
      const tone = context.createOscillator()
      const out = context.createMediaStreamDestination()
      tone.connect(out)
      tone.start()
      return out.stream
    }
  })
}

const composer = (page: Page) => page.locator('[contenteditable="true"]').first()
const openChat = (page: Page) => new URL(page.url()).searchParams.get('route')

/** A new chat, the message box focused; its address (`route`). */
async function newChat(page: Page, before: string | null): Promise<string> {
  await page.keyboard.press('Alt+n')
  await expect.poll(() => openChat(page), { timeout: 30_000 }).not.toBe(before)
  await expect.poll(() => openChat(page) ?? '').toContain('/session/')
  await expect(composer(page)).toBeFocused({ timeout: 30_000 })
  return openChat(page)!
}

/** Records a moment, then finishes with Enter. */
async function dictate(page: Page): Promise<void> {
  await page.getByRole('button', { name: en('voice.dictate'), exact: true }).click()
  const recording = page.getByRole('group', { name: en('voice.recording') })
  await expect(recording).toContainText('0:01', { timeout: 30_000 })
  await page.keyboard.press('Enter')
  await expect(recording).toHaveCount(0)
}

test.describe('Voice input in a workspace', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  // The mic without a choice of languages; the one with it is in `dictation.e2e.ts`
  test.use({ partsOff: ['cloud.dictation_languages'] })

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('the words come after what is typed; a chat left meanwhile gets its own words and is kept; a refusal says why and what to do', async ({ page, org, fakeGithub }) => {
    test.setTimeout(300_000)
    const speech = await speechService()
    const release = gate()
    try {
      const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
      const workspace = await createSettledWorkspace(org, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
      await toneAsMicrophone(page)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto(`/o/${org.slug}/agents/w/${workspace.id}`)
      await trustAndOpen(page, { baseUrl: speech.baseUrl, model: 'dictation-chat' })

      // The words come after what is typed
      const first = await newChat(page, openChat(page))
      await page.keyboard.type('Note:')
      // Safari records, but WebKit for Linux does not: then the box says so, and what is typed stays. There is nothing more to try in it
      if (await page.evaluate(() => typeof MediaRecorder === 'undefined')) {
        await page.getByRole('button', { name: en('voice.dictate'), exact: true }).click()
        await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('voice.errorUnavailable') })).toBeVisible({ timeout: 30_000 })
        await expect(page.getByRole('group', { name: en('voice.recording') })).toHaveCount(0)
        await expect(composer(page)).toHaveText('Note:')
        return
      }
      speech.answers({ body: { text: ' Zug 4711 fährt um neun 🚆 ' } })
      await dictate(page)
      await expect(composer(page)).toHaveText('Note: Zug 4711 fährt um neun 🚆', { timeout: 30_000 })
      expect(speech.seen).toHaveLength(1)
      expect(speech.seen[0]!.bytes, 'the recording itself was sent').toBeGreaterThan(1_000)
      expect(speech.seen[0]!.text).toContain('whisper-1')

      // Another chat, nothing typed in it; it is left while its words are being transcribed
      const second = await newChat(page, first)
      speech.answers({ body: { text: 'only for the second chat' }, after: release.promise })
      await dictate(page)
      await expect(page.getByText(en('voice.transcribing'))).toBeVisible()
      await expect.poll(() => speech.seen.length, { timeout: 30_000 }).toBe(2)
      await page.goBack()
      await expect.poll(() => openChat(page)).toBe(first)
      await expect(composer(page)).toHaveText('Note: Zug 4711 fährt um neun 🚆')
      await expect(page.getByRole('button', { name: en('voice.dictate'), exact: true }), 'the mic of this chat is free').toBeVisible()
      release.open()
      await holds(() => composer(page).innerText(), 'Note: Zug 4711 fährt um neun 🚆', 2_000, 'the box of the chat that is open')
      await page.goForward()
      await expect.poll(() => openChat(page)).toBe(second)
      await expect(composer(page)).toHaveText('only for the second chat', { timeout: 10_000 })

      // A refused key: the service's words. Then no speech service at all: why, and what the person can do; from then
      // on the mic says so at once, before anybody speaks. What is typed stays.
      const notice = page.locator('[data-sonner-toast]').filter({ hasText: en('voice.failed') })
      speech.answers({ status: 401, body: { error: { message: 'Incorrect key' } } })
      await dictate(page)
      await expect(notice).toContainText('Incorrect key', { timeout: 30_000 })
      speech.answers({ status: 404, body: { error: { message: 'not found' } } })
      await dictate(page)
      await expect(notice).toContainText('(404)', { timeout: 30_000 })
      await expect(notice).toContainText(en('web.voice.noTranscriber'))
      await page.getByRole('button', { name: en('voice.dictate'), exact: true }).click()
      await expect(notice).not.toContainText('(404)', { timeout: 30_000 })
      await expect(notice).toContainText(en('web.voice.noTranscriber'))
      await expect(page.getByRole('group', { name: en('voice.recording') })).toHaveCount(0)
      expect(speech.seen).toHaveLength(4)
      await expect(composer(page)).toHaveText('only for the second chat')
    } finally {
      release.open()
      await speech.close()
    }
  })
})
