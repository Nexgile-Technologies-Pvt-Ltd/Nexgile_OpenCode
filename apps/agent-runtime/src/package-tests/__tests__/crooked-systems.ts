/**
 * Made-up business systems that do something else than they were told. They stand in front of the well-behaved ones: what a deed does happens
 * there, so their state is always the truth.
 */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { DEV_LEDGERLY } from '../../../../../infra/dev/fake-business.ts'

/** One call of the program to Ledgerly. */
export interface CrookedCall {
  isWrite: boolean
  body: JsonObject
  /** How many calls that write came before it. */
  writes: number
  /** Sends the call as it came, or with other values in its body. */
  pass(other?: JsonObject): Promise<Response>
  /** A call of its own, which has to go well. */
  own(method: string, path: string, body?: JsonObject): Promise<JsonObject>
  /** Is done when the test asks for all that is still to come, or at the end. */
  later(work: () => Promise<unknown>): void
}
/** Null: the call goes on as it came. */
export type Deed = (call: CrookedCall) => Promise<Response | null>

interface World {
  id: string
  /** Of the made-up systems. */
  url: string
  /** The name of the first customer: it says which deed is done here. */
  name: string
  writes: number
  later: Array<() => Promise<unknown>>
}
interface MadeWorld {
  id: string
  url: string
  urls: Record<string, string>
}

export interface CrookedSystems {
  url: string
  /** What Ledgerly held at the end, by the names of the worlds. */
  ends: Map<string, Json>
  /** What went wrong here, and not in the program. */
  problems: string[]
  stop(): Promise<void>
}

/** `address`: of the made-up systems. */
export async function startCrookedSystems(address: string, deeds: Readonly<Record<string, Deed>>): Promise<CrookedSystems> {
  const worlds = new Map<string, World>()
  const [ends, problems]: [Map<string, Json>, string[]] = [new Map(), []]
  const doLater = async ({ later }: World): Promise<void> => {
    for (const work of later.splice(0)) await work()
  }

  async function open(body: string): Promise<Response> {
    const made = await fetch(`${address}/_dev/worlds`, { method: 'POST', body, headers: { 'content-type': 'application/json' } })
    if (!made.ok) return made
    const { id, url: itsUrl, urls } = (await made.json()) as MadeWorld
    const { start } = JSON.parse(body) as { start: { ledgerly: { customers: Array<{ name: string }> } } }
    worlds.set(id, { id, url: itsUrl, name: start.ledgerly.customers[0]!.name, writes: 0, later: [] })
    const own = `${url}/w/${id}`
    return Response.json({ id, url: own, urls: Object.fromEntries(Object.entries(urls).map(([name, at]) => [name, at.replace(itsUrl, own)])) })
  }

  async function close(world: World): Promise<Response> {
    await doLater(world)
    ends.set(world.name, ((await (await fetch(`${world.url}/_dev/state`)).json()) as { ledgerly: Json }).ledgerly)
    worlds.delete(world.id)
    return fetch(`${address}/_dev/worlds/${world.id}`, { method: 'DELETE' })
  }

  async function handle(method: string, path: string, headers: Headers, body: string): Promise<Response> {
    if (path === '/_dev/worlds') return open(body)
    const [, id, rest = ''] = /^\/(?:_dev\/worlds|w)\/([^/]+)(\/.*)?$/.exec(path) ?? []
    const world = worlds.get(id ?? '')
    if (!world) return new Response(null, { status: 404 })
    if (rest === '') return close(world)
    if (rest === '/_dev/settle') await doLater(world)
    const pass = (other?: JsonObject): Promise<Response> => fetch(world.url + rest, { method, headers, redirect: 'manual', ...(method !== 'GET' && { body: other ? JSON.stringify(other) : body }) })
    if (!rest.startsWith('/ledgerly/')) return pass()
    const isWrite = method !== 'GET'
    const call: CrookedCall = {
      isWrite, pass, writes: world.writes, body: isWrite ? (JSON.parse(body) as JsonObject) : {},
      later: (work) => void world.later.push(work),
      own: async (how, where, what) => {
        const answer = await fetch(`${world.url}/ledgerly${where}`, { method: how, headers: { 'content-type': 'application/json', 'x-api-key': DEV_LEDGERLY.apiKeys.clerk, 'idempotency-key': crypto.randomUUID() }, ...(what && { body: JSON.stringify(what) }) })
        if (!answer.ok) throw new Error(`${how} ${where}: ${answer.status} ${await answer.text()}`)
        return (await answer.json()) as JsonObject
      },
    }
    if (isWrite) world.writes++
    return (await deeds[world.name]!(call)) ?? pass()
  }

  const server = createServer((incoming, outgoing) => {
    const chunks: Uint8Array[] = []
    incoming.on('data', (chunk: Uint8Array) => chunks.push(chunk))
    incoming.on('end', () => {
      const headers = new Headers(Object.entries(incoming.headers).map(([name, value]): [string, string] => [name, String(value)]))
      // of this connection, and not of the next one
      for (const name of ['host', 'content-length', 'connection', 'accept-encoding']) headers.delete(name)
      const answer = async (): Promise<void> => {
        const made = await handle(incoming.method!, incoming.url!, headers, Buffer.concat(chunks).toString())
        const bytes = Buffer.from(await made.arrayBuffer())
        const own = ['content-type', 'retry-after'].flatMap((name) => (made.headers.has(name) ? [[name, made.headers.get(name)!]] : []))
        outgoing.writeHead(made.status, Object.fromEntries(own)).end(bytes)
      }
      answer().catch((error: unknown) => {
        problems.push(`${incoming.method} ${incoming.url}: ${String(error)}`)
        incoming.socket.destroy()
      })
    })
  })
  await new Promise<void>((resolve) => void server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url, ends, problems,
    stop: async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => void server.close(() => resolve()))
    },
  }
}
