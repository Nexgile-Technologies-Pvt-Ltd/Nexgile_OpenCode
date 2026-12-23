/**
 * The runner's part of `code_history` (code-history.ts): which checkout a chat means, and the switch. The search itself is
 * tested in packages/server-core, and the whole on a running runner in test/code-graph.integration.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getCodeHistoryAccess } from '@nexgile/server-core/services/code-history'
import type { CodeIndexRoot } from '@nexgile/server-core/services/code-index'
import { isCodeHistoryOffered } from '@nexgile/shared/code-history'
import { CODE_HISTORY_FEATURE, startRunnerCodeHistory } from '../code-history.ts'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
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
