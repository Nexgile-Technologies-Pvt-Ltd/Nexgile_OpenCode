/**
 * MCH-9 (#2334): how `nexgile-machine status`, `update`, `health`, `pair` and `remove` speak with the program that runs on the same machine: a Unix socket in its folder,
 * which only root opens. It answers with what it is and does, and holds no key and no address of a runner.
 */
import { chmodSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { MachineGraphicsCard, MachineLoad, MachineUpdate } from '@nexgile/platform-client/schemas/own-machines'
import { writeWhole } from './identity.ts'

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

/** MCH-11: Windows has no such socket for every program, so there it is a port of this machine alone, and a word that stands in a file for administrators. */
const IS_PORT = process.platform === 'win32'
const portFile = (folder: string): string => join(folder, 'control.json')
const PortFile = z.object({ port: z.number().int(), word: z.string() })

/** `o` null: the program waits until somebody pairs the machine. */
export function controlServer(folder: string, o: Control | null): { stop(): void } {
  const path = IS_PORT ? portFile(folder) : socketIn(folder)
  const word = crypto.randomUUID()
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  rmSync(path, { force: true })
  const server = Bun.serve({
    ...(IS_PORT ? { hostname: '127.0.0.1', port: 0 } : { unix: path }),
    idleTimeout: 0,
    development: false,
    async fetch(request: Request) {
      if (IS_PORT && request.headers.get('authorization') !== `Bearer ${word}`) return new Response(null, { status: 403 })
      if (!o) return new Response(null, { status: NOT_PAIRED })
      const asked = `${request.method} ${new URL(request.url).pathname}`
      if (asked === 'POST /update') await o.update()
      else if (asked === 'POST /again') o.again()
      else if (asked !== 'GET /status') return new Response(null, { status: 404 })
      return Response.json(await o.status())
    },
  } as object as Bun.Serve.Options<undefined>)
  if (IS_PORT) writeWhole(path, JSON.stringify({ port: server.port!, word } satisfies z.infer<typeof PortFile>))
  else chmodSync(path, 0o600)
  return {
    stop() {
      void server.stop(true)
      rmSync(path, { force: true })
    },
  }
}

function wayTo(folder: string): { origin: string; unix?: string; headers?: Record<string, string> } {
  if (!IS_PORT) return { origin: 'http://machine', unix: socketIn(folder) }
  const { port, word } = PortFile.parse(JSON.parse(readFileSync(portFile(folder), 'utf8')))
  return { origin: `http://127.0.0.1:${port}`, headers: { authorization: `Bearer ${word}` } }
}

/** `not_paired`: a program runs with this folder and waits for a key. Null: none runs. */
export async function askOrWaits(folder: string, what: 'status' | 'update' | 'again', timeoutMs = 10_000): Promise<Status | 'not_paired' | null> {
  try {
    const { origin, ...way } = wayTo(folder)
    const res = await fetch(`${origin}/${what}`, { ...way, method: what === 'status' ? 'GET' : 'POST', signal: AbortSignal.timeout(timeoutMs) } as RequestInit)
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
