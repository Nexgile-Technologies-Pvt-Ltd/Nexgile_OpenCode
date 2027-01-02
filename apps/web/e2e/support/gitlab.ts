/**
 * RUN-19: the local stack's fake GitLab (`bun run cloud:dev --gitlab=fake`, infra/dev/fake-gitlab/server.ts) for
 * `gitlab-task.e2e.ts`: whether it answers, its group token, and its REST API as that token sees it.
 *
 * - The fake serves HTTPS on `stack.fakeGitlab` with a development certificate of its own
 *   (`<data>/fake-gitlab/tls/cert.pem`); this process trusts that certificate for its own calls only (`node:https`
 *   with `ca`), never for anything else.
 * - Its group token (`api`, `read_repository`, `write_repository` on the group `acme`) is read from
 *   `<data>/fake-gitlab/token` when a test needs it. It is never printed and never put in an error.
 * - `<data>` is the stack's `infra/.data`, or `NEXGILE_E2E_FAKE_GITLAB_DATA_DIR`.
 *
 * A plain module (no Playwright), so `bun test` checks it.
 */
import { createHmac, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { request } from 'node:https'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stack } from './stack.ts'

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

/** The fake's seeded project (the server's `DEV_GITLAB_PROJECT`), which its group token reaches. */
export const FAKE_GITLAB_PROJECT = 'acme/platform/api'

/** Why a GitLab journey skips when the stack has no fake GitLab. */
export const NEEDS_FAKE_GITLAB =
  'a GitLab journey needs the stack\'s fake GitLab: bun run cloud:dev --gitlab=fake (docs/cloud/local-stack.md, "GitLab")'

export interface FakeGitLabFiles {
  certFile: string
  tokenFile: string
}

export function fakeGitlabFiles(env: Record<string, string | undefined> = process.env, repoRoot = REPO_ROOT): FakeGitLabFiles {
  const dir = join(env.NEXGILE_E2E_FAKE_GITLAB_DATA_DIR || join(repoRoot, 'infra', '.data'), 'fake-gitlab')
  return { certFile: join(dir, 'tls', 'cert.pem'), tokenFile: join(dir, 'token') }
}

/** The fake's group token. Never print it. */
export function fakeGitlabToken(files: FakeGitLabFiles = fakeGitlabFiles()): string {
  const token = readFileSync(files.tokenFile, 'utf8').trim()
  if (!token) throw new Error(`the fake GitLab's token file is empty (${files.tokenFile})`)
  return token
}

export interface FakeGitLabAnswer {
  status: number
  body: unknown
  /** Where it sends a browser, such as back from the page on which people sign in. */
  location?: string
}

/**
 * GET `path` on the fake, trusting its own certificate; with `token`, as that token (`PRIVATE-TOKEN`). An error names
 * the path and the status only.
 */
export function fakeGitlabGet(path: string, options: { token?: string; base?: string; files?: FakeGitLabFiles; timeoutMs?: number } = {}): Promise<FakeGitLabAnswer> {
  return fakeGitlabRequest('GET', path, options)
}

/**
 * SYNC-6: `method` `path` on the fake with a JSON `body`, as a person's script would call GitLab (opening a branch and a
 * merge request); an error names the method, the path and the status only.
 */
export function fakeGitlabRequest(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, options: { token?: string; base?: string; files?: FakeGitLabFiles; timeoutMs?: number; body?: unknown } = {}): Promise<FakeGitLabAnswer> {
  const files = options.files ?? fakeGitlabFiles()
  const url = new URL(path, `${options.base ?? stack.fakeGitlab}/`)
  return new Promise<FakeGitLabAnswer>((resolve, reject) => {
    let ca: Buffer
    try {
      ca = readFileSync(files.certFile)
    } catch {
      reject(new Error(`the fake GitLab's certificate is not at ${files.certFile}`))
      return
    }
    const payload = options.body === undefined ? null : JSON.stringify(options.body)
    const req = request(url, {
      method,
      ca,
      headers: { accept: 'application/json', ...(payload ? { 'content-type': 'application/json' } : {}), ...(options.token ? { 'private-token': options.token } : {}) },
      timeout: options.timeoutMs ?? 15_000,
    }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let body: unknown = text
        try {
          body = JSON.parse(text)
        } catch {
          // not JSON: kept as text
        }
        resolve({ status: res.statusCode ?? 0, body, ...(res.headers.location ? { location: res.headers.location } : {}) })
      })
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error(`${method} ${url.pathname} on the fake GitLab: no answer within ${options.timeoutMs ?? 15_000} ms`)))
    req.on('error', (error: Error) => reject(new Error(`${method} ${url.pathname} on the fake GitLab: ${error.message}`)))
    req.end(payload ?? undefined)
  })
}

/**
 * A project of the test's own in the group that the group token reaches, with one commit on `main`. A test that pushes takes one: what
 * another test pushes into `FAKE_GITLAB_PROJECT` at the same moment moves the branch under it.
 */
export async function ownGitlabProject(name: string): Promise<{ id: number; path: string }> {
  const { status, body } = await fakeGitlabRequest('POST', '/_dev/project', { body: { project: `acme/platform/${name}-${randomBytes(4).toString('hex')}` } })
  if (status !== 200) throw new Error(`the fake GitLab makes no project for ${name}: ${status}`)
  return body as { id: number; path: string }
}

/** Whether the stack's fake GitLab answers its health check over HTTPS with its own certificate. */
export async function fakeGitlabAnswers(options: { base?: string; files?: FakeGitLabFiles } = {}): Promise<boolean> {
  try {
    const r = await fakeGitlabGet('/healthz', { ...options, timeoutMs: 5_000 })
    return r.status === 200 && (r.body as { ok?: unknown })?.ok === true
  } catch {
    return false
  }
}

/** A merge request as the fake answers it (the fields a journey reads). */
export interface FakeMergeRequest {
  iid: number
  title: string
  description: string
  state: string
  source_branch: string
  target_branch: string
  web_url: string
}

/** The project's merge requests (newest first), as its token sees them. */
export async function fakeGitlabMergeRequests(token: string, project = FAKE_GITLAB_PROJECT, options: { base?: string; files?: FakeGitLabFiles } = {}): Promise<FakeMergeRequest[]> {
  const r = await fakeGitlabGet(`/api/v4/projects/${encodeURIComponent(project)}/merge_requests?state=all&per_page=100`, { ...options, token })
  if (r.status !== 200 || !Array.isArray(r.body)) throw new Error(`the fake GitLab answered the merge requests of ${project} with ${r.status}`)
  return r.body as FakeMergeRequest[]
}

/**
 * SYNC-6: one GitLab webhook delivery signed as GitLab signs it with a signing token (Standard Webhooks: `webhook-id`,
 * `webhook-timestamp`, `webhook-signature` `v1,<base64 HMAC-SHA256 of "<id>.<timestamp>.<body>">`), for PLT-06's
 * `POST /api/v1/webhooks/gitlab/:installationId`. The fake GitLab sends no webhooks of its own.
 */
export function signedGitlabDelivery(event: string, body: unknown, signingKey: Uint8Array, now = Date.now()): { headers: Record<string, string>; body: string } {
  const text = JSON.stringify(body)
  const id = `msg_${randomBytes(12).toString('hex')}`
  const ts = String(Math.floor(now / 1000))
  const mac = createHmac('sha256', signingKey).update(`${id}.${ts}.`).update(text).digest('base64')
  return {
    headers: { 'content-type': 'application/json', 'x-gitlab-event': event, 'webhook-id': id, 'idempotency-key': id, 'webhook-timestamp': ts, 'webhook-signature': `v1,${mac}`, 'user-agent': 'GitLab/19.1.0' },
    body: text,
  }
}

/** A new signing token as GitLab shows it (`whsec_` and base64 of 32 bytes), with its key. */
export function newGitlabSigningToken(): { text: string; key: Uint8Array } {
  const key = new Uint8Array(randomBytes(32))
  return { text: `whsec_${Buffer.from(key).toString('base64')}`, key }
}
