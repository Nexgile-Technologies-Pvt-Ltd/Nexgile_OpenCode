/**
 * In-app feedback (issue #89, CW-23): a "Send feedback" button in the app opens
 * a form; the feedback is saved on this computer and sent to the feedback
 * endpoint when one is set.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Hi there.' })
})

test.afterEach(async () => {
  await llm.close()
  delete process.env.NEXGILE_FEEDBACK_URL
})

/** A feedback endpoint that records what it receives. */
async function startFeedbackServer(): Promise<{ url: string; received: any[]; close: () => Promise<void> }> {
  const received: any[] = []
  const server: Server = createServer((req, res) => {
    let raw = ''
    req.on('data', chunk => { raw += chunk })
    req.on('end', () => {
      received.push({ method: req.method, contentType: req.headers['content-type'], body: JSON.parse(raw) })
      res.writeHead(201).end()
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/feedback`,
    received,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}

function savedFeedback(configDir: string): any[] {
  const dir = join(configDir, 'feedback', 'user')
  if (!existsSync(dir)) return []
  return readdirSync(dir).map(name => JSON.parse(readFileSync(join(dir, name), 'utf-8')))
}

test('sends feedback from the sidebar button to the feedback endpoint, with diagnostics (CW-23)', async ({ launch, profile }) => {
  const endpoint = await startFeedbackServer()
  process.env.NEXGILE_FEEDBACK_URL = endpoint.url
  try {
    const { window, pageErrors } = await launch()
    await completeOnboardingWithFakeLlm(window, llm)
    await sendPrompt(window, 'hello')
    await expect(transcriptMessage(window, 'Hi there.')).toBeVisible({ timeout: 90_000 })

    await window.getByRole('button', { name: 'Send feedback' }).click()
    const dialog = window.getByRole('dialog')
    await expect(dialog.getByText('Send feedback', { exact: true })).toBeVisible()
    // Send stays off until there is a message
    await expect(dialog.getByRole('button', { name: 'Send', exact: true })).toBeDisabled()
    await dialog.getByRole('radio', { name: 'Idea' }).click()
    await dialog.getByRole('textbox', { name: 'Your feedback' }).fill('Please add a dark theme for the docs.')
    await dialog.getByRole('button', { name: 'Send', exact: true }).click()

    await expect(window.getByText('Thanks, your feedback was sent')).toBeVisible()
    await expect(dialog).toBeHidden()

    expect(endpoint.received).toHaveLength(1)
    const [request] = endpoint.received
    expect(request.method).toBe('POST')
    expect(request.contentType).toBe('application/json')
    expect(request.body).toMatchObject({
      source: 'user',
      category: 'idea',
      message: 'Please add a dark theme for the docs.',
      diagnostics: { platform: process.platform, arch: process.arch },
    })
    expect(request.body.diagnostics.appVersion).toMatch(/^\d+\.\d+\.\d+/)
    // The open chat is identified, its content is not sent
    expect(request.body.diagnostics.sessionId).toBeTruthy()
    expect(JSON.stringify(request.body)).not.toContain('Hi there.')

    // A copy is kept on this computer too
    expect(savedFeedback(profile.configDir)).toEqual([request.body])
    expect(pageErrors).toEqual([])
  } finally {
    await endpoint.close()
  }
})

test('without a feedback endpoint, feedback is saved on this computer, and diagnostics can be left out (CW-23)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // Also reachable from the sidebar's More menu
  await window.getByRole('button', { name: 'More' }).first().click()
  await window.getByRole('menuitem', { name: 'Send feedback' }).click()
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByText(/saved on this computer/)).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Your feedback' }).fill('The export button is hard to find.')
  await dialog.getByRole('switch', { name: /Include diagnostics/ }).click()
  await dialog.getByRole('button', { name: 'Send', exact: true }).click()

  await expect(window.getByText('Thanks, your feedback was saved')).toBeVisible()
  const saved = savedFeedback(profile.configDir)
  expect(saved).toHaveLength(1)
  expect(saved[0]).toMatchObject({ source: 'user', category: 'bug', message: 'The export button is hard to find.' })
  expect(saved[0].diagnostics).toBeUndefined()
  expect(pageErrors).toEqual([])
})
