/**
 * Desktop notification types (issue #85): "needs your input", success and
 * failure are separate OS notifications, and each one can be switched off on
 * its own (CW-68, KR-39).
 *
 * The test reads what the main process showed (or held back) from its
 * notification record, since an OS notification can't be inspected portably.
 */
import type { ElectronApplication } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { agentTurnRequests, lastMessageRole, lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

interface NotificationRecord { title: string; body: string; kind?: string; shown: boolean; reason?: string }

let llm: FakeLlmServer
/** While set, the model's answers wait for it: a test closes the window while the agent works. */
let held: Promise<unknown> | undefined

test.beforeEach(async () => {
  held = undefined
  llm = await startFakeLlmServer({
    reply: 'All done here.',
    respond: (body) => {
      if (lastMessageRole(body) === 'tool') return { content: 'Cleaned.', holdUntil: held }
      const text = lastUserText(body).toLowerCase()
      if (text.includes('clean the build output')) {
        return { toolCalls: [{ name: 'bash', arguments: { command: 'rm -rf build-output' } }], holdUntil: held }
      }
      if (text.includes('make it fail')) return { error: { status: 400, message: 'E2E forced failure' } }
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

/** Everything the main process showed or held back since launch. */
function notifications(app: ElectronApplication): Promise<NotificationRecord[]> {
  return app.evaluate(() => {
    const records = (globalThis as { __nexgileRecentNotifications?: NotificationRecord[] }).__nexgileRecentNotifications ?? []
    return records.map(({ title, body, kind, shown, reason }) => ({ title, body, kind, shown, reason }))
  })
}

/** OS notifications are for when the app is in the background: tell the renderer its window lost focus. */
async function sendToBackground(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) win.emit('blur')
  })
}

/** Records of one kind; `dispatched` means it reached the OS (shown, or the platform has no notification support). */
async function ofKind(app: ElectronApplication, kind: string) {
  const all = await notifications(app)
  return all.filter(n => n.kind === kind)
}

test('notifies separately for needs input, success and failure, and each type can be switched off (CW-68, KR-39)', async ({ launch }) => {
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // Success: the turn ends on an answer.
  await sendToBackground(app)
  await sendPrompt(window, 'say hello')
  await expect(transcriptMessage(window, 'All done here.')).toBeVisible({ timeout: 90_000 })
  await expect.poll(async () => (await ofKind(app, 'success')).length, { timeout: 30_000 }).toBe(1)
  const [success] = await ofKind(app, 'success')
  expect(success!.title).toMatch(/^Finished: /)
  expect(success!.body).toContain('All done here.')
  expect(success!.reason).not.toBe('type-disabled')

  // Needs input: Guarded mode stops an unsafe command until the user answers.
  await sendToBackground(app)
  await sendPrompt(window, 'please clean the build output')
  await expect.poll(async () => (await ofKind(app, 'needsInput')).length, { timeout: 90_000 }).toBe(1)
  const [needsInput] = await ofKind(app, 'needsInput')
  expect(needsInput!.title).toMatch(/^Needs your input: /)
  expect(needsInput!.body).toContain('Permission required')
  await window.getByRole('button', { name: 'No', exact: true }).last().click()
  // Denying finishes the turn: that is a success notification, not another "needs input".
  await expect.poll(async () => (await ofKind(app, 'success')).length, { timeout: 90_000 }).toBe(2)

  // Failure: the model request fails.
  await sendToBackground(app)
  await sendPrompt(window, 'now make it fail')
  await expect.poll(async () => (await ofKind(app, 'failure')).length, { timeout: 90_000 }).toBe(1)
  const [failure] = await ofKind(app, 'failure')
  expect(failure!.title).toMatch(/^Failed: /)
  expect(failure!.reason).not.toBe('type-disabled')

  // Settings → App: each type has its own switch. Turn success off only.
  await openSettingsPage(window, 'App')
  const successSwitch = window.getByRole('switch', { name: /^Task finished/ })
  await expect(window.getByRole('switch', { name: /^Needs your input/ })).toBeChecked()
  await expect(successSwitch).toBeChecked()
  await expect(window.getByRole('switch', { name: /^Task failed/ })).toBeChecked()
  await successSwitch.click()
  await expect(successSwitch).not.toBeChecked()
  await closeSettings(window)

  // A finished task is now held back; a failure still gets through.
  await sendToBackground(app)
  await sendPrompt(window, 'say hello again')
  await expect.poll(async () => (await ofKind(app, 'success')).length, { timeout: 90_000 }).toBe(3)
  expect((await ofKind(app, 'success'))[2]).toMatchObject({ shown: false, reason: 'type-disabled' })
  await sendToBackground(app)
  await sendPrompt(window, 'make it fail again')
  await expect.poll(async () => (await ofKind(app, 'failure')).length, { timeout: 90_000 }).toBe(2)
  expect((await ofKind(app, 'failure'))[1]!.reason).not.toBe('type-disabled')

  // The switch survives a restart.
  await app.close()
  const second = await launch()
  await openSettingsPage(second.window, 'App')
  await expect(second.window.getByRole('switch', { name: /^Task finished/ })).not.toBeChecked()
  await expect(second.window.getByRole('switch', { name: /^Task failed/ })).toBeChecked()

  expect(pageErrors).toEqual([])
  expect(second.pageErrors).toEqual([])
})

test('with the window closed a chat still says that it waits or finished, and a click opens it', async ({ launch }) => {
  const { app, window } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  // The test machine has no notification service: the app gets one that only remembers what it shows
  await app.evaluate(({ Notification }) => {
    const shown: unknown[] = []
    ;(globalThis as { e2eShown?: unknown[] }).e2eShown = shown
    const service = Notification as unknown as { isSupported: () => boolean; prototype: { show(): void } }
    service.isSupported = () => true
    service.prototype.show = function (this: unknown) { shown.push(this) }
  })
  const clickNewest = async () => {
    const reopened = app.waitForEvent('window')
    await app.evaluate(() => {
      const newest = (globalThis as { e2eShown?: { emit(event: string): void }[] }).e2eShown?.at(-1)
      newest?.emit('click')
    })
    return reopened
  }
  const closeWindows = async () => {
    await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.close() })
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.isVisible()).length)).toBe(0)
  }

  // The window closes while the agent works; then the agent needs a permission.
  let goOn = () => {}
  held = new Promise<void>(resolve => { goOn = resolve })
  await sendPrompt(window, 'please clean the build output, slowly')
  await expect(transcriptMessage(window, 'please clean the build output, slowly')).toBeVisible()
  await expect.poll(() => agentTurnRequests(llm.requests, 'slowly').length, { timeout: 60_000 }).toBeGreaterThan(0)
  await closeWindows()
  goOn()
  await expect.poll(async () => (await ofKind(app, 'needsInput')).length, { timeout: 90_000 }).toBe(1)
  expect((await ofKind(app, 'needsInput'))[0]).toMatchObject({ shown: true, title: expect.stringMatching(/^Needs your input: /), body: 'Permission required: Bash' })

  // A click opens the app on the chat, where the question waits for its answer.
  const second = await clickNewest()
  const deny = second.getByRole('button', { name: 'No', exact: true }).last()
  await expect(deny).toBeVisible({ timeout: 60_000 })

  // Closed again right after the answer: the end of the turn is told as well.
  held = new Promise<void>(resolve => { goOn = resolve })
  await deny.click()
  await closeWindows()
  goOn()
  await expect.poll(async () => (await ofKind(app, 'success')).length, { timeout: 90_000 }).toBe(1)
  expect((await ofKind(app, 'success'))[0]).toMatchObject({ shown: true, title: expect.stringMatching(/^Finished: /) })
  const third = await clickNewest()
  await expect(transcriptMessage(third, 'please clean the build output, slowly')).toBeVisible({ timeout: 60_000 })
  // One notification for each: the window that opened did not send them again.
  expect((await notifications(app)).map(n => n.kind)).toEqual(['needsInput', 'success'])
})
