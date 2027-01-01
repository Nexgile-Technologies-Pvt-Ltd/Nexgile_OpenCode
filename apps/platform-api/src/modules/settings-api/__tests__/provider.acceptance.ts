/**
 * The provider for Terraform and OpenTofu against this platform (CLI-11): its acceptance tests are written with the test framework of the tools
 * (`integrations/terraform-provider-nexgile/internal/provider/*_acc_test.go`), and this file is the platform that they talk to, with one of each kind of
 * setting. It needs Go, OpenTofu (or Terraform) and PostgreSQL:
 *
 *   TEST_DATABASE_URL=… TF_ACC_TERRAFORM_PATH=$(which tofu) bun test ./apps/platform-api/src/modules/settings-api/__tests__/provider.acceptance.ts
 *
 * PROVIDER_TESTS=<regular expression> runs some of them, such as `TestAccEachKind/budgets`.
 */
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { SETTINGS_KIND_NAMES, type FlagKey, type SettingsKind } from '@nexgile/platform-client'
import { createAuditSink } from '../../../audit/sink.ts'
import { sourcesEnv } from '../../../company-map/sources/env.ts'
import { takeInWhatIsNew } from '../../../company-map/sources/jobs.ts'
import { assignPlan } from '../../usage/plans.ts'
import { guardedValue } from '../../../../test/helpers/secret-guard.ts'
import { closeOutside, KEYS, OUTSIDE, outsideDeps } from './outside.ts'
import { project, repository, SAMPLES } from './samples.ts'
import { A, app, create, ctx, everything, openSettingsWorld, read, token, turn, w } from './settings-world.ts'

// the first run after a new migration makes the database anew
setDefaultTimeout(120_000)
openSettingsWorld({ deps: outsideDeps })
afterAll(closeOutside)

const PROVIDER = resolve(import.meta.dir, '../../../../../../integrations/terraform-provider-nexgile')
/** Kinds that are nobody's own resource: people are one, and what nobody can set is only read. */
const NOT_BY_ITSELF: readonly SettingsKind[] = ['members', 'invitations', 'single-sign-on', 'repositories']

/** How many requests are still answered with 429 or 503, and whether the next answer gets lost after the work was done. */
const trouble = { tooMany: 0, away: 0, lost: 0 }
/** What somebody else changes in the moment before the next changes of a kind arrive: one of them before each change. */
let meanwhile: { kind: SettingsKind; value: Record<string, unknown> }[] = []

/** What only a person does, or a system: the tests of the provider ask for it. */
const BY_HAND: Record<string, (body: any) => Promise<unknown>> = {
  async accept({ email }: { email: string }) {
    const who = await app.signIn(email)
    const [invited] = await w.t.admin<{ org_id: string; role: string }[]>`update invitations set accepted_at = now(), accepted_by = ${who.userId} where email = ${email} and accepted_at is null and revoked_at is null returning org_id, role`
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${invited!.org_id}, ${who.userId}, ${invited!.role})`
    return { userId: who.userId }
  },
  async expire({ email }: { email: string }) {
    await w.t.admin`update invitations set expires_at = now() - interval '1 day', created_at = now() - interval '9 days' where email = ${email} and accepted_at is null`
  },
  async address({ userId, email }: { userId: string; email: string }) {
    await w.t.admin`update users set primary_email = ${email} where id = ${userId}`
  },
  async trouble(next: Partial<typeof trouble>) {
    Object.assign(trouble, next)
  },
  async meanwhile(next: typeof meanwhile) {
    const left = meanwhile.length
    meanwhile = next
    return { left }
  },
  async make({ kind, value }: { kind: SettingsKind; value: Record<string, unknown> }) {
    return { id: (await create(await everything(), kind, value)).id }
  },
  /** A database that everybody here may ask, as the company map knows it: its entries name it by the key that is given back. */
  async source({ name }: { name: string }) {
    await w.t.admin`
      insert into data_connections (org_id, id, name, system, way, settings, secret_encrypted, secret_set_at, max_seconds, max_rows, max_bytes, person_day_bytes, audience, created_at, updated_at)
      values (${A()}, ${Bun.randomUUIDv7()}, ${name}, 'postgresql', 'password', '{"host": "db.example.test"}'::text::jsonb, ${crypto.getRandomValues(new Uint8Array(48))}, now(), 60, 1000, 1000000000, 1000000000, 'everyone', now(), now())`
    await takeInWhatIsNew(sourcesEnv(w.deps))
    return { key: name.toLowerCase() }
  },
  /** What people do on the page of an entry of the company map: the editor writes it in other words, and the admin decides. The code speaks for the owner. */
  async mapEntry({ key, title, decision, turnDown }: { key: string; title?: string; decision?: 'approve' | 'keep' | 'take_out'; turnDown?: true }) {
    const { admin, editor } = ctx.members.A
    const path = `/api/v1/orgs/${A()}/company-map/entries/${key}`
    const good = ({ status, body, text }: { status: number; body: any; text: string }) => { if (status !== 200) throw new Error(`${key}: ${status} ${text}`); return body }
    const now = async () => good(await app.call(admin, 'GET', path))
    if (title !== undefined) { const { content, revision } = await now(); good(await app.call(editor, 'PUT', path, { revision, content: { ...content, title } })) }
    if (decision !== undefined) { const { digest: seen, revision } = await now(); good(await app.call(admin, 'POST', path, { decision, revision, ...(decision === 'approve' ? { seen } : { note: '' }) })) }
    if (turnDown) { const { revision, proposals: [first] } = await now(); good(await app.call(admin, 'POST', path, { decision: 'turn_down', proposal: first.digest, revision, note: '' })) }
    const { state, title: is, counts, leaving, proposals } = await now()
    return { state, title: is, counts, leaving, waits: proposals.length }
  },
  async turn({ key, on }: { key: FlagKey; on: boolean }) {
    await turn(key, on)
  },
  async token({ scopes }: { scopes: string[] }) {
    return { token: (await token(ctx.members.A.owner, scopes)).token }
  },
}

function serve() {
  return Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 120,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.text()
      if (pathname.startsWith('/_test/')) {
        try {
          return Response.json((await BY_HAND[pathname.slice('/_test/'.length)]!(JSON.parse(body || '{}'))) ?? {})
        } catch (err) {
          return new Response(String(err), { status: 500 })
        }
      }
      if (trouble.tooMany > 0) {
        trouble.tooMany--
        return Response.json({ error: { code: 'rate_limited', message: 'Too many requests.' } }, { status: 429, headers: { 'retry-after': '1' } })
      }
      if (trouble.away > 0) {
        trouble.away--
        return new Response('The platform is away.', { status: 503 })
      }
      // one minute has room for some hundred requests, and the tests send thousands
      w.clock.now += 10_000
      const faster = request.method === 'PATCH' ? meanwhile.findIndex(({ kind }) => pathname.includes(`/config/${kind}/`)) : -1
      if (faster >= 0) {
        const [{ value }] = meanwhile.splice(faster, 1) as [(typeof meanwhile)[number]]
        const headers = { authorization: request.headers.get('authorization')!, 'content-type': 'application/json', 'if-match': '*' }
        const done = await app.fetch(`http://api.test${pathname}`, { method: 'PATCH', headers, body: JSON.stringify({ value }) })
        if (!done.ok) return new Response(`nobody was faster: ${await done.text()}`, { status: 500 })
      }
      const answer = await app.fetch(`http://api.test${pathname}${search}`, { method: request.method, headers: Object.fromEntries(request.headers), ...(body && { body }) })
      if (trouble.lost > 0 && request.method !== 'GET') {
        trouble.lost--
        return new Response('The answer is lost.', { status: 502 })
      }
      return answer
    },
  })
}

test('the provider passes its acceptance tests against this platform', async () => {
  const who = await everything()
  const kinds: Record<string, unknown>[] = []
  for (const [kind, sample] of Object.entries({ ...SAMPLES, ...OUTSIDE }) as [SettingsKind, (typeof SAMPLES)[SettingsKind] & {}][]) {
    if (NOT_BY_ITSELF.includes(kind)) continue
    const one = await sample()
    const is = one.create ? undefined : (await read(who, kind, one.id)).value
    const change = typeof one.change === 'function' ? one.change(is ?? one.create) : one.change
    kinds.push({ kind, id: one.id, create: one.create, is, change })
  }
  // a kind that nobody tests would be missed by nobody
  expect(kinds.map((k) => k.kind as string).sort()).toEqual([...SETTINGS_KIND_NAMES].filter((k) => !NOT_BY_ITSELF.includes(k)).sort())

  // each agent for incidents gets a workspace, which stays with what the agent looked into
  await assignPlan({ db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) }, { org: A(), planId: 'sso-test', overrides: { 'workspaces.max': 100 }, operator: 'test' })

  // what the examples of the documents speak of
  const shop = await repository(A(), 'acme/shop-demo')
  await w.t.admin`update git_installations set account_login = 'acme' where id = ${shop.installationId}`
  const mia = await app.signIn('mia@acme.test')
  await w.t.admin`insert into memberships (org_id, user_id, role) values (${A()}, ${mia.userId}, 'editor')`
  const variables = {
    gitlab_token: KEYS.examples,
    gitlab_client_secret: KEYS.application,
    figma_token: KEYS.figma,
    wiki_token: KEYS.wiki,
    sonar_key: KEYS.sonar,
    chat_address: `https://chat.fabrikam.test/hook/${guardedValue()}`,
    ...Object.fromEntries(['npm_token', 'sentry_token', 'model_key', 'sales_password'].map((name) => [name, guardedValue()])),
  }

  const folder = mkdtempSync(join(tmpdir(), 'nexgile-provider-'))
  const server = serve()
  try {
    const org = (await w.t.admin<{ slug: string }[]>`select slug from organizations where id = ${who.orgId}`)[0]!
    const world = join(folder, 'world.json')
    writeFileSync(world, JSON.stringify({ kinds, slug: org.slug, orgId: who.orgId, owner: ctx.members.A.owner.email, editor: { userId: ctx.members.A.editor.userId, email: ctx.members.A.editor.email }, project: await project('EXA'), variables }))
    const run = Bun.spawn(['go', 'test', './internal/provider', '-count=1', '-timeout=50m', '-parallel=4', '-v', `-run=${process.env.PROVIDER_TESTS || 'TestAcc'}`], {
      cwd: PROVIDER,
      stdout: 'inherit',
      stderr: 'inherit',
      env: {
        ...process.env,
        TF_ACC: '1',
        TF_ACC_PROVIDER_NAMESPACE: 'nexgile-technologies-pvt-ltd',
        CHECKPOINT_DISABLE: '1',
        NEXGILE_TEST_WORLD: world,
        NEXGILE_URL: `http://127.0.0.1:${server.port}`,
        NEXGILE_ORG: who.orgId,
        NEXGILE_TOKEN: who.token,
      },
    })
    expect(await run.exited).toBe(0)
  } finally {
    await server.stop(true)
    rmSync(folder, { recursive: true, force: true })
  }
}, 3_600_000)
