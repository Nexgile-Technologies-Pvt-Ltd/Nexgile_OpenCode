/** SCN-7: the gate before a pull request and the look at one that is open, over real git, with the platform and the Git server played by the test. */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunnerPublicCode, RunnerPublicCodeCheck, RunnerPublicCodeCheckRequest, RunnerPublicCodeLinesRequest } from '@nexgile/platform-client/internal'
import type { ThreadPr } from '@nexgile/shared/threads/types'
import { baseOf, createPublicCodeCheck, foldersOf, headOf, type PublicCodeCheck } from '../index.ts'
import { PARSER, QUEUE } from './made-up-code.ts'

setDefaultTimeout(30_000)
const ID = '01980000-0000-7000-8000-000000000001'
let dir: string
let repo: string
let isOn: boolean
let choice: RunnerPublicCode | null
let say: (request: RunnerPublicCodeCheckRequest) => Partial<RunnerPublicCodeCheck> | null
let asked: RunnerPublicCodeCheckRequest[]
let kept: RunnerPublicCodeLinesRequest[]
let pr: ThreadPr | undefined
let sections: Array<{ number: number; section: string }>
let threads: Set<string>
let looked: number
let choices: number
let service: PublicCodeCheck

const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.test', GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.test' } }).trim()
const commit = () => { git('add', '-A'); git('commit', '-qm', 'x'); return git('rev-parse', 'HEAD') }
const project = { name: 'small-tools', version: '2.1.0', licence: 'GPL-3.0-only', url: 'https://example.test' }
const hit = (action: 'nothing' | 'note' | 'rewrite', path = 'line.ts') => ({ path, from: 2, to: 32, alike: 100, project, theirPath: 'line.js', also: [], action })
const until = async (what: () => boolean) => { for (let i = 0; i < 400 && !what(); i++) await Bun.sleep(10); expect(what()).toBe(true) }

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'scn7g-')))
  repo = join(dir, 'shop')
  mkdirSync(repo)
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'app.ts'), 'export const a = 1\n')
  commit()
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  git('checkout', '-q', '-b', 'work')
  isOn = true
  choice = { isOn: true, service: false, waits: false }
  say = () => ({})
  asked = []
  kept = []
  pr = undefined
  sections = []
  threads = new Set(['thread'])
  looked = 0
  choices = 0
  service = createPublicCodeCheck({
    connection: {
      choice: async () => { choices++; return choice },
      check: async (request) => { asked.push(request); const answer = say(request); return answer && { checkId: CHECK, state: 'checked', outcome: 'free', hits: [], ...answer } },
      lines: async (request) => { kept.push(request) },
    },
    isOn: () => isOn,
    repositoryAt: async (folder) => {
      looked++
      return folder.startsWith(repo) ? { id: ID, top: repo, defaultBranch: 'main' } : null
    },
    pullRequestOf: async () => pr,
    keepSection: async (_cwd, { number }, section) => { sections.push({ number, section }) },
    isThread: (id) => threads.has(id),
    timeScale: 0.001,
  })
})
afterEach(() => { service.stop(); rmSync(dir, { recursive: true, force: true }) })

const open = (command = 'gh pr create --fill', over: Partial<Parameters<PublicCodeCheck['gate']>[0]> = {}) => service.gate({ sessionId: 'thread', workingDirectory: repo, what: 'opens', command, ...over })
const copy = () => writeFileSync(join(repo, 'line.ts'), `// ours\n${QUEUE}`)
const openPr = (over: Partial<ThreadPr> = {}): ThreadPr => ({ number: 7, url: 'https://git.example.test/acme/shop/pull/7', repo: 'acme/shop', state: 'open', checks: 'none', review: 'none', at: '2026-12-31T00:00:00.000Z', ...over })

const CHECK = '01980000-0000-7000-8000-0000000000aa'
describe('before a pull request is opened', () => {
  it('fingerprints go to the platform, no code; the first lines of what was found follow', async () => {
    copy()
    say = () => ({ outcome: 'noted', hits: [hit('note')] })
    expect(await open()).toBeUndefined()
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ repositoryId: ID, branch: 'work', commit: null, pullRequest: null, wfp: null, leftOut: false, files: [{ path: 'line.ts' }] })
    expect(JSON.stringify(asked[0])).not.toMatch(/WaitingLine|items|full|constructor/)
    expect(Object.keys(asked[0]!.files[0]!).toSorted()).toEqual(['lines', 'path', 'prints', 'tokens'])
    expect(kept).toEqual([{ checkId: CHECK, lines: [{ hit: 0, text: ['export class WaitingLine {', '  constructor(size) {'] }], pullRequest: null }])
  })

  it('what is to be written anew is refused; after some tries a person is asked for; free again it begins anew', async () => {
    copy()
    say = () => ({ outcome: 'rewrite', hits: [hit('rewrite')] })
    const first = await open()
    expect(first).toContain('line.ts, lines 2 to 32: 100% like line.js of small-tools 2.1.0 (GPL-3.0-only)')
    expect(first).toContain('Write these lines anew')
    expect(await open()).toContain('Write these lines anew')
    expect(await open()).toContain('Stop here')
    expect(await open()).toContain('Stop here')
    say = () => ({ outcome: 'free' })
    expect(await open()).toBeUndefined()
    say = () => ({ outcome: 'rewrite', hits: [hit('rewrite')] })
    expect(await open()).toContain('Write these lines anew')
  })

  it('without new code nobody is asked', async () => {
    writeFileSync(join(repo, 'README.md'), 'words\n')
    expect(await open()).toBeUndefined()
    expect(asked).toEqual([])
  })

  it('switch off, or not wanted by the organisation, or no repository of the workspace: nothing happens', async () => {
    copy()
    say = () => ({ outcome: 'rewrite', hits: [hit('rewrite')] })
    isOn = false
    expect(await open()).toBeUndefined()
    expect(await service.codeCheck(repo, { branch: 'work' })).toBeUndefined()
    // not even the folder is looked at
    expect(looked).toBe(0)
    isOn = true
    choice = { isOn: false, service: false }
    expect(await open()).toBeUndefined()
    expect(await service.codeCheck(repo, { branch: 'work' })).toBeUndefined()
    choice = { isOn: true, service: false }
    expect(await open('gh pr create', { workingDirectory: dir })).toBeUndefined()
    expect(asked).toEqual([])
  })

  it('a branch of its own for `--base`, and a command that goes to another folder', async () => {
    copy()
    commit()
    git('update-ref', 'refs/remotes/origin/next', 'HEAD')
    writeFileSync(join(repo, 'pairs.ts'), PARSER)
    await open('gh pr create --base next --fill')
    expect(asked.at(-1)!.files.map((f) => f.path)).toEqual(['pairs.ts'])
    await open(`cd ${repo} && gh pr create --fill`, { workingDirectory: dir })
    expect(asked.at(-1)!.files.map((f) => f.path)).toEqual(['line.ts', 'pairs.ts'])
  })
})

describe('what the Git server has of the branch', () => {
  const isCopy = (request: RunnerPublicCodeCheckRequest) => request.files.some((f) => f.path === 'line.ts' && f.prints.length > 0)
  beforeEach(() => { say = (request) => (isCopy(request) ? { outcome: 'rewrite', hits: [hit('rewrite')] } : { outcome: 'free' }) })

  it('is looked at too: lines that are written anew here only are still in the pull request', async () => {
    copy()
    const copied = commit()
    git('update-ref', 'refs/remotes/origin/work', copied)
    expect(await open()).toContain('Write these lines anew')
    writeFileSync(join(repo, 'line.ts'), 'export const line = []\n')
    writeFileSync(join(repo, 'pairs.ts'), PARSER)
    const anew = commit()
    asked = []
    const behind = await open()
    expect(behind).toContain('the branch at the Git server still has lines that are like public code')
    expect(behind).toContain('line.ts, lines 2 to 32')
    expect(behind).toContain('push the branch with a command of its own')
    expect(asked.map((request) => request.commit)).toEqual([null, copied])
    // it is no other try to write them anew
    for (let i = 0; i < 4; i++) expect(await open()).not.toContain('Stop here')
    // a command that pushes first brings it there
    expect(await open('git push origin work && gh pr create --fill')).toBeUndefined()
    git('update-ref', 'refs/remotes/origin/work', anew)
    asked = []
    expect(await open()).toBeUndefined()
    expect(asked).toHaveLength(1)
  })

  it('another branch than the one that is checked out: its commit is compared', async () => {
    copy()
    const copied = commit()
    git('checkout', '-q', '-b', 'other', 'main')
    expect(await open()).toBeUndefined()
    expect(await open('gh pr create --head work --fill')).toContain('Write these lines anew')
    expect(asked.at(-1)).toMatchObject({ branch: 'work', commit: copied })
    git('update-ref', 'refs/remotes/origin/work', copied)
    git('branch', '-q', '-D', 'work')
    expect(await open('gh pr create -H acme:work --fill')).toContain('was not opened')
    // one that is not here: the folder is all that can be looked at
    copy()
    expect(await open('gh pr create --head somewhere --fill')).toContain('Write these lines anew')
    expect(asked.at(-1)).toMatchObject({ branch: 'other', commit: null })
  })
})

describe('nobody can compare', () => {
  beforeEach(copy)
  const broken: Array<[string, () => void]> = [
    ['the platform does not answer', () => { say = () => null }],
    ['what it goes into is not known', () => { git('update-ref', '-d', 'refs/remotes/origin/main'); git('branch', '-q', '-D', 'main') }],
    ['the answer breaks the check', () => { say = () => ({ hits: null as never }) }],
  ]
  for (const [name, breaks] of broken) it(`${name}: it goes on, and the pull request says so`, async () => {
    breaks()
    expect(await open()).toBeUndefined()
    const checked = await service.codeCheck(repo, { branch: 'work', head: commit() })
    expect(checked).toMatchObject({ section: expect.stringContaining('**Not compared with public code:**'), isOpen: true })
    expect(checked!.refusal).toBeUndefined()
  })
  for (const [name, breaks] of broken) it(`${name}, and the organisation wants to wait for it`, async () => {
    breaks()
    choice = { isOn: true, service: false, waits: true }
    expect(await open()).toContain('was not opened: nobody could compare')
    expect(await service.codeCheck(repo, { branch: 'work', head: commit() })).toMatchObject({ isOpen: true, refusal: expect.stringContaining('nobody could compare') })
  })

  it('there is no set and no service: the platform says so, and what the organisation chose holds', async () => {
    say = () => ({ state: 'not_checked', outcome: 'noted' })
    expect(await open()).toBeUndefined()
    say = () => ({ state: 'not_checked', outcome: 'held' })
    expect(await open()).toContain('nobody could compare')
  })

  it('a commit that a person made elsewhere is not here: it holds nothing up', async () => {
    choice = { isOn: true, service: false, waits: true }
    expect(await service.codeCheck(repo, { branch: 'work', head: 'a'.repeat(40), pr: { number: 7, url: 'https://git.example.test/acme/shop/pull/7' } })).toEqual({ section: '', isOpen: true })
    // to open one it has to be known what stands in it
    expect(await service.codeCheck(repo, { branch: 'work', head: '' })).toMatchObject({ refusal: expect.stringContaining('nobody could compare') })
  })
})

describe('a push', () => {
  beforeEach(copy)
  const push = () => open('git push', { what: 'pushes' })

  it('a push asks what the organisation wants now, for the pull request that will follow, and waits for no answer', async () => {
    expect(await push()).toBeUndefined()
    expect(choices).toBe(1)
    expect(asked).toEqual([])
    isOn = false
    await push()
    expect(choices).toBe(1)
  })

  it('without an open pull request it goes through', async () => {
    say = () => ({ outcome: 'rewrite', hits: [hit('rewrite')] })
    expect(await push()).toBeUndefined()
    pr = openPr({ state: 'merged' })
    expect(await push()).toBeUndefined()
    expect(asked).toEqual([])
  })

  it('to an open one is looked at first', async () => {
    pr = openPr({ state: 'draft' })
    say = () => ({ outcome: 'rewrite', hits: [hit('rewrite')] })
    expect(await push()).toContain('The pull request holds new lines')
    expect(asked[0]!.pullRequest).toEqual({ number: 7, url: pr.url })
  })
})

describe('what was found comes into the text of the pull request', () => {
  beforeEach(() => { copy(); say = () => ({ outcome: 'noted', hits: [hit('note')] }) })

  it('of a chat that is no thread, once it is there', async () => {
    expect(await open('gh pr create --fill', { sessionId: 'chat' })).toBeUndefined()
    await Bun.sleep(50)
    pr = openPr()
    await until(() => sections.length > 0)
    expect(sections[0]).toEqual({ number: 7, section: expect.stringContaining('### New lines that are like public code') })
    expect(asked.at(-1)!.pullRequest).toEqual({ number: 7, url: pr.url })
  })

  it('a thread is followed by its watcher, which writes there', async () => {
    pr = openPr()
    await open()
    await Bun.sleep(100)
    expect(sections).toEqual([])
    const head = commit()
    expect(await service.codeCheck(repo, { branch: 'work', base: 'main', head, pr: { number: 7, url: pr.url } })).toEqual({ section: expect.stringContaining('`line.ts`') })
    expect(asked.at(-1)).toMatchObject({ commit: head, pullRequest: { number: 7 } })
  })

  it('and nothing goes on after the runner stopped', async () => {
    await open('gh pr create --fill', { sessionId: 'chat' })
    service.stop()
    pr = openPr()
    await Bun.sleep(400)
    expect(sections).toEqual([])
  })
})

describe('reading a command', () => {
  it('the folders in which it works', () => {
    mkdirSync(join(repo, 'a b'))
    mkdirSync(join(repo, 'sub'))
    expect(foldersOf({ workingDirectory: repo, command: `cd sub && git -C "a b" push; pushd '${dir}'; cd nowhere` })).toEqual([repo, join(repo, 'sub'), join(repo, 'a b'), dir])
  })
  it('the branch that it comes from', () => {
    expect([
      'gh pr create --head feat/a', 'gh pr create -H acme:feat/a -t x', 'gh pr create --head="feat/a"', 'glab mr create --source-branch feat/a', 'glab mr create -s feat/a', 'az repos pr create --source-branch refs/heads/feat/a',
      'gh api repos/acme/shop/pulls -f title=x -f head=feat/a -f base=main', `curl -X POST https://git.example.test/pulls -d '{"title":"x","head":"acme:feat/a","base":"main"}'`,
    ].map(headOf)).toEqual(Array(8).fill('feat/a'))
    expect(['gh pr create --fill', 'glab mr create --fill -t "a head"', 'gh pr create -t "ahead of time"'].map(headOf)).toEqual([undefined, undefined, undefined])
  })
  it('the branch that it goes into', () => {
    expect(['gh pr create --base next', 'gh pr create -B release/2.1 -t x', 'glab mr create --target-branch=dev', 'gh pr create --base "main"', 'gh pr create', 'glab mr create -b dev'].map((command) => baseOf(command))).toEqual(['next', 'release/2.1', 'dev', 'main', undefined, 'dev'])
    // the text of `gh`, and a branch that would be compared with itself: nothing in it would be new
    expect([baseOf('gh pr create -b "feature/line is done"'), baseOf('gh pr create --base feature/line', 'feature/line'), baseOf('gh pr create --base origin/feature/line', 'feature/line'), baseOf('az repos pr create --target-branch main -t x', 'feature/line')]).toEqual([undefined, undefined, undefined, 'main'])
  })
})

it('1,000 new lines are looked at in a few seconds', async () => {
  for (let i = 0; i < 20; i++) writeFileSync(join(repo, `line${i}.ts`), `${QUEUE}${PARSER}`.replaceAll('WaitingLine', `Line${i}`))
  const began = performance.now()
  await open()
  expect(asked[0]!.files.reduce((sum, f) => sum + f.lines, 0)).toBeGreaterThan(900)
  expect(performance.now() - began).toBeLessThan(10_000)
})
