/** The Runtime "Scenarios" (prepare.ts) as the people of its areas see it: releases that work for real, runs, their record, and the memory of agents. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { keySigner, signRelease } from '@nexgile/agent-spec/release'
import { RELEASE_KEY_FILE } from '../../scripts/agents-dev.ts'
import { must, short } from './scenario.ts'
import { packageOf } from './shelf.ts'
import { ROOT, type TextFile } from './studio.ts'

export const RUNTIME_URL = `http://127.0.0.1:${process.env.NEXGILE_SCENARIOS_RUNTIME_PORT ?? 4180}`

interface Asked { method?: string; body?: unknown; raw?: Uint8Array; headers?: Record<string, string> }
export interface Said<T = any> { status: number; body: T; text: string }

/** Somebody who has signed in at the Runtime with their company's sign-in. */
export class Visitor {
  readonly #cookies = new Map<string, Map<string, string>>()
  constructor(readonly email: string, readonly url: string = RUNTIME_URL) {}

  async #fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const { host } = new URL(url)
    const jar = this.#cookies.get(host) ?? new Map<string, string>()
    this.#cookies.set(host, jar)
    const response = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(60_000), headers: { ...(init.headers as Record<string, string>), cookie: [...jar].map((pair) => pair.join('=')).join('; ') } })
    for (const line of response.headers.getSetCookie()) {
      const [pair = ''] = line.split(';')
      const at = pair.indexOf('=')
      jar.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim())
    }
    return response
  }

  get cookies(): string {
    return [...(this.#cookies.get(new URL(this.url).host) ?? [])].map((pair) => pair.join('=')).join('; ')
  }

  async signIn(): Promise<this> {
    let url = new URL(`${this.url}/sign-in`)
    for (let step = 0; step < 10; step++) {
      const response = await this.#fetch(url.toString())
      const next = response.headers.get('location')
      await response.arrayBuffer()
      if (!next) break
      url = new URL(next, url)
      // the sign-in for development takes this person without a page
      if (url.pathname === '/authorize') url.searchParams.set('login_hint', this.email)
      if (url.origin === this.url && !url.pathname.startsWith('/sign-in')) break
    }
    const { status, text } = await this.ask('/api/v1/me')
    must(status === 200, `${this.email} is not signed in at the Runtime: ${status} ${short(text)}`)
    return this
  }

  async ask<T = any>(path: string, { method = 'GET', body, raw, headers = {} }: Asked = {}): Promise<Said<T>> {
    const sent = raw ?? (body === undefined ? undefined : JSON.stringify(body))
    const response = await this.#fetch(`${this.url}${path}`, {
      method, ...(sent !== undefined && { body: sent as BodyInit }),
      headers: { ...(method !== 'GET' && { origin: this.url, 'idempotency-key': crypto.randomUUID() }), ...(sent !== undefined && { 'content-type': raw ? 'application/gzip' : 'application/json' }), ...headers },
    })
    const text = await response.text()
    let parsed: any = null
    try {
      parsed = JSON.parse(text)
    } catch {
      // `text` has it
    }
    return { status: response.status, body: parsed, text }
  }

  async take<T = any>(path: string, asked: Asked = {}): Promise<T> {
    const { status, body, text } = await this.ask<T>(path, asked)
    must(status >= 200 && status < 300, `${asked.method ?? 'GET'} ${path}: ${status} ${short(text)}`)
    return body
  }
}

const visitors = new Map<string, Promise<Visitor>>()
export const visitor = (email: string): Promise<Visitor> => {
  if (!visitors.has(email)) visitors.set(email, new Visitor(email).signIn())
  return visitors.get(email)!
}
/** Administrator, operator, approver and the lead of finance in each area. */
export const operator = () => visitor('owner@acme.test')

export async function signed(files: readonly TextFile[], by = 'person:owner@acme.test', report?: Uint8Array): Promise<Uint8Array> {
  const key = await keySigner(readFileSync(join(ROOT, 'infra/.data', RELEASE_KEY_FILE), 'utf8'))
  must(key.ok, 'the key of agents:dev cannot be read')
  const release = await signRelease({ files: packageOf(files), released_by: by, signers: [key.signer], ...(report && { report }) })
  must(release.ok, `not signed: ${short(release)}`)
  return release.archive
}
export const areaPath = (area: string, rest = ''): string => `/api/v1/areas/${area}${rest}`

export interface Access { kind: string; package: string; id: string; connections: string[] }
/** An administrator says who answers for them and gives them the systems that they ask for. */
export async function giveAccess(area: string, lacks: readonly Access[], who: Visitor | Promise<Visitor> = operator()): Promise<void> {
  const by = await who, { id: sponsor } = await by.take<{ id: string }>('/api/v1/me'), until = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10)
  for (const { kind, package: of, id, connections } of lacks) await by.take(areaPath(area, `/identities/${kind}/${of}/${id}`), { method: 'PUT', body: { sponsor, until, connections: Object.fromEntries(connections.map((one) => [one, one])) } })
}

/** Installs a signed package and lets it work. Its version has to be a new one, as `newVersion` gives it. An area for real work asks for a report of its tests, and gives access to what the package names. */
export async function releaseTo(area: string, files: readonly TextFile[], who: Visitor | Promise<Visitor> = operator(), report?: Uint8Array): Promise<string> {
  const by = await who
  const { release } = await by.take<{ release: { id: string } }>(areaPath(area, '/releases'), { method: 'POST', raw: await signed(files, undefined, report) })
  const { missingAccess } = await by.take<{ missingAccess: Access[] }>(areaPath(area, `/releases/${release.id}/activate`), { method: 'POST', body: { reason: 'A scenario' } })
  if (report) await giveAccess(area, missingAccess, by)
  return release.id
}
/** The same package with a version that no release here has. */
export const newVersion = (files: readonly TextFile[]): TextFile[] =>
  files.map((file) => (file.path === 'agent-package.yaml' ? { ...file, content: file.content.replace(/^version: .*$/m, `version: "0.${Math.floor(Date.now() / 86_400_000)}.${Date.now() % 86_400_000}"`) } : file))

export interface RunPage { id: string; state: string; result: string | null; output: any; problem: { code: string; message: string } | null; [more: string]: unknown }
export async function startRun(area: string, workflow: string, input: unknown): Promise<string> {
  const { runId } = await (await operator()).take<{ runId: string }>(areaPath(area, `/workflows/${workflow}/runs`), { method: 'POST', body: { input } })
  return runId
}
export async function runToEnd(area: string, id: string, limitMs = 200_000, who: Visitor | Promise<Visitor> = operator()): Promise<RunPage> {
  const by = await who
  for (const end = Date.now() + limitMs; ;) {
    const run = await by.take<RunPage>(areaPath(area, `/runs/${id}`))
    if (['done', 'failed', 'canceled', 'overdue'].includes(run.state)) return run
    must(Date.now() < end, `the run was not over after ${limitMs / 1000} seconds: ${run.state}`)
    await Bun.sleep(400)
  }
}
/** The record of a run, whole. */
export async function eventsOf(area: string, id: string, who: Visitor | Promise<Visitor> = operator()): Promise<Array<{ number: number; event: any }>> {
  const by = await who, all: Array<{ number: number; event: any }> = []
  for (;;) {
    const { events } = await by.take(areaPath(area, `/runs/${id}/events?after=${all.at(-1)?.number ?? 0}&limit=100`))
    all.push(...events)
    if (events.length < 100) return all
  }
}
