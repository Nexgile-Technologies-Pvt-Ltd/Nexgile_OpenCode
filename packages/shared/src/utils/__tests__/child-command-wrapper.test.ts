/**
 * RUN-09 step 5: the child command wrapper the cloud runner puts in front of what the engine starts.
 * Unset (the desktop), every spawn is as before; set, the hook runner and MCP servers over stdio go through
 * it with their own environment. The Pi subprocess is checked end to end in the runner (RUN-09 test plan A11).
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { childCommandWrapper, childStartFailure, setChildCommandWrapper, wrapChildCommand } from '../child-command-wrapper.ts'
import { runHookCommand } from '../../hooks/engine.ts'
import { CraftMcpClient } from '../../mcp/client.ts'
import { validateStdioMcpConnection } from '../../mcp/validation.ts'

const MCP_FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '../../mcp/__tests__/fixtures')
const MCP_FIXTURE = join(MCP_FIXTURES, 'mcp-server-elicit.mjs')

const dirs: string[] = []
afterEach(() => {
  setChildCommandWrapper([])
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A wrapper that writes the command it was given to `log`, then becomes it (POSIX sh) */
function recordingWrapper(): { argv: string[]; log: string } {
  const dir = mkdtempSync(join(tmpdir(), 'child-wrapper-'))
  dirs.push(dir)
  const log = join(dir, 'wrapped.log')
  return { argv: ['/bin/sh', '-c', 'printf "%s|" "$@" >> "$0"; echo "WRAPPED=$WRAPPED" >> "$0"; exec "$@"', log], log }
}

const posix = process.platform !== 'win32'

describe('wrapChildCommand', () => {
  it('leaves a command unchanged without a wrapper', () => {
    expect(childCommandWrapper()).toEqual([])
    expect(wrapChildCommand('node', ['server.js', '--port', '1'])).toEqual({ command: 'node', args: ['server.js', '--port', '1'] })
  })

  it('puts the wrapper and its own arguments first', () => {
    setChildCommandWrapper(['/opt/nexgile/bin/limit-run', '--nproc=1792'])
    expect(wrapChildCommand('node', ['server.js'])).toEqual({ command: '/opt/nexgile/bin/limit-run', args: ['--nproc=1792', 'node', 'server.js'] })
    expect(wrapChildCommand('true', [])).toEqual({ command: '/opt/nexgile/bin/limit-run', args: ['--nproc=1792', 'true'] })
  })

  it('returns a new args array each time', () => {
    const args = ['a']
    const plain = wrapChildCommand('x', args)
    plain.args.push('b')
    expect(args).toEqual(['a'])
  })

  it('keeps its own copy of the wrapper', () => {
    const argv = ['/bin/limit-run', '--nproc=5']
    setChildCommandWrapper(argv)
    argv[1] = '--nproc=50000'
    expect(childCommandWrapper()).toEqual(['/bin/limit-run', '--nproc=5'])
    expect(Object.isFrozen(childCommandWrapper())).toBe(true)
  })

  it('refuses an empty part, and is turned off by an empty list', () => {
    expect(() => setChildCommandWrapper(['/bin/limit-run', ''])).toThrow('non-empty')
    expect(() => setChildCommandWrapper([''])).toThrow('non-empty')
    expect(() => setChildCommandWrapper([42 as unknown as string])).toThrow('non-empty')
    setChildCommandWrapper(['/bin/limit-run'])
    setChildCommandWrapper([])
    expect(wrapChildCommand('node', [])).toEqual({ command: 'node', args: [] })
  })

  it("gives the agent's subprocess its own wrapper when one is set, and the commands' otherwise (RUN-16)", () => {
    setChildCommandWrapper(['/opt/nexgile/bin/limit-run', '--nproc=1792'])
    expect(wrapChildCommand('bun', ['pi.js'], 'agent')).toEqual({ command: '/opt/nexgile/bin/limit-run', args: ['--nproc=1792', 'bun', 'pi.js'] })
    setChildCommandWrapper(['/opt/nexgile/bin/limit-run', '--nproc=1792'], ['/opt/nexgile/bin/limit-run', '--nproc=1920'])
    expect(wrapChildCommand('bun', ['pi.js'], 'agent')).toEqual({ command: '/opt/nexgile/bin/limit-run', args: ['--nproc=1920', 'bun', 'pi.js'] })
    expect(wrapChildCommand('node', ['server.js'])).toEqual({ command: '/opt/nexgile/bin/limit-run', args: ['--nproc=1792', 'node', 'server.js'] })
    expect(childCommandWrapper('agent')).toEqual(['/opt/nexgile/bin/limit-run', '--nproc=1920'])
    expect(Object.isFrozen(childCommandWrapper('agent'))).toBe(true)
    // A bad agent wrapper changes neither
    expect(() => setChildCommandWrapper(['/bin/limit-run', '--nproc=5'], ['/bin/limit-run', ''])).toThrow('non-empty')
    expect(childCommandWrapper()).toEqual(['/opt/nexgile/bin/limit-run', '--nproc=1792'])
    expect(childCommandWrapper('agent')).toEqual(['/opt/nexgile/bin/limit-run', '--nproc=1920'])
    // Setting the commands' wrapper alone drops the agent's
    setChildCommandWrapper(['/bin/limit-run', '--nproc=5'])
    expect(childCommandWrapper('agent')).toEqual(['/bin/limit-run', '--nproc=5'])
    setChildCommandWrapper([])
    expect(wrapChildCommand('bun', ['pi.js'], 'agent')).toEqual({ command: 'bun', args: ['pi.js'] })
  })
})

describe('spawn sites', () => {
  it.skipIf(!posix)('runs a hook command through the wrapper, with the hook environment and its arguments unchanged', async () => {
    const wrapper = recordingWrapper()
    setChildCommandWrapper(wrapper.argv)
    const result = await runHookCommand({
      command: process.execPath,
      args: ['-e', 'process.stdout.write(process.argv.slice(1).join(",") + " " + process.env.WRAPPED)', 'a b', '$(echo hi)'],
      cwd: tmpdir(),
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', WRAPPED: 'hook-env' },
      timeoutMs: 10_000,
    })
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toBe('a b,$(echo hi) hook-env')
    const logged = readFileSync(wrapper.log, 'utf8')
    expect(logged).toContain(`${process.execPath}|-e|`)
    expect(logged).toContain('WRAPPED=hook-env')
  })

  it.skipIf(!posix)('times out a wrapped hook as before (the wrapper keeps the process id)', async () => {
    setChildCommandWrapper(recordingWrapper().argv)
    const result = await runHookCommand({ command: process.execPath, args: ['-e', 'setTimeout(()=>{},60000)'], cwd: tmpdir(), env: { ...process.env } as Record<string, string>, timeoutMs: 300 })
    expect(result.timedOut).toBe(true)
  })

  it.skipIf(!posix)('starts an MCP server over stdio through the wrapper', async () => {
    const wrapper = recordingWrapper()
    setChildCommandWrapper(wrapper.argv)
    const client = new CraftMcpClient({ transport: 'stdio', command: process.execPath, args: [MCP_FIXTURE], env: { PATH: process.env.PATH ?? '', WRAPPED: 'mcp-env' } })
    try {
      const raw = await client.callTool('capabilities', {})
      expect(JSON.parse((raw as { content: Array<{ text: string }> }).content[0]!.text)).toEqual({})
    } finally {
      await client.close()
    }
    const logged = readFileSync(wrapper.log, 'utf8')
    expect(logged).toContain(`${process.execPath}|${MCP_FIXTURE}|`)
    expect(logged).toContain('WRAPPED=mcp-env')
  }, 20_000)

  it.skipIf(!posix)('tests an MCP server (Test connection) through the wrapper', async () => {
    const wrapper = recordingWrapper()
    setChildCommandWrapper(wrapper.argv)
    const server = join(MCP_FIXTURES, 'mcp-server-good.mjs')
    const result = await validateStdioMcpConnection({ command: process.execPath, args: [server], env: { WRAPPED: 'validate-env' }, timeout: 8000 })
    expect(result.success).toBe(true)
    expect(result.tools).toEqual(['echo'])
    const logged = readFileSync(wrapper.log, 'utf8')
    expect(logged).toContain(`${process.execPath}|${server}|`)
    expect(logged).toContain('WRAPPED=validate-env')
  }, 15_000)

  it.skipIf(!posix)('spawns directly again once the wrapper is turned off', async () => {
    const wrapper = recordingWrapper()
    setChildCommandWrapper(wrapper.argv)
    setChildCommandWrapper([])
    const result = await runHookCommand({ command: process.execPath, args: ['-e', 'process.stdout.write("ok")'], cwd: tmpdir(), env: { ...process.env } as Record<string, string>, timeoutMs: 10_000 })
    expect(result.stdout).toBe('ok')
    expect(() => readFileSync(wrapper.log, 'utf8')).toThrow()
  })
})

describe('childStartFailure', () => {
  it('names the folder that is gone instead of the program, and keeps any other reason', () => {
    const dir = mkdtempSync(join(tmpdir(), 'child-start-'))
    const error = new Error("ENOENT: no such file or directory, posix_spawn '/opt/nexgile/bin/limit-run'")
    expect(childStartFailure(error, dir)).toBe(error.message)
    expect(childStartFailure(error, undefined)).toBe(error.message)
    rmSync(dir, { recursive: true })
    expect(childStartFailure(error, dir)).toBe(`the folder ${dir} does not exist`)
  })
})
