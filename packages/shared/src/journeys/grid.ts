/**
 * The text `run_journeys` returns (BRW-09): the pass/fail grid (journeys down, environments on
 * each device across), then each failure, what was not checked, each journey's page health,
 * the baselines written, what the guardrails left out and what could not run.
 */

import { formatPageHealth, hasPageHealthIssues } from './page-health.ts'
import type { JourneyCell, JourneyRunResult } from './run.ts'

const CELL_WORD: Record<JourneyCell['status'], string> = {
  pass: 'pass',
  fail: 'FAIL',
  not_checked: 'not checked',
  skipped: 'skipped',
}

const WHY_WORDS: Record<string, string> = {
  native_desktop: 'a native desktop app',
  native_mobile: 'a native mobile app',
  real_person: 'only a real person can do it',
  other: 'a browser cannot check it',
}

function cellText(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()
}

function indent(text: string, max = 1200): string {
  const clipped = text.length > max ? `${text.slice(0, max - 1)}…` : text
  return clipped.split('\n').map(line => `    ${line}`).join('\n')
}

/** "3 passed · 1 failed · 1 not checked" */
export function verdictLine(result: JourneyRunResult): string {
  const counts = { pass: 0, fail: 0, not_checked: 0, skipped: 0 }
  for (const journey of result.journeys) for (const cell of Object.values(journey.cells)) counts[cell.status]++
  const parts = [`${counts.pass} passed`, `${counts.fail} failed`]
  if (counts.not_checked) parts.push(`${counts.not_checked} not checked`)
  if (counts.skipped) parts.push(`${counts.skipped} skipped`)
  return parts.join(' · ')
}

export function renderJourneyGrid(result: JourneyRunResult): string {
  const lines: string[] = []
  const columns = result.columns.filter(c => !result.couldNotRun.some(r => r.column === c.environment || r.column === 'all') || result.journeys.some(j => j.cells[c.key]))
  lines.push(`Journeys rerun with Playwright Test, no retries: ${result.files.join(', ')}. A journey passes only here.`)
  if (columns.length) {
    lines.push(`Environments: ${columns.map(c => `${c.key}${c.baseUrl ? ` (${c.baseUrl})` : ''}`).join(', ')}`)
  }
  lines.push('')

  if (result.journeys.length && columns.length) {
    lines.push(`| Journey | ${columns.map(c => cellText(c.key)).join(' | ')} |`)
    lines.push(`|---|${columns.map(() => '---').join('|')}|`)
    for (const journey of result.journeys) {
      const cells = columns.map(c => {
        const cell = journey.cells[c.key]
        if (!cell) return '—'
        const health = cell.health && hasPageHealthIssues(cell.health) ? ' ⚠' : ''
        return `${CELL_WORD[cell.status]}${health}`
      })
      lines.push(`| ${cellText(journey.title)} (${journey.file}) | ${cells.join(' | ')} |`)
    }
    lines.push('')
    lines.push(`Result: ${verdictLine(result)}. ⚠ = the page had console errors, page errors or failed requests.`)
  } else {
    lines.push('No journey ran.')
  }

  const failures = result.journeys.flatMap(j => Object.entries(j.cells).filter(([, c]) => c.status === 'fail').map(([column, c]) => ({ j, column, c })))
  if (failures.length) {
    lines.push('', 'Failures:')
    for (const { j, column, c } of failures) {
      lines.push(`- "${j.title}" (${j.file}) in ${column}:`)
      if (c.message) lines.push(indent(c.message))
      const proof = [c.screenshot ? `Screenshot: ${c.screenshot}` : '', c.trace ? `Trace: ${c.trace} (npx playwright show-trace <file>)` : '', c.video ? `Video: ${c.video}` : ''].filter(Boolean)
      if (proof.length) lines.push(`    ${proof.join(' · ')}`)
    }
  }

  const notChecked = result.journeys.flatMap(j => Object.entries(j.cells).filter(([, c]) => c.status === 'not_checked').map(([column, c]) => `- "${j.title}" (${j.file}) in ${column}: ${c.message ?? 'not checked'}`))
  const fromAgent = result.notChecked.map(item => `- ${item.what}: ${WHY_WORDS[item.why] ?? item.why}${item.detail && item.detail !== 'null' ? `. ${item.detail}` : ''}`)
  if (notChecked.length || fromAgent.length) {
    lines.push('', 'Not checked (never counted as passed):', ...notChecked, ...fromAgent)
  }

  const health = result.journeys.flatMap(j => Object.entries(j.cells).flatMap(([column, c]) => {
    if (c.health && hasPageHealthIssues(c.health)) return [`- "${j.title}" in ${column}: ${formatPageHealth(c.health)}`]
    if (c.healthNotRead) return [`- "${j.title}" in ${column}: page health not read (${c.healthNotRead})`]
    return []
  }))
  if (health.length) lines.push('', 'Page health:', ...health)
  else if (result.journeys.length) lines.push('', 'Page health: no console errors, page errors or failed requests in any journey.')

  if (result.baselinesWritten.length) {
    lines.push('', 'Baselines written (name each one in your answer):', ...result.baselinesWritten.map(b => `- ${b}`))
  }
  // The person reads only the agent's answer: which Playwright ran and what a run left out must reach them
  if (result.leftOut.length) lines.push('', 'Guardrails (say each one in your answer):', ...result.leftOut.map(l => `- ${l}`))
  if (result.missingVariables.length) {
    lines.push('', 'Account variables without a value (a journey that reads one fails):', ...result.missingVariables.map(m => `- ${m}`))
  }
  if (result.couldNotRun.length) {
    lines.push('', 'Could not run:', ...result.couldNotRun.map(r => `- ${r.column === 'all' ? 'Nothing ran' : r.column}: ${r.reason}`))
  }
  const proofCount = result.journeys.reduce((count, j) => count + Object.values(j.cells).filter(c => c.screenshot || c.trace || c.video).length, 0)
  lines.push('', `Proof of every journey (its final screenshot, trace and video${proofCount ? `, ${proofCount} kept` : ''}) and the reports: ${result.runFolder}`)
  return lines.join('\n')
}
