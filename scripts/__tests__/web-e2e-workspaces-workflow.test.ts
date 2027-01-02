/**
 * web-e2e-workspaces.yml runs the browser tests that need a workspace. They are found by what they skip with, and the run is cut into parts: a
 * part that no job runs would be tests that nobody runs, which is what this workflow is there against.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { MADE_UP_SEARCH } from '../../infra/dev/made-up-sites.ts'
import { checkWorkflow } from '../ci/workflow-rules.ts'

const ROOT = resolve(import.meta.dir, '../..')
const PATH = '.github/workflows/web-e2e-workspaces.yml'

interface Job { name: string; env: Record<string, string>; strategy: { matrix: { shard: number[] } }; steps: Array<{ name?: string; run?: string }> }

const text = readFileSync(join(ROOT, PATH), 'utf8')
const job = (yaml.load(text) as { jobs: { workspaces: Job } }).jobs.workspaces

describe('web-e2e-workspaces.yml', () => {
  test('passes the repository workflow rules', () => {
    expect(checkWorkflow({ path: PATH, text })).toEqual([])
  })

  test('runs each part of the tests, on a stack whose workspaces have containers', () => {
    const run = job.steps.find((step) => step.run?.includes('test:e2e:web'))!.run!
    const parts = Number(/--shard=\$\{\{ matrix\.shard \}\}\/(\d+)/.exec(run)![1])
    expect(job.strategy.matrix.shard).toEqual(Array.from({ length: parts }, (_, i) => i + 1))
    expect(job.name).toContain(`/${parts}`)
    expect(job.env.NEXGILE_DEV_RUNNERS).toBe('provider')
  })

  test('runs also those that need the made-up hosts: GitLab, and Azure DevOps, Bitbucket and a search engine under their names', () => {
    const at = (what: string) => job.steps.findIndex((step) => step.run?.includes(what))
    expect(job.steps[at('cloud:dev')]!.run).toContain('--gitlab=fake')
    expect(job.env).toMatchObject({ NEXGILE_E2E_MADE_UP_NAMES: '1', SPECS_WEB_SEARCH_URL: MADE_UP_SEARCH })
    // it makes the network of the workspaces anew, which Docker refuses while one is in it
    expect(at('made-up-names.ts up')).toBeGreaterThan(at('cloud:dev'))
    expect(at('made-up-names.ts up')).toBeLessThan(at('test:e2e:web'))
  })

  test('finds the files by the words that a test without a workspace skips with', () => {
    const run = job.steps.find((step) => step.run?.includes('test:e2e:web'))!.run!
    const word = /git grep -l (\w+) -- '([^']+)'/.exec(run)!
    expect(readFileSync(join(ROOT, 'apps/web/e2e/support/runners.ts'), 'utf8')).toContain(`export const ${word[1]}`)
    const found = Bun.spawnSync(['git', 'grep', '-l', word[1]!, '--', word[2]!], { cwd: ROOT }).stdout.toString().trim().split('\n')
    expect(found.length).toBeGreaterThan(150)
  })
})
