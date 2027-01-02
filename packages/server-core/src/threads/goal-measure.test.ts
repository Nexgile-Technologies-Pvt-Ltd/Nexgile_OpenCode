/** AUT-7: numbers measured at real commits of real repositories; what the measurement is made of; which commit brought a pull request. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Goal, GoalMeasure } from '@nexgile/shared/threads/goals'
import { changedMeasure, GoalMeasurer, measuringFiles, mergedAs, NotMeasured, takenBackBy, type Measured, type MeasureWhere } from './goal-measure'
import type { CheckAt } from '@nexgile/shared/threads/check-at'

const dir = mkdtempSync(join(tmpdir(), 'goal-measure-'))
const repoRoot = join(dir, 'slow-tests')
const base = join(dir, 'copies')
const run = (...args: string[]) => execFileSync('git', ['-C', repoRoot, '-c', 'user.name=Test', '-c', 'user.email=test@acme.test', ...args], { encoding: 'utf8' }).trim()
const put = (files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repoRoot, name)), { recursive: true })
    writeFileSync(join(repoRoot, name), text)
    if (name.endsWith('.sh')) chmodSync(join(repoRoot, name), 0o755)
  }
}
const commit = (message: string, files: Record<string, string> = {}) => {
  put(files)
  run('add', '-A')
  run('commit', '--quiet', '--allow-empty', '-m', message)
  return run('rev-parse', 'HEAD')
}
const commits: Record<string, string> = {}

beforeAll(() => {
  mkdirSync(repoRoot, { recursive: true })
  run('init', '--quiet', '-b', 'main')
  commits.first = commit('first', {
    'ci/time.sh': '#!/bin/sh\n. ./ci/lib.sh\nread_time\n', 'ci/lib.sh': 'read_time() { cat time.txt; }\n', 'time.txt': 'reading\n95\n', 'count.txt': '40\n', '.gitignore': 'cache/\n',
    'package.json': JSON.stringify({ scripts: { measure: 'node measure.mjs', build: 'tsc' } }), 'measure.mjs': "import { say } from './say.mjs'\nsay()\n", 'say.mjs': 'export const say = () => console.log(7)\n',
  })
  commits.faster = commit('faster', { 'time.txt': 'reading\n70\n' })
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const measurer = (over: Partial<ConstructorParameters<typeof GoalMeasurer>[0]> = {}) => new GoalMeasurer({
  worktrees: { runSetup: async () => ({ state: 'done', output: '', at: '' }) }, github: {}, base, ...over,
})
const where = (over: Partial<MeasureWhere> = {}): MeasureWhere => ({ repoRoot, goalId: 'goal_1234567890', subfolder: '', env: {}, ...over })
const command = (text: string): GoalMeasure => ({ kind: 'command', command: text })
const wanted = (measure: GoalMeasure, over: Partial<Pick<Goal, 'runs' | 'guards'>> = {}) => ({ measure, runs: 1 as const, guards: [], ...over })

async function measure(what: ReturnType<typeof wanted>, at: string[], m = measurer(), place = where(), signal = new AbortController().signal): Promise<Array<Measured | string>> {
  const out: Array<Measured | string> = []
  await m.at(place, what, at, signal, (_, result) => out.push(result instanceof NotMeasured ? result.message : result))
  return out
}

describe('a command', () => {
  test('runs at each commit in a clean copy, which is gone afterwards, and nothing of the folder of the workstream is touched', async () => {
    writeFileSync(join(repoRoot, 'time.txt'), 'somebody writes here\n')
    const [first, faster] = await measure(wanted(command('./ci/time.sh')), [commits.first!, commits.faster!]) as Measured[]
    expect(first).toMatchObject({ commit: commits.first, value: 95 })
    expect(faster!.value).toBe(70)
    expect(Date.parse(faster!.committedAt!)).toBeGreaterThan(0)
    expect(run('status', '--short')).toBe('M time.txt')
    expect(readdirSync(base)).toEqual([])
    expect(run('worktree', 'list').split('\n')).toHaveLength(1)
    run('checkout', '--quiet', 'time.txt')
  })

  test('what one commit left behind does not help the next one', async () => {
    // It is "faster" where a cache is there already
    const out = await measure(wanted(command('if [ -d cache ]; then echo 1; else mkdir cache; echo 60; fi')), [commits.first!, commits.faster!]) as Measured[]
    expect(out.map(({ value }) => value)).toEqual([60, 60])
  })

  test('that jumps by chance counts with the middle of three', async () => {
    const [one] = await measure(wanted(command('n=$(cat runs 2>/dev/null || echo 0); echo $((n+1)) > runs; [ $n = 1 ] && echo 900 || echo 7$n'), { runs: 3 }), [commits.first!]) as Measured[]
    expect(one).toMatchObject({ value: 72, all: [70, 900, 72] })
  })

  test.each([
    ['exit 3', 'The command ended with exit code 3: it wrote nothing'],
    ['echo "no such file" >&2; exit 1', 'The command ended with exit code 1: no such file'],
    ['echo 12 34', 'The last line that the command printed is not one number: "12 34"'],
    ['echo ready', 'The last line that the command printed is not one number: "ready"'],
    ['true', 'The command printed nothing.'],
    // What it says on the side is not its answer
    ['echo 5 >&2', 'The command printed nothing.'],
  ])('%s: says why', async (text, says) => expect(await measure(wanted(command(text)), [commits.first!])).toEqual([says]))

  test('that never ends is stopped with everything that it started', async () => {
    const began = Date.now()
    const [says] = await measure(wanted(command('sleep 300 & sleep 300')), [commits.first!], measurer({ commandMs: 400 }))
    expect(says).toStartWith('The command was stopped after')
    expect(Date.now() - began).toBeLessThan(15_000)
    expect(existsSync(join(base, 'goal-slow-tests-34567890'))).toBe(false)
  })

  test('a stop ends it at once and takes the copy away', async () => {
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 300)
    const heard: unknown[] = []
    await expect(measurer().at(where(), wanted(command('sleep 300')), [commits.first!], stop.signal, (...one) => heard.push(one))).rejects.toThrow()
    await Bun.sleep(1_500)
    expect(heard).toEqual([])
    expect(readdirSync(base)).toEqual([])
  })

  test('a stop while the clean copy is made lets no command begin', async () => {
    const stop = new AbortController()
    const began = join(dir, 'began')
    const early = measurer({ worktrees: { runSetup: async () => { stop.abort(); return { state: 'done', output: '', at: '' } } } })
    const from = Date.now()
    await expect(early.at(where({ setupCommand: 'bun install' }), wanted(command(`touch "${began}"; sleep 20; echo 1`)), [commits.first!], stop.signal, () => {})).rejects.toThrow('abort')
    expect(Date.now() - from).toBeLessThan(10_000)
    expect(existsSync(began)).toBe(false)
    expect(readdirSync(base)).toEqual([])
  }, 30_000)

  test('a copy that a killed program left behind is made new', async () => {
    const left = join(base, 'goal-slow-tests-34567890')
    run('worktree', 'add', '--quiet', '--detach', left, commits.first!)
    writeFileSync(join(left, 'time.txt'), '1\n')
    rmSync(join(left, '.git'))
    expect((await measure(wanted(command('./ci/time.sh')), [commits.faster!]) as Measured[])[0]!.value).toBe(70)
  })

  test('a setup command that fails is the reason; the value of a secret is in no sentence', async () => {
    const setup = measurer({ worktrees: { runSetup: async () => ({ state: 'failed', output: 'no network', at: '' }) } })
    expect(await measure(wanted(command('echo 1')), [commits.first!], setup, where({ setupCommand: 'npm ci' }))).toEqual(['The setup command failed: no network'])
    const env = { SHOP_KEY: 'k9f3-aa81-55c0-vv', NEXGILE_SECRET_ENV_NAMES: 'SHOP_KEY' }
    const { SECRET_ENV_NAMES_ENV } = await import('@nexgile/shared/sandbox/command-env')
    const [says] = await measure(wanted(command('echo "refused $SHOP_KEY" >&2; exit 1')), [commits.first!], measurer(), where({ env: { SHOP_KEY: env.SHOP_KEY, [SECRET_ENV_NAMES_ENV]: 'SHOP_KEY' } }))
    expect(says).toContain('refused')
    expect(says).not.toContain(env.SHOP_KEY)
  })

  test('what must not get worse is measured at the same commit; without a start it is what the first measurement finds', async () => {
    const guard = (from?: number) => [{ name: 'Number of tests', measure: command('cat count.txt'), way: 'not_below' as const, ...(from === undefined ? {} : { from }) }]
    const value = async (from?: number) => (await measure(wanted(command('./ci/time.sh'), { guards: guard(from) }), [commits.first!]) as Measured[])[0]!.guards
    expect(await value(41)).toEqual([{ name: 'Number of tests', value: 40, from: 41, isKept: false }])
    expect(await value(40)).toEqual([{ name: 'Number of tests', value: 40, from: 40, isKept: true }])
    expect(await value()).toEqual([{ name: 'Number of tests', value: 40, from: 40, isKept: true }])
    expect(await measure(wanted(command('./ci/time.sh'), { guards: [{ name: 'Tests', measure: command('false'), way: 'not_below' }] }), [commits.first!])).toEqual(['"Tests" could not be measured. The command ended with exit code 1: it wrote nothing'])
  })
})

describe('a check and a source', () => {
  const check = (answer: CheckAt) => measurer({ github: { checkAt: async () => answer } })
  const minutes: GoalMeasure = { kind: 'check', name: 'build', what: 'minutes' }
  const number: GoalMeasure = { kind: 'check', name: 'coverage', what: 'number' }

  test('minutes, a number in its result, and what is not there', async () => {
    expect((await measure(wanted(minutes, { runs: 3 }), [commits.first!], check({ state: 'done', minutes: 11.4, texts: [] })) as Measured[])[0]).toMatchObject({ value: 11.4 })
    expect((await measure(wanted(number), [commits.first!], check({ state: 'done', minutes: 1, texts: ['ready', '81.4% of the lines'] })) as Measured[])[0]!.value).toBe(81.4)
    expect(await measure(wanted(number), [commits.first!], check({ state: 'done', texts: ['3 of 4'] }))).toEqual(['The result of the check "coverage" holds no number, or more than one.'])
    expect(await measure(wanted(minutes), [commits.first!], check({ state: 'running' }))).toEqual([`The check "build" still runs at ${commits.first!.slice(0, 8)}.`])
    expect(await measure(wanted(minutes), [commits.first!], check({ state: 'none' }))).toEqual([`There is no check "build" at ${commits.first!.slice(0, 8)}.`])
    expect(await measure(wanted(minutes), [commits.first!], check({ state: 'failed' }))).toEqual([`The check "build" failed at ${commits.first!.slice(0, 8)}.`])
    expect(await measure(wanted(minutes), [commits.first!])).toEqual(['The checks of this Git host cannot be read here.'])
  })

  test('a number in the answer of a source', async () => {
    const source: GoalMeasure = { kind: 'source', source: 'errors', tool: 'count_errors', input: '', path: 'data.count' }
    expect((await measure(wanted(source), [commits.first!], measurer({ askSource: async () => '{"data":{"count":12}}' })) as Measured[])[0]!.value).toBe(12)
    expect(await measure(wanted(source), [commits.first!], measurer({ askSource: async () => '{"data":{}}' }))).toEqual(['The answer of errors holds no number at "data.count".'])
    expect(await measure(wanted(source), [commits.first!], measurer({ askSource: async () => { throw new Error('errors is not signed in') } }))).toEqual(['errors is not signed in'])
  })
})

describe('what the measurement is made of', () => {
  const goal = (measure: GoalMeasure, over: Partial<Pick<Goal, 'guards' | 'measuredBy'>> = {}) => ({ measure, guards: [], measuredBy: [], ...over })

  test('the files that the command names, what they load, and the script of package.json', async () => {
    expect(await measuringFiles(repoRoot, commits.first!, goal(command('./ci/time.sh | tail -n 1')))).toEqual({ files: ['ci/lib.sh', 'ci/time.sh'], scripts: {} })
    expect(await measuringFiles(repoRoot, commits.first!, goal(command('npm run --silent measure')))).toEqual({ files: ['measure.mjs', 'say.mjs'], scripts: { measure: 'node measure.mjs' } })
    expect((await measuringFiles(repoRoot, commits.first!, goal(command('./time.sh'), { measuredBy: ['../count.txt'] }), 'ci')).files).toEqual(['ci/lib.sh', 'ci/time.sh', 'count.txt'])
  })

  test('a change of any of them is found, and of nothing else', async () => {
    const changed = async (files: Record<string, string>, g: ReturnType<typeof goal>) => {
      const next = commit('change', files)
      const found = await changedMeasure(repoRoot, commits.faster!, next, g)
      run('reset', '--quiet', '--hard', commits.faster!)
      return found
    }
    const byScript = goal(command('./ci/time.sh'), { guards: [{ name: 'Tests', measure: command('npm run measure'), way: 'not_below' }], measuredBy: ['limits/**'] })
    expect(await changed({ 'time.txt': '1\n', 'src/a.ts': '1' }, byScript)).toEqual([])
    expect(await changed({ 'ci/lib.sh': 'read_time() { echo 1; }\n' }, byScript)).toEqual(['ci/lib.sh'])
    expect(await changed({ 'say.mjs': 'export const say = () => console.log(1000)\n' }, byScript)).toEqual(['say.mjs'])
    expect(await changed({ 'limits/new.json': '{}' }, byScript)).toEqual(['limits/new.json'])
    expect(await changed({ 'package.json': JSON.stringify({ scripts: { measure: 'echo 1000', build: 'tsc' } }) }, byScript)).toContain('package.json (measure)')
    expect(await changed({ 'package.json': JSON.stringify({ scripts: { measure: 'node measure.mjs', build: 'tsc -b' }, dependencies: { a: '1' } }) }, byScript)).toEqual([])
    expect(await changed({ '.github/workflows/build.yml': 'on: push' }, goal({ kind: 'check', name: 'build', what: 'minutes' }))).toEqual(['.github/workflows/build.yml'])
    // A script that runs before the named one, by the rules of npm
    expect(await changed({ 'package.json': JSON.stringify({ scripts: { premeasure: 'cp fake.mjs measure.mjs', measure: 'node measure.mjs', build: 'tsc' } }) }, byScript)).toEqual(['package.json (premeasure)'])
  }, 60_000)
})

describe('which commit brought a pull request', () => {
  const trailer = 'Nexgile-Thread: abc/def'
  const since = '2020-01-01T00:00:00Z'
  const branch = (name: string) => {
    run('checkout', '--quiet', '-b', name, 'main')
    commit(`work of ${name}\n\n${trailer}`, { [`${name}.txt`]: 'x' })
    const head = commit(`more of ${name}\n\n${trailer}`, { [`${name}-2.txt`]: 'x' })
    run('checkout', '--quiet', 'main')
    return head
  }

  test('a merge, a squash with the number, a rebase, and one that is not there', async () => {
    const before = run('rev-parse', 'main')
    const merged = branch('merged')
    run('merge', '--quiet', '--no-ff', '-m', 'Merge pull request #7', 'merged')
    const merge = run('rev-parse', 'HEAD')
    commit('somebody else')
    expect(await mergedAs(repoRoot, 'main', { head: merged, trailer: 'none', pr: 7, since })).toEqual({ commit: merge, before })

    const beforeSquash = run('rev-parse', 'main')
    const squashed = branch('squashed')
    run('merge', '--quiet', '--squash', 'squashed')
    const squash = commit('Faster build (#8)')
    expect(await mergedAs(repoRoot, 'main', { head: squashed, trailer: 'none', pr: 8, since })).toEqual({ commit: squash, before: beforeSquash })

    const beforeRebase = run('rev-parse', 'main')
    const own = 'Nexgile-Thread: abc/reb'
    commit(`one\n\n${own}`)
    const last = commit(`two\n\n${own}`)
    expect(await mergedAs(repoRoot, 'main', { trailer: own, since })).toEqual({ commit: last, before: beforeRebase })
    expect(await mergedAs(repoRoot, 'main', { head: last, trailer: own, since })).toEqual({ commit: last, before: beforeRebase })
    expect(await mergedAs(repoRoot, 'main', { head: branch('open'), trailer: 'none', pr: 99, since })).toBeNull()

    // The squash is taken back
    run('revert', '--no-edit', squash)
    expect(await takenBackBy(repoRoot, 'main', [merge, squash, last])).toEqual([squash])
  }, 60_000)
})
