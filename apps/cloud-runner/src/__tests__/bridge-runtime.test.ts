/**
 * RUN-16 follow-up (#474): the runner picks Node.js for the sandbox's network bridge, never the Bun image's `node`
 * shim, and an operator's NEXGILE_SANDBOX_BRIDGE_RUNTIME wins.
 */
import { describe, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'
import { BUN_BRIDGE_EFFECT, findBridgeRuntime, identifyRuntime, IMAGE_NODE, isNodeRuntime, SANDBOX_BRIDGE_RUNTIME_ENV, type BridgeRuntimeDeps } from '../bridge-runtime.ts'

/** A machine with these files, each answering as the given runtime (null: does not answer) */
function machine(files: Record<string, string | null>, onPath: string | null = null): BridgeRuntimeDeps & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    isFile: path => path in files,
    which: name => (name === 'node' ? onPath : null),
    identify: (path) => { asked.push(path); return files[path] ?? null },
  }
}

describe('findBridgeRuntime', () => {
  it('takes NEXGILE_PTY_NODE first, then the image\'s Node.js, then node on PATH', () => {
    const all = { '/opt/pty/node': 'v22.23.5', [IMAGE_NODE]: 'v22.23.5', '/usr/bin/node': 'v20.1.0' }
    expect(findBridgeRuntime({ NEXGILE_PTY_NODE: '/opt/pty/node' }, machine(all, '/usr/bin/node'))).toEqual({ path: '/opt/pty/node', source: 'NEXGILE_PTY_NODE', identity: 'v22.23.5' })
    expect(findBridgeRuntime({}, machine(all, '/usr/bin/node'))).toEqual({ path: IMAGE_NODE, source: 'image', identity: 'v22.23.5' })
    expect(findBridgeRuntime({}, machine({ '/usr/bin/node': 'v20.1.0' }, '/usr/bin/node'))).toEqual({ path: '/usr/bin/node', source: 'PATH', identity: 'v20.1.0' })
  })

  it('never takes the Bun image\'s node shim, or anything that does not answer as Node.js', () => {
    const shim = '/usr/local/bun-node-fallback-bin/node'
    const deps = machine({ [shim]: 'bun 1.3.10', '/opt/broken/node': null }, shim)
    const found = findBridgeRuntime({ NEXGILE_PTY_NODE: '/opt/broken/node' }, deps)
    expect(found).toEqual({ path: null, reason: `no Node.js found (not Node.js: /opt/broken/node, ${shim})` })
    expect(deps.asked).toEqual(['/opt/broken/node', shim])
    expect(findBridgeRuntime({}, machine({}))).toEqual({ path: null, reason: 'no Node.js found (NEXGILE_PTY_NODE, /usr/local/bin/node and node on PATH are missing)' })
    // A relative NEXGILE_PTY_NODE or PATH entry is skipped, one path is asked once
    const once = machine({ [IMAGE_NODE]: 'v22.23.5' }, IMAGE_NODE)
    expect(findBridgeRuntime({ NEXGILE_PTY_NODE: 'node' }, once).path).toBe(IMAGE_NODE)
    expect(once.asked).toEqual([IMAGE_NODE])
  })

  it('an operator\'s NEXGILE_SANDBOX_BRIDGE_RUNTIME wins whatever it is, and a broken one is reported, not guessed around', () => {
    const files = { '/opt/bun/bin/bun': 'bun 1.3.10', [IMAGE_NODE]: 'v22.23.5' }
    const chosen = findBridgeRuntime({ [SANDBOX_BRIDGE_RUNTIME_ENV]: ' /opt/bun/bin/bun ' }, machine(files))
    expect(chosen).toEqual({ path: '/opt/bun/bin/bun', source: 'env', identity: 'bun 1.3.10' })
    expect(isNodeRuntime(chosen)).toBe(false)
    for (const bad of ['bun', '/nowhere/node']) {
      expect(findBridgeRuntime({ [SANDBOX_BRIDGE_RUNTIME_ENV]: bad }, machine(files))).toEqual({
        path: null,
        reason: `NEXGILE_SANDBOX_BRIDGE_RUNTIME (${bad}) is not an absolute path to a file`,
      })
    }
    // Empty is unset
    expect(findBridgeRuntime({ [SANDBOX_BRIDGE_RUNTIME_ENV]: '  ' }, machine(files)).path).toBe(IMAGE_NODE)
  })

  it('the start log\'s words name the effect and both ways out', () => {
    expect(BUN_BRIDGE_EFFECT).toContain('exit 134')
    expect(BUN_BRIDGE_EFFECT).toContain('NEXGILE_SANDBOX_BRIDGE_RUNTIME')
    expect(isNodeRuntime({ path: null, reason: 'x' })).toBe(false)
    expect(isNodeRuntime({ path: '/n', source: 'image', identity: 'v22.23.5' })).toBe(true)
  })

  it('uses the variable the shared sandbox reads', async () => {
    const shared = await import('@nexgile/shared/sandbox')
    expect(SANDBOX_BRIDGE_RUNTIME_ENV).toBe(shared.SANDBOX_BRIDGE_RUNTIME_ENV)
  })
})

describe('identifyRuntime (for real)', () => {
  it('tells Bun from Node.js, and gives null for a program that is neither', () => {
    expect(identifyRuntime(process.execPath)).toMatch(/^bun \d+\.\d+\.\d+/)
    expect(identifyRuntime('/bin/true')).toBeNull()
    expect(identifyRuntime('/nowhere/node')).toBeNull()
    for (const node of ['/usr/local/bin/node', '/opt/node22/bin/node']) {
      if (existsSync(node)) expect(identifyRuntime(node) ?? '').toMatch(/^(v\d+\.\d+\.\d+|bun )/)
    }
  })
})
