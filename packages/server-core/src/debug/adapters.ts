/**
 * Starting a debug adapter for a launch configuration:
 * - Python: debugpy's DAP server (`python -m debugpy.adapter`, over stdio).
 * - Node: the built-in V8 Inspector adapter (node-adapter.ts), in this process.
 *
 * With a command launcher (RUN-16; the cloud runner's, RUN-13) the debugpy adapter and the probes that find Node.js
 * and Python run through it, so in the cloud they run in bubblewrap; the Node adapter's program runs as its
 * `nodeAdapterDeps` say. The desktop sets no launcher, so it starts them as before.
 */

import { spawn } from 'node:child_process'
import { dirname } from 'node:path'
import type { DebugLaunchConfig } from '@nexgile/shared/protocol'
import { getCommandLauncher, type CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { StreamDapTransport, type DapTransport } from './dap-protocol'
import { NodeDebugAdapter, type NodeAdapterDeps } from './node-adapter'
import { launchedRunProgram, resolveNodeRuntime, resolvePython, runProgram, supportsDisableWarning } from './runtimes'

export interface AdapterLaunch {
  transport: DapTransport
  adapterId: string
  /** Arguments of the DAP `launch` request */
  launchArgs: Record<string, unknown>
  /** Short description for the debug console, e.g. "Node.js v22.6.0" */
  description: string
}

export type AdapterFactory = (config: DebugLaunchConfig) => Promise<AdapterLaunch>

export interface AdapterFactoryOptions {
  /** RUN-16's launcher; default the one the host set (`getCommandLauncher`), none on the desktop. `null`: never ask one. */
  launcher?: CommandLauncher | null
  /** The Node adapter's spawn and inspector connection for one session (the runner: the program's inbound socket) */
  nodeAdapterDeps?: (config: DebugLaunchConfig) => NodeAdapterDeps
}

/** The environment as the launcher takes it: only set variables. */
function definedEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) if (typeof value === 'string') out[name] = value
  return out
}

export function createAdapterFactory(options: AdapterFactoryOptions = {}): AdapterFactory {
  return async (config) => {
    const cwd = config.cwd || dirname(config.program)
    const launcher = options.launcher === undefined ? getCommandLauncher() : options.launcher
    // The probes run the configured or found interpreter: in the cloud, inside the sandbox
    const run = launcher ? launchedRunProgram(launcher, cwd) : runProgram
    if (config.type === 'node') {
      const runtime = await resolveNodeRuntime(config.program, config.runtimeExecutable, run)
      // The sandbox's network needs NODE_USE_ENV_PROXY, which Node.js 22 warns about in every program's output
      // (a command's `node` leaves the warning out in the same way: infra/runner/bin/node)
      const quiet = launcher && supportsDisableWarning(runtime.version) ? ['--disable-warning=UNDICI-EHPA'] : []
      return {
        transport: new NodeDebugAdapter(options.nodeAdapterDeps?.(config) ?? {}),
        adapterId: 'node',
        description: `Node.js ${runtime.version}`,
        launchArgs: {
          program: config.program,
          args: config.args ?? [],
          cwd,
          env: { ...runtime.env, ...config.env },
          stopOnEntry: !!config.stopOnEntry,
          runtimeExecutable: runtime.command,
          runtimeArgs: [...quiet, ...runtime.args, ...(config.runtimeArgs ?? [])],
        },
      }
    }

    const python = await resolvePython(cwd, config.runtimeExecutable, run)
    let file = python.adapter
    let args = ['-m', 'debugpy.adapter']
    let env: NodeJS.ProcessEnv = process.env
    if (launcher) {
      const plan = await launcher({ command: file, args, cwd, env: definedEnv(env), purpose: 'other' })
      file = plan.file
      args = plan.args
      env = plan.env
    }
    const child = spawn(file, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    child.stderr.on('data', () => { /* adapter diagnostics; drained so the pipe never blocks */ })
    const transport = new StreamDapTransport(child.stdout, child.stdin, () => {
      if (child.exitCode === null && child.signalCode === null) child.kill()
    })
    child.once('error', () => transport.close())
    return {
      transport,
      adapterId: 'debugpy',
      description: `Python (${python.command}) with debugpy ${python.debugpyVersion}`,
      launchArgs: {
        name: config.name,
        type: 'debugpy',
        request: 'launch',
        program: config.program,
        args: config.args ?? [],
        cwd,
        env: config.env ?? {},
        python: python.command,
        console: 'internalConsole',
        redirectOutput: true,
        stopOnEntry: !!config.stopOnEntry,
        justMyCode: config.justMyCode ?? true,
        showReturnValue: true,
      },
    }
  }
}

/** The desktop's adapters: no launcher is set there, so everything starts as it always did. */
export const createAdapter: AdapterFactory = createAdapterFactory()
