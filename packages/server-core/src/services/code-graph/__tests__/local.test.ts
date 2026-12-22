/**
 * Code graphs on a person's own machine (local.ts) and their switch in Settings (handlers/rpc/settings.ts): the store
 * in the config folder, one graph for a repository and its worktrees, and off deleting what was built.
 *
 * Storage resolves CONFIG_DIR at import, so the case runs in a subprocess with its own config folder. The stand-in
 * helper takes the engine's place.
 */
import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { WORK_FOLDER } from '@nexgile/code-graph'
import { CODE_GRAPH_WORK_FOLDER } from '@nexgile/shared/code-graph/work-folder'
import { resolveCodeGraphRuntime } from '../runtime.ts'

const SRC = resolve(import.meta.dir, '../../..')
const href = (file: string) => JSON.stringify(pathToFileURL(join(SRC, file)).href)

it('everything that walks a project skips the folder a build works in', () => {
  expect(CODE_GRAPH_WORK_FOLDER).toBe(WORK_FOLDER)
})

describe.skipIf(!resolveCodeGraphRuntime().ok)('code graphs on a person\'s machine', () => {
  it('answers from one graph per repository, and deletes the graphs when the setting is turned off', () => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-local-')))
    const config = join(dir, 'config')
    const project = join(dir, 'project')
    const worktree = join(dir, 'worktree')
    mkdirSync(config)
    mkdirSync(join(project, '.git', 'worktrees', 'one'), { recursive: true })
    mkdirSync(worktree)
    writeFileSync(join(worktree, '.git'), `gitdir: ${join(project, '.git', 'worktrees', 'one')}\n`)
    writeFileSync(join(config, 'config.json'), JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null }))
    const script = `
      import { existsSync, readdirSync } from 'node:fs'
      import { RPC_CHANNELS } from '@nexgile/shared/protocol'
      import { registerSettingsHandlers } from ${href('handlers/rpc/settings.ts')}
      import { answerCodeGraph, getCodeGraphAccess, resolveCodeGraphRuntime, startLocalCodeGraphs } from ${href('services/code-graph/index.ts')}
      import { isCodeGraphOffered } from '@nexgile/shared/code-graph'
      const handlers = new Map()
      registerSettingsHandlers({ handle: (channel, fn) => handlers.set(channel, fn), push: () => {} }, { platform: { logger: console }, sessionManager: {} })
      const call = (channel, ...args) => handlers.get(channel)({}, ...args)
      const store = ${JSON.stringify(join(config, 'code-graph'))}
      const out = { before: await call(RPC_CHANNELS.tools.GET_CODE_GRAPH_SETTINGS) }
      const runtime = { ...resolveCodeGraphRuntime().runtime, host: ${JSON.stringify(join(import.meta.dir, 'fake-helper.cjs'))} }
      const logs = []
      const local = startLocalCodeGraphs({ log: event => logs.push(event), overrides: { runtime, minFreeBytes: 0, limits: () => ({ maxRssMb: 1000, heapMb: 700, maxFiles: 1500, timeoutMs: 60000, env: {} }) } })
      const explore = folder => answerCodeGraph(getCodeGraphAccess(), { folder, tool: 'nxgraph_explore', args: { query: 'x' }, workspaceRootPath: ${JSON.stringify(dir)} })
      out.started = await call(RPC_CHANNELS.tools.GET_CODE_GRAPH_SETTINGS)
      out.answers = [await explore(${JSON.stringify(project)}), await explore(${JSON.stringify(worktree)})].map(text => text.includes('nxgraph_explore'))
      out.stores = readdirSync(store).length
      await call(RPC_CHANNELS.tools.SET_CODE_GRAPH_ENABLED, false)
      // Windows deletes a graph once the process that read it has ended
      for (let i = 0; i < 400 && readdirSync(store).length > 0; i++) await Bun.sleep(25)
      out.off = { ...await call(RPC_CHANNELS.tools.GET_CODE_GRAPH_SETTINGS), offered: isCodeGraphOffered(), stores: readdirSync(store).length }
      out.refused = await call(RPC_CHANNELS.tools.SET_CODE_GRAPH_ENABLED, 'no').then(() => false, () => true)
      await call(RPC_CHANNELS.tools.SET_CODE_GRAPH_ENABLED, true)
      out.on = isCodeGraphOffered()
      await local.dispose()
      out.stopped = [isCodeGraphOffered(), getCodeGraphAccess()]
      out.logs = logs
      console.log(JSON.stringify(out))
      process.exit(0)
    `
    try {
      const child = Bun.spawnSync([process.execPath, '--eval', script], {
        cwd: import.meta.dir,
        env: { ...process.env, NEXGILE_CONFIG_DIR: config, HOME: join(dir, 'home'), USERPROFILE: join(dir, 'home') },
        stdout: 'pipe',
        stderr: 'pipe',
      })
      if (child.exitCode !== 0) throw new Error(child.stderr.toString())
      expect(JSON.parse(child.stdout.toString().trim().split('\n').at(-1)!)).toEqual({
        before: { available: false, enabled: true },
        started: { available: true, enabled: true },
        answers: [true, true],
        stores: 1,
        off: { available: true, enabled: false, offered: false, stores: 0 },
        refused: true,
        on: true,
        stopped: [false, null],
        logs: ['code_graph.ready', 'code_graph.build'],
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)
})
