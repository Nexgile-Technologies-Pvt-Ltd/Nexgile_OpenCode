import { expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const href = (file: string) => JSON.stringify(pathToFileURL(resolve(import.meta.dir, '..', '..', file)).href)

// A process of its own: the tool lists read the settings of this computer, and a host is set for all of it.
it('PRQ-10: stack_threads is offered with both kinds of backends while the host says that stacks are on, and follows its switch', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-stacks-offered-'))
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null, browserToolEnabled: true }))
  const run = Bun.spawnSync([process.execPath, '--eval', `
    import { invalidateToolLists } from ${href('code-graph/index.ts')}
    import { setStacksHost } from ${href('threads/stacks-offered.ts')}
    import { getSessionToolProxyDefs } from ${href('agent/backend/pi/session-tool-defs.ts')}
    import { getSessionScopedTools } from ${href('agent/session-scoped-tools.ts')}
    const options = { profile: 'coding', hasProject: true }
    const lists = () => [getSessionToolProxyDefs(options).map(def => def.name), Object.keys(getSessionScopedTools('s1', ${JSON.stringify(dir)}, 'w1', options).instance._registeredTools)]
    const offered = () => lists().map(names => [names.some(name => name.endsWith('plan_threads')), names.some(name => name.endsWith('stack_threads'))])
    const none = offered()
    // the kept lists go a moment later
    const settled = () => new Promise(resolve => setTimeout(resolve, 20))
    let on = true
    setStacksHost(() => on)
    await settled()
    const first = offered()
    on = false
    invalidateToolLists()
    await settled()
    console.log(JSON.stringify([none, first, offered()]))
  `], { env: { ...process.env, NEXGILE_CONFIG_DIR: dir, HOME: dir, USERPROFILE: dir }, stdout: 'pipe', stderr: 'pipe' })
  rmSync(dir, { recursive: true, force: true })
  expect(run.stderr.toString()).toBe('')
  const without = [[true, false], [true, false]]
  expect(JSON.parse(run.stdout.toString().trim().split('\n').at(-1)!)).toEqual([without, [[true, true], [true, true]], without])
}, 30_000)
