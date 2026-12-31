/**
 * MCH-9 (#2334): how `nexgile-machine status`, `update`, `health`, `pair` and `remove` speak with the program that runs on the same machine: a Unix socket in its folder,
 * which only root opens. It answers with what it is and does, and holds no key and no address of a runner.
 */
import { chmodSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { MachineGraphicsCard, MachineLoad, MachineUpdate } from '@nexgile/platform-client/schemas/own-machines'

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
  cards: MachineGraphicsCard[]
  runners: number
  busy: number
}

const socketIn = (folder: string): string => join(folder, 'control.sock')

export interface Control {
  status(): Promise<Status>
  update(): Promise<void>
  /** Starts anew: the machine was paired again. */
  again(): void
}

/** How a program answers that runs and has nothing to say yet: its machine is not paired. */
const NOT_PAIRED = 409

/** `o` null: the program waits until somebody pairs the machine. */
export function controlServer(folder: string, o: Control | null): { stop(): void } {
  const path = socketIn(folder)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  rmSync(path, { force: true })
  const server = Bun.serve({
    unix: path,
    idleTimeout: 0,
    development: false,
    async fetch(request: Request) {
      if (!o) return new Response(null, { status: NOT_PAIRED })
      const asked = `${request.method} ${new URL(request.url).pathname}`
      if (asked === 'POST /update') await o.update()
      else if (asked === 'POST /again') o.again()
      else if (asked !== 'GET /status') return new Response(null, { status: 404 })
      return Response.json(await o.status())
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

/** `not_paired`: a program runs with this folder and waits for a key. Null: none runs. */
export async function askOrWaits(folder: string, what: 'status' | 'update' | 'again', timeoutMs = 10_000): Promise<Status | 'not_paired' | null> {
  try {
    const res = await fetch(`http://machine/${what}`, { unix: socketIn(folder), method: what === 'status' ? 'GET' : 'POST', signal: AbortSignal.timeout(timeoutMs) } as RequestInit)
    if (res.status === NOT_PAIRED) return 'not_paired'
    return res.ok ? ((await res.json()) as Status) : null
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') throw err
    return null
  }
}

/** Null: no program works with this folder. */
export async function ask(...asked: Parameters<typeof askOrWaits>): Promise<Status | null> {
  const answer = await askOrWaits(...asked)
  return answer === 'not_paired' ? null : answer
}
