/**
 * Data and dashboards (ART-34, #267), end to end.
 *
 * The first test draws the dashboard from a ```dashboard block in the chat, with the viewer
 * (`DataArtifactRenderer`) a `data` artifact opens in. It checks:
 * - the scripted dashboard (3 KPIs, a line chart and a bar chart over one table, and the table)
 *   renders, with each tile's source line;
 * - hovering the line chart shows a value; the arrow keys read the values, announced politely;
 * - View data shows the chart's rows; a legend toggle turns a series off;
 * - the table's CSV download;
 * - a chart with 10 series gets the dashboard-rule finding;
 * - light and dark screenshots.
 * And live data: a `data` artifact open in the viewer whose chart is bound to a data-store series
 * gets the point `write_artifact_data` appends (no new version) within a second.
 * And the artifact itself: the scripted model makes the dashboard with `create_artifact`; it opens
 * in the artifact viewer with its KPIs, charts, hover and View data, and a dashboard with 10 series
 * gets the series finding in the tool result.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']

const DASHBOARD = {
  title: 'Signups',
  tiles: [
    { kind: 'kpi', label: 'Signups in June', table: 'monthly', column: 'signups', agg: 'last', delta: '+18%', source: 'signups.csv', asOf: '2026-07-01T09:00:00Z' },
    { kind: 'kpi', label: 'Signups this year', table: 'monthly', column: 'signups', agg: 'sum', source: 'signups.csv', asOf: '2026-07-01T09:00:00Z' },
    { kind: 'kpi', label: 'Paid conversion', value: '4.2%', delta: '-0.3 pt' },
    { kind: 'chart', id: 'trend', chart: 'line', title: 'Signups by month', takeaway: 'Up every month since February.', table: 'monthly', x: 'month', y: ['signups'], xLabel: 'Month', yLabel: 'Signups', source: 'signups.csv' },
    { kind: 'chart', id: 'plans', chart: 'bar', title: 'Signups by plan', takeaway: 'Team grows fastest.', table: 'monthly', x: 'month', y: ['free', 'team'], xLabel: 'Month', yLabel: 'Signups', source: 'signups.csv' },
    { kind: 'table', title: 'Monthly', table: 'monthly', source: 'signups.csv' },
  ],
  data: {
    tables: {
      monthly: {
        columns: ['month', 'signups', 'free', 'team'],
        rows: [['Jan', 120, 100, 20], ['Feb', 110, 90, 20], ['Mar', 150, 115, 35], ['Apr', 190, 140, 50], ['May', 230, 165, 65], ['Jun', 272, 190, 82]],
      },
    },
  },
}

/** One chart with 10 series: the dashboard check finds it. */
const CROWDED = {
  title: 'Regions',
  tiles: [{
    kind: 'chart',
    chart: 'line',
    title: 'Signups by region',
    takeaway: 'Too many lines to read.',
    xLabel: 'Month',
    yLabel: 'Signups',
    labels: MONTHS,
    series: Array.from({ length: 10 }, (_, i) => ({ name: `Region ${i + 1}`, values: MONTHS.map((_, m) => 10 + i * 3 + m * 2) })),
  }],
}

const DASHBOARD_PROMPT = 'Dashboard of monthly signups DATA_E2E'
const CROWDED_PROMPT = 'Chart every region DATA_E2E'

let llm: FakeLlmServer
/** The data artifact the scripted write_artifact_data call writes to. */
let liveId = ''
const LIVE_PROMPT = 'Add today to the signups LIVE_E2E'
const TODAY = Date.parse('2026-11-19T00:00:00Z')
const ARTIFACT_PROMPT = 'Make the signups dashboard DATA_ARTIFACT'
const CROWDED_ARTIFACT_PROMPT = 'Make a regions dashboard DATA_CROWDED_ARTIFACT'

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Done.',
    respond: body => {
      const text = lastUserText(body)
      const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
      const withTools = Array.isArray(body?.tools) && body.tools.length > 0
      if (withTools && text.includes(LIVE_PROMPT)) {
        if (messages.at(-1)?.role === 'tool') return { content: 'Written.' }
        return { toolCalls: [{ name: 'mcp__session__write_artifact_data', arguments: { id: liveId, appendSeries: { daily: [{ t: TODAY, v: 31 }] } } }] }
      }
      if (withTools && messages.at(-1)?.role === 'tool' && (text.includes(ARTIFACT_PROMPT) || text.includes(CROWDED_ARTIFACT_PROMPT))) return { content: 'Made it.' }
      if (withTools && text.includes(ARTIFACT_PROMPT)) {
        return { toolCalls: [{ name: 'mcp__session__create_artifact', arguments: { type: 'data', name: 'Signups dashboard', description: 'Monthly signups by plan.', icon: 'chart', content: JSON.stringify(DASHBOARD, null, 2) } }] }
      }
      if (withTools && text.includes(CROWDED_ARTIFACT_PROMPT)) {
        return { toolCalls: [{ name: 'mcp__session__create_artifact', arguments: { type: 'data', name: 'Regions dashboard', description: 'Signups by region.', icon: 'chart', content: JSON.stringify(CROWDED, null, 2) } }] }
      }
      if (text.includes(DASHBOARD_PROMPT)) return { content: `Here is the dashboard.\n\n\`\`\`dashboard\n${JSON.stringify(DASHBOARD, null, 2)}\n\`\`\`\n` }
      if (text.includes(CROWDED_PROMPT)) return { content: `Here it is.\n\n\`\`\`dashboard\n${JSON.stringify(CROWDED, null, 2)}\n\`\`\`\n` }
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

async function saveDownloadsTo(app: ElectronApplication, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true })
  await app.evaluate(({ session, BrowserWindow }, target) => {
    const sessions = new Set([session.defaultSession, ...BrowserWindow.getAllWindows().map(w => w.webContents.session)])
    for (const ses of sessions) {
      ses.on('will-download', (_event, item) => item.setSavePath(`${target}/${item.getFilename()}`))
    }
  }, dir)
}

async function waitForFile(dir: string, suffix: string): Promise<string> {
  let found: string | undefined
  await expect.poll(() => {
    found = readdirSync(dir).find(name => name.endsWith(suffix))
    return found && existsSync(join(dir, found)) && readFileSync(join(dir, found)).length > 0
  }, { timeout: 30_000 }).toBeTruthy()
  return join(dir, found!)
}

test('dashboard: 3 KPIs, line and bar charts, hover, View data, CSV and the series rule (ART-34)', async ({ launch, profile }, testInfo) => {
  test.setTimeout(240_000)
  const running = await launch()
  const { window, app } = running
  const downloads = join(profile.home, 'Downloads-e2e')
  await saveDownloadsTo(app, downloads)

  await completeOnboardingWithFakeLlm(window, llm)
  await sendPrompt(window, DASHBOARD_PROMPT)
  const block = window.getByTestId('dashboard-block')
  await expect(block).toBeVisible({ timeout: 90_000 })
  const dashboard = block.getByTestId('data-artifact')
  await expect(dashboard).toHaveAttribute('aria-label', 'Signups')

  // Three KPIs in one row, worked out from the table
  const kpis = dashboard.getByTestId('data-kpi')
  await expect(kpis).toHaveCount(3)
  await expect(kpis.nth(0)).toContainText('Signups in June')
  await expect(kpis.nth(0)).toContainText('272')
  await expect(kpis.nth(1)).toContainText('1,072')
  await expect(kpis.nth(2)).toContainText('4.2%')
  await expect(dashboard.getByRole('list', { name: 'Key figures' })).toHaveCount(1)
  await expect(dashboard.getByTestId('data-source').first()).toContainText('Source: signups.csv')

  // A line chart and a bar chart, each with its title and takeaway
  const charts = dashboard.getByTestId('data-chart-tile')
  await expect(charts).toHaveCount(2)
  const trend = charts.filter({ hasText: 'Signups by month' })
  const plans = charts.filter({ hasText: 'Signups by plan' })
  await expect(trend.getByTestId('artifact-chart')).toHaveAttribute('data-chart-kind', 'line')
  await expect(plans.getByTestId('artifact-chart')).toHaveAttribute('data-chart-kind', 'bar')
  await expect(trend).toContainText('Up every month since February.')
  await expect(dashboard.getByTestId('dashboard-findings')).toHaveCount(0)

  // Hovering a point shows its value
  const plot = trend.getByTestId('artifact-chart-plot')
  await expect(plot.locator('img')).toBeVisible()
  await trend.scrollIntoViewIfNeeded()
  const box = (await plot.boundingBox())!
  await window.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2)
  const tooltip = trend.getByTestId('artifact-chart-tooltip')
  await expect(tooltip).toBeVisible()
  await expect(tooltip).toHaveText(/^(Jan|Feb|Mar|Apr|May|Jun), signups: \d+$/)
  await window.screenshot({ path: testInfo.outputPath('dashboard-hover-light.png') })
  await window.mouse.move(box.x + box.width / 2, box.y - 60)
  await expect(tooltip).toHaveCount(0)

  // The keyboard reads the values one by one, and a screen reader hears them
  await plot.focus()
  await window.keyboard.press('ArrowRight')
  await expect(tooltip).toHaveText('Jan, signups: 120')
  await window.keyboard.press('End')
  await expect(tooltip).toHaveText('Jun, signups: 272')
  await expect(plot.locator('[aria-live="polite"]')).toHaveText('Jun, signups: 272')
  await window.keyboard.press('Escape')
  await expect(tooltip).toHaveCount(0)

  // View data shows the chart's table
  await trend.getByRole('button', { name: 'View data' }).click()
  const data = trend.getByTestId('artifact-chart-data')
  await expect(data).toBeVisible()
  await expect(data.locator('tbody tr')).toHaveCount(6)
  await expect(data.locator('tbody tr').last()).toContainText('272')
  await trend.getByRole('button', { name: 'Hide data' }).click()
  await expect(data).toHaveCount(0)

  // A legend toggle turns a series off
  const team = plans.getByRole('group', { name: 'Series' }).getByRole('button', { name: 'team' })
  await expect(team).toHaveAttribute('aria-pressed', 'true')
  await team.click()
  await expect(team).toHaveAttribute('aria-pressed', 'false')
  await team.click()

  // The table, and its CSV
  const table = dashboard.getByTestId('data-table-tile')
  await expect(table.locator('tbody tr')).toHaveCount(6)
  await table.getByRole('button', { name: 'Download data as CSV' }).click()
  const csv = readFileSync(await waitForFile(downloads, '.csv'), 'utf8')
  // The mark in front tells Excel that the file is UTF-8
  expect(csv.split(/\r?\n/)[0]).toBe('\uFEFFmonth,signups,free,team')
  expect(csv).toContain('Jun,272,190,82')

  // Light and dark, in a window tall enough for the whole dashboard
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 1900))
  await block.scrollIntoViewIfNeeded()
  await block.screenshot({ path: testInfo.outputPath('dashboard-light.png') })
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await expect(window.locator('html')).toHaveClass(/dark/)
  await window.waitForTimeout(400)
  await block.screenshot({ path: testInfo.outputPath('dashboard-dark.png') })
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'system' })

  // A chart with 10 series gets the dashboard-rule finding
  await sendPrompt(window, CROWDED_PROMPT)
  const crowded = window.getByTestId('dashboard-block').filter({ hasText: 'Signups by region' })
  await expect(crowded).toBeVisible({ timeout: 90_000 })
  const findings = crowded.getByTestId('dashboard-findings')
  await expect(findings).toBeVisible()
  await expect(findings.locator('li[data-rule="series"]')).toHaveCount(1)
  await expect(findings.locator('li[data-rule="series"]')).toContainText('10 series')

  expect(running.pageErrors).toEqual([])
})

test('live data: write_artifact_data appends a point and the open line chart shows it within 1 s (ART-34)', async ({ launch }, testInfo) => {
  test.setTimeout(240_000)
  const { window } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  type Api = Record<string, (...args: any[]) => any>

  // A dashboard whose line chart is bound to the data-store series "daily"
  const content = JSON.stringify({
    title: 'Daily signups',
    tiles: [{ kind: 'chart', chart: 'line', title: 'Signups per day', takeaway: 'Rising all week.', series: 'daily', seriesName: 'Signups', xLabel: 'Day', yLabel: 'Signups' }],
    data: { series: { daily: [{ t: '2026-11-16', v: 12 }, { t: '2026-11-17', v: 18 }, { t: '2026-11-18', v: 24 }] } },
  })
  const { ws, id } = await window.evaluate(async content => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const created = await api.createArtifact(workspace.id, { type: 'data', name: 'Daily signups board', description: 'Signups per day.', icon: 'chart', content })
    return { ws: workspace.id as string, id: created.id as string }
  }, content)
  liveId = id

  // Open it in the viewer, with the chart's data shown
  await window.evaluate(id => globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true })), id)
  const chart = window.getByTestId('artifact-content').getByTestId('data-chart-tile')
  await expect(chart).toContainText('Signups per day', { timeout: 30_000 })
  await chart.getByRole('button', { name: 'View data' }).click()
  const rows = chart.getByTestId('artifact-chart-data').locator('tbody tr')
  await expect(rows).toHaveCount(3)

  // The agent appends today's point from a chat while the viewer stays open
  await window.evaluate(async prompt => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const session = await api.createSession(workspace.id)
    void api.sendMessage(session.id, prompt)
  }, LIVE_PROMPT)
  await expect.poll(() => llm.requests.some(r => toolResultTexts(r.body).some(t => t.includes('seriesCount'))), { timeout: 90_000 }).toBe(true)
  // The push went out before the tool returned: the open chart has the point within a second
  await expect(rows).toHaveCount(4, { timeout: 1_000 })
  await expect(rows.last()).toContainText('2026-11-19')
  await expect(rows.last()).toContainText('31')
  // No new version: the store changed, not the content
  const versions = await window.evaluate(async ({ ws, id }) => (window as unknown as { electronAPI: Api }).electronAPI.listArtifactVersions(ws, id), { ws, id })
  expect(versions).toHaveLength(1)
  await chart.screenshot({ path: testInfo.outputPath('dashboard-live-point.png') })
})

test('a data artifact from create_artifact: the viewer draws its KPIs and charts, and 10 series get the finding in the result (ART-34)', async ({ launch }, testInfo) => {
  test.setTimeout(240_000)
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  /** The tool result of the scripted create_artifact for `prompt`. */
  async function make(prompt: string, name: string): Promise<any> {
    await sendPrompt(window, prompt)
    let found = ''
    await expect.poll(() => {
      found = llm.requests.flatMap(r => toolResultTexts(r.body)).find(text => text.includes(`"name": "${name}"`)) ?? ''
      return found
    }, { timeout: 90_000 }).not.toBe('')
    return JSON.parse(found)
  }
  const open = async (id: string) => {
    await window.evaluate(id => globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true })), id)
    const view = window.getByTestId('artifact-view')
    await expect(view).toHaveAttribute('data-artifact-id', id, { timeout: 30_000 })
    return view
  }

  // create_artifact makes v1; its result has no dashboard findings
  const made = await make(ARTIFACT_PROMPT, 'Signups dashboard')
  expect(made.type).toBe('data')
  expect(made.version).toBe(1)
  expect(made.check ?? '').not.toContain('[series')

  // The artifact viewer: 3 KPIs, a line chart and a bar chart, hover and View data
  const view = await open(made.id)
  const dashboard = view.getByTestId('data-artifact')
  await expect(dashboard.getByTestId('data-kpi')).toHaveCount(3)
  await expect(dashboard.getByTestId('data-kpi').nth(1)).toContainText('1,072')
  const trend = dashboard.getByTestId('data-chart-tile').filter({ hasText: 'Signups by month' })
  await expect(trend.getByTestId('artifact-chart')).toHaveAttribute('data-chart-kind', 'line')
  await expect(dashboard.getByTestId('data-chart-tile').filter({ hasText: 'Signups by plan' }).getByTestId('artifact-chart')).toHaveAttribute('data-chart-kind', 'bar')
  const plot = trend.getByTestId('artifact-chart-plot')
  await plot.focus()
  await window.keyboard.press('End')
  await expect(trend.getByTestId('artifact-chart-tooltip')).toHaveText('Jun, signups: 272')
  await window.keyboard.press('Escape')
  await trend.getByRole('button', { name: 'View data' }).click()
  await expect(trend.getByTestId('artifact-chart-data').locator('tbody tr')).toHaveCount(6)
  await window.screenshot({ path: testInfo.outputPath('data-artifact-viewer.png') })

  // A dashboard with 10 series: the series finding comes back with the version (like the page lint)
  await window.locator('[data-tutorial="new-chat-button"]').first().click()
  const crowded = await make(CROWDED_ARTIFACT_PROMPT, 'Regions dashboard')
  expect(crowded.check).toContain('10 series')
  const crowdedView = await open(crowded.id)
  await expect(crowdedView.getByTestId('artifact-chart')).toHaveCount(1)

  expect(pageErrors).toEqual([])
})
