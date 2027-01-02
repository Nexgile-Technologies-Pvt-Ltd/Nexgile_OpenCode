/** The browser tests of the Console at GitHub (docs/ci.md): in parts, so that each job ends, and every browser runs all of them. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { checkWorkflow } from '../ci/workflow-rules'
import { expectAllConsoleTests } from './support/console-parts'

const ROOT = resolve(import.meta.dir, '..', '..')
const FILE = '.github/workflows/agents-e2e.yml'
const text = readFileSync(join(ROOT, FILE), 'utf8')
interface Step { name?: string; run?: string; env?: Record<string, string>; if?: string; with?: Record<string, string> }
interface Workflow {
  on: { schedule: Array<{ cron: string }>; workflow_dispatch: { inputs: { browser: { options: string[]; default: string } } } }
  concurrency: Record<string, unknown>
  jobs: { console: { name: string; strategy: { 'fail-fast': boolean; 'max-parallel': number; matrix: { browser: string; part: Array<number | string> } }; steps: Step[] } }
}
const workflow = yaml.load(text) as Workflow
const { name, strategy, steps } = workflow.jobs.console

/** The browsers of a run, by the expression of the workflow: `a && b || c` means the same in both languages, `format` and `fromJSON` stand beside it. */
const browsersOf = (event: string, browser?: string): string[] => {
  const words = strategy.matrix.browser.replace(/^\$\{\{|\}\}$/g, '').replaceAll('inputs.browser', 'chosen').replaceAll('github.event_name', 'event')
  const format = (pattern: string, ...values: string[]) => pattern.replace(/\{(\d)\}/g, (_, at) => values[Number(at)]!)
  return new Function('fromJSON', 'format', 'event', 'chosen', `return ${words}`)(JSON.parse, format, event, browser)
}

describe('agents-e2e.yml', () => {
  test('keeps the rules for workflows', () => {
    expect(checkWorkflow({ path: FILE, text })).toEqual([])
  })

  test('each job runs its part, and together they are all tests: those that measure a page run alone', () => {
    const { part } = strategy.matrix
    expect(name).toBe('Agents end-to-end, Console (${{ matrix.browser }} ${{ matrix.part }})')
    const { run, env } = steps.find((step) => step.run?.includes('test:e2e'))!
    expect(env).toMatchObject({ BROWSER: '${{ matrix.browser }}', PART: '${{ matrix.part }}' })
    expectAllConsoleTests(part, run!)
    expect(run!.match(/--project="\$BROWSER"/g)).toHaveLength(2)
    // two jobs with one name of a file would take each other's place
    expect(steps.find((step) => step.if === 'failure()')!.with!.name).toContain('${{ matrix.browser }}-${{ matrix.part }}-')
    expect(strategy['fail-fast']).toBe(false)
  })

  test('a push and a pull request run in Chromium, each night the two others do, and by hand it is what was chosen', () => {
    expect(browsersOf('push')).toEqual(['chromium'])
    expect(browsersOf('pull_request')).toEqual(['chromium'])
    expect(browsersOf('schedule')).toEqual(['firefox', 'webkit'])
    expect(workflow.on.schedule).toHaveLength(1)
    const { options, default: usual } = workflow.on.workflow_dispatch.inputs.browser
    expect([options, usual]).toEqual([['all', 'chromium', 'firefox', 'webkit'], 'all'])
    expect(options.map((one) => browsersOf('workflow_dispatch', one))).toEqual([['chromium', 'firefox', 'webkit'], ['chromium'], ['firefox'], ['webkit']])
  })

  test('a push never takes the place of the run of the night, and other checks find a machine', () => {
    expect(workflow.concurrency.group).toContain('${{ github.event_name }}')
    expect(strategy['max-parallel']).toBeLessThanOrEqual(4)
  })
})
