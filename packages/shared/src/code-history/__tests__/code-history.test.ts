/**
 * Where `code_history` is offered: only with a host that answers it, and only while its switch is on.
 *
 * Storage resolves CONFIG_DIR at import, so the tool list is made in a subprocess with its own config folder.
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { shouldAllowToolInMode } from '../../agent/mode-manager.ts'
import { classifyModeTool } from '../../modes/tool-groups.ts'

const href = (file: string) => JSON.stringify(pathToFileURL(resolve(import.meta.dir, '..', '..', file)).href)

describe('code_history', () => {
  it('is offered where the host answers it, and follows its switch', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-code-history-gate-'))
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null, browserToolEnabled: true }))
    const run = Bun.spawnSync([process.execPath, '--eval', `
      import { setCodeHistoryHost } from ${href('code-history/index.ts')}
      import { getSessionToolProxyDefs } from ${href('agent/backend/pi/session-tool-defs.ts')}
      const offered = () => ['coding', 'default'].map(profile => getSessionToolProxyDefs({ profile }).some(def => def.name.endsWith('code_history')))
      const none = offered()
      let on = true
      setCodeHistoryHost(() => on)
      const first = offered()
      on = false
      console.log(JSON.stringify([none, first, offered()]))
    `], { env: { ...process.env, NEXGILE_CONFIG_DIR: dir, HOME: dir, USERPROFILE: dir }, stdout: 'pipe', stderr: 'pipe' })
    rmSync(dir, { recursive: true, force: true })
    expect(run.stderr.toString()).toBe('')
    expect(JSON.parse(run.stdout.toString().trim().split('\n').at(-1)!)).toEqual([[false, false], [true, true], [false, false]])
  })

  it('only reads: the modes that read have it, and a Specs chat, which works in safe mode', () => {
    for (const name of ['code_history', 'mcp__session__code_history']) expect(classifyModeTool(name)).toBe('read')
    expect(shouldAllowToolInMode('mcp__session__code_history', { file: 'a.ts', from: 1 }, 'safe')).toMatchObject({ allowed: true })
  })
})
