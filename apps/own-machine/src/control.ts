/**
 * MCH-9 (#2334): how `nexgile-machine status`, `update`, `health` and `remove` speak with the program that runs on the same machine: a Unix socket in its folder, which
 * only root opens. It answers with what it is and does, and holds no key and no address of a runner.
 */
import { chmodSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { MachineLoad, MachineUpdate } from '@nexgile/platform-client/schemas/own-machines'

export interface Status {
  version: string
  machineId: string
  name: string
  organisation: string
  server: string
  /** Without what stands before the @ in it. */
  proxy: string | null
  isConnected: boolean
  /** The platform's word, when it does not let the machine in. */
  refusal: string | null
  isPaused: boolean | null
  clockMs: number | null
  image: string | null
  imageProblem: string | null
  update: MachineUpdate
  load: MachineLoad
  runners: number
  busy: number
}

const socketIn = (folder: string): string => join(folder, 'control.sock')

export function controlServer(folder: string, o: { status(): Promise<Status>; update(): Promise<void> }): { stop(): void } {
  const path = socketIn(folder)
  rmSync(path, { force: true })
  const server = Bun.serve({
    unix: path,
    idleTimeout: 0,
    development: false,
    async fetch(request: Request) {
      if (request.method === 'GET' && new URL(request.url).pathname === '/status') return Response.json(await o.status())
      if (request.method === 'POST' && new URL(request.url).pathname === '/update') {
        await o.update()
        return Response.json(await o.status())
      }
      return new Response(null, { status: 404 })
    },
  } as object as Bun.Serve.Options<undefined>)
  chmodSync(path, 0o600)
  return {
    stop() {
      void server.stop(true)
      rmSync(path, { force: true })
    },
  }
}

/** Null: no program runs with this folder. */
export async function ask(folder: string, what: 'status' | 'update', timeoutMs = 10_000): Promise<Status | null> {
  try {
    const res = await fetch(`http://machine/${what}`, { unix: socketIn(folder), method: what === 'status' ? 'GET' : 'POST', signal: AbortSignal.timeout(timeoutMs) } as RequestInit)
    return res.ok ? ((await res.json()) as Status) : null
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') throw err
    return null
  }
}
