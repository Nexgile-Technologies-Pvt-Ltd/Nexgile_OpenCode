/**
 * The runtime of the sandbox's network bridge (RUN-16 follow-up, #474; infra/runner/security/README.md, "Processes").
 *
 * In `limited` network mode each bubblewrap runs a small bridge first (`@nexgile/shared/sandbox` `bridge.cjs`), which
 * starts the command and forwards its connections to the session's egress proxy. The bridge runs under the commands'
 * process cap, which counts every process and thread of the runner's user id together. When a fork bomb in one
 * sandbox holds that cap, a Bun bridge in another sandbox aborts the moment it needs a new thread (exit 134, which
 * Bun does whenever a thread cannot start) and its command, idle until then, ends with it: dev12 saw a member's idle
 * terminal end that way in 2 of 10 runs of RUN-07's smoke. Node.js needs no new thread to wait and forward, so the
 * bridge runs on the Node.js the image ships for the terminal (RUN-07).
 *
 * Starting bubblewrap under the agent's higher cap instead, with the commands' cap in front of the command only, does
 * not work: bubblewrap's user namespace records the cap it was created under, and the kernel holds everything inside
 * it to that cap counted over the whole user id, so the bomb could then fill the agents' headroom (measured: the
 * bomb reached the agent's cap, the defect RUN-16 M3 fixed).
 */
import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'

/** The variable every session sandbox of the runner's process tree reads (`SANDBOX_BRIDGE_RUNTIME_ENV` in `@nexgile/shared/sandbox`) */
export const SANDBOX_BRIDGE_RUNTIME_ENV = 'NEXGILE_SANDBOX_BRIDGE_RUNTIME'
/** Where RUN-02's image links Node.js; the first `node` on PATH may be the Bun image's shim (/usr/local/bun-node-fallback-bin/node) */
export const IMAGE_NODE = '/usr/local/bin/node'

export type BridgeRuntime =
  | { path: string; source: 'env' | 'NEXGILE_PTY_NODE' | 'image' | 'PATH'; identity: string | null }
  | { path: null; reason: string }

export interface BridgeRuntimeDeps {
  isFile(path: string): boolean
  which(name: string): string | null
  /** `v22.23.5` for Node.js, `bun 1.3.10` for Bun, null when it does not answer */
  identify(path: string): string | null
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** What a JavaScript runtime says it is, from one short run of it with nothing but PATH in its environment. */
export function identifyRuntime(path: string): string | null {
  const probe = spawnSync(path, ['-e', 'process.stdout.write(process.versions.bun ? "bun " + process.versions.bun : process.version)'], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    timeout: 10_000,
  })
  const out = typeof probe.stdout === 'string' ? probe.stdout.trim() : ''
  return probe.status === 0 && /^(v\d+\.\d+\.\d+|bun \d+\.\d+\.\d+)/.test(out) ? out : null
}

const defaultDeps: BridgeRuntimeDeps = { isFile, which: name => Bun.which(name), identify: identifyRuntime }

/**
 * The bridge's runtime: `NEXGILE_SANDBOX_BRIDGE_RUNTIME` as the operator set it (any executable file, Bun too), else
 * the first Node.js of `NEXGILE_PTY_NODE`, the image's `/usr/local/bin/node` and `node` on PATH (each asked what it
 * is, so the Bun shim does not count). Null with the reason when there is none: the bridge then runs on the runner's
 * own runtime, as before.
 */
export function findBridgeRuntime(env: Record<string, string | undefined> = process.env, deps: BridgeRuntimeDeps = defaultDeps): BridgeRuntime {
  const explicit = env[SANDBOX_BRIDGE_RUNTIME_ENV]?.trim()
  if (explicit) {
    if (!isAbsolute(explicit) || !deps.isFile(explicit)) {
      return { path: null, reason: `${SANDBOX_BRIDGE_RUNTIME_ENV} (${explicit}) is not an absolute path to a file` }
    }
    return { path: explicit, source: 'env', identity: deps.identify(explicit) }
  }
  const candidates: Array<[string | null | undefined, 'NEXGILE_PTY_NODE' | 'image' | 'PATH']> = [
    [env.NEXGILE_PTY_NODE?.trim(), 'NEXGILE_PTY_NODE'],
    [IMAGE_NODE, 'image'],
    [deps.which('node'), 'PATH'],
  ]
  const tried: string[] = []
  for (const [path, source] of candidates) {
    if (!path || !isAbsolute(path) || tried.includes(path) || !deps.isFile(path)) continue
    tried.push(path)
    const identity = deps.identify(path)
    if (identity?.startsWith('v')) return { path, source, identity }
  }
  return {
    path: null,
    reason: `no Node.js found (${tried.length ? `not Node.js: ${tried.join(', ')}` : 'NEXGILE_PTY_NODE, /usr/local/bin/node and node on PATH are missing'})`,
  }
}

/** What the start log says when the bridge stays on Bun */
export const BUN_BRIDGE_EFFECT =
  'the sandbox\'s network bridge runs on Bun: while a fork bomb in one sandbox holds the commands\' process cap, a command idle in another sandbox can end with it (exit 134); install Node.js or set NEXGILE_SANDBOX_BRIDGE_RUNTIME'

/** Whether a found runtime is Node.js (an operator's choice may be anything) */
export function isNodeRuntime(runtime: BridgeRuntime): boolean {
  return runtime.path !== null && !!runtime.identity?.startsWith('v')
}
