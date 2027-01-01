/** The workflow that runs the tests once more with every new part on (RDY-2, docs/agents/new-parts.md#tests-with-every-part-on). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { findIntegrationTests, LONG_FILES, OTHER_FILE, shardOf } from '../run-platform-integration-tests.ts'
import { checkWorkflow } from '../ci/workflow-rules'
import { expectAllConsoleTests } from './support/console-parts'

const ROOT = resolve(import.meta.dir, '..', '..')
const FILE = '.github/workflows/every-part-on.yml'
const text = readFileSync(join(ROOT, FILE), 'utf8')
interface Job { name: string; 'timeout-minutes': number; services?: Record<string, { options: string }>; strategy: { 'fail-fast': boolean; 'max-parallel': number; matrix: { shard: Array<number | string> } }; steps: Array<{ name?: string; run?: string; env?: Record<string, string> }> }
const workflow = yaml.load(text) as { on: { schedule: Array<{ cron: string }>; workflow_dispatch: null }; env: Record<string, string>; concurrency: Record<string, unknown>; jobs: Record<string, Job> }
const runOf = (job: string, name: string): string => workflow.jobs[job]!.steps.find((step) => step.name === name)!.run!

describe('Every part on', () => {
  test('keeps the rules for workflows, and turns the mode on for every job', () => {
    expect(checkWorkflow({ path: FILE, text })).toEqual([])
    expect(workflow.env).toEqual({ NEXGILE_TEST_PARTS: 'all' })
    for (const file of ['apps/agent-runtime/src/__tests__/all-parts.ts', 'apps/web/e2e/studio/support/studio.ts']) expect(readFileSync(join(ROOT, file), 'utf8')).toContain("process.env.NEXGILE_TEST_PARTS === 'all'")
  })

  test('runs each night and by hand, one after the other, and never takes more than ten machines', () => {
    expect(Object.keys(workflow.on)).toEqual(['schedule', 'workflow_dispatch'])
    expect(workflow.on.schedule).toHaveLength(1)
    expect(workflow.concurrency).toEqual({ group: 'every-part-on-${{ github.ref }}', 'cancel-in-progress': false })
    expect(Object.values(workflow.jobs).reduce((sum, { strategy }) => sum + strategy['max-parallel'], 0)).toBe(10)
  })

  test('each job runs its share, and together they are all tests', () => {
    const commands = { runtime: 'Integration tests of the Runtime', studio: 'Studio in a browser' }
    expect(Object.keys(workflow.jobs)).toEqual(['runtime', 'console', 'studio'])
    expectAllConsoleTests(workflow.jobs.console!.strategy.matrix.shard, runOf('console', 'The Console on the real Runtime'))
    for (const [job, step] of Object.entries(commands)) {
      const { name, strategy } = workflow.jobs[job]!
      const { shard } = strategy.matrix
      expect([job, strategy['fail-fast'], shard]).toEqual([job, false, shard.map((_, i) => i + 1)])
      expect(name).toEndWith(`(\${{ matrix.shard }}/${shard.length})`)
      expect(runOf(job, step)).toContain(`--shard=\${{ matrix.shard }}/${shard.length}`)
    }
    const all = findIntegrationTests().filter((file) => file.includes('apps/agent-runtime/'))
    const shards = workflow.jobs.runtime!.strategy.matrix.shard
    expect(shards.flatMap((shard) => shardOf(all, `${shard}/${shards.length}`)).sort()).toEqual(all)
  })

  test('its databases have room for an index that several processes make together, as in cloud-ci.yml', () => {
    for (const job of ['runtime', 'console']) expect(workflow.jobs[job]!.services!.postgres!.options).toContain('--shm-size 1g')
  })

  test('no part of the Runtime is cut off: its files take half as long again with every part on, and the machine needs ten minutes before them', () => {
    const { strategy, 'timeout-minutes': minutes } = workflow.jobs.runtime!
    const all = findIntegrationTests().filter((file) => file.includes('apps/agent-runtime/'))
    const { shard: shards } = strategy.matrix
    const longest = Math.max(...shards.map((shard) => shardOf(all, `${shard}/${shards.length}`).reduce((sum, file) => sum + (LONG_FILES[file] ?? OTHER_FILE), 0)))
    expect((longest * 1.5) / 60 + 10).toBeLessThan(minutes)
  })
})
