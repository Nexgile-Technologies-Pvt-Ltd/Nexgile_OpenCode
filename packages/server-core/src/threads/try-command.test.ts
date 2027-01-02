/** CWK-4: a command of what is tried out without pages runs in a sandbox that cannot change the code, and its end is always said. */
import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setCommandLauncher, type LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { runTryCommand, triedCommandText, tryCommandsHere } from './try-command'

afterEach(() => setCommandLauncher(null))

const asked: LaunchRequest[] = []
const plain = () => {
  asked.length = 0
  setCommandLauncher(Object.assign(async (request: LaunchRequest) => {
    asked.push(request)
    return { file: '/bin/sh', args: ['-c', request.command], env: { PATH: process.env.PATH ?? '' } }
  }))
}
const cwd = tmpdir()
const run = (command: string, over: { timeoutMs?: number; signal?: AbortSignal } = {}) => runTryCommand({ sessionId: 'try-1', command, cwd, readable: [cwd], ...over })

describe.skipIf(process.platform === 'win32')('try_command', () => {
  it('runs nothing where no sandbox is', async () => {
    expect(tryCommandsHere()).toBe(false)
    await expect(run('true')).rejects.toThrow('cannot be tried here')
  })

  it('runs nothing on a company\'s own Windows either, where a launcher is there and no sandbox behind it', async () => {
    plain()
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    process.env.NEXGILE_OWN_SYSTEM = 'windows'
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
    try {
      expect(tryCommandsHere()).toBe(false)
      await expect(run('true')).rejects.toThrow('cannot be tried here')
    } finally {
      Object.defineProperty(process, 'platform', platform)
      delete process.env.NEXGILE_OWN_SYSTEM
    }
    expect(asked).toEqual([])
  })

  it('asks for a sandbox without a network that cannot write to the code', async () => {
    plain()
    expect(tryCommandsHere()).toBe(true)
    expect(await run('echo out; echo err >&2; exit 3')).toMatchObject({ exitCode: 3, timedOut: false })
    expect(asked[0]).toMatchObject({ command: 'echo out; echo err >&2; exit 3', shell: true, purpose: 'script', cwdReadOnly: true, network: 'blocked', readable: [cwd], sessionId: 'try-1' })
  })

  it('keeps a letter whose bytes come in two pieces', async () => {
    plain()
    const ran = await run(String.raw`printf 'Gr\303'; sleep 0.2; printf '\274\303\237e '; printf '\360\237' >&2; sleep 0.2; printf '\221\215' >&2`)
    expect(ran.output).toBe('Grüße 👍')
  })

  it('ends one that never ends, with everything that it started', async () => {
    plain()
    const began = Date.now()
    const ran = await run('echo started; sleep 30 & sleep 30', { timeoutMs: 300 })
    expect(Date.now() - began).toBeLessThan(5_000)
    expect(ran).toMatchObject({ timedOut: true, exitCode: null })
    expect(triedCommandText(ran, 300_000)).toBe('It was stopped after 300 seconds.\n\nThe end of what it wrote:\nstarted')
  })

  it('ends with a Stop', async () => {
    plain()
    const stop = new AbortController()
    const waiting = run('sleep 30', { signal: stop.signal })
    setTimeout(() => stop.abort(), 200)
    expect((await waiting).timedOut).toBe(false)
  })

  it('a Stop while the sandbox is made lets no command begin', async () => {
    const stop = new AbortController()
    const mark = join(mkdtempSync(join(tmpdir(), 'try-command-')), 'ran')
    setCommandLauncher(Object.assign(async (request: LaunchRequest) => {
      stop.abort(new Error('Stopped'))
      return { file: '/bin/sh', args: ['-c', request.command], env: { PATH: process.env.PATH ?? '' } }
    }))
    await expect(run(`touch ${mark}`, { signal: stop.signal })).rejects.toThrow('Stopped')
    expect(existsSync(mark)).toBe(false)
  })

  it('keeps the end of a long output', async () => {
    plain()
    const ran = await run('i=0; while [ $i -lt 40000 ]; do echo "line $i"; i=$((i+1)); done; echo THE END')
    expect(ran.output.length).toBeLessThan(20_000)
    expect(ran.output).toContain('THE END')
    expect(ran.output).not.toContain('line 1\n')
  })

  it('a sandbox that refuses says why', async () => {
    setCommandLauncher(Object.assign(async () => { throw new Error('The sandbox has no room.') }))
    await expect(run('true')).rejects.toThrow('no room')
    setCommandLauncher(Object.assign(async () => ({ file: '/does/not/exist', args: [], env: {} })))
    await expect(run('true')).rejects.toThrow()
  })

  it('says how it ended', () => {
    expect(triedCommandText({ output: '', exitCode: 0, timedOut: false })).toBe('It ended well (exit code 0).\n\nIt wrote nothing.')
    expect(triedCommandText({ output: ' no \n', exitCode: null, timedOut: false })).toBe('It ended with exit code unknown.\n\nThe end of what it wrote:\nno')
  })
})
