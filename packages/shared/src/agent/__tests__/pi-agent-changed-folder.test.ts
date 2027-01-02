/**
 * A chat whose folder was changed (Work in Folder, a chat moved to a thread's worktree or back): the process holds the
 * tools and the sandbox of the folder it was started in, so bash went on in the former folder, where the sandbox did not
 * even show the new one. The next turn starts a process in the new folder.
 *
 * And one that ended because nobody came back to the chat: the next turn starts another, and the chat notices nothing.
 */
import { afterAll, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PiAgent } from '../pi-agent.ts'
import type { BackendConfig } from '../backend/types.ts'
import type { PermissionManager } from '../core/permission-manager.ts'

const dir = mkdtempSync(join(tmpdir(), 'pi-changed-folder-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Writes the folder of each start, and ends every turn at once. */
const SERVER = `
  const { appendFileSync } = require('node:fs')
  const say = message => process.stdout.write(JSON.stringify(message) + '\\n')
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const message = JSON.parse(line)
    if (message.type === 'init') { appendFileSync(process.env.STARTS, message.cwd + '\\n'); say({ type: 'ready' }) }
    if (message.type === 'set_auto_compaction') say({ type: 'set_auto_compaction_result', id: message.id, success: true, enabled: true })
    if (message.type === 'prompt') { say({ type: 'event', event: { type: 'agent_start' } }); say({ type: 'event', event: { type: 'agent_end', messages: [] } }) }
    if (message.type === 'shutdown') process.exit(0)
  })
`

it('the turn after a change of the folder runs in a process of the new folder', async () => {
  const first = join(dir, 'folder')
  const second = join(dir, 'worktree')
  mkdirSync(first)
  mkdirSync(second)
  const server = join(dir, 'server.cjs')
  const starts = join(dir, 'starts')
  writeFileSync(server, SERVER.replace('process.env.STARTS', JSON.stringify(starts)))
  const agent = new PiAgent({
    provider: 'pi',
    providerType: 'pi_compat',
    authType: 'none',
    workspace: { id: 'ws-test', name: 'Test', rootPath: dir },
    session: { id: 'chat', workspaceRootPath: dir, createdAt: 0, lastUsedAt: 0, workingDirectory: first, sdkCwd: first },
    isHeadless: true,
    runtime: { paths: { piServer: server, node: process.execPath }, baseUrl: 'http://127.0.0.1:9/v1', customEndpoint: { api: 'openai-completions' } },
  } as unknown as BackendConfig)
  const turn = async () => {
    const types: string[] = []
    for await (const event of agent.chat('Hello')) types.push(event.type === 'error' ? event.message : event.type)
    return types
  }
  const started = () => (existsSync(starts) ? readFileSync(starts, 'utf8').trim().split('\n') : [])
  try {
    const undisturbed = await turn()
    await turn()
    expect(started()).toEqual([first])

    agent.updateWorkingDirectory(second)
    // The end of the former process is no error of the turn
    expect(await turn()).toEqual(undisturbed)
    expect(started()).toEqual([first, second])

    const { permissionManager } = agent as unknown as { permissionManager: PermissionManager }
    permissionManager.remember({ kind: 'command', key: 'make test' })
    expect(agent.hasIdleProcess()).toBe(true)
    await agent.endIdleProcess()
    expect(agent.hasIdleProcess()).toBe(false)
    await agent.endIdleProcess()
    expect(await turn()).toEqual(undisturbed)
    expect(started()).toEqual([first, second, second])
    expect(permissionManager.covers({ kind: 'command', key: 'make test' })).toBe(true)
    expect(agent.getPromptBuilder().getWorkingDirectoryContext()).not.toContain('The bash shell runs from a different directory')
  } finally {
    agent.destroy()
  }
}, 30_000)
