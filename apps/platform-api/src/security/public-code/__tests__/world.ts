/** Two organisations, a small set of made-up open projects, an outside service, and a workspace whose runner asks, for the tests of the check of public code (SCN-7). */
import { expect } from 'bun:test'
import type { PublicCodeOverview } from '@nexgile/platform-client'
import type { RunnerPublicCodeCheck, RunnerPublicCodeCheckRequest } from '@nexgile/platform-client/internal'
import { languageOf, printsOf, tokensOf } from '@nexgile/shared/public-code/fingerprints'
import { wfpOf } from '@nexgile/shared/public-code/wfp'
import { putSet } from '../../../../scripts/public-code-set.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { createFakePublicCodeService, type FakePublicCodeService } from '../../../../test/fakes/fake-public-code-service.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import type { Answer, Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { RunnerPrincipal } from '../../../http/context.ts'
import { ApiError } from '../../../http/errors.ts'
import type { RunnerControl } from '../../../modules/runners/control.ts'
import { findingsWorld, type FindingsWorld } from '../../findings/__tests__/world.ts'
import { setOf, SPREAD, USUAL_SET } from './made-up.ts'

export { OWN, PROJECTS, READ_PAIRS, setOf, SPREAD, USUAL_SET, WAITING_LINE } from './made-up.ts'

export const SERVICE = 'https://codes.fabrikam.test/api'
export const SERVICE_KEY = 'made-up-service-key'

type Files = Readonly<Record<string, string>>
/** What a runner sends of new files. */
export const newFiles = (files: Files): RunnerPublicCodeCheckRequest['files'] => Object.entries(files).map(([path, text]) => {
  const tokens = tokensOf(text, languageOf(path)!)
  const p = printsOf(tokens)
  return { path, lines: text.trimEnd().split('\n').length, tokens: tokens.count, prints: Array.from(p.hash, (hash, i) => [hash, p.from[i]!, p.to[i]!, p.token[i]!]).flat() }
})
export const wfpFor = (files: Files): string => Object.entries(files).map(([path, text], n) => wfpOf(`${n}.${path.split('.').at(-1)}`, text)).join('')

export interface PublicCodeWorld {
  f: FindingsWorld
  app: WorldApp
  net: FakeNetwork
  server: SourceServer
  service: FakePublicCodeService
  /** Everything that platform-api wrote into its log. */
  log(): string
  ask(who: Person | null, method: string, path?: string, body?: unknown, org?: string): Promise<Answer>
  /** Says what the organisation wants; what is not said is as before. */
  wants(settings: Partial<Pick<PublicCodeOverview['settings'], 'isOn' | 'rules' | 'waitsForCheck' | 'allowed'>>): Promise<PublicCodeOverview>
  /** An Owner who has just signed in lets the outside service be asked. */
  asksService(): Promise<void>
  workspace(repositories: readonly string[], orgId?: string, owner?: Person): Promise<string>
  /** As the runner of a workspace. */
  post(workspaceId: string, path: '' | '/check' | '/lines', body: unknown, orgId?: string): Promise<{ status: number; body: any; text: string }>
  /** What the runner asks for new files. */
  question(files: Files, more?: Partial<RunnerPublicCodeCheckRequest>): RunnerPublicCodeCheckRequest
  check(workspaceId: string, files: Files, more?: Partial<RunnerPublicCodeCheckRequest>): Promise<RunnerPublicCodeCheck>
  rows(repositoryId?: string): Promise<Array<Record<string, any>>>
  audits(action: string): Promise<Array<Record<string, any>>>
  flag(isOn: boolean): Promise<void>
  /** Another process of platform-api with the same database and storage, or with another storage. */
  copy(deps?: Partial<WorldApp['deps']>): WorldApp
  close(): Promise<void>
}

export async function publicCodeWorld(tag: string): Promise<PublicCodeWorld> {
  const f = await findingsWorld(tag)
  const { w } = f
  const service = createFakePublicCodeService({
    host: 'codes.fabrikam.test', key: SERVICE_KEY,
    knows: [{ text: SPREAD, component: 'spread-tasks', version: '4.0.2', licences: [{ name: 'AGPL-3.0-only', source: 'component_declared' }, { name: 'MIT', source: 'license_file' }], url: 'https://example.test/spread-tasks', file: 'src/spread.js' }],
  })
  const server = await serveSources([service])
  const net = createFakeNetwork()
  net.route('codes.fabrikam.test', { addresses: ['93.184.215.14'], port: server.port })
  net.route('inside.fabrikam.test', { addresses: ['10.0.0.5'], port: server.port })
  const instances = new Map<string, string>()
  const runnerControl = new Proxy(w.deps.runnerControl, {
    get(target, key) {
      if (key !== 'authenticator') return Reflect.get(target, key)
      return {
        async authenticate({ request }: { request: Request }) {
          const m = /^Bearer runner-session:([0-9a-f-]{36}):([0-9a-f-]{36})$/.exec(request.headers.get('authorization') ?? '')
          if (!m) throw new ApiError('unauthenticated', 'The runner credential was refused.', { details: { reason: 'token_invalid' } })
          const place = `${m[1]}:${m[2]}`
          if (!instances.has(place)) instances.set(place, Bun.randomUUIDv7())
          return { kind: 'runner', runnerInstanceId: instances.get(place)!, orgId: m[1]!, workspaceId: m[2]!, homeWorkspaceId: m[2]!, credentialId: `c-${place}`, credential: 'session' } satisfies RunnerPrincipal
        },
      }
    },
  }) as RunnerControl
  const copy = (deps: Partial<WorldApp['deps']> = {}): WorldApp => w.app({ deps: { flags: w.deps.flags, runnerControl, gitTokens: { ...w.deps.gitTokens, fetchRules: { resolve: net.resolve, fetch: net.fetch } }, ...deps } })
  const app = copy()
  await putSet(app.deps.objectStore, setOf(USUAL_SET))

  let count = 0
  const world: PublicCodeWorld = {
    f, app, net, server, service, copy,
    log: () => JSON.stringify(app.logs()),
    ask: (who, method, path = '', body, org = f.org) => app.call(who, method, `/api/v1/orgs/${org}/public-code${path}`, body),
    async wants(settings) {
      const now: PublicCodeOverview = (await world.ask(f.ctx.members.A.owner, 'GET')).body
      const { isOn, rules, waitsForCheck, allowed, version } = now.settings
      const answer = await world.ask(f.ctx.members.A.owner, 'PUT', '/settings', { isOn, rules, waitsForCheck, allowed, version, ...settings })
      expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, answer.text.slice(0, 300)])
      return answer.body
    },
    async asksService() {
      const owner = await w.signIn(f.ctx.members.A.owner.email)
      const { version } = ((await world.ask(owner, 'GET')).body as PublicCodeOverview).settings
      const answer = await world.ask(owner, 'PUT', '/service', { address: SERVICE, key: SERVICE_KEY, agreed: true, version })
      expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, answer.text.slice(0, 300)])
    },
    async workspace(repositories, orgId = f.org, owner = f.ctx.members.A.editor) {
      const id = Bun.randomUUIDv7()
      const now = new Date(w.clock.now)
      await w.t.admin`
        insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
        values (${id}, ${orgId}, ${`copies-${++count}`}, ${owner.userId}, 'interactive', 'running', 'running', ${now}, 'fake', ${now})`
      let position = 0
      for (const repository of repositories) await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${orgId}, ${repository}, ${position++})`
      return id
    },
    async post(workspaceId, path, body, orgId = f.org) {
      const res = await app.request(`/internal/v1/runner/public-code${path}`, {
        listener: 'internal', method: 'POST', headers: { authorization: `Bearer runner-session:${orgId}:${workspaceId}`, 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body),
      })
      const text = await res.text()
      return { status: res.status, text, body: text ? JSON.parse(text) : null }
    },
    question: (files, more = {}) => ({ repositoryId: f.repository, branch: 'feature/line', commit: 'b'.repeat(40), pullRequest: null, files: newFiles(files), wfp: null, leftOut: false, ...more }),
    async check(workspaceId, files, more = {}) {
      const answer = await world.post(workspaceId, '/check', world.question(files, more))
      expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, answer.text.slice(0, 300)])
      return answer.body
    },
    rows: async (repositoryId = f.repository) => (await w.t.admin`select to_jsonb(c) as row from public_code_checks c where repository_id = ${repositoryId} order by created_at, id`).map(({ row }: { row: Record<string, any> }) => row),
    audits: async (action) => [...(await w.t.admin`select actor_type as "actorType", actor_id as "actorId", target_type as "targetType", target_id as "targetId", details from audit_events where org_id = ${f.org} and action = ${action} order by id`)],
    async flag(isOn) {
      await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.public_code_check', ${{ enabled: isOn, percent: isOn ? 100 : 0 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
      await w.deps.flags.refresh()
      await app.deps.flags.refresh()
    },
    async close() {
      await server.stop()
      await f.close()
    },
  }
  return world
}
