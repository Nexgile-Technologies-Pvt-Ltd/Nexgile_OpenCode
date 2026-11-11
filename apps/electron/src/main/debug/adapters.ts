/**
 * Starting a debug adapter for a launch configuration:
 * - Python: debugpy's DAP server (`python -m debugpy.adapter`, over stdio).
 * - Node: the built-in V8 Inspector adapter (node-adapter.ts), in this process.
 */

import { spawn } from 'node:child_process'
import { dirname } from 'node:path'
import type { DebugLaunchConfig } from '@nexgile/shared/protocol'
import { StreamDapTransport, type DapTransport } from './dap-protocol'
import { NodeDebugAdapter } from './node-adapter'
import { resolveNodeRuntime, resolvePython } from './runtimes'

export interface AdapterLaunch {
  transport: DapTransport
  adapterId: string
  /** Arguments of the DAP `launch` request */
  launchArgs: Record<string, unknown>
  /** Short description for the debug console, e.g. "Node.js v22.6.0" */
  description: string
}

export type AdapterFactory = (config: DebugLaunchConfig) => Promise<AdapterLaunch>

export const createAdapter: AdapterFactory = async (config) => {
  const cwd = config.cwd || dirname(config.program)
  if (config.type === 'node') {
    const runtime = await resolveNodeRuntime(config.program, config.runtimeExecutable)
    return {
      transport: new NodeDebugAdapter(),
      adapterId: 'node',
      description: `Node.js ${runtime.version}`,
      launchArgs: {
        program: config.program,
        args: config.args ?? [],
        cwd,
        env: { ...runtime.env, ...config.env },
        stopOnEntry: !!config.stopOnEntry,
        runtimeExecutable: runtime.command,
        runtimeArgs: [...runtime.args, ...(config.runtimeArgs ?? [])],
      },
    }
  }

  const python = await resolvePython(cwd, config.runtimeExecutable)
  const child = spawn(python.command, ['-m', 'debugpy.adapter'], { cwd, env: process.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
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
