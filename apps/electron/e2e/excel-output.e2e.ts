/**
 * CW-13 (issue #70): the agent produces an Excel workbook with working formulas,
 * formatting and native charts.
 *
 * The fake model asks the agent's shell tool to run the bundled `xlsx-tool build`
 * (the command the system prompt and the spreadsheets guide teach), so the run
 * goes through the real app: UI, session, agent subprocess, the tool on PATH and
 * its Python runtime. The test then opens the produced .xlsx package and checks
 * the formulas, the recalculate-on-open flag, the styles and the charts.
 */
import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import {
  lastUserText,
  offeredToolName,
  startFakeLlmServer,
  toolResultTexts,
  type FakeLlmServer,
} from './support/fake-llm-server'

const API_KEY = 'sk-e2e-test-key'
const MODEL = 'fake-model'
const PROMPT = 'Build the quarterly sales workbook with totals and charts'
const DONE = 'The quarterly sales workbook is ready.'

const SPEC = {
  sheets: [
    {
      name: 'Sales',
      rows: [
        ['Month', 'Revenue', 'Cost', 'Profit', 'Margin'],
        ['Jan', 1200, 800, '=B2-C2', '=D2/B2'],
        ['Feb', 1500, 900, '=B3-C3', '=D3/B3'],
        ['Mar', 1100, 1000, '=B4-C4', '=D4/B4'],
        ['Total', '=SUM(B2:B4)', '=SUM(C2:C4)', '=SUM(D2:D4)', '=IFERROR(D5/B5,0)'],
      ],
      header: true,
      columns: { B: { number_format: 'currency' }, C: { number_format: 'currency' }, D: { number_format: 'currency' }, E: { number_format: 'percent1' } },
      formats: [{ range: 'A5:E5', bold: true, border_top: 'thin' }],
      conditional_formats: [{ range: 'D2:D4', type: 'data_bar', color: '638EC6' }],
      charts: [
        { type: 'column', data: 'B1:C4', categories: 'A2:A4', anchor: 'G2', title: 'Revenue vs cost' },
        { type: 'line', data: 'D1:D4', categories: 'A2:A4', anchor: 'G20', title: 'Profit' },
        { type: 'pie', data: 'B1:B4', categories: 'A2:A4', anchor: 'P2', title: 'Revenue share' },
        { type: 'scatter', data: 'D1:D4', x: 'B2:B4', anchor: 'P20', title: 'Revenue vs profit' },
      ],
    },
  ],
}

/** A message in the open chat transcript (not the session title or list row with the same text). */
const transcriptMessage = (window: Page, text: string) =>
  window.getByRole('paragraph').filter({ hasText: text }).first()

/** Onboarding through the custom OpenAI-compatible endpoint screens, as a user would. */
async function connectToFakeModel(window: Page, llm: FakeLlmServer) {
  await window.getByText('I use other provider').click()
  await expect(window.getByText('API Configuration')).toBeVisible()
  await window.getByRole('button', { name: 'Anthropic' }).click()
  await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await window.locator('#api-key').fill(API_KEY)
  await window.locator('#base-url').fill(llm.baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill(MODEL)
  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByText("You're all set!")).toBeVisible()
  await window.getByRole('button', { name: 'Get Started' }).click()
}

let llm: FakeLlmServer
let workDir: string
let outputPath: string

test.beforeEach(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'nexgile-e2e-xlsx-'))
  // Forward slashes work in every shell the agent may use, Windows included.
  const specPath = join(workDir, 'spec.json').replace(/\\/g, '/')
  outputPath = join(workDir, 'quarterly-sales.xlsx').replace(/\\/g, '/')
  writeFileSync(specPath, JSON.stringify(SPEC))
  const command = `xlsx-tool build "${outputPath}" --spec "${specPath}"`

  llm = await startFakeLlmServer({
    reply: 'Quarterly sales',
    model: MODEL,
    respond: body => {
      const shell = offeredToolName(body, /^bash$/i)
      if (!shell || !lastUserText(body).includes(PROMPT)) return undefined
      if (toolResultTexts(body).length === 0) return { toolCalls: [{ name: shell, arguments: { command } }] }
      return { text: DONE }
    },
  })
})

test.afterEach(async () => {
  await llm.close()
  rmSync(workDir, { recursive: true, force: true })
})

test('the agent builds an Excel workbook with working formulas, formatting and charts (CW-13)', async ({ launch }) => {
  // The first run of the tool installs its Python packages with uv.
  test.setTimeout(300_000)
  const running = await launch()
  const { window } = running
  await connectToFakeModel(window, llm)

  // The app opens on the new-session view.
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()

  // Writing a file needs a mode that runs commands: Execute.
  await window.getByRole('button', { name: /^Permission Mode:/ }).click()
  await window.getByRole('option', { name: /Execute/ }).click()
  await expect(window.getByRole('button', { name: 'Permission Mode: Execute' })).toBeVisible()

  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(PROMPT)
  await window.getByRole('button', { name: 'Send message' }).click()

  await expect(transcriptMessage(window, DONE)).toHaveText(DONE, { timeout: 240_000 })

  // The tool ran and reported its summary back to the model.
  const followUp = llm.requests.find(r => toolResultTexts(r.body).length > 0)
  const toolOutput = toolResultTexts(followUp?.body).join('\n')
  expect(toolOutput).toContain('"charts_added": 4')
  expect(toolOutput).toContain('"formula_cells": 10')

  // The workbook holds real formulas, is flagged to recalculate on open, and has styles and charts.
  expect(existsSync(outputPath)).toBe(true)
  const files = unzipSync(new Uint8Array(readFileSync(outputPath)))
  const text = (name: string) => strFromU8(files[name] ?? new Uint8Array())
  expect(text('xl/workbook.xml')).toContain('fullCalcOnLoad="1"')
  const sheet = text('xl/worksheets/sheet1.xml')
  for (const formula of ['B2-C2', 'D2/B2', 'SUM(B2:B4)', 'IFERROR(D5/B5,0)']) {
    expect(sheet).toContain(`<f>${formula}</f>`)
  }
  expect(sheet).toContain('<pane ')
  expect(sheet).toContain('dataBar')
  expect(text('xl/styles.xml')).toContain('formatCode="&quot;$&quot;#,##0.00"')
  expect(text('xl/styles.xml')).toContain('FF1F4E78')
  const charts = Object.keys(files).filter(name => /^xl\/charts\/chart\d+\.xml$/.test(name)).map(text)
  expect(charts).toHaveLength(4)
  for (const kind of ['barChart', 'lineChart', 'pieChart', 'scatterChart']) {
    expect(charts.some(xml => new RegExp(`<(c:)?${kind}>`).test(xml))).toBe(true)
  }
  // Where LibreOffice is installed the tool also stored the computed values.
  if (toolOutput.includes('"recalculated": true')) {
    expect(sheet).toContain('<f>B2-C2</f><v>400</v>')
    expect(sheet).toContain('<f>SUM(B2:B4)</f><v>3800</v>')
  }

  expect(running.pageErrors).toEqual([])
})
