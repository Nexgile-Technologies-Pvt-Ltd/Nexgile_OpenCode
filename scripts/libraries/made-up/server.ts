/**
 * The four registries on this machine, made up (RDY-5): what is published here is seen by nobody else. The real programs of each language (npm, uv and pip,
 * Maven, dotnet) publish to it and install from it. Packages of others come from the real registries, unless `isOffline`.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPOSITORY } from '../packages.ts'
import { goodRun, MadeUpGitHub, type RunOnGitHub } from './github.ts'
import { MadeUpCentral } from './central.ts'
import { MadeUpNpm } from './npm.ts'
import { MadeUpNuget } from './nuget.ts'
import { MadeUpPypi } from './pypi.ts'

export interface Shared {
  address(): string
  /** Of a person with an account at the registry, who may do everything. */
  personToken: string
  centralToken: string
  nugetUser: string
  upstream(request: Request, to: string): Promise<Response>
}
export interface Fault { method: string; path: RegExp; status: number; times: number }
export interface MadeUpOptions {
  run?: RunOnGitHub
  /** What answers something else than it should, so many times. */
  faults?: Fault[]
  isOffline?: boolean
}

export interface MadeUpRegistries {
  address: string
  shared: Shared
  github: MadeUpGitHub
  npm: MadeUpNpm
  pypi: MadeUpPypi
  central: MadeUpCentral
  nuget: MadeUpNuget
  faults: Fault[]
  seen: Array<{ method: string; path: string; status: number }>
  /** From now on it is the mirror of a company, and nobody gets anything without this name and password. */
  setMirror(login: { name: string; password: string }): void
  end(): Promise<void>
}

/** Files of other people's packages stay on this machine: Maven alone asks for 150 of them for an empty project. A version of theirs never changes either. */
const FROM_OTHERS = join(REPOSITORY, 'infra/.data/libraries/from-others')
const NEVER_CHANGES = /\.(jar|pom|tgz|nupkg|nuspec|sha1)$/

/** Maven Central turns away whoever asks for a hundred files at once, as Maven does for an empty project. This is a copy of it for such a case: https://maven-central.storage-download.googleapis.com/index.html */
const COPIES: Array<[of: string, copy: string]> = [['https://repo.maven.apache.org/', 'https://maven-central.storage-download.googleapis.com/']]

/** Asks the registry of others, and once more when it is busy. */
async function askOthers(to: string, init: RequestInit): Promise<Response> {
  for (let tries = 1; ; tries += 1) {
    const [of, copy] = COPIES.find(([of]) => to.startsWith(of)) ?? ['', '']
    const answer = await fetch(tries % 2 === 0 ? to.replace(of, copy) : to, init)
    if (tries === 8 || (answer.status !== 429 && answer.status < 500)) return answer
    await answer.body?.cancel()
    await Bun.sleep(100 * tries)
  }
}

export function startRegistries({ run = goodRun('1.8.0'), faults = [], isOffline = false }: MadeUpOptions = {}): MadeUpRegistries {
  const seen: MadeUpRegistries['seen'] = []
  let mirror: { name: string; password: string } | null = null
  const shared: Shared = {
    address: () => `http://127.0.0.1:${server.port}`,
    personToken: `person-${crypto.randomUUID()}`,
    centralToken: Buffer.from(`made-up:${crypto.randomUUID()}`).toString('base64'),
    nugetUser: 'nexgile',
    async upstream(request, to) {
      if (isOffline) return new Response('Not Found', { status: 404 })
      const known = join(FROM_OTHERS, createHash('sha256').update(to).digest('hex'))
      if (request.method === 'GET' && existsSync(known)) return new Response(Bun.file(known))
      const answer = await askOthers(to, { headers: { accept: request.headers.get('accept') ?? '*/*' }, method: request.method === 'HEAD' ? 'HEAD' : 'GET' })
      if (request.method === 'HEAD') return new Response(null, { status: answer.status })
      const bytes = await answer.arrayBuffer()
      if (answer.ok && NEVER_CHANGES.test(to)) {
        mkdirSync(FROM_OTHERS, { recursive: true })
        // in one step: another run of the same machine may read it
        writeFileSync(`${known}.${process.pid}`, new Uint8Array(bytes))
        renameSync(`${known}.${process.pid}`, known)
      }
      return new Response(bytes, { status: answer.status, headers: { 'content-type': answer.headers.get('content-type') ?? 'application/octet-stream' } })
    },
  }
  const github = new MadeUpGitHub(run)
  const [npm, pypi, central, nuget] = [new MadeUpNpm(shared, github), new MadeUpPypi(shared, github), new MadeUpCentral(shared), new MadeUpNuget(shared, github)]

  const answer = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url)
    const fault = faults.find((one) => one.times > 0 && one.method === request.method && one.path.test(pathname))
    if (fault) {
      fault.times -= 1
      return new Response('the registry has a problem', { status: fault.status })
    }
    if (mirror && request.headers.get('authorization') !== `Basic ${Buffer.from(`${mirror.name}:${mirror.password}`).toString('base64')}`) return new Response('Who are you?', { status: 401, headers: { 'www-authenticate': 'Basic realm="mirror"' } })
    const [, part, rest] = /^\/(npm|pypi|maven|nuget|github)(\/.*)$/.exec(pathname) ?? []
    if (rest === undefined) return (await pypi.atRoot(request, pathname)) ?? new Response('Not Found', { status: 404 })
    if (part === 'github') return github.answer(request, rest) ?? new Response('Not Found', { status: 404 })
    return { npm, pypi, maven: central, nuget }[part as 'npm' | 'pypi' | 'maven' | 'nuget'].answer(request, rest)
  }
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0, idleTimeout: 120, maxRequestBodySize: 64 * 1024 * 1024,
    async fetch(request) {
      const given = await answer(request).catch((error: unknown) => new Response(String((error as Error).stack ?? error), { status: 500 }))
      seen.push({ method: request.method, path: new URL(request.url).pathname, status: given.status })
      return given
    },
  })
  return { address: shared.address(), shared, github, npm, pypi, central, nuget, faults, seen, setMirror: (login) => void (mirror = login), end: () => server.stop(true) }
}
