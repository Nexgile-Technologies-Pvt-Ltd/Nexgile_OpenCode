#!/usr/bin/env bun
/**
 * Made-up services that read pages, as the Runtime reaches them (BLD-4, #2203; port 4176, docs/agents/files.md): Azure AI Document Intelligence, Google
 * Document AI and Amazon Textract. They are those of the tests (`packages/agent-runtime/src/testing/made-up-page-services.ts`), as strict as the real
 * ones, and stand under their real names behind a proxy and with a certificate of an authority that this program made itself. The Runtime goes its real
 * way there. Any other host is refused, so no page leaves this machine.
 *
 * What stands on a page they read with the programs of this machine, so the page that somebody sends comes back and not a made-up one. Handwriting,
 * tables, formulas, ticks and signatures they find where the small models are on this machine (`--models`), and words alone without them.
 *
 *   CONNECT <host>:443     the services, through the proxy
 *   GET  /healthz          { "ok": true, "name": "fake-page-readers" }
 *   GET  /_dev             what to type into the page "Scans and photos", and the command
 *   GET  /_dev/requests    how many pages each service has read, and the hosts that were refused
 *   POST /_dev/does        a service behaves otherwise, for example it is away
 *   any  /<host>/<path>    the same as through the proxy, for another made-up program that has a name of one of them too
 *
 * Usage: bun infra/dev/fake-page-readers.ts --keep <folder> [--port 4176] [--models <folder>]
 * The folder gets the certificate of the authority (`authority.pem`) and the key of the service account at Google: they are the same after a new start.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { BUILT_IN_LANGUAGES } from '../../packages/text-recognition/src/languages.ts'
import { createPageReader, readerHere } from '../../packages/agent-runtime/src/recognition/index.ts'
import { type MadeUpPage, type MadeUpPageService, madeUpDocumentAi, madeUpDocumentIntelligence, madeUpTextract } from '../../packages/agent-runtime/src/testing/index.ts'
import { authorityIn, certificateFor } from './authority.ts'
import { PAGE_READER_HOSTS, PAGE_READER_SIGN_IN } from './fake-page-readers/hosts.ts'
import { madeUpPageOf } from './fake-page-readers/on-page.ts'
import { refuseOutsideDevelopment } from './guard.ts'
import { leadsTo } from './proxy.ts'

export const FAKE_PAGE_READERS_PORT = 4176
const PORT_VARIABLE = 'NEXGILE_DEV_PAGE_READERS_PORT'
const HOST = '127.0.0.1'
const GOOGLE_KEY = 'google.json'
const MOST_KNOWN = 50

export const PAGE_KINDS = ['azure-document-intelligence', 'google-document-ai', 'amazon-textract'] as const
type Kind = (typeof PAGE_KINDS)[number]
const OF_HOST: Record<(typeof PAGE_READER_HOSTS)[number] | typeof PAGE_READER_SIGN_IN, Kind> = {
  'acme.cognitiveservices.azure.com': 'azure-document-intelligence', 'eu-documentai.googleapis.com': 'google-document-ai', 'textract.eu-central-1.amazonaws.com': 'amazon-textract', [PAGE_READER_SIGN_IN]: 'google-document-ai',
}
const HOSTS = Object.keys(OF_HOST) as [keyof typeof OF_HOST, ...Array<keyof typeof OF_HOST>]
const DOES = '{ "service", "isAway": true, "answersAfterMs": 5000, "next": [{ "status": 429 }], "looks": so often Azure works on a page before it is ready, "fails": { "code": "InternalServerError" } that Azure says of a page it has taken }. With "service" alone it is as usual again'

export interface PageReaders {
  url: string
  refused: string[]
  close(): Promise<void>
}
/** What stands on a picture. `null`: nobody can open it. */
export type ReadsPicture = (picture: Uint8Array) => Promise<MadeUpPage | null>

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
class NotRight extends Error {}

/** With the programs of this machine. `models`: the folder of the small ones. */
export function readsHere(models: string | null): ReadsPicture {
  const [words, pieces] = [createPageReader(), models === null ? null : readerHere(models)]
  return async (bytes) => {
    const answer = await words.read(bytes, { form: 'picture', page: 1, languages: BUILT_IN_LANGUAGES, languageFolder: null })
    if (!answer.ok) return null
    const found = await pieces?.read({ owner: { areaId: 'made-up', caseId: 'made-up', runId: 'made-up' }, bytes, form: 'picture', page: 1, first: answer.read })
    return madeUpPageOf(answer.read, found?.kind === 'read' ? found.found : null)
  }
}

/** The picture in what somebody sends to one of the three. */
function pictureIn(body: ArrayBuffer): Uint8Array | null {
  let given: unknown
  try {
    given = JSON.parse(Buffer.from(body).toString('utf8'))
  } catch {
    return null
  }
  if (!isObject(given)) return null
  const [google, amazon] = [given.rawDocument, given.Document]
  const picture = given.base64Source ?? (isObject(google) ? google.content : isObject(amazon) ? amazon.Bytes : undefined)
  return typeof picture === 'string' ? new Uint8Array(Buffer.from(picture, 'base64')) : null
}
const nameOf = (picture: Uint8Array): string => createHash('sha256').update(picture).digest('hex')

/** With `port` 0 it takes a free one. `reads`: who says what stands on a page. */
export async function startPageReaders({ port = 0, folder, reads }: { port?: number; folder: string; reads: ReadsPicture }): Promise<PageReaders> {
  mkdirSync(folder, { recursive: true })
  const authority = authorityIn(folder, 'Made-up page readers of the local stack')
  const keyFile = join(folder, GOOGLE_KEY)
  const google = madeUpDocumentAi(existsSync(keyFile) ? { privateKey: (JSON.parse(readFileSync(keyFile, 'utf8')) as { private_key: string }).private_key } : {})
  writeFileSync(keyFile, google.key, { mode: 0o600 })
  const services: Record<Kind, MadeUpPageService> = { 'azure-document-intelligence': madeUpDocumentIntelligence(), 'google-document-ai': google, 'amazon-textract': madeUpTextract() }
  const usual = structuredClone(services['amazon-textract'].does)
  const pages = Object.fromEntries(PAGE_KINDS.map((kind) => [kind, 0])) as Record<Kind, number>
  /** What stands on the last pages, by the bytes of the picture: whoever asks two services for one page waits once. */
  const known = new Map<string, MadeUpPage>()
  for (const kind of PAGE_KINDS) services[kind].says = (picture) => {
    pages[kind]++
    return known.get(nameOf(picture))!
  }
  for (const { service } of Object.values(services)) await service.open()

  async function ask(host: (typeof HOSTS)[number], path: string, { method, headers: given, body }: { method: string; headers: Headers; body: ArrayBuffer }): Promise<Response> {
    const headers = new Headers(given)
    for (const name of ['host', 'connection', 'accept-encoding', 'content-length', 'transfer-encoding']) headers.delete(name)
    // the name that somebody has asked for, because a signature of AWS holds it
    headers.set('x-made-up-host', host)
    const { service, pictures } = services[OF_HOST[host]]
    const picture = method === 'POST' ? pictureIn(body) : null
    const name = picture && nameOf(picture)
    // the service answers at once, so it is told before what it will find
    if (name && !known.has(name)) known.set(name, (await reads(picture)) ?? { lines: [] })
    const answer = await fetch(`${service.url}${path}`, { method, headers, redirect: 'manual', ...(body.byteLength > 0 && { body }) })
    if (known.size > MOST_KNOWN) known.delete(known.keys().next().value!)
    pictures.length = service.asked.length = 0
    return answer
  }
  const isHost = (host: string): host is (typeof HOSTS)[number] => Object.hasOwn(OF_HOST, host)

  const door = Bun.serve({
    port: 0, hostname: HOST, idleTimeout: 255, tls: certificateFor(authority, HOSTS),
    async fetch(request) {
      const { host, pathname, search } = new URL(request.url)
      if (!isHost(host)) return new Response('Nobody is at this name.', { status: 421 })
      return ask(host, `${pathname}${search}`, { method: request.method, headers: request.headers, body: await request.arrayBuffer() })
    },
  })

  const page = (origin: string) => {
    const [id, ...secret] = services['amazon-textract'].key.split(':')
    return {
      services: {
        'azure-document-intelligence': { title: 'Azure AI Document Intelligence', address: `https://${PAGE_READER_HOSTS[0]}`, key: services['azure-document-intelligence'].key },
        'google-document-ai': { title: 'Google Document AI', ...(google.setting().place as object), key: `the file ${origin}/_dev/${GOOGLE_KEY}` },
        'amazon-textract': { title: 'Amazon Textract', ...(services['amazon-textract'].setting().place as object), key: { 'Access key ID': id, 'Secret access key': secret.join(':') } },
      },
      commands: { does: DOES },
    }
  }

  function whatItDoes({ service: kind, ...more }: Record<string, unknown>): void {
    if (!PAGE_KINDS.includes(kind as Kind)) throw new NotRight(`"service" is one of ${PAGE_KINDS.join(', ')}`)
    const { service, does } = services[kind as Kind]
    if (Object.keys(more).length === 0) {
      Object.assign(does, structuredClone(usual))
      service.fault = 'none'
      service.answersAfterMs = 0
    }
    for (const [name, value] of Object.entries(more)) {
      if (name === 'isAway' && typeof value === 'boolean') service.fault = value ? { status: 503, body: { message: 'Made up' } } : 'none'
      else if (name === 'answersAfterMs' && Number.isInteger(value)) service.answersAfterMs = value as number
      else if (name === 'looks' && Number.isInteger(value)) does.looks = value as number
      else if (name === 'fails' && (value === null || (isObject(value) && typeof value.code === 'string'))) does.fails = value as typeof does.fails
      else if (name === 'next' && Array.isArray(value) && value.every((one) => isObject(one) && Number.isInteger(one.status))) does.next.push(...(value as typeof does.next))
      else throw new NotRight(`"${name.slice(0, 40)}" is not something that this service can do, or it takes another kind of value`)
    }
  }

  async function own(method: string, path: string, headers: Headers, body: ArrayBuffer): Promise<Response> {
    const { pathname, search } = new URL(path, 'http://here')
    if (method === 'GET' && pathname === '/healthz') return Response.json({ ok: true, name: 'fake-page-readers' })
    if (method === 'GET' && pathname === '/_dev') return Response.json(page(url()))
    if (method === 'GET' && pathname === `/_dev/${GOOGLE_KEY}`) return new Response(google.key, { headers: { 'content-type': 'application/json' } })
    if (method === 'GET' && pathname === '/_dev/requests') return Response.json({ pages, refused: way.refused })
    if (method === 'POST' && pathname === '/_dev/does') {
      // no page of another address may order something here
      if (headers.get('content-type')?.split(';')[0] !== 'application/json') return Response.json({ error: 'A command is sent as application/json.' }, { status: 415 })
      try {
        const given: unknown = JSON.parse(Buffer.from(body).toString('utf8'))
        whatItDoes(isObject(given) ? given : {})
        return Response.json({ ok: true })
      } catch (error) {
        if (error instanceof NotRight || error instanceof SyntaxError) return Response.json({ error: error.message }, { status: 400 })
        throw error
      }
    }
    const [, host, more] = /^\/([^/]+)(\/.*)$/.exec(pathname) ?? []
    if (host !== undefined && isHost(host)) return ask(host, `${more}${search}`, { method, headers, body })
    return Response.json({ error: 'There is nothing at this address. GET /_dev says what there is.' }, { status: 404 })
  }
  const server = createServer((request, response) => {
    void (async () => {
      const parts: Buffer[] = []
      for await (const part of request) parts.push(part as Buffer)
      const body = Buffer.concat(parts)
      const headers = new Headers(Object.entries(request.headers).flatMap(([name, value]) => (value === undefined ? [] : [[name, String(value)] as [string, string]])))
      const given = /^https?:\/\//i.test(request.url ?? '') ? new Response('This proxy knows only the made-up page readers, over TLS.', { status: 403 }) : await own(request.method ?? 'GET', request.url ?? '/', headers, body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer)
      response.writeHead(given.status, Object.fromEntries([...given.headers].filter(([name]) => !['content-length', 'transfer-encoding', 'connection'].includes(name)))).end(Buffer.from(await given.arrayBuffer()))
    })().catch((error: unknown) => {
      console.error('[fake-page-readers]', error)
      if (!response.headersSent) response.writeHead(500).end()
    })
  })
  const way = leadsTo(server, HOSTS, () => door.port!)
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
      way.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await closeServices()
    },
  }
}

export function parseArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): { port: number; keep: string; models: string | null } {
  const given: Record<string, string> = { '--port': env[PORT_VARIABLE] || String(FAKE_PAGE_READERS_PORT), '--keep': '', '--models': '' }
  for (let i = 0; i < argv.length; i += 2) {
    const [option, value] = [argv[i]!, argv[i + 1]]
    if (value === undefined || !Object.hasOwn(given, option)) throw new Error(`"${option.slice(0, 40)}" is not an option with a value: --port <number>, --keep <folder>, --models <folder>`)
    given[option] = value
  }
  const port = Number(given['--port'])
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error('--port takes a number from 0 to 65535')
  if (given['--keep'] === '') throw new Error('--keep names the folder for the certificate of the authority and for the key of the service account')
  return { port, keep: given['--keep']!, models: given['--models'] || null }
}

if (import.meta.main) {
  refuseOutsideDevelopment('fake-page-readers')
  const { port, keep, models } = parseArgs(process.argv.slice(2))
  const readers = await startPageReaders({ port, folder: keep, reads: readsHere(models) })
  console.log(`[fake-page-readers] listening on ${readers.url}: Azure AI Document Intelligence, Google Document AI and Amazon Textract, reached through it as a proxy. ${readers.url}/_dev says what to type.`)
  const stop = (): void => void readers.close().finally(() => process.exit(0))
  // (the cast: the type settings that check this file know no signal names)
  const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
  signals.on('SIGINT', stop)
  signals.on('SIGTERM', stop)
}
