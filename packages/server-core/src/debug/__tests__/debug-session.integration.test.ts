/**
 * Debug sessions end to end in the main process: real Node.js (through the built-in inspector
 * adapter) and real Python (through debugpy). Each suite is skipped when its runtime is missing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DebugOutput, DebugSessionState } from '@nexgile/shared/protocol'
import { createAdapter } from '../adapters'
import { DebugManager } from '../debug-manager'
import { findOnPath } from '../runtimes'

function hasNode(): boolean {
  return !!findOnPath('node')
}

function hasDebugpy(): boolean {
  for (const python of ['python3', 'python']) {
    if (!findOnPath(python)) continue
    try {
      execFileSync(python, ['-c', 'import debugpy'], { stdio: 'ignore' })
      return true
    } catch { /* try the next one */ }
  }
  return false
}

class Recorder {
  states: DebugSessionState[] = []
  output: DebugOutput[] = []
  private waiters: Array<() => void> = []
  readonly manager = new DebugManager(createAdapter)
  constructor() {
    this.manager.setEvents({
      onState: (s) => { this.states.push(s); this.waiters.forEach(w => w()) },
      onOutput: (_k, o) => { this.output.push(o); this.waiters.forEach(w => w()) },
    })
  }
  text(): string { return this.output.map(o => o.text).join('') }
  async waitFor<T>(check: () => T | undefined | null | false, what: string, timeoutMs = 20_000): Promise<T> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const value = check()
      if (value) return value
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}; states: ${JSON.stringify(this.states.map(s => [s.status, s.stopReason, s.frames[0]?.line]))}; output: ${this.text()}`)
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 100)
        this.waiters.push(() => { clearTimeout(timer); resolve() })
      })
      this.waiters = []
    }
  }
  /** The next stopped state after `after` states */
  stoppedAfter(after: number): DebugSessionState | undefined {
    return this.states.slice(after).find(s => s.status === 'stopped')
  }
}

let dir: string
// The real path: on macOS the temp folder is reached through a link (/var is /private/var), on Windows by a short name (RUNNER~1), and Node's debugger gives real paths
beforeAll(() => { dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'kr13-debug-'))) })
afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

describe.skipIf(!hasNode())('Node debug session', () => {
  it('stops at a breakpoint, shows the stack and variables, steps, evaluates and runs to the end', async () => {
    const program = join(dir, 'app.js')
    writeFileSync(program, [
      'function add(a, b) {',
      '  const pair = { a, b, nested: { deep: true } }',
      '  const total = a + b',
      '  return total',
      '}',
      'console.log("sum is", add(2, 3))',
      '',
    ].join('\n'))
    const rec = new Recorder()
    const started = await rec.manager.start('k', {
      config: { name: 'app.js', type: 'node', program },
      breakpoints: { [program]: [{ line: 2 }] },
    })
    expect(started.error).toBeUndefined()

    const stop = await rec.waitFor(() => rec.stoppedAfter(0), 'the breakpoint')
    expect(stop.stopReason).toBe('breakpoint')
    expect(stop.frames[0]).toMatchObject({ name: 'add', path: program, line: 2 })

    const scopes = await rec.manager.scopes('k', stop.frames[0]!.id)
    expect(scopes[0]!.name).toBe('Local')
    const locals = await rec.manager.variables('k', scopes[0]!.variablesReference)
    expect(locals.find(v => v.name === 'a')).toMatchObject({ value: '2', type: 'number' })

    // Step over the object literal; then it can be expanded.
    const before = rec.states.length
    await rec.manager.command('k', 'next')
    const stepped = await rec.waitFor(() => rec.stoppedAfter(before), 'the step')
    expect(stepped.stopReason).toBe('step')
    expect(stepped.frames[0]!.line).toBe(3)
    const locals2 = await rec.manager.variables('k', (await rec.manager.scopes('k', stepped.frames[0]!.id))[0]!.variablesReference)
    const pair = locals2.find(v => v.name === 'pair')!
    expect(pair.value).toBe('{a: 2, b: 3, nested: {…}}')
    expect(pair.variablesReference).toBeGreaterThan(0)
    const children = await rec.manager.variables('k', pair.variablesReference)
    expect(children.map(c => c.name)).toEqual(['a', 'b', 'nested'])
    const nested = await rec.manager.variables('k', children[2]!.variablesReference)
    expect(nested).toEqual([{ name: 'deep', value: 'true', type: 'boolean', variablesReference: 0 }])

    expect((await rec.manager.evaluate('k', 'a * 10', stepped.frames[0]!.id)).result).toBe('20')
    // Awaited, not expect().rejects: under Bun 1.3.10 on Windows, expect().rejects on a promise that waits for the
    // inspector's reply never saw it, and the adapter's 15 s timeout answered instead; a plain await does (DSK-06)
    const missing = await rec.manager.evaluate('k', 'missingName', stepped.frames[0]!.id).then(() => null, (e: Error) => e)
    expect(missing?.message).toContain('missingName is not defined')

    // Step out to the caller, then run to the end.
    const beforeOut = rec.states.length
    await rec.manager.command('k', 'stepOut')
    const out = await rec.waitFor(() => rec.stoppedAfter(beforeOut), 'step out')
    expect(out.frames[0]!.line).toBe(6)
    await rec.manager.command('k', 'continue')
    const ended = await rec.waitFor(() => rec.states.find(s => s.status === 'terminated'), 'the end')
    expect(ended.exitCode).toBe(0)
    await rec.waitFor(() => rec.text().includes('sum is 5'), 'the program output')
    expect(rec.text()).not.toContain('Debugger listening')
  }, 60_000)

  it('names a stopped file as the app opened it, not by its real path (DSK-12: /var is /private/var on macOS)', async () => {
    const real = join(dir, 'real-folder')
    mkdirSync(real)
    writeFileSync(join(real, 'linked.js'), ['const n = 1', 'console.log(n + 1)', ''].join('\n'))
    // A folder reached through a link ('junction' on Windows, which needs no administrator; ignored elsewhere)
    const linked = join(dir, 'linked-folder')
    symlinkSync(real, linked, 'junction')
    const program = join(linked, 'linked.js')
    const rec = new Recorder()
    await rec.manager.start('linked', { config: { name: 'linked.js', type: 'node', program }, breakpoints: { [program]: [{ line: 2 }] } })
    const stop = await rec.waitFor(() => rec.stoppedAfter(0), 'the breakpoint')
    // Node stops in the real file; the frame names it as the app does, so the app shows the tab it has open
    expect(stop.frames[0]).toMatchObject({ path: program, line: 2 })
    await rec.manager.command('linked', 'continue')
    await rec.waitFor(() => rec.states.find(s => s.status === 'terminated'), 'the end')
  }, 60_000)

  it('pauses a running program, adds breakpoints while running, and stops it', async () => {
    const program = join(dir, 'loop.mjs')
    writeFileSync(program, [
      'let n = 0',
      'setInterval(() => {',
      '  n++',
      '}, 10)',
      '',
    ].join('\n'))
    const rec = new Recorder()
    await rec.manager.start('loop', { config: { name: 'loop', type: 'node', program }, breakpoints: {} })
    await rec.waitFor(() => rec.manager.getState('loop')?.status === 'running', 'running')
    const results = await rec.manager.setBreakpoints('loop', program, [{ line: 3 }])
    expect(results).toEqual([{ line: 3, verified: true }])
    const hit = await rec.waitFor(() => rec.stoppedAfter(0), 'the new breakpoint')
    expect(hit.frames[0]!.line).toBe(3)
    // Remove it, continue, then pause.
    await rec.manager.setBreakpoints('loop', program, [])
    await rec.manager.command('loop', 'continue')
    await rec.waitFor(() => rec.manager.getState('loop')?.status === 'running', 'running again')
    const before = rec.states.length
    await rec.manager.command('loop', 'pause')
    const paused = await rec.waitFor(() => rec.stoppedAfter(before), 'pause')
    expect(paused.stopReason).toBe('pause')
    await rec.manager.stop('loop')
    expect(rec.manager.getState('loop')?.status).toBe('terminated')
  }, 60_000)

  it('stops the program when it is asked to right after it was told to go on', async () => {
    const program = join(dir, 'at-once.mjs')
    writeFileSync(program, 'let n = 0\nsetInterval(() => {\n  n++\n}, 10)\n')
    const rec = new Recorder()
    await rec.manager.start('once', { config: { name: 'once', type: 'node', program }, breakpoints: { [program]: [{ line: 3 }] } })
    await rec.waitFor(() => rec.stoppedAfter(0), 'the breakpoint')
    await rec.manager.setBreakpoints('once', program, [])
    for (let round = 0; round < 10; round++) {
      const before = rec.states.length
      await Promise.all([rec.manager.command('once', 'continue'), rec.manager.command('once', 'pause')])
      expect((await rec.waitFor(() => rec.stoppedAfter(before), `pause ${round}`, 5_000)).stopReason).toBe('pause')
    }
    await rec.manager.stop('once')
  }, 60_000)

  it('restarts with the same configuration and breakpoints', async () => {
    const program = join(dir, 'restart.js')
    writeFileSync(program, 'const x = 1\nconsole.log(x)\n')
    const rec = new Recorder()
    await rec.manager.start('r', { config: { name: 'r', type: 'node', program }, breakpoints: { [program]: [{ line: 2 }] } })
    await rec.waitFor(() => rec.stoppedAfter(0), 'first stop')
    const before = rec.states.length
    await rec.manager.restart('r')
    const again = await rec.waitFor(() => rec.stoppedAfter(before), 'stop after restart')
    expect(again.frames[0]!.line).toBe(2)
    await rec.manager.stop('r')
  }, 60_000)

  it('debugs TypeScript with type stripping', async () => {
    const program = join(dir, 'typed.ts')
    writeFileSync(program, 'function twice(n: number): number {\n  const result: number = n * 2\n  return result\n}\nconsole.log(twice(4))\n')
    const rec = new Recorder()
    const state = await rec.manager.start('ts', { config: { name: 'ts', type: 'node', program }, breakpoints: { [program]: [{ line: 3 }] } })
    if (state.error?.includes('22.6')) return // an older Node on PATH
    const stop = await rec.waitFor(() => rec.stoppedAfter(0), 'the TypeScript breakpoint')
    expect(stop.frames[0]).toMatchObject({ name: 'twice', line: 3 })
    await rec.manager.command('ts', 'continue')
    await rec.waitFor(() => rec.text().includes('8\n'), 'output')
    expect(rec.text()).not.toContain('ExperimentalWarning')
  }, 60_000)

  it('reports a program that cannot start', async () => {
    const rec = new Recorder()
    await rec.manager.start('bad', { config: { name: 'bad', type: 'node', program: join(dir, 'missing.js') }, breakpoints: {} })
    // Node exits with an error; the session ends and the console says why.
    await rec.waitFor(() => rec.manager.getState('bad')?.status === 'terminated', 'termination')
    await rec.waitFor(() => rec.text().includes('Cannot find module'), 'an explanation')
  }, 30_000)
})

describe.skipIf(!hasDebugpy())('Python debug session (debugpy)', () => {
  it('stops at a breakpoint, expands variables, steps and runs to the end', async () => {
    const program = join(dir, 'app.py')
    writeFileSync(program, [
      'def add(a, b):',
      '    pair = {"a": a, "b": b, "nested": {"deep": True}}',
      '    total = a + b',
      '    return total',
      '',
      'print("sum is", add(2, 3))',
      '',
    ].join('\n'))
    const rec = new Recorder()
    const started = await rec.manager.start('py', {
      config: { name: 'app.py', type: 'python', program },
      breakpoints: { [program]: [{ line: 3 }] },
    })
    expect(started.error).toBeUndefined()
    const stop = await rec.waitFor(() => rec.stoppedAfter(0), 'the breakpoint', 40_000)
    expect(stop.stopReason).toBe('breakpoint')
    expect(stop.frames[0]).toMatchObject({ name: 'add', path: program, line: 3 })

    const scopes = await rec.manager.scopes('py', stop.frames[0]!.id)
    expect(scopes[0]!.name).toBe('Locals')
    const locals = await rec.manager.variables('py', scopes[0]!.variablesReference)
    expect(locals.find(v => v.name === 'a')?.value).toBe('2')
    const pair = locals.find(v => v.name === 'pair')!
    expect(pair.variablesReference).toBeGreaterThan(0)
    const children = await rec.manager.variables('py', pair.variablesReference)
    expect(children.find(c => c.name === "'nested'")?.variablesReference).toBeGreaterThan(0)

    expect((await rec.manager.evaluate('py', 'a * 10', stop.frames[0]!.id)).result).toBe('20')

    const before = rec.states.length
    await rec.manager.command('py', 'next')
    const stepped = await rec.waitFor(() => rec.stoppedAfter(before), 'the step')
    expect(stepped.frames[0]!.line).toBe(4)

    await rec.manager.command('py', 'continue')
    await rec.waitFor(() => rec.states.find(s => s.status === 'terminated'), 'the end', 30_000)
    await rec.waitFor(() => rec.text().includes('sum is 5'), 'the program output')
  }, 90_000)
})
