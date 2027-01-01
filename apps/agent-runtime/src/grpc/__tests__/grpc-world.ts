/** Programs that call a Runtime over gRPC (BLD-11): certificates of a made-up company, the settings, and a client that says what came. */
import { $ } from 'bun'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as grpc from '@grpc/grpc-js'
import { endedCertificate } from '@nexgile/agent-runtime/testing'
import { freePort } from '../../__tests__/free-port.ts'
import type { TestCaller } from '../../__tests__/callers.ts'
import { CALLS, methodPath } from '../calls.ts'
import { decode, encode, namesOf } from '../codec.ts'
import { isStream } from '../reflection.ts'

export type Json = Record<string, any>
export interface Certificate { cert: Buffer; key: Buffer }
/** `signed`: whom the company knows, `strange`: who has a certificate of somebody else, `ended`: whose certificate is over. */
export interface Company {
  folder: string
  ca: Buffer
  server: Certificate
  newServer: Certificate
  erp: Certificate
  letters: Certificate
  till: Certificate
  /** Of the company, and the settings of no test join it to a key. */
  unknown: Certificate
  strange: Certificate
  ended: Certificate
  remove(): Promise<void>
}

export async function company(): Promise<Company> {
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-grpc-'))
  const at = (name: string) => join(folder, name)
  for (const ca of ['ca', 'other-ca']) await $`openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 30 -subj /CN=${ca} -keyout ${at(`${ca}.key`)} -out ${at(`${ca}.pem`)}`.quiet()
  const made = async (name: string, others: string, { ca = 'ca', days = 30, hasEnded = false }: { ca?: string; days?: number; hasEnded?: boolean } = {}): Promise<Certificate> => {
    await writeFile(at(`${name}.ext`), `subjectAltName=${others}\n`)
    await $`openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj /CN=${name} -keyout ${at(`${name}.key`)} -out ${at(`${name}.csr`)}`.quiet()
    if (hasEnded) endedCertificate({ asked: at(`${name}.csr`), key: at(`${name}.key`), out: at(`${name}.pem`), ca: { certificate: at(`${ca}.pem`), key: at(`${ca}.key`) }, more: `subjectAltName = ${others}` })
    else await $`openssl x509 -req -days ${days} -in ${at(`${name}.csr`)} -CA ${at(`${ca}.pem`)} -CAkey ${at(`${ca}.key`)} -CAcreateserial -extfile ${at(`${name}.ext`)} -out ${at(`${name}.pem`)}`.quiet()
    return { cert: await readFile(at(`${name}.pem`)), key: await readFile(at(`${name}.key`)) }
  }
  return {
    folder, ca: await readFile(at('ca.pem')),
    server: await made('server', 'DNS:localhost', { days: 90 }), newServer: await made('new-server', 'DNS:localhost'),
    erp: await made('erp', 'URI:spiffe://acme.test/erp'), letters: await made('letters.acme.test', 'DNS:letters.acme.test'),
    till: await made('till', 'URI:spiffe://acme.test/till'), unknown: await made('unknown', 'URI:spiffe://acme.test/unknown'),
    strange: await made('strange', 'URI:spiffe://acme.test/erp', { ca: 'other-ca' }), ended: await made('ended', 'URI:spiffe://acme.test/erp', { hasEnded: true }),
    remove: () => rm(folder, { recursive: true, force: true }),
  }
}

export interface Port { port: number; health: number }
export const freePorts = async (): Promise<Port> => ({ port: await freePort(), health: await freePort() })

/** The part `grpc` of the settings. `isMutual`: every program shows a certificate. */
export const grpcPart = ({ port, health }: Port, { folder }: Company, { isMutual = false, isPlain = false, programs = [], more = '' }: { isMutual?: boolean; isPlain?: boolean; programs?: string[]; more?: string } = {}): string => `grpc:
  listen: 127.0.0.1:${port}
  tls: ${isPlain ? 'in_front' : `{ certificate: ${folder}/server.pem, key: ${folder}/server.key }`}
  health: 127.0.0.1:${health}
${isMutual ? `  authorities: ${folder}/ca.pem\n` : ''}${programs.length > 0 ? `  programs:\n${programs.map((one) => `    - ${one}\n`).join('')}` : ''}${more}`

/** What a call came to: `code` 0 is good. */
export interface Came {
  code: grpc.status
  words: string
  answer: Json | null
  all: Json[]
  /** Of the metadata at the end: the code, reason and time to wait of the Runtime. */
  trailers: Record<string, string>
  headers: Record<string, string>
  ms: number
}
export interface Sent {
  who?: TestCaller
  ms?: number
  signal?: AbortSignal
  metadata?: Record<string, string>
  /** For the calls that stay open. False: enough, and the call is canceled. */
  onEach?(message: Json, nth: number): boolean | void | Promise<boolean | void>
}

const same = (value: Buffer): Buffer => value
/** What is no text comes as base64. */
const wordsOf = (metadata: grpc.Metadata | undefined): Record<string, string> => Object.fromEntries(Object.entries(metadata?.getMap() ?? {}).map(([name, value]) => [name, typeof value === 'string' ? value : value.toString('base64')]))

/** A program of the company, on one line. */
export class TestClient {
  readonly line: grpc.Client
  constructor(port: number, { ca, certificate, isPlain = false, who, options = {}, address = `localhost:${port}` }: { ca?: Buffer; certificate?: Certificate; isPlain?: boolean; who?: TestCaller; options?: grpc.ClientOptions; address?: string } = {}) {
    this.who = who
    this.line = new grpc.Client(address, isPlain ? grpc.credentials.createInsecure() : grpc.credentials.createSsl(ca ?? null, certificate?.key ?? null, certificate?.cert ?? null), {
      'grpc.max_receive_message_length': -1, 'grpc.max_send_message_length': -1, 'grpc.enable_retries': 0, ...options,
    })
  }
  private readonly who: TestCaller | undefined

  close(): void {
    this.line.close()
  }

  /** `pieces`: what goes in the messages after the first one, for the calls that take a file. */
  async call(name: string, request: Json | Buffer, { who = this.who, ms = 20_000, signal, metadata = {}, onEach }: Sent = {}, pieces: Iterable<Json> | AsyncIterable<Json> = []): Promise<Came> {
    const found = CALLS.find((one) => `${one.service}.${one.name}` === name)!
    const [asks, answers] = namesOf(name)
    const words = new grpc.Metadata()
    for (const [key, value] of Object.entries({ ...(who?.headers.authorization && { authorization: who.headers.authorization }), ...metadata })) words.set(key, value)
    const began = performance.now()
    const came: Came = { code: grpc.status.OK, words: '', answer: null, all: [], trailers: {}, headers: {}, ms: 0 }
    const bytes = Buffer.isBuffer(request) ? request : encode(asks, request)
    const options = { deadline: Date.now() + ms }
    const { asks: isGiven, answers: isStreamed } = isStream(found)
    const { promise: isOver, resolve: done } = Promise.withResolvers<void>()
    {
      const over = (error: grpc.ServiceError | null, value?: Buffer): void => {
        if (error) Object.assign(came, { code: error.code, words: error.details, trailers: wordsOf(error.metadata) })
        else if (value) came.answer = decode(answers, value, { isRequest: false }) as Json
        done()
      }
      if (isGiven) {
        const open = this.line.makeClientStreamRequest(methodPath(found), same, same, words, options, over)
        open.on('metadata', (headers) => (came.headers = wordsOf(headers)))
        signal?.addEventListener('abort', () => open.cancel())
        const write = async (): Promise<void> => {
          open.write(bytes)
          for await (const piece of pieces) if (!open.write(encode(asks, piece)) && !signal?.aborted) await Promise.race([once(open, 'drain'), isOver])
          open.end()
        }
        open.on('error', () => {})
        void write().catch(() => open.cancel())
      } else if (isStreamed) {
        const open = this.line.makeServerStreamRequest(methodPath(found), same, same, bytes, words, options)
        open.on('metadata', (headers) => (came.headers = wordsOf(headers)))
        signal?.addEventListener('abort', () => open.cancel())
        open.on('error', () => {})
        open.on('status', ({ code, details, metadata: at }: grpc.StatusObject) => {
          Object.assign(came, { code, words: details, trailers: wordsOf(at) })
          // what came before it can still wait for a slow reader
          if (code !== grpc.status.OK || open.readableEnded) done()
          else open.once('end', done)
        })
        open.on('data', (value: Buffer) => {
          const message = decode(answers, value, { isRequest: false }) as Json
          came.all.push(message)
          const said = onEach?.(message, came.all.length)
          if (said === false) open.cancel()
          else if (said instanceof Promise) {
            open.pause()
            void said.then((is) => (is === false ? open.cancel() : open.resume()))
          }
        })
      } else {
        const open = this.line.makeUnaryRequest(methodPath(found), same, same, bytes, words, options, over)
        open.on('metadata', (headers) => (came.headers = wordsOf(headers)))
        signal?.addEventListener('abort', () => open.cancel())
      }
    }
    await isOver
    came.ms = performance.now() - began
    return came
  }

  /** The answer of a call that goes well. */
  async good(name: string, request: Json, sent?: Sent, pieces?: Iterable<Json> | AsyncIterable<Json>): Promise<Json> {
    const { code, words, answer } = await this.call(name, request, sent, pieces)
    if (code !== grpc.status.OK) throw new Error(`${name} answers ${grpc.status[code]}: ${words}`)
    return answer!
  }

  /** Whether this program is ready, as often as this changes, until its port is shut or the signal ends. */
  async healthFollowed(signal?: AbortSignal): Promise<string[]> {
    const said: string[] = []
    const open = this.line.makeServerStreamRequest('/grpc.health.v1.Health/Watch', same, same, encode('grpc.health.v1.HealthCheckRequest', {}), new grpc.Metadata())
    signal?.addEventListener('abort', () => open.cancel(), { once: true })
    open.on('data', (value: Buffer) => void said.push(String(decode('grpc.health.v1.HealthCheckResponse', value, { isRequest: false }).status)))
    return await new Promise((done) => open.on('error', () => done(said)).on('end', () => done(said)))
  }

  /** Whether this program is ready, as Kubernetes asks it. */
  /** The services that the interface names when a tool asks (`grpcurl … list`), or the status of the no. */
  async services({ who = this.who ?? null, version = 'v1' }: { who?: TestCaller | null; version?: string } = {}): Promise<string[] | string> {
    const metadata = new grpc.Metadata()
    if (who) metadata.set('authorization', who.headers.authorization!)
    return await new Promise((done) => {
      const open = this.line.makeBidiStreamRequest(`/grpc.reflection.${version}.ServerReflection/ServerReflectionInfo`, same, same, metadata, { deadline: Date.now() + 5_000 })
      let names: string[] = []
      open.on('data', (bytes: Buffer) => {
        names = ((decode('grpc.reflection.v1.ServerReflectionResponse', bytes, { isRequest: false }) as Json).listServicesResponse.service as Json[]).map(({ name }) => name).sort()
        open.end()
      })
      open.on('error', () => {})
      open.on('status', ({ code }) => done(code === grpc.status.OK ? names : grpc.status[code]!))
      open.write(encode('grpc.reflection.v1.ServerReflectionRequest', { listServices: '*' }))
    })
  }
  async health(service = ''): Promise<string> {
    return await new Promise((done) => this.line.makeUnaryRequest('/grpc.health.v1.Health/Check', same, same, encode('grpc.health.v1.HealthCheckRequest', { service }), new grpc.Metadata(), { deadline: Date.now() + 10_000 },
      (error, value) => done(error ? grpc.status[error.code] : String(decode('grpc.health.v1.HealthCheckResponse', value!, { isRequest: false }).status))))
  }
}
