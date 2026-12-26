/**
 * WEB-11's nightly run (.github/workflows/web-e2e-nightly.yml) waits for the owner's secrets (#580) instead of failing:
 * the `secrets` job checks every secret the run uses and names the missing ones in a notice, never an error, and the
 * `nightly` job runs only when all are set. The README's "Nightly run" table and this check name the same secrets.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { checkWorkflow } from '../ci/workflow-rules.ts'

const ROOT = resolve(import.meta.dir, '../..')
const NIGHTLY = '.github/workflows/web-e2e-nightly.yml'

interface Step {
  name?: string
  id?: string
  run?: string
  if?: string
  env?: Record<string, string>
}
interface Job {
  name?: string
  if?: string
  needs?: string | string[]
  outputs?: Record<string, string>
  steps?: Step[]
}

const text = readFileSync(join(ROOT, NIGHTLY), 'utf8')
const workflow = yaml.load(text) as { jobs: Record<string, Job> }
const secretsIn = (value: string) => [...new Set([...value.matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map(m => m[1]!))].sort()

describe('web-e2e-nightly.yml', () => {
  test('passes the repository workflow rules', () => {
    expect(checkWorkflow({ path: NIGHTLY, text })).toEqual([])
  })

  test('the secrets job checks every secret the nightly job uses and says ready, never failing for a missing one', () => {
    const job = workflow.jobs.secrets!
    expect(job.if).toBe("github.repository == 'Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode'")
    expect(job.outputs).toEqual({ ready: '${{ steps.check.outputs.ready }}' })
    const check = job.steps!.find(s => s.id === 'check')!
    const used = secretsIn(yaml.dump(workflow.jobs.nightly)).filter(name => name !== 'GITHUB_TOKEN')
    expect(Object.keys(check.env ?? {}).sort()).toEqual(used)
    for (const name of used) expect(check.run, name).toContain(name)
    expect(check.run).not.toContain('exit 1')
    expect(check.run).not.toContain('::error')
    expect(check.run).toContain('::notice title=Nightly secrets::The nightly run waits for the owner (#580)')
    expect(check.run).toContain('echo "ready=false" >> "$GITHUB_OUTPUT"')
    expect(check.run).toContain('echo "ready=true" >> "$GITHUB_OUTPUT"')
    // The check job holds the secrets only in that one step, and checks nothing else out
    expect(job.steps).toHaveLength(1)
  })

  test('the nightly job runs only when every secret is set, and notes its start time before anything else', () => {
    const job = workflow.jobs.nightly!
    expect(job.needs).toBe('secrets')
    expect(job.if).toBe("needs.secrets.outputs.ready == 'true'")
    expect(job.steps![0]!.run).toBe('echo "NEXGILE_E2E_SINCE=$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$GITHUB_ENV"')
    expect(job.steps!.find(s => s.name === 'Clean up the test repository')?.if).toBe("always() && env.NEXGILE_E2E_SINCE != ''")
  })

  test("the README's Nightly run table names exactly the secrets the check reads", () => {
    const readme = readFileSync(join(ROOT, 'apps/web/e2e/README.md'), 'utf8')
    const section = readme.slice(readme.indexOf('### Nightly run'), readme.indexOf('\n### ', readme.indexOf('### Nightly run') + 1))
    const named = [...new Set([...section.matchAll(/`(NEXGILE_E2E_[A-Z_]+)`/g)].map(m => m[1]!))].filter(n => n !== 'NEXGILE_E2E_NIGHTLY').sort()
    expect(named).toEqual(Object.keys(workflow.jobs.secrets!.steps![0]!.env ?? {}).sort())
  })
})
