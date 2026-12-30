/** Workflows of GitHub: which there are, why a run has failed, what it has left, and starting, repeating and stopping one. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { AtGithub } from './github-world.ts'

const hub = new AtGithub()
const repo = 'acme/tools'
const runs = (): any[] => hub.state().runs[repo]
const run = async (more: JsonObject = {}): Promise<string> => (await hub.do('workflow_run', more)).run
const failed = (): string => runs().find(({ result }) => result === 'failure').run
const STAMP = '2027-03-31T08:59:00.1234567Z '

describe('workflows', () => {
  test('which there are, by their files', async () => {
    expect(await hub.done<unknown>('list-workflows', { repo })).toEqual([
      { workflow: 'ci.yml', name: 'Tests', path: '.github/workflows/ci.yml', isOn: true, link: 'https://github.com/acme/tools/blob/main/.github/workflows/ci.yml' },
      { workflow: 'ship.yml', name: 'Ship it', path: '.github/workflows/ship.yml', isOn: true, link: 'https://github.com/acme/tools/blob/main/.github/workflows/ship.yml' },
    ])
    await hub.do('workflow', { workflow: 'ci.yml', on: false })
    expect((await hub.done('list-workflows', { repo }))[0].isOn).toBeFalse()
    expect(await hub.done<unknown>('list-workflows', { repo: 'acme/shop' })).toEqual([])
  })
  test('to choose from, for whoever builds an agent', async () => {
    expect(await hub.connector.choices('office', 'mine', null, { of: 'workflow', within: { repo } })).toMatchObject({ ok: true, found: [{ value: 'ci.yml', title: 'Tests' }, { value: 'ship.yml', title: 'Ship it' }] })
  })
  test('without the right for them', async () => {
    await hub.do('rights', { actions: 'none' })
    expect(await hub.tried('list-workflows', { repo })).toMatchObject({ code: 'not_allowed', message: expect.stringContaining('actions:read') })
  })
})

describe('their runs', () => {
  test('the newest first, and by what somebody looks for', async () => {
    const all = await hub.done('list-workflow-runs', { repo })
    expect(all.map(({ title, result, by, number }: any) => [title, result, by, number])).toEqual([['Labels with a price', 'failed', 'mia', 2], ['Wide labels', 'passed', 'adam', 1]])
    expect(all[0]).toMatchObject({ workflow: 'ci.yml', name: 'Tests', attempt: 1, because: 'push', branch: 'main', pulls: [] })
    const only = async (input: JsonObject) => (await hub.done('list-workflow-runs', { repo, ...input })).map(({ title }: any) => title)
    expect(await only({ result: 'failed' })).toEqual(['Labels with a price'])
    expect(await only({ result: 'runs' })).toEqual([])
    expect(await only({ by: 'adam' })).toEqual(['Wide labels'])
    expect(await only({ workflow: 'ship.yml' })).toEqual([])
    expect(await only({ workflow: '.github/workflows/ci.yml', branch: 'main', because: 'push' })).toHaveLength(2)
    expect(await only({ branch: 'wide' })).toEqual([])
    expect(await only({ commit: all[0].commit })).toHaveLength(2)
    expect(await only({ startedSince: '2027-03-25T00:00:00Z' })).toEqual(['Labels with a price'])
    await hub.refused('list-workflow-runs', { repo, workflow: '../ci' }, /file of a workflow/)
    expect(await hub.tried('list-workflow-runs', { repo, workflow: 'none.yml' })).toMatchObject({ code: 'not_found' })
  })
  test('the words of GitHub for what is the same to a person', async () => {
    for (const result of ['timed_out', 'cancelled', 'neutral', 'action_required', 'skipped'] as const) await run({ result, title: result })
    await run({ result: null, title: 'works' })
    const only = async (result: string) => (await hub.done('list-workflow-runs', { repo, result })).map(({ title }: any) => title)
    expect(await only('failed')).toEqual(['timed_out', 'Labels with a price'])
    expect(await only('passed')).toEqual(['neutral', 'Wide labels'])
    expect([await only('cancelled'), await only('waits'), await only('skipped'), await only('runs')]).toEqual([['cancelled'], ['action_required'], ['skipped'], ['works']])
  })
  test('many of them, and those of one pull request', async () => {
    await hub.do('file', { repository: repo, path: 'src/label.ts', text: 'x', branch: 'agent/x' }).catch(() => null)
    for (let n = 0; n < 120; n++) await run({ title: `run ${n}` })
    const { output, more } = await hub.answered('list-workflow-runs', { repo }, { limit: 110 })
    expect(output).toHaveLength(110)
    expect((output as any)[0].title).toBe('run 119')
    expect(more).toBeTrue()
  })
})

describe('one run', () => {
  test('its jobs, and the end of the log of the one that failed: without times and colours', async () => {
    const one = await hub.done('read-workflow-run', { repo, run: failed() })
    expect(one).toMatchObject({ result: 'failed', title: 'Labels with a price', files: [] })
    expect(one.jobs.map(({ name, result, failedAt }: any) => [name, result, failedAt])).toEqual([['tests', 'failed', ['Run the tests']], ['build', 'skipped', []]])
    expect(one.logs).toEqual([{ job: one.jobs[0].job, name: 'tests', isWhole: true, bytes: expect.any(Number), end: expect.any(String) }])
    expect(one.logs[0].end).toBe(['##[group]Run bun test', 'bun test', '##[endgroup]', '✓ a label has its name', '✗ a label has its price', '  Expected: "9.90"', '  Received: "9.9"', '    at src/label.test.ts:14:22', '1 of 12 tests failed.', '##[error]Process completed with exit code 1.'].join('\n'))
  })
  test('one that has passed: no log, unless somebody names its job', async () => {
    const { run: passed } = runs().find(({ result }) => result === 'success')
    const one = await hub.done('read-workflow-run', { repo, run: passed })
    expect(one.logs).toEqual([])
    expect(one.files).toMatchObject([{ name: 'report', isGone: false }])
    const named = await hub.done('read-workflow-run', { repo, run: passed, job: one.jobs[1].job })
    expect(named.logs[0]).toMatchObject({ name: 'build', isWhole: true, end: expect.stringContaining('Done.') })
    await hub.refused('read-workflow-run', { repo, run: passed, job: '7' }, /has no job 7\. Its jobs: "\d+: tests", "\d+: build"/)
    await hub.refused('read-workflow-run', { repo, run: 'x' }, /number of a run/)
    expect(await hub.tried('read-workflow-run', { repo, run: '7' })).toMatchObject({ code: 'not_found' })
  })
  test('a log of 200 MB: two small questions, and only its last lines', async () => {
    const line = `${STAMP}One more line of a very long log, with an ä in it\n`
    const times = Math.ceil(210_000_000 / Buffer.byteLength(line))
    const number = await run({ result: 'failure', log: line, times })
    hub.asked()
    const { output, notes } = await hub.answered('read-workflow-run', { repo, run: number })
    const [log] = (output as any).logs
    expect(log).toMatchObject({ isWhole: false, bytes: times * Buffer.byteLength(line) })
    expect(log.bytes).toBeGreaterThan(200_000_000)
    const lines = log.end.split('\n')
    expect(lines).toHaveLength(200)
    expect(new Set(lines)).toEqual(new Set(['One more line of a very long log, with an ä in it']))
    expect(notes).toEqual([])
    expect(hub.asked().filter((one) => one.includes('blob.core.windows.net'))).toHaveLength(2)
  }, 30_000)
  test('one line that has no end, and a log with nothing in it', async () => {
    const long = await hub.done('read-workflow-run', { repo, run: await run({ result: 'failure', log: 'x', times: 300_000 }) })
    expect(long.logs[0]).toMatchObject({ isWhole: false, bytes: 300_000, end: 'x'.repeat(16_000) })
    const none = await hub.done('read-workflow-run', { repo, run: await run({ result: 'failure', log: '', job: 'tests' }).catch(() => run({ result: 'failure', log: null })) })
    expect(none.logs).toEqual([])
  })
  test('a log that GitHub has deleted, and one of a job that still works', async () => {
    const { output, notes } = await hub.answered('read-workflow-run', { repo, run: await run({ result: 'failure', log: null }) })
    expect((output as any).logs).toEqual([])
    expect(notes!.join()).toMatch(/no log of the job "tests"/)
    const works = await run({ result: null })
    const [{ job }] = (await hub.done('read-workflow-run', { repo, run: works })).jobs
    expect((await hub.answered('read-workflow-run', { repo, run: works, job })).notes!.join()).toMatch(/has not begun/)
  })
  test('the store hears nothing of our sign-in', async () => {
    const { apps } = hub
    await hub.done('read-workflow-run', { repo, run: failed() })
    expect(apps.log.filter(({ what }) => what.includes('blob.core.windows.net')).map(({ signIn, status }) => [signIn, status])).toEqual([['none', 206]])
  })
  test('a link that has ended is a failure of the read, and not an empty log', async () => {
    await hub.between(async ({ path }) => { if (path.includes('blob.core.windows.net')) hub.later(61_000); return null }, async () => { expect(await hub.tried('read-workflow-run', { repo, run: failed() })).not.toMatchObject({ kind: 'done' }) })
  })
  test('a file that it has left', async () => {
    const number = await run({ artifacts: { report: '3 of 12 failed' } })
    const { files } = await hub.done('read-workflow-run', { repo, run: number })
    const read = (await hub.answered('read-artifact', { repo, artifact: files[0].artifact })) as any
    expect(read.output).toMatchObject({ name: 'report.zip' })
    expect(read.files[0].mediaType ?? read.files[0].type).toBe('application/zip')
    expect(Buffer.from(read.files[0].bytes).toString('latin1')).toContain('3 of 12 failed')
    hub.later(91 * 86_400_000)
    expect((await hub.done('read-workflow-run', { repo, run: number })).files[0].isGone).toBeTrue()
    await hub.refused('read-artifact', { repo, artifact: files[0].artifact }, /has deleted "report" on 2027-06-29/)
  })
})

describe('starting one', () => {
  test('by hand, with its inputs, from the main branch', async () => {
    const started = await hub.done('start-workflow', { repo, workflow: 'ship.yml', inputs: [{ name: 'version', value: '1.1.0' }] })
    expect(runs()[0]).toMatchObject({ run: started.run, workflow: 'ship.yml', event: 'workflow_dispatch', branch: 'main', result: 'queued', by: 'eddie', inputs: { version: '1.1.0' } })
    expect(started.link).toBe(`https://github.com/acme/tools/actions/runs/${started.run}`)
    hub.later(3_000)
    expect((await hub.done('read-workflow-run', { repo, run: started.run })).result).toBe('runs')
    hub.later(3_000)
    expect((await hub.done('read-workflow-run', { repo, run: started.run })).result).toBe('passed')
    await hub.done('start-workflow', { repo, workflow: 'ci.yml', branch: 'wide' })
    expect(runs()[0]).toMatchObject({ workflow: 'ci.yml', branch: 'wide', inputs: {} })
  })
  test('a person says yes first, each time', () => {
    expect(hub.connector.asksFirst!({ operation: { app: 'github', action: 'start-workflow', version: '1' }, input: { repo, workflow: 'ci.yml' } })).toEqual(['starts'])
    const again = (input: JsonObject) => hub.connector.asksFirst!({ operation: { app: 'github', action: 'run-again', version: '1' }, input: { repo, run: '1', ...input } })
    expect([again({}), again({ all: false }), again({ all: true })]).toEqual([[], [], ['starts']])
  })
  test('what GitHub does not start, with its words', async () => {
    const says = async (input: JsonObject, words: string) => { const before = hub.everything(); expect(await hub.tried('start-workflow', { repo, workflow: 'ship.yml', ...input })).toMatchObject({ kind: 'refused', message: expect.stringContaining(words) }); expect(hub.everything()).toBe(before) }
    await says({}, "Required input 'version' not provided")
    await says({ inputs: [{ name: 'version', value: '1' }, { name: 'other', value: 'x' }] }, 'Unexpected inputs provided: ["other"]')
    await says({ inputs: [{ name: 'version', value: '1' }, { name: 'stage', value: 'moon' }] }, 'not in the list of allowed values')
    await says({ branch: 'none', inputs: [{ name: 'version', value: '1' }] }, 'No ref found for: none')
    await hub.do('file', { repository: repo, path: '.github/workflows/nightly.yml', text: 'on:\n  schedule:\n    - cron: "0 0 * * *"\n' })
    await says({ workflow: 'nightly.yml' }, "does not have 'workflow_dispatch' trigger")
  })
  test('what we know before', async () => {
    await hub.refused('start-workflow', { repo, workflow: 'none.yml' }, /has no workflow "none\.yml"\. Its workflows: "ci\.yml", "ship\.yml"/)
    await hub.refused('start-workflow', { repo: 'acme/shop', workflow: 'none.yml' }, /has no workflow "none\.yml", and no other one\./)
    await hub.refused('start-workflow', { repo, workflow: '..' }, /file of a workflow/)
    await hub.refused('start-workflow', { repo, workflow: 'ship.yml', inputs: [{ name: 'version', value: '1' }, { name: 'version', value: '2' }] }, /"version" twice/)
    await hub.do('workflow', { workflow: 'ci.yml', on: false })
    await hub.refused('start-workflow', { repo, workflow: 'ci.yml' }, /switched off/)
    await hub.do('repository', { repository: repo, archived: true })
    await hub.refused('start-workflow', { repo, workflow: 'ship.yml' }, /archived/)
  })
  test('whoever may only read', async () => {
    hub.be('victor')
    expect(await hub.tried('start-workflow', { repo, workflow: 'ci.yml' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    hub.be('eddie')
    await hub.do('rights', { actions: 'read' })
    expect(await hub.tried('start-workflow', { repo, workflow: 'ci.yml' })).toMatchObject({ kind: 'refused', code: 'not_allowed', message: expect.stringContaining('actions:write') })
    expect(runs()).toHaveLength(2)
  })
  test('an answer that was lost: it runs once, and it is found', async () => {
    const before = await hub.done('start-workflow', { repo, workflow: 'ci.yml' })
    const found = await hub.lost('start-workflow', { repo, workflow: 'ci.yml' }, 'POST', '/dispatches')
    expect(found).toMatchObject({ kind: 'found', times: 1, output: { run: runs()[0].run } })
    expect(found.output.run).not.toBe(before.run)
    expect(runs()).toHaveLength(4)
    expect(await hub.connector.findWrite!(hub.call('start-workflow', { repo, workflow: 'ci.yml' }) as never)).toMatchObject({ kind: 'not_found' })
  })
})

describe('repeating and stopping', () => {
  test('only what failed, and all of it', async () => {
    const number = failed()
    const again = await hub.done('run-again', { repo, run: number })
    expect(again).toMatchObject({ attempt: 2 })
    expect(runs()[0]).toMatchObject({ run: number, attempt: 2, result: 'queued', by: 'eddie' })
    expect((await hub.done('read-workflow-run', { repo, run: number })).jobs.map(({ result }: any) => result)).toEqual(['runs', 'skipped'])
    await hub.refused('run-again', { repo, run: number }, /still at work/)
    hub.later(6_000)
    await hub.refused('run-again', { repo, run: number }, /Nothing in this run has failed/)
    expect(await hub.done('run-again', { repo, run: number, all: true })).toMatchObject({ attempt: 3 })
  })
  test('after 30 days GitHub says no', async () => {
    const number = failed()
    hub.later(31 * 86_400_000)
    expect(await hub.tried('run-again', { repo, run: number })).toMatchObject({ kind: 'refused', message: expect.stringContaining('over a month ago') })
  })
  test('stopping one', async () => {
    const { run: number } = await hub.done('start-workflow', { repo, workflow: 'ci.yml' })
    await hub.done('stop-workflow-run', { repo, run: number })
    expect(runs()[0].result).toBe('cancelled')
    await hub.refused('stop-workflow-run', { repo, run: number }, /come to its end already/)
    expect(await hub.done('run-again', { repo, run: number })).toMatchObject({ attempt: 2 })
  })
  test('it ends between our look and our order', async () => {
    const { run: number } = await hub.done('start-workflow', { repo, workflow: 'ci.yml' })
    await hub.between(async ({ method, path }) => { if (method === 'POST' && path.includes('/cancel')) hub.later(6_000); return null }, async () => { expect(await hub.tried('stop-workflow-run', { repo, run: number })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('come to its end already') }) })
  })
  test('answers that were lost', async () => {
    const number = failed()
    expect(await hub.lost('run-again', { repo, run: number }, 'POST', '/rerun')).toMatchObject({ kind: 'found', times: 1, output: { attempt: 2 } })
    expect(await hub.lost('stop-workflow-run', { repo, run: number }, 'POST', '/cancel')).toMatchObject({ kind: 'found', times: 1 })
    expect(runs()[0]).toMatchObject({ attempt: 2, result: 'cancelled' })
  })
})

test('nothing here lets a run through that waits for a person', async () => {
  const number = await run({ result: 'action_required' })
  expect((await hub.done('read-workflow-run', { repo, run: number })).result).toBe('waits')
  await hub.refused('run-again', { repo, run: number }, /Nothing in this run has failed/)
  await hub.refused('stop-workflow-run', { repo, run: number }, /come to its end/)
})
