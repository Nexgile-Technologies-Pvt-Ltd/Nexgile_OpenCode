/**
 * Runtime performance budgets (issue #92): startup, first reply, opening the code editor and
 * the search palette, typing latency and memory, measured in the real app against the budgets
 * in apps/electron/quality/budgets.json. The measurements are attached to the test
 * (`performance.json`) and printed, so a CI run shows the trend even when it passes.
 */
import { writeFileSync } from 'node:fs'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { budgets } from './support/budgets'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Ready when you are.' })
})

test.afterEach(async () => {
  await llm.close()
})

/** Time from now until `until` resolves, in ms. */
async function timed(until: () => Promise<unknown>): Promise<number> {
  const start = performance.now()
  await until()
  return Math.round(performance.now() - start)
}

/** Resident memory of every app process (main, renderer, GPU, utility), in MB. */
async function totalMemoryMb(app: ElectronApplication): Promise<number> {
  const kb = await app.evaluate(({ app }) => app.getAppMetrics().reduce((sum, m) => sum + (m.memory?.workingSetSize ?? 0), 0))
  return Math.round(kb / 1024)
}

/**
 * Keystroke-to-paint latency in the composer: for each typed key, the time from its keydown
 * to the first animation frame after the text changed. Returns the 95th percentile in ms.
 */
async function keystrokeToPaintP95(window: Page, text: string): Promise<number> {
  const editor = window.locator('[contenteditable="true"]').first()
  await editor.click()
  await window.evaluate(() => {
    const target = document.activeElement as HTMLElement
    const samples: number[] = []
    let pending: number | null = null
    ;(window as any).__keystrokeSamples = samples
    document.addEventListener('keydown', () => { pending = performance.now() }, true)
    new MutationObserver(() => {
      if (pending === null) return
      const start = pending
      pending = null
      requestAnimationFrame(() => samples.push(performance.now() - start))
    }).observe(target, { childList: true, subtree: true, characterData: true })
  })
  for (const char of text) {
    await window.keyboard.type(char)
    await window.waitForTimeout(15)
  }
  await window.waitForTimeout(100)
  const samples: number[] = await window.evaluate(() => (window as any).__keystrokeSamples)
  expect(samples.length).toBeGreaterThan(text.length / 2)
  const sorted = [...samples].sort((a, b) => a - b)
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))])
}

test('stays within the runtime performance budgets', async ({ launch }, testInfo) => {
  const metrics: Record<string, number> = {}

  // Cold start: a fresh profile, up to the first onboarding screen.
  let first!: Awaited<ReturnType<typeof launch>>
  metrics.coldStartToOnboardingMs = await timed(async () => {
    first = await launch()
    await expect(first.window.getByRole('heading', { name: 'Choose your provider' })).toBeVisible()
  })
  const { window } = first
  await setUpFakeModel(window, llm)

  // First reply from the model (fake, instant): app, session manager and agent round trip.
  metrics.firstReplyMs = await timed(async () => {
    await sendPrompt(window, 'Say hello')
    await expect(transcriptMessage(window, 'Ready when you are.')).toBeVisible()
  })

  // Search palette.
  metrics.searchPaletteOpenMs = await timed(async () => {
    await window.keyboard.press(`${MOD}+k`)
    await expect(window.getByRole('listbox', { name: 'Results' })).toBeVisible()
  })
  await window.keyboard.press('Escape')
  await expect(window.getByRole('listbox', { name: 'Results' })).toBeHidden()

  // Code editor (Monaco is loaded on first open).
  metrics.editorOpenMs = await timed(async () => {
    await window.keyboard.press(`${MOD}+e`)
    await expect(window.getByTestId('workbench')).toBeVisible()
    await expect(window.getByRole('button', { name: 'Open file' })).toBeVisible()
  })
  await window.keyboard.press(`${MOD}+e`)

  metrics.keystrokeToPaintMs = await keystrokeToPaintP95(window, 'The quick brown fox jumps over the lazy dog')
  metrics.totalMemoryMb = await totalMemoryMb(first.app)
  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // Warm start: the same profile, set up, up to a ready composer.
  let second!: Awaited<ReturnType<typeof launch>>
  metrics.warmStartToComposerMs = await timed(async () => {
    second = await launch()
    await expect(second.window.getByRole('button', { name: 'Send message' })).toBeVisible()
  })
  expect(second.pageErrors).toEqual([])

  // Report every measurement, then check them all (so one failure still shows the rest).
  const report = Object.entries(budgets.runtime).map(([name, budget]) => ({ name, actual: metrics[name], budget, ok: metrics[name] <= budget }))
  const text = report.map(r => `${r.ok ? 'ok  ' : 'FAIL'}  ${r.name.padEnd(24)} ${String(r.actual).padStart(6)} / ${r.budget}`).join('\n')
  console.log(`Runtime budgets on ${process.platform}:\n${text}`)
  await testInfo.attach('performance.json', { body: JSON.stringify({ platform: process.platform, metrics, budgets: budgets.runtime }, null, 2), contentType: 'application/json' })
  if (process.env.NEXGILE_PERF_REPORT) writeFileSync(process.env.NEXGILE_PERF_REPORT, JSON.stringify(metrics, null, 2))
  for (const r of report) expect.soft(r.actual, `${r.name} within budget`).toBeLessThanOrEqual(r.budget)
})
