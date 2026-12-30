/**
 * The runner's part of `code_history` (code-history.ts): which checkout a chat means, which repository platform-api means
 * and how long one that is opened on demand is held, and the switch. The search itself is tested in packages/server-core,
 * and the whole on a running runner in test/code-graph.integration.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getCodeHistoryAccess } from '@nexgile/server-core/services/code-history'
import type { CodeIndexRoot } from '@nexgile/server-core/services/code-index'
import { isCodeHistoryOffered } from '@nexgile/shared/code-history'
import type { CodeHistoryRequest } from '@nexgile/shared/protocol'
import { CODE_HISTORY_FEATURE, runnerCodeHistorySource, startRunnerCodeHistory, type CodeHistoryReading } from '../code-history.ts'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
import { UnknownReadingRepository } from '../github/reading.ts'
import { setLogWriters } from '../log.ts'

describe('the runner\'s code_history', () => {
  let workspace: string
  let roots: CodeIndexRoot[]
  let stop: () => void
  let endLog: () => void

  const connect = (repository: string) => {
    const mountPath = join(workspace, repository)
    mkdirSync(join(mountPath, '.git'), { recursive: true })
    mkdirSync(join(mountPath, 'src'))
    roots.push({ repository, path: join(workspace, '.index', repository), defaultBranch: 'main', mountPath })
    return mountPath
  }
  const locate = (folder: string, repository?: string) => getCodeHistoryAccess()!.locate(folder, repository)

  beforeEach(() => {
    workspace = realpathSync.native(mkdtempSync(join(tmpdir(), 'runner-code-history-')))
    roots = []
    endLog = setLogWriters({ debug: () => {}, info: () => {}, warn: () => {}, error: () => {} })
    stop = startRunnerCodeHistory({ roots: () => roots, gitTransportArgs: () => ['-c', 'protocol.allow=never'] })
  })
  afterEach(() => {
    stop()
    endLog()
    resetDisabledFeatures()
    rmSync(workspace, { recursive: true, force: true })
  })

  it('takes the checkout a chat works in: the repository\'s, a thread\'s worktree, or one that is not connected', () => {
    const shop = connect('acme-dev/shop')
    expect(locate(join(shop, 'src'))).toEqual({ root: shop, repository: 'acme-dev/shop' })
    const thread = join(workspace, '.worktrees', 'thread-1')
    mkdirSync(thread, { recursive: true })
    writeFileSync(join(thread, '.git'), `gitdir: ${join(shop, '.git', 'worktrees', 'thread-1')}\n`)
    expect(locate(thread)).toEqual({ root: thread, repository: 'acme-dev/shop' })
    const own = join(workspace, 'mine')
    mkdirSync(join(own, '.git'), { recursive: true })
    expect(locate(own)).toEqual({ root: own, repository: undefined })
  })

  it('takes the repository that a chat above several names, as Specs questions do', () => {
    expect(locate(workspace)).toBeNull()
    const shop = connect('acme-dev/shop')
    expect(locate(workspace)).toEqual({ root: shop, repository: 'acme-dev/shop' })
    const billing = connect('acme-dev/billing')
    const choose = { choose: ['acme-dev/billing', 'acme-dev/shop'] }
    expect([locate(workspace), locate(workspace, 'acme-dev/none')]).toEqual([choose, choose])
    expect([locate(workspace, 'Acme-Dev/Billing'), locate(workspace, 'billing')]).toEqual([{ root: billing, repository: 'acme-dev/billing' }, { root: billing, repository: 'acme-dev/billing' }])
  })

  it('gives Git the runner\'s own settings, and no comments without a code graph', async () => {
    expect(getCodeHistoryAccess()!.fetchSettings!()).toEqual(['-c', 'protocol.allow=never'])
    expect(await getCodeHistoryAccess()!.comments!(workspace, undefined, 'a.ts')).toBeNull()
  })

  it('is offered until the platform switches it off, and again when it switches it on', () => {
    expect(isCodeHistoryOffered()).toBe(true)
    setDisabledFeatures([CODE_HISTORY_FEATURE])
    expect(isCodeHistoryOffered()).toBe(false)
    setDisabledFeatures([])
    expect(isCodeHistoryOffered()).toBe(true)
    stop()
    expect([isCodeHistoryOffered(), getCodeHistoryAccess()]).toEqual([false, null])
  })
})

describe('codeHistory:lines, for platform-api', () => {
  let workspace: string
  let roots: CodeIndexRoot[]
  let endLog: () => void
  /** What happened to the repositories that are opened on demand. */
  let held: string[]
  /** Their folders, and what opening one does. */
  let onDemand: Set<string>
  let open: () => void

  const git = (cwd: string, ...args: string[]) => {
    const run = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Paula Person', GIT_AUTHOR_EMAIL: 'paula@acme.test', GIT_COMMITTER_NAME: 'Paula Person', GIT_COMMITTER_EMAIL: 'paula@acme.test' } })
    if (run.status !== 0) throw new Error(run.stderr)
    return run.stdout.trim()
  }
  /** A repository with one commit; gives that commit. */
  const connect = (repository: string) => {
    const mountPath = join(workspace, repository)
    mkdirSync(mountPath, { recursive: true })
    git(mountPath, 'init', '-q', '-b', 'main')
    writeFileSync(join(mountPath, 'terms.ts'), 'export const limit = 37\n')
    git(mountPath, 'add', '-A')
    git(mountPath, 'commit', '-q', '-m', `Limit of ${repository}`)
    roots.push({ repository, path: join(workspace, '.index', repository), defaultBranch: 'main', mountPath })
    return { mountPath, commit: git(mountPath, 'rev-parse', 'HEAD') }
  }
  const reading: CodeHistoryReading = {
    idAt: mountPath => (onDemand.has(mountPath) ? 'r1' : null),
    openAndWait: async (id, session) => {
      held.push(`open ${id} ${session}`)
      open()
      return {} as never
    },
    release: session => void held.push(`release ${session}`),
  }
  const JOB = 'job:0190a000-0000-7000-8000-0000000000c1'
  const ask = (repository: string, commit: string) => {
    const request: CodeHistoryRequest = { repository, repositoryId: 'r1', session: JOB, commit, file: 'terms.ts', from: 1, to: 1 }
    return runnerCodeHistorySource({ roots: () => roots, reading }).lines(request, workspace)
  }

  beforeEach(() => {
    workspace = realpathSync.native(mkdtempSync(join(tmpdir(), 'runner-code-history-')))
    roots = []
    held = []
    onDemand = new Set()
    open = () => {}
    endLog = setLogWriters({ debug: () => {}, info: () => {}, warn: () => {}, error: () => {} })
  })
  afterEach(() => {
    endLog()
    resetDisabledFeatures()
    rmSync(workspace, { recursive: true, force: true })
  })

  it('reads a repository that is always there, whatever the case of its name, and holds nothing', async () => {
    const { commit } = connect('acme-dev/shop')
    expect(await ask('Acme-Dev/Shop', commit)).toMatchObject({ state: 'answered', changes: [{ commit, message: 'Limit of acme-dev/shop' }] })
    expect(held).toEqual([])
  })

  it('opens one that is opened on demand for the job, and gives it back, also when it is open already', async () => {
    let commit = 'a'.repeat(40)
    open = () => {
      if (roots.length > 0) return
      const made = connect('acme-dev/billing')
      onDemand.add(made.mountPath)
      commit = made.commit
    }
    // the clone does not have the commit that was asked for, but it was opened
    expect(await ask('acme-dev/billing', commit)).toEqual({ state: 'none', code: 'commit_not_found' })
    expect(await ask('acme-dev/billing', commit)).toMatchObject({ state: 'answered' })
    expect(held).toEqual([`open r1 ${JOB}`, `release ${JOB}`, `open r1 ${JOB}`, `release ${JOB}`])
  })

  it('answers null for a repository this workspace does not have; one connected on the way is read', async () => {
    open = () => { throw new UnknownReadingRepository() }
    expect(await ask('acme-dev/none', 'a'.repeat(40))).toBeNull()
    let commit = ''
    open = () => {
      commit = connect('acme-dev/new').commit
      throw new UnknownReadingRepository()
    }
    expect(await ask('acme-dev/new', 'a'.repeat(40))).toEqual({ state: 'none', code: 'commit_not_found' })
    expect(await ask('acme-dev/new', commit)).toMatchObject({ state: 'answered' })
    expect(held.filter(what => what.startsWith('release'))).toHaveLength(2)
  })

  it('gives it back when it could not be opened, and says what went wrong', async () => {
    open = () => { throw new Error('the clone failed') }
    await expect(ask('acme-dev/billing', 'a'.repeat(40))).rejects.toThrow('the clone failed')
    expect(held.at(-1)).toBe(`release ${JOB}`)
    // opened, and not there: taken away again meanwhile
    open = () => {}
    expect(await ask('acme-dev/billing', 'a'.repeat(40))).toEqual({ state: 'none', code: 'not_opened' })
  })

  it('answers that it is off while the platform switched it off', async () => {
    const { commit } = connect('acme-dev/shop')
    setDisabledFeatures([CODE_HISTORY_FEATURE])
    expect(await ask('acme-dev/shop', commit)).toEqual({ state: 'none', code: 'off' })
    expect(held).toEqual([])
  })

  it('PAS-1: tells what was merged into the default branch, with the runner\'s own Git settings; off and unknown as above', async () => {
    const merged = (repository: string) => {
      const reading = { idAt: () => undefined, openAndWait: async () => open(), release: () => {} } as unknown as CodeHistoryReading
      return runnerCodeHistorySource({ roots: () => roots, gitTransportArgs: () => ['-c', 'protocol.allow=never'], reading })
        .merged({ repository, repositoryId: 'r1', session: JOB, cursor: null, until: null, since: null, most: 10 }, workspace)
    }
    const { commit } = connect('acme-dev/shop')
    expect(await merged('Acme-Dev/Shop')).toMatchObject({ state: 'answered', head: commit, next: null, works: [{ commit, message: 'Limit of acme-dev/shop' }] })
    open = () => { throw new UnknownReadingRepository() }
    expect(await merged('acme-dev/none')).toBeNull()
    setDisabledFeatures([CODE_HISTORY_FEATURE])
    expect(await merged('acme-dev/shop')).toEqual({ state: 'none', code: 'off' })
  })
})
