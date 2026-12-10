/**
 * SPC-18's step log and budgets for the Phase 4 journey (`phase4-journey.e2e.ts`).
 *
 * - `Phase4Log`: each step of the journey runs through `log.step(number, title, owners, fn)`, a `test.step` whose title
 *   names the issues that own it, so a failure goes to the right owner. Each step is written to
 *   `apps/web/e2e/reports/phase4-journey.json` (`{ step, title, owners, start, end, pass, values, error? }`) as soon as
 *   it ends, so a failed run keeps the steps before the failure and the failing one. `values` holds what the step
 *   measured (the typing delays' p95, the lock time, …).
 * - `budget(ms)`: a step's time budget, times `E2E_PHASE4_BUDGET_SCALE` (default 1), so a run with `0.01` shows that a
 *   missed budget fails its step (AC: it fails at step 2).
 * - `withinBudget(log, name, measured, budgetMs)`: records the value and fails the step, naming it and its owners, when
 *   the value is over its budget.
 *
 * The report never holds a cookie, a token or document text: only step names, times and numbers.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from '@playwright/test'
import { REPO_ROOT } from '../../support/people.ts'

export const PHASE4_REPORT = process.env.E2E_PHASE4_REPORT || join(REPO_ROOT, 'apps', 'web', 'e2e', 'reports', 'phase4-journey.json')

/** `E2E_PHASE4_BUDGET_SCALE` (a positive number), else 1. */
export function budgetScale(env: Record<string, string | undefined> = process.env): number {
  const raw = env.E2E_PHASE4_BUDGET_SCALE
  if (raw === undefined || raw === '') return 1
  const scale = Number(raw)
  if (!Number.isFinite(scale) || scale <= 0) throw new Error(`E2E_PHASE4_BUDGET_SCALE is ${JSON.stringify(raw)}: a positive number`)
  return scale
}

/** A budget in milliseconds, scaled. */
export function budget(ms: number, env: Record<string, string | undefined> = process.env): number {
  return ms * budgetScale(env)
}

export interface StepRecord {
  step: number
  title: string
  owners: string[]
  start: string
  end: string | null
  pass: boolean
  values: Record<string, number | string | boolean>
  error?: string
}

export interface Phase4Report {
  journey: 'phase4'
  startedAt: string
  budgetScale: number
  steps: StepRecord[]
}

export class Phase4Log {
  readonly report: Phase4Report
  private current: StepRecord | null = null

  constructor(private readonly file = PHASE4_REPORT, now = new Date()) {
    this.report = { journey: 'phase4', startedAt: now.toISOString(), budgetScale: budgetScale(), steps: [] }
    this.write()
  }

  /** Runs `fn` as `test.step('<n>. <title> (<owners>)')` and records it. */
  async step<T>(step: number, title: string, owners: readonly string[], fn: () => Promise<T>): Promise<T> {
    const record: StepRecord = { step, title, owners: [...owners], start: new Date().toISOString(), end: null, pass: false, values: {} }
    this.report.steps.push(record)
    this.current = record
    this.write()
    try {
      const result = await test.step(`${step}. ${title} (${owners.join(', ')})`, fn)
      record.pass = true
      return result
    } catch (error) {
      // the first line only: an assertion's message, never the page's text dump
      record.error = (error instanceof Error ? error.message : String(error)).split('\n')[0]!.slice(0, 300)
      throw error
    } finally {
      record.end = new Date().toISOString()
      this.current = null
      this.write()
    }
  }

  /** A value the current step measured. */
  value(name: string, value: number | string | boolean): void {
    if (!this.current) throw new Error(`Phase4Log.value(${name}) outside a step`)
    this.current.values[name] = typeof value === 'number' ? Math.round(value * 10) / 10 : value
    this.write()
  }

  /** The current step's owners, as its title names them. */
  get owners(): string {
    return this.current ? `step ${this.current.step} (${this.current.owners.join(', ')})` : 'no step'
  }

  private write(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, `${JSON.stringify(this.report, null, 2)}\n`)
  }
}

/** Records `measured` as `name` (and its budget) and fails the step when it is over the budget. */
export function withinBudget(log: Phase4Log, name: string, measured: number, budgetMs: number): void {
  log.value(name, measured)
  log.value(`${name}Budget`, budgetMs)
  expect(measured, `${log.owners}: ${name} ${Math.round(measured)} ms is over its budget of ${budgetMs} ms`).toBeLessThanOrEqual(budgetMs)
}
