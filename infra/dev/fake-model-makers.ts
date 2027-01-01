#!/usr/bin/env bun
/**
 * The makers of models that are ready to choose (BLD-1, #2200; port 4175), as the Runtime reaches them: the strict copies of
 * `packages/agent-runtime/src/testing/made-up-makers.ts` under the real names of the makers, behind a proxy and with a certificate of an authority that this program
 * made itself. So on the page "Add a provider" of the Console nothing but a key is missing, as with the real ones. Any other host is refused, so nothing leaves this
 * machine. The models play the agents of the examples, as the scripted model on port 4152 does.
 *
 *   CONNECT api.groq.com:443    the makers, through the proxy
 *   GET  /healthz               { "ok": true, "name": "fake-model-makers" }
 *   GET  /_dev                  each maker with its key and its models, what is on its bill, and the commands
 *   POST /_dev/trouble          { "maker": "groq", "what": ["limit", "overloaded"] }: what its next requests get
 *   POST /_dev/list             { "maker": "groq", "status": 404 }: it gives no list. { "maker": "groq", "more": 1000 }: so many models more. { "maker": "groq" }: as before
 *
 * Usage: bun infra/dev/fake-model-makers.ts --keep <folder> [--port 4175]
 * The folder gets the certificate of the authority (`authority.pem`), which stays the same over starts.
 */
import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { MAKER_IDS, makerAt, type MakerId, makerOf } from '../../packages/agent-spec/src/model-makers/index.ts'
import { type AskedOfMaker, goodAtItsTest, type MadeUpAnswer, type MadeUpMakers, madeUpModelsOf, startMakers, TROUBLES } from '../../packages/agent-runtime/src/testing/made-up-makers.ts'
import { authorityIn, certificateFor } from './authority.ts'
import { MODEL_MAKER_HOSTS } from './fake-model-makers/hosts.ts'
import { refuseOutsideDevelopment } from './guard.ts'
import { playMadeUpAgents } from './made-up-agents.ts'
import { leadsTo } from './proxy.ts'

export const FAKE_MODEL_MAKERS_PORT = 4175
const PORT_VARIABLE = 'NEXGILE_DEV_MODEL_MAKERS_PORT'
const HOST = '127.0.0.1'

/** As the scripted model plays the agents of the examples. */
export function playedBy(asked: AskedOfMaker): MadeUpAnswer {
  const test = goodAtItsTest(asked)
  if (test) return test
  const turn = playMadeUpAgents(asked.chat as Parameters<typeof playMadeUpAgents>[0])
  if (!turn) return { text: 'Hello from a made-up model.' }
  return { ...(turn.content !== undefined && { text: turn.content }), ...(turn.toolCalls && { calls: turn.toolCalls.map(({ name, arguments: input }) => ({ name, input: input ?? {} })) }) } as MadeUpAnswer
}

export interface ModelMakers {
  makers: MadeUpMakers
  /** The address of the proxy, and of what stands under its own name. */
  url: string
  /** Hosts that somebody wanted to reach through it and that are none of its own. */
  refused: string[]
  close(): Promise<void>
}

/** With `port` 0 it takes a free one. In `folder` it keeps its authority. */
export async function startModelMakers({ port = 0, folder }: { port?: number; folder: string }): Promise<ModelMakers> {
  mkdirSync(folder, { recursive: true })
  const authority = authorityIn(folder, 'Made-up makers of models of the local stack')
  const makers = await startMakers()
  makers.otherwise = playedBy
  const lists = new Map<MakerId, { status?: number; more?: number }>()
  makers.onList = (maker, usual) => {
    const { status, more = 0 } = lists.get(maker) ?? {}
    if (status !== undefined) return { status, body: { error: { message: 'made up: there is no list here' } } }
    if (more === 0) return undefined
    const name = Array.isArray(usual) ? null : ['data', 'models'].find((one) => Array.isArray((usual as Record<string, unknown>)[one])) ?? null
    const all = (name === null ? usual : (usual as Record<string, unknown>)[name]) as Array<Record<string, unknown>>
    const field = typeof all[0]?.id === 'string' ? 'id' : 'name'
    const others = Array.from({ length: more }, (_, index) => ({ ...all[0]!, [field]: `${String(all[0]![field])}-${String(index + 1).padStart(4, '0')}` }))
    return { status: 200, body: name === null ? [...all, ...others] : { ...(usual as object), [name]: [...all, ...others] } }
  }

  /** A line ends here with the certificate for all names, and the address says which maker is meant. */
  const door = Bun.serve({
    port: 0,
    hostname: HOST,
    idleTimeout: 120,
    tls: certificateFor(authority, MODEL_MAKER_HOSTS),
    async fetch(request) {
      const { origin, pathname, search } = new URL(request.url)
      const headers = new Headers(request.headers)
      for (const name of ['host', 'connection', 'accept-encoding', 'content-length']) headers.delete(name)
      const body = await request.arrayBuffer()
      const there = await fetch(`${makers.origin}/${makerAt(origin)!.maker}${pathname}${search}`, { method: request.method, headers, redirect: 'manual', signal: request.signal, ...(body.byteLength > 0 && { body }) })
      return new Response(there.body, { status: there.status, headers: there.headers })
    },
  })

  const own = (method: string, path: string, isJson: boolean, text: string): Response => {
    const { pathname } = new URL(path, 'http://here')
    if (method === 'GET' && pathname === '/healthz') return Response.json({ ok: true, name: 'fake-model-makers' })
    if (method === 'GET' && pathname === '/_dev') {
      const all = MAKER_IDS.map((id) => ({ maker: id, name: makerOf(id).name, key: makers.keyOf(id), models: madeUpModelsOf(id), billUsd: makers.billOf(id), requests: makers.seen.filter(({ maker }) => maker === id).length }))
      return Response.json({ makers: all, refusedRequests: makers.refused, refusedHosts: way.refused, commands: { trouble: `{ maker, what: [${TROUBLES.join(', ')}] }`, list: '{ maker, status } or { maker, more }' } })
    }
    if (method !== 'POST' || !['/_dev/trouble', '/_dev/list'].includes(pathname)) return Response.json({ error: 'There is nothing at this address. GET /_dev says what there is.' }, { status: 404 })
    // no page of another address may order something here
    if (!isJson) return Response.json({ error: 'A command is sent as application/json.' }, { status: 415 })
    const { maker, what = [], status, more } = JSON.parse(text) as { maker: MakerId; what?: Parameters<MadeUpMakers['plan']>[1][]; status?: number; more?: number }
    if (!MAKER_IDS.includes(maker)) return Response.json({ error: `maker is one of ${MAKER_IDS.join(', ')}` }, { status: 400 })
    if (!Array.isArray(what) || what.some((one) => !(TROUBLES as readonly unknown[]).includes(one))) return Response.json({ error: `what is a list with some of ${TROUBLES.join(', ')}` }, { status: 400 })
    if (pathname === '/_dev/trouble') makers.plan(maker, ...what)
    else lists.set(maker, { ...(status !== undefined && { status }), ...(more !== undefined && { more: Math.min(more, 6_000) }) })
    return Response.json({ ok: true })
  }
  const server = createServer((request, response) => {
    void (async () => {
      const parts: Buffer[] = []
      for await (const part of request) parts.push(part as Buffer)
      const isWay = /^https?:\/\//i.test(request.url ?? '')
      const given = isWay ? new Response('This proxy knows only the made-up makers of models, over TLS.', { status: 403 }) : own(request.method ?? 'GET', request.url ?? '/', request.headers['content-type']?.split(';')[0] === 'application/json', Buffer.concat(parts).toString('utf8'))
      response.writeHead(given.status, { 'content-type': given.headers.get('content-type') ?? 'text/plain', 'cache-control': 'no-store' }).end(Buffer.from(await given.arrayBuffer()))
    })().catch((error: unknown) => {
      console.error('[fake-model-makers]', error)
      if (!response.headersSent) response.writeHead(400).end()
    })
  })
  const way = leadsTo(server, MODEL_MAKER_HOSTS, () => door.port!)
  try {
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, HOST, resolve))
  } catch (error) {
    await door.stop(true)
    await makers.close()
    throw error
  }
  return {
    makers, refused: way.refused,
    url: `http://${HOST}:${(server.address() as AddressInfo).port}`,
    async close() {
      way.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await door.stop(true)
      await makers.close()
    },
  }
}

export function parseArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): { port: number; keep: string } {
  let port = Number(env[PORT_VARIABLE] || FAKE_MODEL_MAKERS_PORT)
  let keep = ''
  for (let i = 0; i < argv.length; i += 2) {
    const [option, value] = [argv[i]!, argv[i + 1]]
    if (value === undefined || !['--port', '--keep'].includes(option)) throw new Error(`"${option.slice(0, 40)}" is not an option with a value: --port <number>, --keep <folder>`)
    if (option === '--port') port = Number(value)
    else keep = value
  }
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error('--port takes a number from 0 to 65535')
  if (keep === '') throw new Error('--keep names the folder for the certificate of the authority')
  return { port, keep }
}

if (import.meta.main) {
  refuseOutsideDevelopment('fake-model-makers')
  const { port, keep } = parseArgs(process.argv.slice(2))
  const running = await startModelMakers({ port, folder: keep })
  console.log(`[fake-model-makers] listening on ${running.url}: ${MAKER_IDS.length} made-up makers of models, reached through it as a proxy. ${running.url}/_dev says their keys and models.`)
  const stop = (): void => void running.close().finally(() => process.exit(0))
  // (the cast: the type settings that check this file know no signal names)
  const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
  signals.on('SIGINT', stop)
  signals.on('SIGTERM', stop)
}
