/**
 * Supervised mode (issue #35, gap-analysis row KR-35): the agent pauses after each step
 * that edits files and continues only after the user has reviewed the changes with the
 * per-file / per-hunk review from #34.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { agentTurnRequests, lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'

const MODEL = 'fake-model'

/** Tool results since the last user message: which step of the run the model is on. */
function toolResultsThisRun(body: any): string[] {
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const lastUser = messages.map(m => m?.role).lastIndexOf('user')
  return messages.slice(lastUser + 1).filter(m => m?.role === 'tool').map(m => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
}

const write = (path: string, content: string) => ({
  name: 'write',
  arguments: { _displayName: `Write ${path.split('/').pop()}`, _intent: 'Write a file', path, content },
})

/** Each keyword runs one write per step, then replies `done`. */
function scriptedModel(script: Record<string, { steps: Array<{ path: string; content: string }>; done: string }>) {
  return (body: any): FakeTurn | undefined => {
    if (!Array.isArray(body?.tools)) return undefined
    const prompt = lastUserText(body)
    const entry = Object.entries(script).find(([keyword]) => prompt.includes(keyword))
    if (!entry) return undefined
    const [, run] = entry
    const step = toolResultsThisRun(body).length
    if (step < run.steps.length) return { toolCalls: [write(run.steps[step]!.path, run.steps[step]!.content)] }
    return { content: run.done }
  }
}

async function useExecuteMode(window: Page) {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()
}

const transcriptMessage = (window: Page, text: string) =>
  window.getByRole('paragraph').filter({ hasText: text }).first()

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm?.close()
})

test('KR-35: Supervised mode pauses after each step that edits files until the user reviews', async ({ launch, profile }) => {
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const file = (name: string) => join(project, name)
  const read = (name: string) => readFileSync(file(name), 'utf-8')
  writeFileSync(file('a.txt'), 'alpha\n')
  writeFileSync(file('c.txt'), 'charlie\n')

  llm = await startFakeLlmServer({
    reply: 'Noted.',
    model: MODEL,
    respond: scriptedModel({
      'SUP-REJECT': { steps: [{ path: file('a.txt'), content: 'ALPHA\n' }, { path: file('b.txt'), content: 'built on ALPHA\n' }], done: 'Reject run done.' },
      'SUP-ACCEPT': { steps: [{ path: file('c.txt'), content: 'CHARLIE\n' }, { path: file('d.txt'), content: 'delta\n' }], done: 'Accept run done.' },
      'SUP-STOP': { steps: [{ path: file('e.txt'), content: 'echo\n' }, { path: file('f.txt'), content: 'foxtrot\n' }], done: 'Stop run done.' },
      'UNSUPERVISED': { steps: [{ path: file('g.txt'), content: 'golf\n' }, { path: file('h.txt'), content: 'hotel\n' }], done: 'Unsupervised run done.' },
    }),
  })

  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await useExecuteMode(window)

  // Turn Supervised mode on from the mode menu.
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  const supervisedSwitch = window.getByRole('switch', { name: 'Supervised' })
  await expect(supervisedSwitch).toHaveAttribute('aria-checked', 'false')
  await supervisedSwitch.click()
  await expect(supervisedSwitch).toHaveAttribute('aria-checked', 'true')
  await window.keyboard.press('Escape')
  await expect(window.getByTestId('supervised-indicator')).toBeVisible()

  // ── Reject: the agent edits a.txt, then pauses before its next step ──
  await sendMessage(window, 'Please run SUP-REJECT')
  // The composer keeps a hidden copy of the card for its height animation; use the visible one.
  const card = window.getByTestId('supervised-review-request').filter({ visible: true })
  await expect(card).toBeVisible({ timeout: 90_000 })
  await expect(card.getByText('a.txt')).toBeVisible()
  expect(read('a.txt')).toBe('ALPHA\n')
  expect(existsSync(file('b.txt'))).toBe(false) // the next step waits

  await card.getByRole('button', { name: 'Review changes' }).click()
  await expect(window.getByText('1 change to review')).toBeVisible()
  await window.getByRole('button', { name: 'Reject all changes in a.txt' }).click()
  await expect(window.getByText('All changes reviewed')).toBeVisible()
  expect(read('a.txt')).toBe('alpha\n')
  await window.keyboard.press('Escape')

  await card.getByRole('button', { name: 'Accept and continue' }).click()
  await expect(transcriptMessage(window, 'Reject run done.')).toBeVisible({ timeout: 90_000 })
  // The step that would have built on the rejected edit was turned away, with the reason.
  expect(existsSync(file('b.txt'))).toBe(false)
  expect(read('a.txt')).toBe('alpha\n')
  // The agent's last request of the run (side requests such as Auto's reviewer or the title offer no tools)
  const afterReject = agentTurnRequests(llm.requests, 'SUP-REJECT').at(-1)
  expect(toolResultsThisRun(afterReject?.body).join('\n')).toContain('rejected or changed some of them')
  expect(toolResultsThisRun(afterReject?.body).join('\n')).toContain(file('a.txt'))

  // ── Accept and continue without deciding: the rest is accepted and the agent goes on ──
  await sendMessage(window, 'Now SUP-ACCEPT')
  await expect(card).toBeVisible({ timeout: 90_000 })
  expect(existsSync(file('d.txt'))).toBe(false)
  await card.getByRole('button', { name: 'Accept and continue' }).click()
  await expect(transcriptMessage(window, 'Accept run done.')).toBeVisible({ timeout: 90_000 })
  expect(read('c.txt')).toBe('CHARLIE\n')
  expect(read('d.txt')).toBe('delta\n')
  // The turn's review keeps what was accepted at the pause: only the later edit is pending.
  // (The turn's changes card opens the review with "See all"; "Review changes" is the pause card's.)
  await window.getByRole('button', { name: /^See all/ }).last().click()
  await expect(window.getByText('1 change to review')).toBeVisible()
  await expect(window.getByRole('region', { name: 'Changes in c.txt' }).getByText('All changes in this file have been reviewed.')).toBeVisible()
  await window.keyboard.press('Escape')

  // ── Stop: the run ends and the next step never runs ──
  await sendMessage(window, 'Then SUP-STOP')
  await expect(card).toBeVisible({ timeout: 90_000 })
  await card.getByRole('button', { name: 'Stop' }).click()
  await expect(card).toBeHidden()
  await expect(window.getByRole('button', { name: /^Permissions:/ })).toBeVisible()
  await window.waitForTimeout(1500)
  expect(read('e.txt')).toBe('echo\n')
  expect(existsSync(file('f.txt'))).toBe(false)

  // ── Supervised off: no pause ──
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('switch', { name: 'Supervised' }).click()
  await expect(window.getByRole('switch', { name: 'Supervised' })).toHaveAttribute('aria-checked', 'false')
  await window.keyboard.press('Escape')
  await sendMessage(window, 'Finally UNSUPERVISED')
  await expect(transcriptMessage(window, 'Unsupervised run done.')).toBeVisible({ timeout: 90_000 })
  expect(read('g.txt')).toBe('golf\n')
  expect(read('h.txt')).toBe('hotel\n')

  expect(pageErrors).toEqual([])
})
