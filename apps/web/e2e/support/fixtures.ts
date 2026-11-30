/**
 * The web suite's fixtures (WEB-11 step 3). Every journey imports `test` and `expect` from here:
 *
 *   import { expect, test } from './support/fixtures.ts'
 *   test('…', async ({ page, signInAs, org, addMember }) => { … })
 *
 * - `signInAs(page, email, returnTo?)`: the development sign-in with `loginHint` (PLT-03 step 12
 *   signs a listed person in without its page), then waits for `GET /api/v1/me`. The cookies are
 *   kept per person for the run in `apps/web/e2e/.auth/<email>.json` and reused by later tests.
 *   With `E2E_STORAGE_STATE_DIR` (OPS-03's staging run) it adds the cookies of that folder instead.
 * - `signInNew(page, email)`: someone not in `infra/dev/seed/users.json`, through the provider
 *   page's email field and button.
 * - `org`: a fresh organisation per test (`E2E <worker> <8 hex>`), made by `orgOwner`
 *   (`test.use({ orgOwner })`, default `owner@acme.test`, signed in on `page` first), deleted after
 *   the test; deleting needs a sign-in within 5 minutes, so the teardown signs the owner in again.
 * - `addMember(org, email, role)`: an invitation from the owner, accepted by that person in a
 *   request context of their own; returns their user id.
 * - `fakeGithub`, `fakeModel`, `scriptedModel`: the stack's fakes (see each type below).
 * - `realModel` (`@nightly` tests): a real model (`NEXGILE_E2E_MODEL_PROVIDER`,
 *   `NEXGILE_E2E_MODEL_API_KEY`) reached the same way as `scriptedModel`; skips without the key.
 * - `consoleGuard`, `requestGuard`, `cspGuard`: automatic; they fail a test on a console error, a
 *   request to another origin or a Content-Security-Policy violation of the app (`guards.ts`, WEB-10),
 *   unless the test allows it.
 *
 * Tests never write to the seeded "Acme Dev" organisation, so two workers never share data.
 */
import { test as base, expect, type APIRequestContext } from '@playwright/test'
import type { InvitableRole, PlatformClient } from '@nexgile/platform-client'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { startFakeLlmServer, type FakeResponder, type RecordedRequest } from '../../../electron/e2e/support/fake-llm-server.ts'
import { DEEPSEEK_BASE_URL, DEEPSEEK_MODEL, startRealModelProxy, type RealModelProxy } from '../../../electron/e2e/support/real-model-proxy.ts'
import { signAppJwt } from '../../../../infra/dev/fake-github/keys.ts'
import type { LoggedRequest } from '../../../../infra/dev/fake-llm-front.ts'
import { ConsoleGuard, CspGuard, defaultAllowedOrigins, RequestGuard } from './guards.ts'
import { recordOrg, REPO_ROOT, signedInRequestContext, signInAs, signInNew, STAGING_DIR } from './people.ts'
import { platformClient } from './platform.ts'
import { stack } from './stack.ts'

export { expect }
export { signInAs, signInNew, signedInRequestContext, signInPath, waitForSignedIn } from './people.ts'

export interface TestOrg {
  id: string
  slug: string
  name: string
  owner: { email: string; userId: string }
}

export type AddMember = (org: TestOrg, email: string, role: InvitableRole) => Promise<string>

/** The stack's fake GitHub over its HTTP routes (OPS-01), with an installation token for its API. */
export interface FakeGithubHelpers {
  url: string
  /** `POST /_dev/webhooks/:event`: the fake signs and sends it to platform-api; resolves with its delivery. */
  sendWebhook(event: string, payload?: unknown, options?: { repo?: string; installation?: number }): Promise<{ event: string; delivery: string; status: number | null; error?: string | null }>
  /** Branch names of `owner/repo`. */
  branches(repo: string): Promise<string[]>
  /** Open and closed pull requests of `owner/repo`. */
  pullRequests(repo: string): Promise<Array<{ number: number; title: string; state: string; head: { ref: string } }>>
  /** SPC-12's `POST /_dev/pulls/:owner/:repo/:number/merge`. */
  mergePullRequest(repo: string, number: number): Promise<void>
}

/** The stack's shared fake model (fixed reply) and the requests it got during this test. */
export interface FakeModelHelpers {
  /** The base URL the runner uses (`stack.fakeLlmForRunner`). */
  baseUrl: string
  model: string
  /** Requests since this test started, newest last (`GET /_dev/requests?after=…`). */
  requests(): Promise<LoggedRequest[]>
}

export interface ScriptedModel {
  /** The stack's fake model as the runner reaches it: an "OpenAI compatible" connection uses this base URL… */
  baseUrl: string
  /** …and this model id (`scripted-<8 hex>`); the fake model forwards its requests to `respond`. */
  model: string
  /** The requests the test's own model server answered. */
  requests: RecordedRequest[]
  close(): Promise<void>
}

export type StartScriptedModel = (respond: FakeResponder, options?: { reply?: string }) => Promise<ScriptedModel>

/** The providers a nightly run can name in `NEXGILE_E2E_MODEL_PROVIDER` (`NEXGILE_E2E_MODEL_ID` picks another model). */
export const REAL_MODEL_PROVIDERS: Readonly<Record<string, { baseUrl: string; model: string }>> = {
  deepseek: { baseUrl: DEEPSEEK_BASE_URL, model: DEEPSEEK_MODEL },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
}

export interface RealModel {
  /** As `ScriptedModel`: the stack's fake model address and a `scripted-<8 hex>` id that stands for the real model. */
  baseUrl: string
  model: string
  /** The provider's own model id the requests go to, and the provider. */
  upstreamModel: string
  provider: string
  /** The local proxy that adds the key: what it forwarded and what came back. */
  proxy: RealModelProxy
}

interface Fixtures {
  consoleGuard: ConsoleGuard
  requestGuard: RequestGuard
  cspGuard: CspGuard
  signInAs: typeof signInAs
  signInNew: typeof signInNew
  orgOwner: string
  org: TestOrg
  addMember: AddMember
  fakeGithub: FakeGithubHelpers
  fakeModel: FakeModelHelpers
  scriptedModel: StartScriptedModel
  realModel: RealModel
}


async function json<T>(response: Response, what: string): Promise<T> {
  if (!response.ok) throw new Error(`${what} answered ${response.status}: ${(await response.text()).slice(0, 300)}`)
  return (await response.json()) as T
}

async function deleteOrg(org: TestOrg): Promise<void> {
  // Deleting needs a sign-in within the last 5 minutes (PLT-03's requireRecentAuth): a fresh one
  const { request } = await signedInRequestContext(org.owner.email)
  try {
    await platformClient(request).call('orgs.delete', { params: { orgId: org.id }, body: { confirmSlug: org.slug } })
  } finally {
    await request.dispose()
  }
}

export const test = base.extend<Fixtures>({
  consoleGuard: [async ({ page }, use) => {
    const guard = new ConsoleGuard().attach(page)
    await use(guard)
    guard.check()
  }, { auto: true }],

  requestGuard: [async ({ context }, use) => {
    const guard = new RequestGuard(defaultAllowedOrigins(stack)).attach(context)
    await use(guard)
    guard.check()
  }, { auto: true }],

  cspGuard: [async ({ context }, use) => {
    const guard = await new CspGuard(new URL(stack.web).origin).attach(context)
    await use(guard)
    guard.check()
  }, { auto: true }],

  signInAs: async ({}, use) => use(signInAs),
  signInNew: async ({}, use) => use(signInNew),

  orgOwner: ['owner@acme.test', { option: true }],

  org: async ({ page, orgOwner }, use, testInfo) => {
    const owner = await signInAs(page, orgOwner)
    const hex = randomBytes(4).toString('hex')
    const name = `E2E ${testInfo.workerIndex} ${hex}`
    const slug = `e2e-${testInfo.workerIndex}-${hex}`
    const { org } = await platformClient(page.request).call('orgs.create', { body: { name, slug } })
    const created: TestOrg = { id: org.id, slug: org.slug, name: org.name, owner: { email: owner.email, userId: owner.id } }
    recordOrg(created)
    await use(created)
    if (STAGING_DIR()) {
      console.log(`[web-e2e] staging: organisation ${created.id} (${created.slug}) is kept; delete it by hand`)
      return
    }
    await deleteOrg(created)
  },

  addMember: async ({ page }, use) => {
    const contexts: APIRequestContext[] = []
    await use(async (org, email, role) => {
      // The owner invites, from the test's page when it is the owner's, else from a context of their own
      let inviter: PlatformClient = platformClient(page.request)
      const meNow = await page.request.get(`${stack.web}/api/v1/me`, { failOnStatusCode: false })
      const pageUser = meNow.status() === 200 ? ((await meNow.json()) as { user: { email: string | null } }).user.email : null
      if ((pageUser ?? '').toLowerCase() !== org.owner.email.toLowerCase()) {
        const own = await signedInRequestContext(org.owner.email)
        contexts.push(own.request)
        inviter = platformClient(own.request)
      }
      const { acceptUrl } = await inviter.call('orgs.invitations.create', { params: { orgId: org.id }, body: { email, role } })
      const token = new URL(acceptUrl).hash.match(/token=([A-Za-z0-9_-]+)/)?.[1]
      if (!token) throw new Error(`the invitation link has no #token=: ${acceptUrl.replace(/token=[^&]+/, 'token=…')}`)
      const invited = await signedInRequestContext(email)
      contexts.push(invited.request)
      await platformClient(invited.request).call('invitations.accept', { body: { token } })
      return invited.user.id
    })
    for (const c of contexts) await c.dispose().catch(() => {})
  },

  fakeGithub: async ({}, use, testInfo) => {
    // The nightly run's stack (`cloud:dev --github=app`) talks to real GitHub: no fake starts
    testInfo.skip(process.env.NEXGILE_E2E_NIGHTLY === '1', 'the fake GitHub does not run with cloud:dev --github=app (the nightly run)')
    const keyFile = process.env.NEXGILE_E2E_FAKE_GITHUB_APP_KEY_FILE || join(REPO_ROOT, 'infra', '.data', 'fake-github', 'app-key.pem')
    const fixtures = JSON.parse(readFileSync(join(REPO_ROOT, 'infra', 'dev', 'fake-github', 'fixtures.json'), 'utf8')) as { app: { clientId: string } }
    const tokens = new Map<string, string>()
    /** An installation token for the installation that holds `repo`. */
    const tokenFor = async (repo: string): Promise<string> => {
      const known = tokens.get(repo)
      if (known) return known
      const jwt = signAppJwt(readFileSync(keyFile, 'utf8'), { iss: fixtures.app.clientId })
      const auth = { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json' }
      // The installation on the repository's owner (the fake has no GET /repos/:owner/:repo/installation)
      const owner = repo.split('/')[0]!.toLowerCase()
      const installations = await json<Array<{ id: number; account: { login: string } }>>(await fetch(`${stack.fakeGithub}/app/installations`, { headers: auth }), 'GET /app/installations')
      const installation = installations.find(i => i.account.login.toLowerCase() === owner)
      if (!installation) throw new Error(`the fake GitHub's App is not installed on ${owner} (installations: ${installations.map(i => i.account.login).join(', ')})`)
      const { token } = await json<{ token: string }>(await fetch(`${stack.fakeGithub}/app/installations/${installation.id}/access_tokens`, { method: 'POST', headers: auth, body: '{}' }), 'an installation token')
      tokens.set(repo, token)
      return token
    }
    const get = async <T>(repo: string, path: string): Promise<T> =>
      json<T>(await fetch(`${stack.fakeGithub}/repos/${repo}${path}`, { headers: { authorization: `token ${await tokenFor(repo)}`, accept: 'application/vnd.github+json' } }), `GET /repos/${repo}${path}`)
    await use({
      url: stack.fakeGithub,
      async sendWebhook(event, payload, options = {}) {
        const r = await fetch(`${stack.fakeGithub}/_dev/webhooks/${encodeURIComponent(event)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...(payload === undefined ? {} : { payload }), ...options }),
        })
        return json(r, `POST /_dev/webhooks/${event}`)
      },
      async branches(repo) {
        return (await get<Array<{ name: string }>>(repo, '/branches?per_page=100')).map(b => b.name)
      },
      async pullRequests(repo) {
        return get(repo, '/pulls?state=all&per_page=100')
      },
      async mergePullRequest(repo, number) {
        const r = await fetch(`${stack.fakeGithub}/_dev/pulls/${repo}/${number}/merge`, { method: 'POST' })
        if (r.status === 404) throw new Error('the fake GitHub has no POST /_dev/pulls/:owner/:repo/:number/merge yet (SPC-12 step 9 adds it)')
        await json(r, `POST /_dev/pulls/${repo}/${number}/merge`)
      },
    })
  },

  fakeModel: async ({}, use) => {
    const start = await json<{ lastSeq: number }>(await fetch(`${stack.fakeLlm}/_dev/requests?after=${Number.MAX_SAFE_INTEGER}`), 'the fake model\'s request log')
    await use({
      baseUrl: stack.fakeLlmForRunner,
      model: 'fake-model',
      async requests() {
        const { requests } = await json<{ requests: LoggedRequest[] }>(await fetch(`${stack.fakeLlm}/_dev/requests?after=${start.lastSeq}`), 'the fake model\'s request log')
        return requests
      },
    })
  },

  scriptedModel: async ({}, use) => {
    const started: ScriptedModel[] = []
    await use(async (respond, options = {}) => {
      const server = await startFakeLlmServer({ reply: options.reply ?? '', respond })
      const model = `scripted-${randomBytes(4).toString('hex')}`
      const registered = await fetch(`${stack.fakeLlm}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, baseUrl: server.baseUrl }) })
      if (!registered.ok) {
        await server.close()
        throw new Error(`the fake model refused the scripted upstream (${registered.status}): ${(await registered.text()).slice(0, 300)}`)
      }
      const scripted: ScriptedModel = {
        baseUrl: stack.fakeLlmForRunner,
        model,
        requests: server.requests,
        close: async () => {
          await fetch(`${stack.fakeLlm}/_dev/upstreams/${model}`, { method: 'DELETE' }).catch(() => {})
          await server.close()
        },
      }
      started.push(scripted)
      return scripted
    })
    for (const s of started) await s.close()
  },

  realModel: async ({}, use, testInfo) => {
    const apiKey = process.env.NEXGILE_E2E_MODEL_API_KEY ?? ''
    testInfo.skip(!apiKey, 'a real model needs NEXGILE_E2E_MODEL_API_KEY (the nightly run, apps/web/e2e/README.md)')
    const provider = (process.env.NEXGILE_E2E_MODEL_PROVIDER || 'deepseek').toLowerCase()
    const known = REAL_MODEL_PROVIDERS[provider]
    if (!known) throw new Error(`NEXGILE_E2E_MODEL_PROVIDER is ${JSON.stringify(provider)}: one of ${Object.keys(REAL_MODEL_PROVIDERS).join(', ')}`)
    const upstreamModel = process.env.NEXGILE_E2E_MODEL_ID || known.model
    // The proxy adds the key on the way out, so the key never reaches the fake model, its log or the runner
    const proxy = await startRealModelProxy({ apiKey, target: known.baseUrl, model: upstreamModel })
    const model = `scripted-${randomBytes(4).toString('hex')}`
    const registered = await fetch(`${stack.fakeLlm}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, baseUrl: proxy.baseUrl }) })
    if (!registered.ok) {
      await proxy.close()
      throw new Error(`the fake model refused the real model's upstream (${registered.status}): ${(await registered.text()).slice(0, 300)}`)
    }
    try {
      await use({ baseUrl: stack.fakeLlmForRunner, model, upstreamModel, provider, proxy })
    } finally {
      await fetch(`${stack.fakeLlm}/_dev/upstreams/${model}`, { method: 'DELETE' }).catch(() => {})
      await proxy.close()
    }
  },
})
