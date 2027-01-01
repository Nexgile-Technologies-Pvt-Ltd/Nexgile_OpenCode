/** PRQ-10: stacks of pull requests follow the platform's switch, and a list of tools that was made before it changed is made anew. */
import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// A process of its own: what is on, and who is asked about it, holds for all of it
test('off until the platform says so; the coordinator has its tool from then on, and not after it was switched off', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-stacked-prs-'))
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null, browserToolEnabled: true }))
  const own = (file: string) => JSON.stringify(pathToFileURL(join(import.meta.dir, '..', file)).href)
  const shared = (file: string) => JSON.stringify(pathToFileURL(join(import.meta.dir, '..', '..', '..', '..', 'packages', 'shared', 'src', file)).href)
  const run = Bun.spawnSync([process.execPath, '--eval', `
    import { setEnabledFeatures } from ${own('disabled-features.ts')}
    import { stackedPullRequests } from ${own('stacked-prs.ts')}
    import { setStacksHost } from ${shared('threads/stacks-offered.ts')}
    import { getSessionScopedTools } from ${shared('agent/session-scoped-tools.ts')}
    const stacks = stackedPullRequests()
    setStacksHost(stacks.isOn)
    const seen = []
    for (const keys of [[], ['cloud.environments'], ['cloud.environments', 'cloud.stacked_prs'], undefined]) {
      setEnabledFeatures(keys)
      await new Promise(resolve => setTimeout(resolve, 20))
      const names = Object.keys(getSessionScopedTools('s1', ${JSON.stringify(dir)}, 'w1', { profile: 'coding', hasProject: true }).instance._registeredTools)
      seen.push([stacks.isOn(), names.includes('plan_threads'), names.includes('stack_threads')])
    }
    console.log('SEEN ' + JSON.stringify(seen))
  `], { env: { ...process.env, NEXGILE_CONFIG_DIR: dir, HOME: dir, USERPROFILE: dir }, stdout: 'pipe', stderr: 'pipe' })
  rmSync(dir, { recursive: true, force: true })
  const line = run.stdout.toString().split('\n').find((text) => text.startsWith('SEEN '))
  expect([run.stderr.toString(), line && JSON.parse(line.slice(5))]).toEqual(['', [[false, true, false], [false, true, false], [true, true, true], [false, true, false]]])
}, 30_000)
