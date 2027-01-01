/**
 * The PTY host for real (RUN-07 step 1): node-pty under Node.js 22 in `pty-host.mjs`, driven from
 * this Bun process through PtyHostClient and server-core's TerminalManager, as the runner will.
 * Checks an interactive bash (echo, job control, size, vim), the bytes of split and invalid UTF-8
 * (C11), a killed host (N3), lines the host cannot use (C10), a missing Node.js or node-pty (C16)
 * and shutdown (C12).
 *
 * Needs Node.js 22 or later (NEXGILE_PTY_NODE, /usr/local/bin/node or `node` on PATH) and node-pty's
 * prebuilt package for this platform; without them the file skips with the reason.
 */
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TerminalManager } from '@nexgile/server-core/terminal'
import { PTY_HOST_LOST_EXIT_CODE, PTY_HOST_SCRIPT, PtyHostClient } from '../terminal/pty-host-client'

function findNode(): { path: string } | { skip: string } {
  const candidates = [process.env.NEXGILE_PTY_NODE, '/usr/local/bin/node', 'node'].filter((p): p is string => !!p)
  for (const path of candidates) {
    const probe = spawnSync(path, ['-e', 'process.stdout.write(JSON.stringify({ v: process.versions.node, bun: process.versions.bun ?? null }))'], { encoding: 'utf8', timeout: 10_000 })
    if (probe.status !== 0) continue
    try {
      const { v, bun } = JSON.parse(probe.stdout) as { v: string; bun: string | null }
      if (!bun && Number(v.split('.')[0]) >= 22) {
        const pty = spawnSync(path, ['-e', 'require("@lydell/node-pty")'], { cwd: import.meta.dir, encoding: 'utf8', timeout: 10_000 })
        if (pty.status !== 0) return { skip: `node-pty does not load under ${path}: ${pty.stderr.split('\n').find(l => l.trim()) ?? ''}` }
        return { path }
      }
    } catch {
      // Not JSON: not Node
    }
  }
  return { skip: 'no Node.js 22 (set NEXGILE_PTY_NODE, or install Node.js 22 as /usr/local/bin/node)' }
}

const node = process.platform === 'linux' ? findNode() : { skip: 'the PTY host runs on Linux' }
const bash = existsSync('/bin/bash')
const skipReason = 'skip' in node ? node.skip : !bash ? 'no /bin/bash' : null
if (skipReason) console.log(`[pty-host.integration] skipped: ${skipReason}`)
const describeHost = skipReason ? describe.skip : describe
const nodePath = 'path' in node ? node.path : 'node'

const clients: PtyHostClient[] = []
const managers: TerminalManager[] = []
afterEach(async () => {
  for (const manager of managers.splice(0)) manager.closeAll()
  for (const client of clients.splice(0)) await client.stop()
})

const ENV = { PATH: '/usr/local/bin:/usr/bin:/bin', TERM: 'xterm-256color', HOME: '/tmp', PS1: '$ ', LANG: 'C.UTF-8' }

function setup(clientOptions: ConstructorParameters<typeof PtyHostClient>[0] = {}) {
  const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
  const client = new PtyHostClient({ nodePath, log: (event, fields) => logs.push({ event, fields }), ...clientOptions })
  clients.push(client)
  const output = new Map<string, string>()
  const exits = new Map<string, { code: number; at: number }>()
  const manager = new TerminalManager({
    spawn: client.spawn,
    resolveCwd: () => '/tmp',
    resolveShell: async () => {
      await client.ready()
      return { file: '/bin/bash', args: ['--norc', '--noprofile', '-i'] }
    },
    env: () => ({ ...ENV }),
  })
  managers.push(manager)
  manager.setEvents({
    onData: (id, data) => output.set(id, (output.get(id) ?? '') + data),
    onExit: (id, code) => exits.set(id, { code, at: Date.now() }),
  })
  const waitFor = async (id: string, pattern: RegExp, ms = 5000) => {
    const start = Date.now()
    while (Date.now() - start < ms) {
      if (pattern.test(output.get(id) ?? '')) return true
      await Bun.sleep(20)
    }
    return false
  }
  const waitExit = async (id: string, ms = 5000) => {
    const start = Date.now()
    while (Date.now() - start < ms && !exits.has(id)) await Bun.sleep(10)
    return exits.get(id) ?? null
  }
  return { client, manager, output, exits, waitFor, waitExit, logs }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describeHost('the PTY host', () => {
  it('A1: runs an interactive bash: echo, job control and the terminal size', async () => {
    const t = setup()
    const info = await t.manager.open('s1', { cols: 100, rows: 40 })
    expect(info.running).toBe(true)
    t.manager.write('s1', 'echo "hi from $((40 + 2))"\r')
    expect(await t.waitFor('s1', /hi from 42/)).toBe(true)
    t.manager.write('s1', 'sleep 100 &\r')
    await Bun.sleep(200)
    t.manager.write('s1', 'jobs; echo jobs-listed\r')
    expect(await t.waitFor('s1', /\[1\]\+?\s+Running\s+sleep 100 &[\s\S]*jobs-listed\r\n/)).toBe(true)
    expect(t.output.get('s1')).not.toContain('no job control')
    t.manager.write('s1', 'stty size\r')
    // After the command's line, bash turns bracketed paste off (\x1b[?2004l) and returns to column 1
    expect(await t.waitFor('s1', /\r40 100\r\n/)).toBe(true)
    t.manager.resize('s1', 132, 50)
    await Bun.sleep(100)
    t.manager.write('s1', 'stty size\r')
    expect(await t.waitFor('s1', /\r50 132\r\n/)).toBe(true)
    const summary = t.manager.list('s1')[0]!
    expect(summary.pid).toBeGreaterThan(0)
    expect(summary.pid).not.toBe(t.client.hostPid)
  }, 20_000)

  it.skipIf(!existsSync('/usr/bin/vim'))('A6: vim opens and quits cleanly', async () => {
    const t = setup()
    await t.manager.open('s1', { cols: 100, rows: 30 })
    t.manager.write('s1', 'vim -u NONE -N /tmp/run07-vim-check.txt\r')
    // vim takes the alternate screen
    expect(await t.waitFor('s1', /\x1b\[\?1049h/)).toBe(true)
    t.manager.write('s1', 'ihello from vim\x1b')
    await Bun.sleep(200)
    t.manager.write('s1', ':q!\r')
    expect(await t.waitFor('s1', /\x1b\[\?1049l/)).toBe(true)
    t.manager.write('s1', 'echo "vim exit $?"\r')
    expect(await t.waitFor('s1', /vim exit 0/)).toBe(true)
  })

  it('C11: split and invalid UTF-8 arrive as the bytes were', async () => {
    const t = setup()
    const task = t.manager.startTask('s1', 'utf8', '/tmp', {
      file: '/bin/sh',
      // € is e2 82 ac, split across two writes; ff is not UTF-8
      args: ['-c', "printf '\\342\\202'; sleep 0.3; printf '\\254 \\377 ok\\n'"],
      env: { ...ENV },
      sandboxed: false,
    })
    await t.client.ready()
    expect(await t.waitExit(task.terminalId)).toMatchObject({ code: 0 })
    expect(t.output.get(task.terminalId)).toContain('€ � ok')
    const screen = await t.manager.getOutput(task.terminalId)
    expect(screen!.text).toContain('€ � ok')
  })

  it('carries a lot of output whole', async () => {
    const t = setup()
    const task = t.manager.startTask('s1', 'seq', '/tmp', { file: '/usr/bin/seq', args: ['1', '50000'], env: { ...ENV }, sandboxed: false })
    expect(await t.waitExit(task.terminalId, 15_000)).toMatchObject({ code: 0 })
    const text = t.output.get(task.terminalId)!
    expect(text.split('\r\n').filter(Boolean)).toHaveLength(50000)
    expect(text.endsWith('49999\r\n50000\r\n')).toBe(true)
  }, 20_000)

  it('N3: a killed host ends every open terminal within 2 s, with the reason; the next open starts a new host', async () => {
    const t = setup()
    await t.manager.open('s1')
    await t.manager.open('s2')
    const hostPid = t.client.hostPid!
    expect(hostPid).toBeGreaterThan(0)
    const killedAt = Date.now()
    process.kill(hostPid, 'SIGKILL')
    const [a, b] = await Promise.all([t.waitExit('s1', 2000), t.waitExit('s2', 2000)])
    expect(a?.code).toBe(PTY_HOST_LOST_EXIT_CODE)
    expect(b?.code).toBe(PTY_HOST_LOST_EXIT_CODE)
    expect(a!.at - killedAt).toBeLessThan(2000)
    expect(b!.at - killedAt).toBeLessThan(2000)
    expect(t.output.get('s1')).toContain('[The terminal stopped: its host was stopped by SIGKILL. Restart it to start a new shell.]')
    expect(t.logs.find(l => l.event === 'pty_host.exited')?.fields).toMatchObject({ signal: 'SIGKILL', terminals: 2 })
    // The next terminal works
    const again = await t.manager.restart('s1')
    expect(again.running).toBe(true)
    t.manager.write('s1', 'echo back again\r')
    expect(await t.waitFor('s1', /back again\r\n/)).toBe(true)
    expect(t.client.restarts).toBe(1)
    expect(t.client.hostPid).not.toBe(hostPid)
  }, 20_000)

  it('C12: stop ends every terminal and the host, and leaves no process behind', async () => {
    const t = setup()
    await t.manager.open('s1')
    t.manager.write('s1', 'sleep 300 &\r')
    t.manager.write('s1', 'echo "bg=$!"\r')
    expect(await t.waitFor('s1', /bg=\d+/)).toBe(true)
    const background = Number(/bg=(\d+)/.exec(t.output.get('s1')!)![1])
    const shellPid = t.manager.list('s1')[0]!.pid!
    const hostPid = t.client.hostPid!
    await t.client.stop()
    expect(await t.waitExit('s1', 2000)).not.toBeNull()
    expect(alive(hostPid)).toBe(false)
    expect(alive(shellPid)).toBe(false)
    // bash hangs up its jobs when the terminal goes
    const start = Date.now()
    while (alive(background) && Date.now() - start < 2000) await Bun.sleep(50)
    expect(alive(background)).toBe(false)
    // After stop nothing starts
    await expect(t.client.ready()).rejects.toThrow('The runner is stopping.')
  }, 20_000)

  it('a command that cannot start ends its terminal with the reason', async () => {
    const t = setup()
    const task = t.manager.startTask('s1', 'missing', '/tmp', { file: '/nonexistent/program', args: [], env: { ...ENV }, sandboxed: false })
    const exit = await t.waitExit(task.terminalId)
    expect(exit).not.toBeNull()
    expect(exit!.code).not.toBe(0)
  })
})

describeHost('C16: when the host cannot run', () => {
  it('node-pty missing: ready() and open fail in words, and no terminal is left', async () => {
    const t = setup({ env: { PATH: '/usr/bin:/bin', NEXGILE_PTY_MODULE: '/nonexistent/node-pty' } })
    await expect(t.client.ready()).rejects.toThrow(/^The terminal is not available: node-pty could not be loaded: /)
    await expect(t.manager.open('s1')).rejects.toThrow('The terminal is not available: node-pty could not be loaded')
    expect(t.manager.has('s1')).toBe(false)
  })

  it('Node.js missing', async () => {
    const t = setup({ nodePath: '/nonexistent/node' })
    await expect(t.client.ready()).rejects.toThrow('The terminal is not available: Node.js was not found at /nonexistent/node.')
  })

  it('the host started under Bun (the image\'s node shim) is refused', async () => {
    const t = setup({ nodePath: process.execPath })
    await expect(t.client.ready()).rejects.toThrow(/is Bun, and the terminal needs Node\.js 22 or later\./)
  })

  // Hosts that exit at once and whose stdout another process still holds: Node and Bun can report a host's exit before
  // the line it wrote just before exiting is read, as in a full test run (DSK-13), so the reason comes from that process
  const lateHosts = mkdtempSync(join(tmpdir(), 'pty-host-late-'))
  afterAll(() => rmSync(lateHosts, { recursive: true, force: true }))
  const lateHost = (name: string, shell: string) => {
    const path = join(lateHosts, `${name}.mjs`)
    writeFileSync(path, `import { spawn } from 'node:child_process'
spawn('/bin/sh', ['-c', ${JSON.stringify(shell)}], { stdio: ['ignore', 'inherit', 'ignore'], detached: true }).unref()
process.exit(1)
`)
    return path
  }

  it('a host that says why after its exit is reported: the words, not the exit code', async () => {
    const hostScript = lateHost('words', `sleep 0.3; echo '{"ev":"fatal","message":"node-pty could not be loaded: late"}'`)
    const t = setup({ hostScript })
    await expect(t.client.ready()).rejects.toThrow('The terminal is not available: node-pty could not be loaded: late.')
  })

  it('a host that never says why, its stdout held open: the exit code, within a second and a half', async () => {
    const hostScript = lateHost('silent', 'sleep 2')
    const t = setup({ hostScript })
    const started = Date.now()
    await expect(t.client.ready()).rejects.toThrow('The terminal is not available: its host exited with code 1.')
    expect(Date.now() - started).toBeLessThan(1_500)
  })

  it('a host that never answers times out', async () => {
    const t = setup({ hostScript: '/dev/null', readyTimeoutMs: 300 })
    // node /dev/null exits at once: not ready
    await expect(t.client.ready()).rejects.toThrow(/The terminal is not available: its host (exited with code 0|did not start in time)/)
  })
})

describeHost('C10: lines the host cannot use', () => {
  it('answers each with an error and keeps running', async () => {
    const child = spawn(nodePath, [PTY_HOST_SCRIPT], { cwd: import.meta.dir, stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin' } })
    let out = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { out += chunk })
    const lines = () => out.split('\n').filter(Boolean).map(l => JSON.parse(l) as Record<string, unknown>)
    const waitFor = async (match: (m: Record<string, unknown>) => boolean, ms = 5000) => {
      const start = Date.now()
      while (Date.now() - start < ms) {
        if (lines().some(match)) return true
        await Bun.sleep(20)
      }
      return false
    }
    try {
      expect(await waitFor(m => m.ev === 'ready')).toBe(true)
      child.stdin.write('this is not json\n')
      child.stdin.write('{"op":"write"}\n')
      child.stdin.write('{"op":"write","id":"ghost","data":"x"}\n')
      child.stdin.write(`{"op":"write","id":"big","data":"${'x'.repeat(1024 * 1024 + 10)}"}\n`)
      child.stdin.write('{"op":"spawn","id":"a","file":"/bin/sh","args":["-c","echo first"],"cwd":"/tmp","env":{"PATH":"/usr/bin:/bin"},"cols":80,"rows":24}\n')
      expect(await waitFor(m => m.ev === 'exit' && m.id === 'a')).toBe(true)
      child.stdin.write('{"op":"write","id":"a","data":"after exit"}\n')
      child.stdin.write('{"op":"dance","id":"a"}\n')
      child.stdin.write('{"op":"spawn","id":"b","file":"/bin/sh","args":["-c","echo still here"],"cwd":"/tmp","env":{"PATH":"/usr/bin:/bin"},"cols":80,"rows":24}\n')
      expect(await waitFor(m => m.ev === 'exit' && m.id === 'b')).toBe(true)
      const all = lines()
      const errors = all.filter(m => m.ev === 'error').map(m => m.message)
      expect(errors).toEqual(['a line that is not JSON', 'a line without an op and an id', 'no such terminal', 'a line too long', 'no such terminal', 'no such terminal'])
      const output = all.filter(m => m.ev === 'data' && m.id === 'b').map(m => Buffer.from(String(m.b64), 'base64').toString()).join('')
      expect(output).toContain('still here')
      expect(child.exitCode).toBeNull()
    } finally {
      child.stdin.end()
      await new Promise(resolve => child.once('exit', resolve))
    }
    // stdin closed: the host exited by itself
    expect(child.exitCode).toBe(0)
  })
})
