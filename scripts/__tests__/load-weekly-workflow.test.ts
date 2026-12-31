/**
 * .github/workflows/load-weekly.yml: the week of the Agent Runtime (SHP-5). It needs nothing of staging, compares with its own earlier
 * results only, and is red when `weekly.ts` finds a regression. The step that runs the load is run here, with a made-up `bun`.
 */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { checkWorkflow } from '../ci/workflow-rules.ts'

const ROOT = resolve(import.meta.dir, '../..')
const PATH = '.github/workflows/load-weekly.yml'
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')

interface Step { name?: string; id?: string; if?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> }
interface Job { environment?: string; services?: Record<string, { image: string }>; steps: Step[] }
const { jobs } = yaml.load(read(PATH)) as { jobs: Record<string, Job> }
const agents = jobs.agents!
const monday = jobs.agents_monday!
const step = (name: string, job = agents): Step => {
  const found = job.steps.find((one) => one.name === name)
  if (!found) throw new Error(`load-weekly.yml: no step "${name}"`)
  return found
}
const download = 'Download the last four weekly results'
const keep = "Keep this run's results"

/** Runs the step as the runner does, with a `bun` that ends with this code, and gives what the next steps see. */
function runStep(code: number, name = 'A1', job = agents): { exit: number | null; output: string; kept: string[]; ticket: boolean; asked: string } {
  const folder = mkdtempSync(join(tmpdir(), 'load-weekly-'))
  try {
    const at = (name: string) => join(folder, name)
    const bun = `#!/bin/bash\necho "$@" > asked\nsleep 0.05\ntouch load-history/2026-12-28T05-17-00Z-${name}.json load-history/2026-12-28T05-17-00Z-${name}.log\n[ ${code} = 1 ] && echo worse > load-ticket.md\nexit ${code}\n`
    writeFileSync(at('bun'), bun)
    chmodSync(at('bun'), 0o755)
    const before = 'mkdir load-history && touch -d "7 days ago" load-history/2026-12-21T05-17-00Z-A1.json load-history/2026-12-21T05-17-00Z-A8.json\n'
    const { status } = spawnSync('bash', ['-e', '-c', before + step(`Run ${name} and compare`, job).run!], { cwd: folder, env: { PATH: `${folder}:${process.env.PATH}`, GITHUB_OUTPUT: at('output') } })
    return { exit: status, output: readFileSync(at('output'), 'utf8').trim(), kept: readdirSync(at('load-new')).sort(), ticket: existsSync(at('load-ticket.md')), asked: readFileSync(at('asked'), 'utf8').trim() }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

describe('load-weekly.yml', () => {
  test('passes the repository workflow rules', () => {
    expect(checkWorkflow({ path: PATH, text: read(PATH) })).toEqual([])
  })

  test('the week of the Agent Runtime needs nothing of staging: no environment, no secret, a PostgreSQL of its own', () => {
    expect(agents.environment).toBeUndefined()
    expect(JSON.stringify(agents)).not.toMatch(/secrets\.|vars\./)
    const { services } = yaml.load(read('infra/compose.yaml')) as { services: Record<string, { image?: string }> }
    expect(services.postgres!.image).toEndWith(agents.services!.postgres!.image)
  })

  test('its results and those of staging never meet', () => {
    const names = Object.values(jobs).map((job) => [step(download, job).run!.match(/artifacts\?name=([\w-]+)&per_page=4/)![1], step(keep, job).with!.name])
    expect(names).toEqual([['load-weekly-results', 'load-weekly-results'], ['load-weekly-agents-results', 'load-weekly-agents-results'], ['load-weekly-agents-monday-results', 'load-weekly-agents-monday-results']])
  })

  test.skipIf(process.platform === 'win32')('the step keeps only the new result, and goes on to the issue only for a regression', () => {
    const fresh = ['2026-12-28T05-17-00Z-A1.json', '2026-12-28T05-17-00Z-A1.log']
    const good = runStep(0)
    expect(good).toMatchObject({ exit: 0, output: 'code=0', kept: fresh, ticket: false })
    expect(good.asked).toMatch(/^infra\/load\/weekly\.ts --env local --scenarios A1 --scale 0\.2 --duration 3m --history load-history --ticket load-ticket\.md$/)
    expect(runStep(1)).toMatchObject({ exit: 0, output: 'code=1', kept: fresh, ticket: true })
    // the scenario did not run at all: red at once, without an issue about numbers
    expect(runStep(2)).toMatchObject({ exit: 2, output: 'code=2' })
    const issue = step('Open the regression issue')
    expect(issue.if).toBe("steps.weekly.outputs.code == '1'")
    expect(issue.run!.trim().split('\n').at(-1)).toBe('exit 1')
  })

  test.skipIf(process.platform === 'win32')('the Monday runs each week with every break, the update and the way back, and is red when anything of it went wrong', () => {
    expect(monday.environment).toBeUndefined()
    expect(JSON.stringify(monday)).not.toMatch(/secrets\.|vars\.|AGENTS_LOAD_BREAKS|AGENTS_LOAD_BACK_MINUTES/)
    const good = runStep(0, 'A8', monday)
    expect(good).toMatchObject({ exit: 0, output: 'code=0', kept: ['2026-12-28T05-17-00Z-A8.json', '2026-12-28T05-17-00Z-A8.log'], ticket: false })
    expect(good.asked).toMatch(/^infra\/load\/weekly\.ts --env local --scenarios A8 --scale 0\.05 --duration 45m --history load-history --ticket load-ticket\.md$/)
    expect(runStep(1, 'A8', monday)).toMatchObject({ exit: 0, output: 'code=1', ticket: true })
    expect(runStep(2, 'A8', monday)).toMatchObject({ exit: 2, output: 'code=2' })
    expect(step('Open the regression issue', monday).run!.trim().split('\n').at(-1)).toBe('exit 1')
  })
})
