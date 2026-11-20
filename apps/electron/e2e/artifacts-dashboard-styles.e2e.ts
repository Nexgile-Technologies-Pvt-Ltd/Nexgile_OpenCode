/**
 * Dashboards in the design styles (ART-56, #293), end to end.
 *
 * One reply holds three ```dashboard blocks, in Studio, Editorial and Midnight, each with the header
 * band (kicker, title, description, period, updated) and the four KPI variants (accent, sparkline,
 * progress, plain with a delta that is good news when it falls), a chart and a table. The test checks
 * each draws in its style with its kit faces, then scans each with axe (no serious or critical
 * finding, colour contrast included) in light and in dark, with a screenshot of each. A fourth block
 * names a style that does not exist: it is drawn in the app's look with the check's finding under it.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'
import { openArtifactPage } from './support/artifacts'
import { completeOnboardingWithFakeLlm, sendPrompt } from './support/setup'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'

const STYLES = ['studio', 'editorial', 'midnight'] as const

const dashboard = (style: string) => ({
  title: 'Q3 revenue review',
  style,
  kicker: 'Finance',
  description: 'Revenue, retention and pipeline for the third quarter, against plan.',
  period: 'Jul – Sep 2026',
  asOf: '2026-10-01T09:00:00Z',
  tiles: [
    { kind: 'kpi', label: 'Revenue', value: '$4.2M', delta: '+24%', note: 'vs Q2', variant: 'accent' },
    { kind: 'kpi', label: 'Monthly recurring revenue', table: 'monthly', column: 'mrr', variant: 'sparkline', unit: '$K', delta: '+8%' },
    { kind: 'kpi', label: 'Monthly churn', value: '1.8%', delta: '-0.6 pts', goodWhen: 'down', note: 'lowest this year' },
    { kind: 'kpi', label: 'Deals closed', value: 42, target: 50, delta: '+6' },
    { kind: 'chart', chart: 'line', title: 'Recurring revenue by month', takeaway: 'Up every month since April.', table: 'monthly', x: 'month', y: ['mrr'], xLabel: 'Month', yLabel: 'MRR ($K)' },
    { kind: 'chart', chart: 'bar', title: 'New and expansion revenue', takeaway: 'Expansion overtook new business in August.', table: 'monthly', x: 'month', y: ['new', 'expansion'], xLabel: 'Month', yLabel: '$K' },
    { kind: 'table', title: 'By month', table: 'monthly', source: 'billing export', asOf: '2026-10-01T09:00:00Z' },
  ],
  data: {
    tables: {
      monthly: {
        columns: ['month', 'mrr', 'new', 'expansion'],
        rows: [['Apr', 1180, 140, 90], ['May', 1240, 150, 110], ['Jun', 1290, 160, 120], ['Jul', 1330, 150, 140], ['Aug', 1395, 145, 170], ['Sep', 1460, 150, 185]],
      },
    },
  },
})

const UNKNOWN = { title: 'Unknown style', style: 'neon', tiles: [{ kind: 'kpi', label: 'Signups', value: 120 }] }

const PROMPT = 'Dashboards in three styles STYLES_E2E'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Done.',
    respond: body => {
      if (!lastUserText(body).includes(PROMPT)) return undefined
      const blocks = [...STYLES.map(dashboard), UNKNOWN].map(d => `\`\`\`dashboard\n${JSON.stringify(d, null, 2)}\n\`\`\``)
      return { content: `Here they are.\n\n${blocks.join('\n\n')}\n` }
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

async function setTheme(app: ElectronApplication, window: Page, theme: 'light' | 'dark') {
  await app.evaluate(({ nativeTheme }, value) => { nativeTheme.themeSource = value }, theme)
  if (theme === 'dark') await expect(window.locator('html')).toHaveClass(/dark/)
  else await expect(window.locator('html')).not.toHaveClass(/dark/)
  await window.waitForTimeout(500)
}

test('dashboards in three design styles: band, KPI variants, kit faces, axe in light and dark (ART-56)', async ({ launch }, testInfo) => {
  test.setTimeout(240_000)
  const { window, app } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await sendPrompt(window, PROMPT)
  const blocks = window.getByTestId('dashboard-block')
  await expect(blocks).toHaveCount(4, { timeout: 90_000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 2500))

  for (const style of STYLES) {
    const view = window.locator(`[data-testid="data-artifact"][data-style="${style}"]`)
    await expect(view).toHaveCount(1)
    const header = view.getByTestId('data-header')
    await expect(header.getByRole('heading', { level: 2 })).toHaveText('Q3 revenue review')
    await expect(header).toContainText('Finance')
    await expect(header).toContainText('Jul – Sep 2026')
    await expect(header.locator('time')).toHaveAttribute('datetime', '2026-10-01T09:00:00Z')
    const kpis = view.getByTestId('data-kpi')
    await expect(kpis).toHaveCount(4)
    await expect(kpis.nth(0)).toHaveAttribute('data-variant', 'accent')
    await expect(kpis.nth(1)).toHaveAttribute('data-variant', 'sparkline')
    await expect(kpis.nth(1).getByTestId('data-kpi-sparkline')).toBeVisible()
    await expect(kpis.nth(1)).toContainText('1,460')
    await expect(kpis.nth(2).locator('[data-sentiment]')).toHaveAttribute('data-sentiment', 'good')
    await expect(kpis.nth(3).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '84')
    await expect(kpis.nth(3)).toContainText('84% of 50')
    await expect(view.getByTestId('data-chart-tile')).toHaveCount(2)
    await expect(view.locator('..').getByTestId('dashboard-findings')).toHaveCount(0)
  }

  // The kit faces load from kit: (Editorial's titles are Fraunces, its text Source Serif 4)
  await expect.poll(() => window.evaluate(async () => {
    await document.fonts.ready
    return ['Fraunces', 'Source Serif 4', 'Bricolage Grotesque', 'Public Sans'].map(f => document.fonts.check(`16px "${f}"`))
  }), { timeout: 15_000 }).toEqual([true, true, true, true])
  const editorialTitle = window.locator('[data-style="editorial"] [data-testid="data-header"] h2')
  expect(await editorialTitle.evaluate(el => getComputedStyle(el).fontFamily)).toContain('Fraunces')

  // The unknown style: the app's look, and the check says so
  const unknown = blocks.nth(3)
  await expect(unknown.getByTestId('data-artifact')).not.toHaveAttribute('data-style', /.+/)
  await expect(unknown.getByTestId('dashboard-findings')).toContainText('No design style is called "neon"')

  for (const theme of ['light', 'dark'] as const) {
    await setTheme(app, window, theme)
    for (const style of STYLES) {
      const selector = `[data-testid="data-artifact"][data-style="${style}"]`
      const view = window.locator(selector)
      await view.scrollIntoViewIfNeeded()
      await window.waitForTimeout(200)
      await view.screenshot({ path: testInfo.outputPath(`dashboard-${style}-${theme}.png`) })
      const violations = (await scanAccessibility(window, selector)).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
      expect(violations, `${style} ${theme}:\n${formatViolations(violations)}`).toEqual([])
    }
  }
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'system' })
})

/**
 * The design system in force still wins (ART-56): in a folder whose Tailwind config defines
 * `primary: '#0f766e'`, a `data` dashboard saved in Midnight gets the system as its "brand", and the
 * viewer draws the brand's accent over Midnight's, in light and dark, with axe finding nothing.
 */
const T = (name: string) => `mcp__session__${name}`
const TAILWIND = `module.exports = { theme: { extend: { colors: { primary: '#0f766e' }, fontFamily: { heading: ['Fraunces', 'serif'] } } } }\n`

test('a dashboard saved where a design system is in force draws the system over its style (ART-56)', async ({ launch, profile }, testInfo) => {
  test.setTimeout(240_000)
  const project = join(profile.home, 'brand-app')
  mkdirSync(project, { recursive: true })
  writeFileSync(join(project, 'tailwind.config.js'), TAILWIND)
  await llm.close()
  llm = await startFakeLlmServer({
    reply: 'Done.',
    respond: body => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
      const last = messages[messages.length - 1]
      if (last?.role === 'tool') return { content: 'Done with the dashboard.' }
      if (last?.role !== 'user' || !lastUserText(body).includes('BRAND_DASHBOARD')) return undefined
      return { toolCalls: [{ name: T('create_artifact'), arguments: { type: 'data', name: 'Quarterly revenue review', description: 'Revenue, churn and deals for Q3.', icon: 'chart', content: JSON.stringify(dashboard('midnight'), null, 2) } }] }
    },
  })
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)

  const before = llm.requests.length
  await sendPrompt(window, 'Make the revenue dashboard BRAND_DASHBOARD')
  const resultText = () => llm.requests.slice(before).map(r => toolResultTexts(r.body).join('\n')).find(t => t.includes('"name": "Quarterly revenue review"')) ?? ''
  await expect.poll(resultText, { timeout: 90_000 }).toContain('"designSystem"')
  const result = JSON.parse(resultText())
  expect(result.designSystem).toContain('was added as its "brand"')

  // Saved with the brand first and the agent's own JSON after it
  const [workspace] = await window.evaluate(() => (window as any).electronAPI.getWorkspaces())
  const v1 = await window.evaluate(({ ws, id }) => (window as any).electronAPI.getArtifactVersion(ws, id, 1), { ws: workspace.id, id: result.id })
  const saved = JSON.parse(v1.content)
  expect(Object.keys(saved)[0]).toBe('brand')
  expect(saved.brand.light.accent).toBe('#0f766e')
  expect(saved.style).toBe('midnight')

  const view = await openArtifactPage(window, result.id)
  const dash = view.locator('[data-testid="data-artifact"][data-style="midnight"]')
  await expect(dash).toHaveAttribute('data-brand', /.*/)
  // The viewer titles it by the artifact's name
  await expect(dash.getByTestId('data-header')).toContainText('Quarterly revenue review')
  await expect(dash.getByTestId('data-kpi')).toHaveCount(4)
  const midnight = { light: '', dark: '' }
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(app, window, theme)
    await expect(view.locator('[data-artifact-theme]').first()).toHaveAttribute('data-artifact-theme', theme)
    const accent = await dash.evaluate(el => getComputedStyle(el).getPropertyValue('--art-accent').trim())
    midnight[theme] = accent
    // The brand's teal (moved toward the ink only as far as the cards need), never Midnight's own accent
    const accentCard = dash.locator('[data-testid="data-kpi"][data-variant="accent"]')
    const fill = await accentCard.evaluate(el => getComputedStyle(el).backgroundColor)
    expect(fill, `${theme} accent card`).not.toBe('rgba(0, 0, 0, 0)')
    await dash.screenshot({ path: testInfo.outputPath(`dashboard-brand-midnight-${theme}.png`) })
    const violations = (await scanAccessibility(window, '[data-testid="data-artifact"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
    expect(violations, `brand ${theme}:\n${formatViolations(violations)}`).toEqual([])
  }
  expect(midnight.light.toUpperCase()).toBe('#0F766E')
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'system' })
  expect(pageErrors).toEqual([])
})
