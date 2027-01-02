/**
 * Visuals inside a reply (ART-48, #281), end to end in a chat:
 *
 * - A reply with a `chart` fence draws the chart; hovering shows a value; it reads in dark.
 * - Save as artifact on the chart makes a `data` artifact with the same chart; saving it again
 *   makes v2 of the same artifact.
 * - A `timeline` of 8 events draws without overlap at 480 px wide.
 * - A `table` draws its columns; a block that is not in its form shows the error with its source.
 * - The prompt the model got has the `## Inline visuals` section.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI

const CHART = { type: 'bar', title: 'Plan prices', labels: ['Basic', 'Team', 'Business'], datasets: [{ label: 'USD a month', data: [8, 20, 45] }] }
const TIMELINE = {
  title: 'Release week',
  items: Array.from({ length: 8 }, (_, i) => ({
    time: `Day ${i + 1}, 09:00`,
    title: `Step ${i + 1}: ${['Branch cut', 'Freeze', 'Tests', 'Fixes', 'Notes', 'Sign-off', 'Ship', 'Announce'][i]}`,
    text: i === 3 ? 'Two flaky tests in the checkout suite were fixed and the suite ran green three times in a row.' : undefined,
    tone: (['good', 'info', 'warn', 'bad'] as const)[i % 4],
  })),
}
const TABLE = { title: 'Plans', columns: ['Plan', 'Seats', 'Price'], rows: [['Basic', 1, 8], ['Team', 10, 20], ['Business', 50, 45]] }

const fence = (kind: string, body: unknown) => `\`\`\`${kind}\n${typeof body === 'string' ? body : JSON.stringify(body)}\n\`\`\``
const REPLY = [
  'Here is a quick look at the three plans.',
  '',
  fence('chart', CHART),
  '',
  fence('table', TABLE),
  '',
  'And the release week:',
  '',
  fence('timeline', TIMELINE),
  '',
  fence('chart', '{"labels": ["A"], "datasets": [{"data": [1, 2]}]'),
  '',
  'Business costs over five times Basic.',
].join('\n')

const call = <R,>(window: Page, fn: keyof Api, ...args: unknown[]): Promise<R> =>
  window.evaluate(({ fn, args }) => ((globalThis as unknown as { electronAPI: Record<string, (...a: unknown[]) => Promise<unknown>> }).electronAPI[fn]!(...args)), { fn: fn as string, args }) as Promise<R>

interface Saved { id: string; type: string; name: string; currentVersion: number; savedFrom?: { block?: string } }

test('inline visuals: chart with hover, Save as artifact twice is v2, timeline at 480 px, table, error with source, prompt section (ART-48)', async ({ launch }, testInfo) => {
  test.setTimeout(240_000)
  const llm: FakeLlmServer = await startFakeLlmServer({
    reply: 'Noted.',
    respond: (body: any) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      return lastUserText(body).includes('quick chart') ? { content: REPLY } : undefined
    },
  })
  try {
    const { app, window, pageErrors } = await launch()
    await app.evaluate(({ BrowserWindow, nativeTheme }) => {
      BrowserWindow.getAllWindows()[0]!.setSize(1440, 900)
      nativeTheme.themeSource = 'light'
    })
    await setUpFakeModel(window, llm)
    const [workspace] = await call<Array<{ id: string }>>(window, 'getWorkspaces')
    const ws = workspace!.id

    await sendPrompt(window, "Compare these three plans' prices in a quick chart")
    await expect(transcriptMessage(window, 'Business costs over five times Basic.')).toBeVisible({ timeout: 90_000 })

    // The recorded prompt has the section
    const prompts = llm.requests.filter(r => Array.isArray(r.body?.tools) && r.body.tools.length > 0).map(r => JSON.stringify(r.body))
    expect(prompts.some(p => p.includes('## Inline visuals'))).toBe(true)

    // The chart: drawn by the shared chart renderer, a value on hover
    const chart = window.locator('[data-testid="inline-visual"][data-kind="chart"]').first()
    await expect(chart).toBeVisible()
    await expect(chart).toHaveAccessibleName('Plan prices')
    await expect(chart.getByTestId('inline-chart')).toHaveAttribute('data-chart-kind', 'bar')
    const plot = chart.getByTestId('artifact-chart-plot')
    await expect(plot.locator('img')).toBeVisible()
    await plot.scrollIntoViewIfNeeded()
    const box = (await plot.boundingBox())!
    expect(box.width).toBeGreaterThan(300)
    await window.mouse.move(box.x + box.width * 0.82, box.y + box.height * 0.6)
    const tooltip = chart.getByTestId('artifact-chart-tooltip')
    await expect(tooltip).toBeVisible()
    await expect(tooltip).toHaveText(/^(Basic|Team|Business), USD a month: (8|20|45)$/)
    await window.screenshot({ path: testInfo.outputPath('inline-visuals-light.png') })
    await window.mouse.move(box.x + box.width / 2, box.y - 80)
    await expect(tooltip).toHaveCount(0)

    // The table and the error with its source
    const table = window.locator('[data-testid="inline-visual"][data-kind="table"]')
    await expect(table.getByRole('columnheader')).toHaveText(['Plan', 'Seats', 'Price'])
    await expect(table.getByRole('row')).toHaveCount(4)
    const error = window.getByTestId('inline-visual-error')
    await expect(error).toContainText('This chart block could not be drawn: not JSON')
    await expect(error).toContainText('"datasets": [{"data": [1, 2]}]')
    await expect(error.getByTestId('block-save-artifact')).toHaveCount(0)

    // The timeline: 8 events at 480 px wide, none overlapping and none cut off
    const timeline = window.locator('[data-testid="inline-visual"][data-kind="timeline"]')
    await timeline.evaluate(el => { (el as HTMLElement).style.width = '480px' })
    const items = timeline.locator('[data-testid="inline-timeline"] > li')
    await expect(items).toHaveCount(8)
    const boxes = await items.evaluateAll(els => els.map(el => {
      const r = el.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, right: r.right, scroll: el.scrollWidth <= el.clientWidth + 1 }
    }))
    const frame = (await timeline.boundingBox())!
    for (let i = 0; i < boxes.length; i++) {
      expect(boxes[i]!.scroll).toBe(true)
      expect(boxes[i]!.right).toBeLessThanOrEqual(frame.x + frame.width + 1)
      if (i > 0) expect(boxes[i]!.top).toBeGreaterThanOrEqual(boxes[i - 1]!.bottom - 0.5)
    }
    await timeline.screenshot({ path: testInfo.outputPath('inline-timeline-480.png') })

    // Save as artifact on the chart: a data artifact with the same chart
    const dialog = window.getByTestId('save-artifact-dialog')
    await chart.getByRole('button', { name: 'Save as creation' }).click()
    await expect(dialog).toHaveAttribute('data-type', 'data')
    await expect(window.getByTestId('save-artifact-name')).toHaveValue('Plan prices')
    await window.getByTestId('save-artifact-confirm').click()
    await expect(dialog).toHaveCount(0)
    let saved: Saved | undefined
    await expect.poll(async () => (saved = (await call<Saved[]>(window, 'listArtifacts', ws)).find(a => a.type === 'data'))?.currentVersion, { timeout: 15_000 }).toBe(1)
    expect(saved!.savedFrom?.block).toMatch(/^line:\d+-\d+$/)
    const v1 = await call<{ content: string }>(window, 'getArtifactVersion', ws, saved!.id, 1)
    const dashboard = JSON.parse(v1.content)
    expect(dashboard.title).toBe('Plan prices')
    expect(dashboard.tiles).toEqual([{ kind: 'chart', chart: 'bar', title: 'Plan prices', labels: ['Basic', 'Team', 'Business'], series: [{ name: 'USD a month', values: [8, 20, 45] }] }])

    // ... saving it again makes v2 of the same artifact, never a second one
    await chart.getByRole('button', { name: 'Save as creation' }).click()
    await expect(window.getByTestId('save-artifact-confirm')).toHaveText('Save version 2')
    await window.getByTestId('save-artifact-confirm').click()
    await expect.poll(async () => (await call<Saved[]>(window, 'listArtifacts', ws)).find(a => a.id === saved!.id)?.currentVersion).toBe(2)
    expect((await call<Saved[]>(window, 'listArtifacts', ws)).filter(a => a.type === 'data')).toHaveLength(1)

    // The saved artifact draws the same chart in the viewer
    await window.evaluate((id) => {
      globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true }))
    }, saved!.id)
    const viewer = window.locator('[data-testid="artifact-view"][data-surface="viewer"]')
    await expect(viewer.getByTestId('artifact-chart')).toHaveAttribute('data-chart-kind', 'bar')

    // Dark: back in the chat, the chart reads on the dark page
    await window.goBack().catch(() => {})
    const session = (await call<Array<{ id: string; hidden?: boolean }>>(window, 'getSessions')).find(s => !s.hidden)!.id
    await window.evaluate((id) => {
      globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `allSessions/session/${id}` }, bubbles: true }))
    }, session)
    await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
    await expect(window.locator('html')).toHaveClass(/dark/)
    await expect(chart.getByTestId('inline-chart')).toHaveAttribute('data-art-theme', 'dark')
    // The chat that was opened again still goes to its end once: on GitHub's Windows the chart moved away from under the mouse
    await expect(async () => {
      await chart.scrollIntoViewIfNeeded()
      const darkBox = (await plot.boundingBox())!
      await window.mouse.move(darkBox.x + darkBox.width * 0.82, darkBox.y + darkBox.height * 0.6)
      await expect(tooltip).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 30_000 })
    await window.waitForTimeout(300)
    await window.screenshot({ path: testInfo.outputPath('inline-visuals-dark.png') })
    expect(pageErrors).toEqual([])
  } finally {
    await llm.close()
  }
})
