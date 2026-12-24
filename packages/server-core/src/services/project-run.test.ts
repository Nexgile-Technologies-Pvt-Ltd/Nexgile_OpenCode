/**
 * PRJ-07: Run / Run setup on a project's page, through the dev-server host.
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DevServerHost, DevServerInfo, DevServerStartRequest } from '@nexgile/shared/dev-servers'
import { getProjectRunStatus, projectRunOwner, startProjectRun, stopProjectRun } from './project-run'

function fakeHost(outputFor: (command: string) => string) {
  const servers: DevServerInfo[] = []
  const starts: Array<{ owner: string; request: DevServerStartRequest }> = []
  let n = 0
  const host: DevServerHost = {
    async start(owner, request) {
      starts.push({ owner, request })
      const server: DevServerInfo = {
        id: `${owner}:task:${++n}`, sessionId: owner, name: `Nexgile: ${request.command}`, command: request.command,
        cwd: request.cwd ?? '', running: true, exitCode: null, pid: 100 + n, startedAt: n, sandboxed: false,
      }
      servers.push(server)
      return { server, reused: false, output: null }
    },
    async list(owner) { return servers.filter(s => s.sessionId === owner) },
    async output(owner, id) {
      const server = servers.find(s => s.id === id && s.sessionId === owner)
      if (!server) return null
      const text = outputFor(server.command)
      return { server, text, lineCount: text.split('\n').length, truncated: false }
    },
    async stop(owner, id) {
      const server = servers.find(s => s.id === id && s.sessionId === owner)
      if (!server) return null
      server.running = false
      server.exitCode = 0
      return server
    },
  }
  return { host, servers, starts }
}

describe('project Run (PRJ-07)', () => {
  it('starts the run command in the project folder with its environment and reads the address', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'project-run-'))
    try {
      const { host, starts } = fakeHost(cmd => (cmd === 'bun run dev' ? '$ vite\n  ➜  Local:   http://localhost:5173/\n' : 'installed\n'))
      const config = { id: 'proj_1', workingDirectory: folder, environment: { runCommand: 'bun run dev', setupCommand: 'bun install', basePort: 5173 } }
      const status = await startProjectRun(host, config, 'run', { API_TOKEN: 'x', PORT: '5173' })
      expect(starts[0]).toEqual({ owner: projectRunOwner('proj_1'), request: { command: 'bun run dev', cwd: folder, env: { API_TOKEN: 'x', PORT: '5173' } } })
      expect(status).toMatchObject({ kind: 'run', running: true, address: 'http://localhost:5173/', command: 'bun run dev' })

      await startProjectRun(host, config, 'setup', {})
      const runs = await getProjectRunStatus(host, config)
      expect(runs.map(r => r.kind)).toEqual(['setup', 'run'])
      expect(runs[0]!.address).toBeUndefined()

      expect(await stopProjectRun(host, config, 'setup')).toBe(1)
      expect(await stopProjectRun(host, config)).toBe(1)
      expect((await getProjectRunStatus(host, config)).every(r => !r.running)).toBe(true)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  it('names the base port once something answers there, when the output names no address (#1260)', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'project-run-'))
    try {
      const { host } = fakeHost(() => 'login on 5045')
      const config = { id: 'p', workingDirectory: folder, environment: { runCommand: 'make serve', basePort: 8080 } }
      const asked: number[] = []
      let up = false
      host.answers = async port => { asked.push(port); return up }
      // The program ignores PORT and listens elsewhere: "Running at http://localhost:8080" was a dead link
      const status = await startProjectRun(host, config, 'run', {})
      expect(status.address).toBeUndefined()
      expect(status.silentPort).toBe(8080)
      up = true
      const [later] = await getProjectRunStatus(host, config)
      expect(later!.address).toBe('http://localhost:8080')
      expect(later!.silentPort).toBeUndefined()
      expect(asked).toEqual([8080, 8080])
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  it('says what is missing: a command, a folder', async () => {
    const { host, starts } = fakeHost(() => '')
    await expect(startProjectRun(host, { id: 'p', workingDirectory: '/tmp', environment: {} }, 'run', {})).rejects.toThrow(/run command/)
    await expect(startProjectRun(host, { id: 'p', environment: { setupCommand: 'x' } }, 'setup', {})).rejects.toThrow(/folder/)
    await expect(startProjectRun(host, { id: 'p', workingDirectory: '/no/such/folder', environment: { runCommand: 'x' } }, 'run', {})).rejects.toThrow(/does not exist/)
    expect(starts).toHaveLength(0)
  })
})
