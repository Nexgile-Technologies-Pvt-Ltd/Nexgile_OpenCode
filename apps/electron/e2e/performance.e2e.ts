/**
 * Runtime performance budgets (issue #92): startup, first reply, opening the code editor and
 * the search palette, typing latency and memory, measured in the real app against the budgets
 * in apps/electron/quality/budgets.json (with `runtime.byPlatform.<os>` applied, DSK-10). The
 * measurements are attached to the test (`performance.json`: platform, metrics and the budgets that
 * applied) and printed, so a CI run shows the trend even when it passes. With NEXGILE_PERF_REPORT set,
 * the same JSON is written to that file too; CI's trend report (scripts/perf-report.ts) reads it.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { runtimeBudgets } from './support/budgets'
import { createProfile, launchApp } from './support/app'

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

/** Opening the search palette, closed again after. */
async function searchPaletteOpenMs(window: Page): Promise<number> {
  const ms = await timed(async () => {
    await window.keyboard.press(`${MOD}+k`)
    await expect(window.getByRole('listbox', { name: 'Results' })).toBeVisible()
  })
  await window.keyboard.press('Escape')
  await expect(window.getByRole('listbox', { name: 'Results' })).toBeHidden()
  return ms
}

/**
 * Opening the code editor (Monaco is loaded on first open), closed again after. Its title row is drawn when Close
 * editor is: that button stays at every width, while a narrow editor (as on the Windows runner) folds Open file into
 * the row's ⋯ menu.
 */
async function editorOpenMs(window: Page): Promise<number> {
  const ms = await timed(async () => {
    await window.keyboard.press(`${MOD}+e`)
    const workbench = window.getByTestId('workbench')
    await expect(workbench).toBeVisible()
    await expect(workbench.getByRole('button', { name: 'Close editor' })).toBeVisible()
  })
  await window.keyboard.press(`${MOD}+e`)
  return ms
}

test('stays within the runtime performance budgets', async ({ launch }, testInfo) => {
  const metrics: Record<string, number> = {}
  const { budgets, overridden } = runtimeBudgets()

  // Cold start: a fresh profile, up to the first onboarding screen.
  const onboarding = (window: Page) => expect(window.getByRole('heading', { name: 'Choose your provider' })).toBeVisible()
  let first!: Awaited<ReturnType<typeof launch>>
  metrics.coldStartToOnboardingMs = await timed(async () => {
    first = await launch()
    await onboarding(first.window)
  })
  const { window } = first
  await setUpFakeModel(window, llm)

  // First reply from the model (fake, instant): app, session manager and agent round trip.
  metrics.firstReplyMs = await timed(async () => {
    await sendPrompt(window, 'Say hello')
    await expect(transcriptMessage(window, 'Ready when you are.')).toBeVisible()
  })

  metrics.searchPaletteOpenMs = await searchPaletteOpenMs(window)
  metrics.editorOpenMs = await editorOpenMs(window)

  metrics.keystrokeToPaintMs = await keystrokeToPaintP95(window, 'The quick brown fox jumps over the lazy dog')
  metrics.totalMemoryMb = await totalMemoryMb(first.app)
  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // Warm start: the same profile, set up, up to a ready composer.
  const warmStart = async () => {
    let second!: Awaited<ReturnType<typeof launch>>
    const ms = await timed(async () => {
      second = await launch()
      await expect(second.window.getByRole('button', { name: 'Send message' })).toBeVisible()
    })
    expect(second.pageErrors).toEqual([])
    return { ms, second }
  }
  const warm = await warmStart()
  metrics.warmStartToComposerMs = warm.ms

  // A time over its budget is measured once more, as it was the first time, and the better one counts: the hosted
  // runners stall for seconds now and then (Tests run 48969160423: a Windows cold start of 27.6 s where 5 to 8 s is
  // usual, and 3 s to open the search palette in the same test where 0.1 to 0.5 s is usual; on macOS a cold start of
  // 12.2 s where 4 to 7.5 s is usual). Both measurements are reported.
  const over = (name: string) => metrics[name]! > budgets[name as keyof typeof budgets]!
  const firstTry: Record<string, number> = {}
  const again = async (name: string, measure: () => Promise<number>) => {
    if (!over(name)) return
    firstTry[name] = metrics[name]!
    metrics[name] = Math.min(metrics[name]!, await measure())
  }
  // The palette and the editor open for the first time in the second app's process too
  await again('searchPaletteOpenMs', () => searchPaletteOpenMs(warm.second.window))
  await again('editorOpenMs', () => editorOpenMs(warm.second.window))
  await warm.second.app.close()
  await again('warmStartToComposerMs', async () => {
    const third = await warmStart()
    await third.second.app.close()
    return third.ms
  })
  await again('coldStartToOnboardingMs', async () => {
    const fresh = createProfile()
    try {
      let running!: Awaited<ReturnType<typeof launchApp>>
      const ms = await timed(async () => {
        running = await launchApp(fresh)
        await onboarding(running.window)
      })
      await running.app.close()
      return ms
    } finally {
      fresh.dispose()
    }
  })
  if (Object.keys(firstTry).length) console.log(`Measured again after a first try over budget: ${JSON.stringify(firstTry)}`)

  // Report every measurement, then check them all (so one failure still shows the rest).
  const report = Object.entries(budgets).map(([name, budget]) => ({ name, actual: metrics[name], budget, ok: metrics[name] <= budget }))
  const text = report
    .map(r => `${r.ok ? 'ok  ' : 'FAIL'}  ${r.name.padEnd(24)} ${String(r.actual).padStart(6)} / ${r.budget}${overridden.includes(r.name) ? ` (byPlatform.${process.platform})` : ''}`)
    .join('\n')
  console.log(`Runtime budgets on ${process.platform}:\n${text}`)
  const json = JSON.stringify({ platform: process.platform, metrics, budgets, overridden, ...(Object.keys(firstTry).length ? { firstTry } : {}) }, null, 2)
  await testInfo.attach('performance.json', { body: json, contentType: 'application/json' })
  if (process.env.NEXGILE_PERF_REPORT) {
    mkdirSync(dirname(process.env.NEXGILE_PERF_REPORT), { recursive: true })
    writeFileSync(process.env.NEXGILE_PERF_REPORT, json)
  }
  for (const r of report) expect.soft(r.actual, `${r.name} within budget`).toBeLessThanOrEqual(r.budget)
})
