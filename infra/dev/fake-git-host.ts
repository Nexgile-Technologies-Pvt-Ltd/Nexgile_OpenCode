#!/usr/bin/env bun
/**
 * A made-up Git server that answers as GitHub does, for agents that work in repositories (TOL-5, docs/agents/repositories.md): the repositories of a made-up shop with
 * their issues, pull requests and checks. It is the server of the package tests (`packages/agent-runtime/src/git-in-tests`) behind an address, with a token that it asks for.
 *
 * It is strict: whoever does not show the token gets 401, and `log` says who has asked for what, so a test sees each push and each call that nobody should have made.
 *
 *   bun infra/dev/fake-git-host.ts --port 4174 [--server gitlab]
 *
 * With `--server gitlab` the same repositories answer as a GitLab of the company does.
 *
 * - `GET /_dev`: what there is. Each repository, pull request and issue also has a page of its own for people, such as `/acme/shop/pull/215`
 * - `POST /_dev/fault` `{ fault: "down" | "slow" | "loses_answers" | "refuses_token" | null }`
 * - `POST /_dev/merge` `{ repository, number }`: somebody merges it there. `POST /_dev/comment` `{ repository, number, text, file, line }`: somebody writes something
 *
 * Development and tests only; it listens on 127.0.0.1, calls nothing, and what is in it is gone when it stops.
 */
import type { TestRepository } from '../../packages/agent-spec/src/schema/index.ts'
import { answersAs, createGitHost, gitlabAt, type MadeUpGitHost, type MadeUpPull, type MadeUpRepository } from '../../packages/agent-runtime/src/git-in-tests/index.ts'
import { DEV_GIT_TOKEN } from './fake-git-token.ts'
import { refuseOutsideDevelopment } from './guard.ts'

export { DEV_GIT_TOKEN }

const PRICE = '/** The price of a lamp with the tax, in cents. */\nexport const priceOf = (net) => Math.round(net * 1.9)\n'
const PRICE_TEST = "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { priceOf } from '../src/price.js'\n\ntest('nothing costs nothing', () => assert.equal(priceOf(0), 0))\n"
/** The repositories of a made-up shop. The first issue asks for a small repair, and the first push of it gets a red check. */
export const DEV_REPOSITORIES: readonly TestRepository[] = [
  {
    name: 'acme/shop',
    files: { 'package.json': '{ "name": "shop", "type": "module", "scripts": { "test": "node --test" } }\n', 'README.md': '# The shop\n\nIt sells lamps. A lamp for 100.00 net costs 190.00.\n', 'src/price.js': PRICE, 'test/price.test.js': PRICE_TEST },
    issues: [{ number: '214', title: 'The price of a lamp is far too high', text: 'A lamp for 100.00 net costs 190.00 in the shop. With 19 percent tax it has to be 119.00.' }],
    checks: [{ name: 'tests', takes: '20s' }, { name: 'documents', red_first: 1, words: 'README.md: it still says that a lamp for 100.00 net costs 190.00.', takes: '20s' }],
  },
  {
    name: 'acme/outlet',
    files: { 'package.json': '{ "name": "outlet", "type": "module", "scripts": { "test": "node --test" } }\n', 'README.md': '# The outlet\n\nIt sells the lamps of last year, with the same tax as the shop.\n', 'src/price.js': PRICE, 'test/price.test.js': PRICE_TEST },
    checks: [{ name: 'tests', takes: '20s' }],
  },
  { name: 'acme/prices', files: { 'README.md': '# Prices\n', 'lamps.csv': 'article,net\nL-1,100.00\n' }, checks: [{ name: 'tests', takes: '20s' }] },
]

/** After a new start of this program the same first commits are there, so a run that waited meanwhile goes on. */
const BEGUN = new Date('2026-01-05T08:00:00Z')

export const GIT_FAULTS = ['down', 'slow', 'loses_answers', 'refuses_token'] as const
export type GitFault = (typeof GIT_FAULTS)[number]
const SLOW_MS = 5_000

export interface FakeGitHost {
  /** `http://127.0.0.1:4174` */
  url: string
  host: MadeUpGitHost
  /** `POST /acme/shop.git/git-receive-pack 200` */
  log: string[]
  fault: GitFault | null
  /** Hears of each request right before it is done, and once more when it is done and the answer has not left yet. */
  hears: ((asked: { method: string; path: string; isDone: boolean }) => void | Promise<void>) | null
  stop(): Promise<void>
}

const escaped = (text: string): string => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`)
const page = (title: string, body: string): Response => new Response(`<!doctype html><meta charset="utf-8"><title>${escaped(title)}</title><style>body{font:16px/1.5 system-ui;margin:2rem auto;max-width:48rem;padding:0 1rem}pre{white-space:pre-wrap}</style><h1>${escaped(title)}</h1>${body}`, { headers: { 'content-type': 'text/html; charset=utf-8' } })

export function startFakeGitHost({ port = 0, token = DEV_GIT_TOKEN, repositories = DEV_REPOSITORIES, now = () => new Date(), site, server: kind = 'github' }: { port?: number; server?: 'github' | 'gitlab'; token?: string | null; repositories?: readonly MadeUpRepository[]; now?: () => Date; /** The address of its pages for people, as it says it. Without: its own. */ site?: string } = {}): FakeGitHost {
  refuseOutsideDevelopment('fake-git-host')
  const log: string[] = []
  // its own address stands in what it answers, and that is known only when it listens
  let host!: MadeUpGitHost
  const mayAsk = (request: Request): boolean => {
    if (token === null) return true
    const [way = '', word = ''] = (request.headers.get('authorization') ?? '').split(' ')
    return way.toLowerCase() === 'bearer' ? word === token : way.toLowerCase() === 'basic' && Buffer.from(word, 'base64').toString().split(':').slice(1).join(':') === token
  }
  const forPeople = (path: string): Response | null => {
    const [, owner, name, what, number] = path.replace('/-/merge_requests/', '/pull/').replace('/-/issues/', '/issues/').split('/')
    const at = host.repository(`${owner}/${name}`)
    if (!at) return null
    if (what === 'pull') {
      const one = at.pulls.find((each) => each.number === number)
      return one ? page(one.title, `<p>${escaped(`${one.state}: ${one.branch} → ${one.into}`)}</p><pre>${escaped(one.text)}</pre>${at.checksOf(at.tipOf(one.branch) ?? '').map((each) => `<p>${escaped(`${each.name}: ${each.state} ${each.words}`)}</p>`).join('')}${one.comments.map((each) => `<p><b>${escaped(each.author)}</b>: ${escaped(each.text)}</p>`).join('')}`) : null
    }
    if (what === 'issues') {
      const one = at.spec.issues?.find((each) => each.number === number)
      return one ? page(one.title, `<pre>${escaped(one.text ?? '')}</pre>`) : null
    }
    return what === undefined ? page(at.spec.name, `<ul>${at.pulls.map((one) => `<li><a href="/${at.spec.name}/pull/${one.number}">${escaped(one.title)}</a> ${one.state}</li>`).join('')}</ul>`) : null
  }
  const merge = (pull: MadeUpPull, repository: string): void => {
    const { refs } = host.repository(repository)!.git
    refs.set(`refs/heads/${pull.into}`, refs.get(`refs/heads/${pull.branch}`)!)
    pull.state = 'merged'
  }
  const ofDevelopment = async (request: Request, path: string): Promise<Response> => {
    const said = request.method === 'POST' ? ((await request.json()) as { fault?: GitFault | null; repository?: string; number?: string; text?: string; file?: string; line?: number }) : {}
    const pull = host.repository(said.repository ?? '')?.pulls.find((one) => one.number === String(said.number))
    if (path === '/_dev/fault') fake.fault = said.fault ?? null
    else if (path === '/_dev/merge' && pull) merge(pull, said.repository!)
    else if (path === '/_dev/comment' && pull) host.repository(said.repository!)!.comment(pull, { author: 'mia', text: said.text ?? '', file: said.file ?? null, line: said.line ?? null, answers: null })
    else if (path !== '/_dev') return Response.json({ error: 'There is nothing like this here.' }, { status: 404 })
    return Response.json({ name: 'fake-git-host', fault: fake.fault, repositories: host.all().map(({ spec: { name }, pulls, pushes }) => ({ name, pulls, pushes })), log: log.slice(-200) })
  }
  const server = Bun.serve({
    port, hostname: '127.0.0.1', idleTimeout: 60, maxRequestBodySize: 256 * 1024 * 1024,
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname === '/healthz') return Response.json({ ok: true, name: 'fake-git-host' })
      if (pathname.startsWith('/_dev')) return ofDevelopment(request, pathname)
      const answer = await (async (): Promise<Response> => {
        if (fake.fault === 'down') return new Response('Down for a while.', { status: 503 })
        if (fake.fault === 'slow') await Bun.sleep(SLOW_MS)
        const seen = request.method === 'GET' && request.headers.get('accept')?.includes('text/html') ? forPeople(pathname) : null
        if (seen) return seen
        if (fake.fault === 'refuses_token' || !mayAsk(request)) return new Response('{"message":"Bad credentials"}', { status: 401, headers: { 'content-type': 'application/json', 'www-authenticate': 'Basic realm="made-up"' } })
        await fake.hears?.({ method: request.method, path: pathname, isDone: false })
        const done = await serves(request)
        await fake.hears?.({ method: request.method, path: pathname, isDone: true })
        // it has done what was asked, and nobody hears it
        return fake.fault === 'loses_answers' && request.method === 'POST' && !pathname.endsWith('/git-upload-pack') ? new Response('Gone.', { status: 502 }) : done
      })()
      log.push(`${request.method} ${pathname} ${answer.status}`)
      return answer
    },
  })
  const fake: FakeGitHost = { url: `http://127.0.0.1:${server.port}`, host, log, fault: null, hears: null, stop: () => server.stop(true) }
  host = fake.host = createGitHost(repositories, { now, site: site ?? fake.url, begun: BEGUN })
  const serves = kind === 'gitlab' ? answersAs(host, gitlabAt(site ?? fake.url)) : host.fetch
  return fake
}

if (import.meta.main) {
  const at = process.argv.indexOf('--port')
  const server = process.argv[process.argv.indexOf('--server') + 1] === 'gitlab' ? 'gitlab' : 'github'
  const { url } = startFakeGitHost({ port: at === -1 ? 4174 : Number(process.argv[at + 1]), server })
  console.log(`[fake-git-host] ${url}, as ${server}, with ${DEV_REPOSITORIES.map(({ name }) => name).join(' and ')}`)
}
