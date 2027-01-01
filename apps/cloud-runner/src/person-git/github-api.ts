/**
 * PRQ-6: GitHub's API for the commands of a session whose pull requests stand in a person's name. `gh` speaks to a socket of the
 * session (`http_unix_socket`, https://cli.github.com/manual/gh_config) instead of GitHub, and the runner sends on what it asks with
 * our bot's token, which so never comes to the session: whoever has a token opens a pull request past the organisation's choice.
 *
 * - **A pull request** is opened by the platform in the person's name (`createPullRequest` as `gh pr create` writes it, and
 *   `POST /repos/{owner}/{repo}/pulls`). Any other way to open one is refused in words.
 * - **A merge**, and a branch that is deleted after it, has the token that may write to the repository. Whether the agent may merge
 *   is asked before the command runs, as ever.
 * - **An approval** is refused where an agent never approves (`neverApproves`, PRQ-9), however it is asked for.
 * - **Where our bot opens pull requests** (`botOpens`: an organisation in which our bot pushes only what the people may push themselves, CTL-5) they go on as they
 *   came, with the access that reads the files only.
 * - **Everything else** (comments, labels, reviews, checks) has a token that reads the repository's files only, so GitHub itself
 *   refuses a commit that somebody writes through the API.
 *
 * Only the API is there: a redirect of GitHub's (the log of a job, a file of a release) is followed here, without the token.
 */
import { chmodSync, rmSync } from 'node:fs'
import { z } from 'zod'
import type { RunnerPersonPull } from '@nexgile/platform-client/internal'
import { logEvent } from '../log.ts'

export interface PullToOpen {
  /** `owner/name`, or GitHub's id of the repository. */
  repository: { fullName: string } | { nodeId: string }
  title: string
  body: string
  head: string
  base: string
  draft: boolean
}

/** Which repository a request is about; `pull`: GitHub's id of its pull request, where the address names none. */
export interface RepositoryAsked {
  repository: string | null
  pull?: string
}

export interface GitHubApiOptions {
  path: string
  /** `https://api.github.com`, or `<server>/api/v3`. */
  apiBase: string
  /** The bot's token: `merge` may write to the repository, `talk` reads its files only. It throws in words. */
  token(use: 'talk' | 'merge', of: RepositoryAsked): Promise<string>
  /** Our bot opens pull requests for this session now. */
  botOpens?(): Promise<boolean>
  /** PRQ-9: why no session approves a pull request, or undefined. */
  neverApproves?(): string | undefined
  /** Opens it in the name of the person who works in the session. It throws in words. */
  openPull(pull: PullToOpen): Promise<RunnerPersonPull>
  send?: (url: string, init: RequestInit) => Promise<Response>
}

/** A comment of GitHub has at most 65,536 characters; what is larger is no request that `gh` makes here. */
const MAX_BODY = 2 * 1024 * 1024
const ANSWER_MS = 120_000
const MAX_REDIRECTS = 3
const MAX_AT_ONCE = 16

export const OTHER_WAY = 'Open the pull request with "gh pr create": this organisation puts pull requests in the name of the person who works, and no other way does that here.'

const CREATE = /\b(?:createPullRequest|revertPullRequest)\b/
const GH_CREATE = /^\s*mutation\s+\w*\s*\(\s*\$input\s*:\s*CreatePullRequestInput!\s*\)\s*\{\s*createPullRequest\s*\(\s*input\s*:\s*\$input\s*\)\s*\{\s*pullRequest\s*\{([\s\w,]*)\}\s*\}\s*\}\s*$/
const GH_MERGE = /^\s*mutation\s+\w*\s*\(\s*\$input\s*:\s*(?:MergePullRequestInput|EnablePullRequestAutoMergeInput|EnqueuePullRequestInput)!\s*\)\s*\{\s*(?:mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest)\s*\(\s*input\s*:\s*\$input\s*\)\s*\{\s*clientMutationId\s*\}\s*\}\s*$/
const PULL_FIELDS = new Set(['id', 'url', 'number', 'title', 'isDraft', 'headRefName', 'baseRefName', 'state'])

const Name = z.string().min(1).max(255)
const GraphQl = z.object({ query: z.string(), variables: z.record(z.string(), z.unknown()).nullish() })
const CreateInput = z.object({ repositoryId: Name, headRepositoryId: Name.nullish(), title: Name, body: z.string().max(65_536).nullish(), headRefName: Name, baseRefName: Name, draft: z.boolean().nullish(), maintainerCanModify: z.boolean().nullish(), clientMutationId: z.string().nullish() }).strict()
/** `issue` instead of a title turns an issue into a pull request. */
const RestCreate = z.object({ title: Name, body: z.string().max(65_536).nullish(), head: Name, base: Name, draft: z.boolean().nullish(), maintainer_can_modify: z.boolean().nullish() }).strict()

/** `body`: what is sent on in place of what came, so that GitHub reads what was read here. */
export type Asked = ({ kind: 'send'; use: 'talk' | 'merge'; body?: string } & RepositoryAsked) | { kind: 'open'; pull: PullToOpen; answer: 'graphql' | 'rest' } | { kind: 'refuse'; text: string }

const REPOSITORY = /^\/repos\/([\w.-]+)\/([\w.-]+)(\/.*)?$/

/** What a request asks for. `path` is below the API's address; `body` is what it sends. */
export function readRequest(method: string, path: string, body: string): Asked {
  const refuse = (text: string): Asked => ({ kind: 'refuse', text })
  if (method === 'GET' || method === 'HEAD') return { kind: 'send', use: 'talk', repository: repositoryIn(path) }
  // one spelling for each address, so that no other one gets past what follows
  if (/%|\/\/|\/\.{1,2}(?:\/|$)|[^\u0021-\u007e]/.test(path)) return refuse('This address of the GitHub API is not used from here.')
  if (path === '/graphql') {
    const question = parsed(body)
    const asked = GraphQl.safeParse(question)
    if (!asked.success) return refuse('The question to the GitHub API could not be read.')
    const { query, variables } = asked.data
    if (GH_MERGE.test(query)) {
      const pull = (variables?.input as { pullRequestId?: unknown } | undefined)?.pullRequestId
      return { kind: 'send', use: 'merge', repository: null, ...(typeof pull === 'string' ? { pull } : {}), body: JSON.stringify(question) }
    }
    if (!CREATE.test(query)) return { kind: 'send', use: 'talk', repository: null, body: JSON.stringify(question) }
    const fields = GH_CREATE.exec(query)?.[1]?.split(/[\s,]+/).filter(Boolean)
    const input = CreateInput.safeParse(variables?.input)
    if (!fields?.every((field) => PULL_FIELDS.has(field)) || !input.success) return refuse(OTHER_WAY)
    const { repositoryId, headRepositoryId, title, body: text, headRefName, baseRefName, draft } = input.data
    if (headRepositoryId && headRepositoryId !== repositoryId) return refuse('The branch of the pull request has to be in the repository itself, not in a fork of it.')
    return { kind: 'open', answer: 'graphql', pull: { repository: { nodeId: repositoryId }, title, body: text ?? '', head: headRefName, base: baseRefName, draft: draft === true } }
  }
  const plain = path.replace(/\/+$/, '')
  const [, owner, name, below = ''] = REPOSITORY.exec(plain) ?? []
  if (/\/pulls(?:\.\w*)?$/i.test(plain)) {
    const pull = RestCreate.safeParse(parsed(body))
    if (method !== 'POST' || !owner || !/^\/pulls$/i.test(below) || !pull.success) return refuse(OTHER_WAY)
    const { title, body: text, head, base, draft } = pull.data
    return { kind: 'open', answer: 'rest', pull: { repository: { fullName: `${owner}/${name}` }, title, body: text ?? '', head, base, draft: draft === true } }
  }
  const isMerge = (method === 'PUT' && /^\/pulls\/\d+\/merge$/i.test(below)) || (method === 'DELETE' && /^\/git\/refs\/heads\/.+$/i.test(below))
  return { kind: 'send', use: isMerge ? 'merge' : 'talk', repository: repositoryIn(plain) }
}

/** Whether a request approves a pull request, whatever tool wrote it. */
export function isApproval(method: string, path: string, body: string): boolean {
  if (method !== 'POST' && method !== 'PUT') return false
  if (path === '/graphql') {
    const asked = GraphQl.safeParse(parsed(body))
    // the word stands in the question itself, or in its variables, in any spelling that JSON allows
    return asked.success && /\b(?:add|submit)PullRequestReview\b/.test(asked.data.query) && /\bAPPROVE\b/.test(JSON.stringify(asked.data))
  }
  if (!/\/pulls\/[^/]+\/reviews(?:\/[^/]+\/events)?\/*$/i.test(path)) return false
  const said = parsed(body) as { event?: unknown } | null
  return typeof said?.event === 'string' && said.event.trim().toUpperCase() === 'APPROVE'
}

function repositoryIn(path: string): string | null {
  const [, owner, name] = REPOSITORY.exec(path) ?? []
  return owner ? `${owner}/${name}` : null
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** The branch without the owner that GitHub allows before it, or null: it is another owner's. */
export function branchOf(head: string, owner: string): string | null {
  const at = head.indexOf(':')
  if (at < 0) return head
  return head.slice(0, at).toLowerCase() === owner.toLowerCase() ? head.slice(at + 1) : null
}

const PASSED_ON = ['accept', 'content-type', 'if-none-match', 'if-modified-since', 'range', 'graphql-features', 'x-github-api-version', 'time-zone']
const NOT_BACK = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-encoding', 'content-length', 'set-cookie'])

const said = (error: unknown): string => (error instanceof Error ? error.message : 'GitHub does not answer now. Try again in a minute.')
/** In the shape of GitHub's own answers, which `gh` shows. */
const no = (path: string, status: number, message: string): Response => (path === '/graphql' ? Response.json({ data: null, errors: [{ type: 'FORBIDDEN', message }] }) : Response.json({ message }, { status }))

export interface GitHubApiSocket {
  close(): void
}

export function startGitHubApiSocket(options: GitHubApiOptions): GitHubApiSocket {
  const base = new URL(options.apiBase.replace(/\/+$/, ''))
  const send = options.send ?? ((url, init) => fetch(url, init))
  let running = 0

  async function answer(request: Request): Promise<Response> {
    const url = new URL(request.url)
    // `gh` asks `api.github.com/…`, or `<server>/api/v3/…` and `<server>/api/graphql` of a server of one's own
    const path = url.pathname.replace(/^\/api(?:\/v3(?=\/)|(?=\/graphql$))/, '')
    if ((request.headers.get('host') ?? '').toLowerCase().startsWith('uploads.')) return no(path, 403, 'Files of a release are not uploaded from here: this organisation puts what goes out in the name of a person.')
    const body = await textOf(request)
    if (body === null) return no(path, 413, 'This is too large for the GitHub API from here.')
    const never = options.neverApproves?.()
    if (never && isApproval(request.method, path, body)) {
      logEvent('git.api_request', { method: request.method, asked: 'approve' }, 'warn')
      return no(path, 403, never)
    }
    let asked = readRequest(request.method, path, body)
    if ((asked.kind === 'open' || (asked.kind === 'refuse' && asked.text === OTHER_WAY)) && (await options.botOpens?.())) asked = { kind: 'send', use: 'talk', repository: repositoryIn(path) }
    logEvent('git.api_request', { method: request.method, asked: asked.kind === 'send' ? asked.use : asked.kind }, asked.kind === 'refuse' ? 'warn' : 'info')
    if (asked.kind === 'refuse') return no(path, 403, asked.text)
    if (asked.kind === 'open') {
      const pull = await options.openPull(asked.pull)
      return asked.answer === 'rest'
        ? Response.json({ number: pull.number, html_url: pull.url, node_id: pull.nodeId, draft: pull.draft, state: 'open', title: asked.pull.title, user: { login: pull.author }, head: { ref: asked.pull.head }, base: { ref: asked.pull.base } }, { status: 201 })
        : Response.json({ data: { createPullRequest: { pullRequest: { id: pull.nodeId ?? '', url: pull.url, number: pull.number, title: asked.pull.title, isDraft: pull.draft, headRefName: asked.pull.head, baseRefName: asked.pull.base, state: 'OPEN' } } } })
    }
    const headers = new Headers({ 'user-agent': 'nexgile-runner' })
    for (const name of PASSED_ON) {
      const value = request.headers.get(name)
      if (value !== null) headers.set(name, value)
    }
    headers.set('authorization', `token ${await options.token(asked.use, asked)}`)
    // GraphQL is beside `/api/v3` on a server of one's own
    let target = path === '/graphql' ? `${base.href.replace(/\/+$/, '').replace(/\/v3$/, '')}/graphql` : `${base.href.replace(/\/+$/, '')}${path}${url.search}`
    const init: RequestInit = { method: request.method, headers, redirect: 'manual', signal: AbortSignal.any([request.signal, AbortSignal.timeout(ANSWER_MS)]) }
    if (body !== '') init.body = asked.body ?? body
    for (let hop = 0; ; hop++) {
      const response = await send(target, init)
      const location = response.headers.get('location')
      if (![301, 302, 303, 307, 308].includes(response.status) || !location || request.method !== 'GET' || hop >= MAX_REDIRECTS) return passedBack(response)
      const next = new URL(location, target)
      if (next.protocol !== base.protocol && next.protocol !== 'https:') return passedBack(response)
      if (next.origin !== base.origin) headers.delete('authorization')
      await response.body?.cancel().catch(() => {})
      target = next.href
    }
  }

  rmSync(options.path, { force: true })
  const server = Bun.serve({
    unix: options.path,
    async fetch(request, server) {
      // a log or a long list that GitHub begins late
      server.timeout(request, 130)
      if (running >= MAX_AT_ONCE) return no('/', 429, 'Too many questions to the GitHub API at once.')
      running++
      try {
        return await answer(request)
      } catch (error) {
        return no(new URL(request.url).pathname.endsWith('/graphql') ? '/graphql' : '/', 503, said(error))
      } finally {
        running--
      }
    },
  })
  chmodSync(options.path, 0o600)
  return {
    close() {
      void server.stop(true)
      rmSync(options.path, { force: true })
    },
  }
}

/** The body up to `MAX_BODY`, or null. */
async function textOf(request: Request): Promise<string | null> {
  if (!request.body) return ''
  const chunks: Uint8Array[] = []
  let bytes = 0
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    bytes += chunk.length
    if (bytes > MAX_BODY) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** GitHub's answer as it came, its body as a stream. */
function passedBack(response: Response): Response {
  const headers = new Headers()
  response.headers.forEach((value, name) => {
    if (!NOT_BACK.has(name)) headers.append(name, value)
  })
  return new Response(response.body, { status: response.status, headers })
}
