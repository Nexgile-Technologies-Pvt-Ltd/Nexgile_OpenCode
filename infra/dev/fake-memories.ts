#!/usr/bin/env bun
/**
 * Made-up memory services of three clouds, Mem0, Supermemory, the own one of a company, and an MCP server with tools for a memory, as the Runtime reaches
 * them (REM-1, #2165, and REM-2, #2166; port 4173, docs/agents/memory.md): Amazon Bedrock AgentCore, Azure AI Foundry, Vertex AI Memory Bank with its
 * Sessions, Mem0, Supermemory, a service that does what docs/agents/own-memory-service.md describes, and a server that knows nothing of the Runtime. They are those of the tests (`packages/agent-runtime/src/testing`), as strict as the real ones, under
 * their real names behind a proxy and with a certificate of an authority that this program made itself. The Runtime goes its real way there. Any other
 * host is refused, so nothing leaves this machine.
 *
 *   CONNECT <host>:443     the services, through the proxy
 *   GET  /healthz          { "ok": true, "name": "fake-memories" }
 *   GET  /_dev             what to type into the page "Where memories lie", and the commands
 *   GET  /_dev/kept        every entry and every conversation that stands there, as somebody sees them in the pages of the cloud
 *   GET  /_dev/requests    how often each service was asked, and the hosts that were refused
 *   POST /_dev/<command>   changes something there: `does`, `change`, `delete`, `say`
 *   any  /<host>/<path>    the same as through the proxy, for another made-up program that has a name of one of them too
 *
 * Usage: bun infra/dev/fake-memories.ts --keep <folder> [--port 4173] [--pages http://127.0.0.1:4176]
 * With `--pages` it passes on a sign-in at Google that is for the made-up services that read pages (`fake-page-readers.ts`).
 * The folder gets the certificate of the authority (`authority.pem`), the key of the service account at Google, and what is kept in the services: all
 * of it is there again after a new start.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { MADE_UP_FOUNDRY_CLIENT, madeUpAgentCore, madeUpFoundry, madeUpMem0, madeUpMemoryBank, madeUpOwnMemory, type MadeUpOwnOptions, madeUpSupermemory, madeUpToolsMemory, type MadeUpToolsOptions } from '../../packages/agent-runtime/src/testing/index.ts'
import { authorityIn, certificateFor } from './authority.ts'
import { MEMORY_HOSTS, MEMORY_SIGN_IN_HOSTS } from './fake-memories/hosts.ts'
import { PAGE_READER_PROJECT } from './fake-page-readers/hosts.ts'
import { isForProject } from './google-token.ts'
import { refuseOutsideDevelopment } from './guard.ts'
import { leadsTo } from './proxy.ts'

export const FAKE_MEMORIES_PORT = 4173
const PORT_VARIABLE = 'NEXGILE_DEV_MEMORIES_PORT'
const HOST = '127.0.0.1'
const GOOGLE_KEY = 'google.json'
const STATE = 'kept.json'
const MEM0_KEY = 'm0-made-up-key'

export const KINDS = ['agentcore', 'azurefoundry', 'vertex', 'mem0', 'supermemory', 'own', 'mcp'] as const
type Kind = (typeof KINDS)[number]
const OF_HOST: Record<(typeof MEMORY_HOSTS)[number] | (typeof MEMORY_SIGN_IN_HOSTS)[number], Kind> = {
  'bedrock-agentcore.eu-central-1.amazonaws.com': 'agentcore', 'acme.services.ai.azure.com': 'azurefoundry', 'europe-west4-aiplatform.googleapis.com': 'vertex', 'api.mem0.ai': 'mem0',
  'api.supermemory.ai': 'supermemory', 'memory.acme.example': 'own', 'tools.acme.example': 'mcp',
  'login.microsoftonline.com': 'azurefoundry', 'oauth2.googleapis.com': 'vertex',
}

const COMMANDS = {
  does: `{ "service": ${KINDS.map((kind) => `"${kind}"`).join(' | ')}, "isAway": true, "answersAfterMs": 5000, "showsLateMs", "listsLateMs", "changesLateMs", "deletesLateMs", "listsDeletedMs": a time, "joins", "findsNothing", "isFull": true, "next": [{ "status": 500 }] }: what the service does from now on. "own" also "mixesOwners": true and "takesAnyKey": true, and "mcp" also "forgetsEverybody": true and "takesAnyKey": true, which "Try it again" finds. Without anything beside "service" it does again what it should`,
  change: '{ "service", "id", "text" }: somebody writes another text over there',
  delete: '{ "service", "id" }: somebody deletes an entry over there',
  say: '{ "conversation": its name there, "author": "support_bot", "text" }: another agent adds a message to a conversation at Vertex AI Sessions',
} as const

export interface Memories {
  url: string
  refused: string[]
  close(): Promise<void>
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
class NotRight extends Error {}
const textOf = (value: unknown, name: string): string => {
  if (typeof value !== 'string' || value === '') throw new NotRight(`"${name}" is a text`)
  return value
}

/** With `port` 0 it takes a free one. `pages`: where `fake-page-readers.ts` listens. */
export async function startMemories({ port = 0, folder, pages = null }: { port?: number; folder: string; pages?: string | null }): Promise<Memories> {
  mkdirSync(folder, { recursive: true })
  const authority = authorityIn(folder, 'Made-up memory services of the local stack')
  const keyFile = join(folder, GOOGLE_KEY)
  const google = madeUpMemoryBank(existsSync(keyFile) ? { privateKey: (JSON.parse(readFileSync(keyFile, 'utf8')) as { private_key: string }).private_key } : {})
  writeFileSync(keyFile, google.key, { mode: 0o600 })
  const ofOwn: MadeUpOwnOptions = {}
  const ofTools: MadeUpToolsOptions = {}
  /** What two of them can do wrong beside what all can. */
  const wrongs: Partial<Record<Kind, { options: Record<string, unknown>; names: readonly string[] }>> = {
    own: { options: ofOwn as Record<string, unknown>, names: ['mixesOwners', 'takesAnyKey'] },
    mcp: { options: ofTools as Record<string, unknown>, names: ['forgetsEverybody', 'takesAnyKey'] },
  }
  const services = { agentcore: madeUpAgentCore(), azurefoundry: madeUpFoundry(), vertex: google, mem0: madeUpMem0({ keys: { [MEM0_KEY]: 'made-up' } }), supermemory: madeUpSupermemory(), own: madeUpOwnMemory(ofOwn), mcp: madeUpToolsMemory(ofTools) }

  // what stands there is there again after a new start, as at a real service
  const kept: Record<Kind | 'talks', Map<string, unknown>> = { agentcore: services.agentcore.kept, azurefoundry: services.azurefoundry.kept, vertex: google.kept, mem0: services.mem0.memories, supermemory: services.supermemory.kept, own: services.own.kept, mcp: services.mcp.kept, talks: google.talks.all }
  const stateFile = join(folder, STATE)
  if (existsSync(stateFile)) for (const [name, all] of Object.entries(JSON.parse(readFileSync(stateFile, 'utf8')) as Record<string, Array<[string, unknown]>>)) for (const [id, one] of all) kept[name as Kind]?.set(id, one)
  const save = (): void => {
    clearTimeout(saving)
    saving = undefined
    writeFileSync(stateFile, JSON.stringify(Object.fromEntries(Object.entries(kept).map(([name, all]) => [name, [...all]]))), { mode: 0o600 })
  }
  let saving: ReturnType<typeof setTimeout> | undefined
  for (const { service } of Object.values(services)) await service.open()

  const ask = async (host: string, path: string, { method, headers: given, body }: { method: string; headers: Headers; body: ArrayBuffer }): Promise<Response> => {
    const headers = new Headers(given)
    for (const name of ['host', 'connection', 'accept-encoding', 'content-length', 'transfer-encoding']) headers.delete(name)
    // the name that somebody has asked for, because a signature of AWS holds it
    headers.set('x-made-up-host', host)
    if (pages !== null && isForProject(PAGE_READER_PROJECT, host, body)) return fetch(`${pages}/${host}${path}`, { method, headers, redirect: 'manual', body }).catch(() => new Response('Nobody answers at this address.', { status: 502 }))
    const { service } = services[OF_HOST[host as keyof typeof OF_HOST]]
    const answer = await fetch(`${service.url}${path}`, { method, headers, redirect: 'manual', ...(body.byteLength > 0 && { body }) })
    if (method !== 'GET') saving ??= setTimeout(save, 500)
    return answer
  }

  const door = Bun.serve({
    port: 0, hostname: HOST, idleTimeout: 60, tls: certificateFor(authority, [...MEMORY_HOSTS, ...MEMORY_SIGN_IN_HOSTS]),
    async fetch(request) {
      const { host, pathname, search } = new URL(request.url)
      if (!Object.hasOwn(OF_HOST, host)) return new Response('Nobody is at this name.', { status: 421 })
      return ask(host, `${pathname}${search}`, { method: request.method, headers: request.headers, body: await request.arrayBuffer() })
    },
  })

  const page = (origin: string) => ({
    services: {
      agentcore: { title: 'Bedrock AgentCore', ...services.agentcore.setting().place, key: { 'Access key ID': services.agentcore.key.split(':')[0], 'Secret access key': services.agentcore.key.split(':').slice(1).join(':') } },
      azurefoundry: { title: 'Azure AI Foundry', address: services.azurefoundry.setting().address, ...services.azurefoundry.setting().place, key: MADE_UP_FOUNDRY_CLIENT.secret },
      vertex: { title: 'Vertex AI Memory Bank', ...google.setting().place, key: `the file ${origin}/_dev/${GOOGLE_KEY}` },
      mem0: { title: 'Mem0', key: MEM0_KEY },
      supermemory: { title: 'Supermemory', key: services.supermemory.key },
      own: { title: 'Own service', address: services.own.setting().address, key: services.own.key },
      mcp: { title: 'MCP server', address: services.mcp.setting().address, key: services.mcp.key },
    },
    commands: COMMANDS,
  })

  function whatItDoes({ service: kind, ...asked }: Record<string, unknown>): void {
    if (!KINDS.includes(kind as Kind)) throw new NotRight(`"service" is one of ${KINDS.join(', ')}`)
    const { service, does } = services[kind as Kind]
    const usual = kind === 'mem0' ? madeUpMem0().does : madeUpAgentCore().does
    if (Object.keys(asked).length === 0) {
      Object.assign(does, usual)
      for (const name of wrongs[kind as Kind]?.names ?? []) wrongs[kind as Kind]!.options[name] = false
      service.fault = 'none'
      service.answersAfterMs = 0
    }
    for (const [name, value] of Object.entries(asked)) {
      if (name === 'isAway' && typeof value === 'boolean') service.fault = value ? { status: 503, body: { message: 'Made up' } } : 'none'
      else if (name === 'answersAfterMs' && typeof value === 'number') service.answersAfterMs = value
      else if (wrongs[kind as Kind]?.names.includes(name) && typeof value === 'boolean') wrongs[kind as Kind]!.options[name] = value
      else if (name === 'next' && Array.isArray(value) && value.every((one) => isObject(one) && Number.isInteger(one.status))) does.next.push(...(value as typeof does.next))
      else if (name !== 'next' && Object.hasOwn(usual, name) && typeof value === typeof usual[name as keyof typeof usual] && typeof value !== 'object') Object.assign(does, { [name]: value })
      else throw new NotRight(`"${name.slice(0, 40)}" is not something that this service can do, or it takes another kind of value`)
    }
  }

  function command(name: string, body: Record<string, unknown>): object {
    if (name === 'does') {
      whatItDoes(body)
      return { ok: true }
    }
    if (name === 'say') {
      const conversation = textOf(body.conversation, 'conversation')
      if (!google.talks.all.has(conversation)) throw new NotRight('There is no such conversation at Vertex AI Sessions')
      return { ok: true, id: google.talks.say(conversation, { author: textOf(body.author, 'author'), text: textOf(body.text, 'text') }) }
    }
    if (name !== 'change' && name !== 'delete') throw new NotRight('GET /_dev says which commands there are')
    if (!KINDS.includes(body.service as Kind)) throw new NotRight(`"service" is one of ${KINDS.join(', ')}`)
    const one = kept[body.service as Kind].get(textOf(body.id, 'id')) as { text?: string; memory?: string; goneAt: number | null } | undefined
    if (!one) throw new NotRight('There is no such entry')
    if (name === 'delete') one.goneAt = Date.now()
    else if (body.service === 'mem0') one.memory = textOf(body.text, 'text')
    // whoever corrects the text there leaves the last line, which the Runtime has written
    else one.text = `${textOf(body.text, 'text')}${/\n\[nexgile:[^\]]*\]$/.exec(one.text ?? '')?.[0] ?? ''}`
    return { ok: true }
  }

  const own = async (method: string, path: string, headers: Headers, body: ArrayBuffer): Promise<Response> => {
    const { pathname, search } = new URL(path, 'http://here')
    if (method === 'GET' && pathname === '/healthz') return Response.json({ ok: true, name: 'fake-memories' })
    if (method === 'GET' && pathname === '/_dev') return Response.json(page(url()))
    if (method === 'GET' && pathname === `/_dev/${GOOGLE_KEY}`) return new Response(google.key, { headers: { 'content-type': 'application/json' } })
    if (method === 'GET' && pathname === '/_dev/kept') {
      const entries = { ...Object.fromEntries((['agentcore', 'azurefoundry', 'vertex', 'supermemory', 'own', 'mcp'] as const).map((kind) => [kind, services[kind].shown().map(({ id, text, place }) => ({ id, text, place }))])), mem0: services.mem0.shown().map(({ id, memory, user_id, agent_id, app_id }) => ({ id, text: memory, place: user_id ?? agent_id ?? app_id })) }
      return Response.json({ entries, conversations: google.talks.shown().map(({ id, userId, labels }) => ({ id, person: userId, labels, messages: google.talks.read(id) })) })
    }
    if (method === 'GET' && pathname === '/_dev/requests') return Response.json({ asked: Object.fromEntries(KINDS.map((kind) => [kind, services[kind].service.asked.length])), refused: way.refused })
    if (method === 'POST' && pathname.startsWith('/_dev/')) {
      // no page of another address may order something here
      if (headers.get('content-type')?.split(';')[0] !== 'application/json') return Response.json({ error: 'A command is sent as application/json.' }, { status: 415 })
      try {
        const given: unknown = JSON.parse(Buffer.from(body).toString('utf8'))
        const answer = command(pathname.slice('/_dev/'.length), isObject(given) ? given : {})
        saving ??= setTimeout(save, 500)
        return Response.json(answer)
      } catch (error) {
        if (error instanceof NotRight || error instanceof SyntaxError) return Response.json({ error: error.message }, { status: 400 })
        throw error
      }
    }
    const [, host, more] = /^\/([^/]+)(\/.*)$/.exec(pathname) ?? []
    if (host !== undefined && Object.hasOwn(OF_HOST, host)) return ask(host, `${more}${search}`, { method, headers, body })
    return Response.json({ error: 'There is nothing at this address. GET /_dev says what there is.' }, { status: 404 })
  }
  const server = createServer((request, response) => {
    void (async () => {
      const parts: Buffer[] = []
      for await (const part of request) parts.push(part as Buffer)
      const body = Buffer.concat(parts)
      const headers = new Headers(Object.entries(request.headers).flatMap(([name, value]) => (value === undefined ? [] : [[name, String(value)] as [string, string]])))
      const given = /^https?:\/\//i.test(request.url ?? '') ? new Response('This proxy knows only the made-up memory services, over TLS.', { status: 403 }) : await own(request.method ?? 'GET', request.url ?? '/', headers, body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer)
      response.writeHead(given.status, Object.fromEntries([...given.headers].filter(([name]) => !['content-length', 'transfer-encoding', 'connection'].includes(name)))).end(Buffer.from(await given.arrayBuffer()))
    })().catch((error: unknown) => {
      console.error('[fake-memories]', error)
      if (!response.headersSent) response.writeHead(500).end()
    })
  })
  const way = leadsTo(server, [...MEMORY_HOSTS, ...MEMORY_SIGN_IN_HOSTS], () => door.port!)
  const url = (): string => `http://${HOST}:${(server.address() as AddressInfo).port}`
  const closeServices = async (): Promise<void> => void (await Promise.all([door.stop(true), ...Object.values(services).map(({ service }) => service.close())]))
  try {
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, HOST, resolve))
  } catch (error) {
    await closeServices()
    throw error
  }
  return {
    url: url(), refused: way.refused,
    async close() {
      save()
      way.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await closeServices()
    },
  }
}

export function parseArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): { port: number; keep: string; pages: string | null } {
  let port = Number(env[PORT_VARIABLE] || FAKE_MEMORIES_PORT)
  let keep = ''
  let pages: string | null = null
  for (let i = 0; i < argv.length; i += 2) {
    const [option, value] = [argv[i]!, argv[i + 1]]
    if (value === undefined || !['--port', '--keep', '--pages'].includes(option)) throw new Error(`"${option.slice(0, 40)}" is not an option with a value: --port <number>, --keep <folder>, --pages <address>`)
    if (option === '--port') port = Number(value)
    else if (option === '--pages') pages = value.replace(/\/+$/, '')
    else keep = value
  }
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error('--port takes a number from 0 to 65535')
  if (keep === '') throw new Error('--keep names the folder for the certificate of the authority and for what is kept in the services')
  if (pages !== null && !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(pages)) throw new Error('--pages is where the made-up page readers of this machine listen, such as http://127.0.0.1:4176')
  return { port, keep, pages }
}

if (import.meta.main) {
  refuseOutsideDevelopment('fake-memories')
  const { port, keep, pages } = parseArgs(process.argv.slice(2))
  const memories = await startMemories({ port, folder: keep, pages })
  console.log(`[fake-memories] listening on ${memories.url}: Bedrock AgentCore, Azure AI Foundry, Vertex AI Memory Bank, Mem0, Supermemory and the own service of a company, reached through it as a proxy. ${memories.url}/_dev says what to type.`)
  const stop = (): void => void memories.close().finally(() => process.exit(0))
  // (the cast: the type settings that check this file know no signal names)
  const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
  signals.on('SIGINT', stop)
  signals.on('SIGTERM', stop)
}
