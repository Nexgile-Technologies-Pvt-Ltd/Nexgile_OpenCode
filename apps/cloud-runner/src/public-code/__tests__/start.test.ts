/** SCN-7: the check as a runner starts it: what it knows before the first pull request, and what holds while the platform is away. */
import { afterEach, beforeEach, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { throughPullRequestGate } from '@nexgile/shared/agent/pull-request-gate'
import { resetDisabledFeatures, setEnabledFeatures } from '../../disabled-features.ts'
import type { GitHubAccessHandle } from '../../github/access.ts'
import type { PlatformApi } from '../../platform-api.ts'
import { PUBLIC_CODE_FEATURE, startPublicCodeCheck, type PublicCodeCheck } from '../index.ts'
import { QUEUE } from './made-up-code.ts'

setDefaultTimeout(30_000)
const IDS = ['01980000-0000-7000-8000-000000000001', '01980000-0000-7000-8000-000000000002']
let dir: string
let repo: string
let isAway: boolean
let waits: boolean
let calls: Array<{ route: string; repositoryId: string }>
let running: PublicCodeCheck[]

const api = (): PlatformApi => ({
  call: async ({ route, body }: { route: string; body: { repositoryId: string } }) => {
    calls.push({ route, repositoryId: body.repositoryId })
    if (isAway) throw new Error('503')
    return route.endsWith('/check') ? { checkId: null, state: 'checked', outcome: 'free', hits: [] } : { isOn: true, service: false, waits }
  },
}) as unknown as PlatformApi
const start = (timeScale = 1): PublicCodeCheck => {
  const github = {
    checkouts: { repositoryAt: async (folder: string) => (folder.startsWith(repo) ? { repo: { id: IDS[0], defaultBranch: 'main' }, top: repo } : null), connected: () => IDS.map((id) => ({ id })) },
    pullRequestOf: async () => undefined,
    keepCodeCheck: async () => {},
    setCodeCheck: () => {},
  } as unknown as GitHubAccessHandle
  const service = startPublicCodeCheck({ github, configDir: dir, api, token: () => 't', isThread: () => true, timeScale })
  running.push(service)
  return service
}
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.test', GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.test' } })
const open = async () => throughPullRequestGate({ type: 'allow' }, { toolName: 'Bash', input: { command: 'gh pr create --fill' }, sessionId: 'thread', workingDirectory: repo })
const until = async (what: () => boolean) => { for (let i = 0; i < 400 && !what(); i++) await Bun.sleep(5); expect(what()).toBe(true) }
const choices = () => calls.filter((c) => !c.route.endsWith('/check')).map((c) => c.repositoryId)

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'scn7s-')))
  repo = join(dir, 'shop')
  mkdirSync(repo)
  git('init', '-q', '-b', 'main')
  git('commit', '-q', '--allow-empty', '-m', 'x')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  git('checkout', '-q', '-b', 'work')
  writeFileSync(join(repo, 'line.ts'), QUEUE)
  isAway = false
  waits = true
  calls = []
  running = []
  resetDisabledFeatures()
})
afterEach(() => { for (const service of running) service.stop(); resetDisabledFeatures(); rmSync(dir, { recursive: true, force: true }) })

it('what the organisation chose is asked for as soon as the switch is on, for each repository', async () => {
  start()
  expect(calls).toEqual([])
  setEnabledFeatures([PUBLIC_CODE_FEATURE])
  await until(() => choices().length === 2)
  expect(choices()).toEqual(IDS)
})

it('it is asked soon after the start when the switch was on before', async () => {
  setEnabledFeatures([PUBLIC_CODE_FEATURE])
  start(0.01)
  // 300 ms after the start; the look in a while comes after 6 s
  await until(() => choices().length === 2)
})

it('it is asked again in a while, also when the switch was on before this runner started', async () => {
  setEnabledFeatures([PUBLIC_CODE_FEATURE])
  // 30 ms after the start, and every 600 ms; an answer is used for 20 seconds, so without one each look is a question
  isAway = true
  start(0.001)
  await until(() => choices().length >= 2)
  expect(choices().slice(0, 2)).toEqual(IDS)
  await until(() => choices().length >= 4)
  // with the switch off nobody asks any more
  setEnabledFeatures([])
  calls = []
  await Bun.sleep(700)
  expect(calls).toEqual([])
})

it('a runner that starts while the platform is away holds what the organisation wants to be held', async () => {
  start()
  setEnabledFeatures([PUBLIC_CODE_FEATURE])
  await until(() => choices().length >= 2)
  running.pop()!.stop()
  isAway = true
  start()
  expect(await open()).toMatchObject({ type: 'block', reason: expect.stringContaining('nobody could compare its new lines') })
  isAway = false
  expect(await open()).toEqual({ type: 'allow' })
})

it('where pull requests do not wait, one goes out while the platform is away', async () => {
  waits = false
  start()
  setEnabledFeatures([PUBLIC_CODE_FEATURE])
  await until(() => choices().length >= 2)
  isAway = true
  running.pop()!.stop()
  start()
  expect(await open()).toEqual({ type: 'allow' })
})

it('after it was stopped nobody is asked, and nothing is held', async () => {
  start().stop()
  setEnabledFeatures([PUBLIC_CODE_FEATURE])
  await Bun.sleep(60)
  expect(calls).toEqual([])
  isAway = true
  expect(await open()).toEqual({ type: 'allow' })
})
