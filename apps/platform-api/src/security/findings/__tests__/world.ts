/** A world with two organisations and made-up repositories, for the tests of the list of findings. */
import { SQL } from 'bun'
import { type OrgsWorld, orgsWorld, twoOrgs, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { addFindings, type FindingsEnv, type NewFindings } from '../take.ts'
import type { FindingActor, IncomingFinding, Source, TakeIn, TakenIn } from '../types.ts'

export const OURS: Source = { kind: 'own_scan', name: '' }
export const SONAR: Source = { kind: 'scanner', name: 'SonarQube' }
export const DAY = 86_400_000
export const PLATFORM: FindingActor = { userId: null, audit: { type: 'system', id: 'security' } }

export interface FindingsWorld {
  w: OrgsWorld
  ctx: TwoOrgContext
  org: string
  repository: string
  told: NewFindings[]
  env: FindingsEnv
  newRepository(name: string, options?: { defaultBranch?: string; provider?: string; orgId?: string }): Promise<string>
  take(findings: readonly IncomingFinding[], options?: Partial<Omit<TakeIn, 'findings'>>): Promise<TakenIn>
  /** The rows of the list, the oldest first. */
  rows(repositoryId?: string): Promise<Array<Record<string, any>>>
  events(findingId: string): Promise<Array<{ what: string; from: string | null; to: string | null; details: any; reason: string | null }>>
  /** An empty list in a new repository, with nobody told. */
  anew(): Promise<void>
  after(ms: number): void
  close(): Promise<void>
}

let count = 0

export async function findingsWorld(tag: string, options: Parameters<typeof orgsWorld>[0] = {}): Promise<FindingsWorld> {
  const w = await orgsWorld(options)
  const ctx = await twoOrgs(w, tag)
  const admin: SQL = w.t.admin
  const org = ctx.orgA.id
  const world: FindingsWorld = {
    w, ctx, org, repository: '', told: [],
    env: {
      audit: createAuditSink({ db: w.t.db, env: 'test' }),
      now: () => w.clock.now,
      isOn: () => true,
      tell: async (_tx, news) => void world.told.push(news),
    },
    async newRepository(name, { defaultBranch = 'main', provider = 'github', orgId = org } = {}) {
      const [id, installation, n] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), ++count]
      const now = new Date(w.clock.now)
      await admin`
        insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
        values (${installation}, ${orgId}, 'github', ${String(700_000 + n)}, ${`made-up-${n}`}, 'organization', 'selected', ${{ metadata: 'read' }}::jsonb, ${ctx.members.A.admin.userId}, ${now}, ${now})`
      await admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
        values (${id}, ${orgId}, ${installation}, ${provider}, ${String(800_000 + n)}, ${name}, ${defaultBranch}, true, ${`https://github.com/${name}`}, ${`https://github.com/${name}.git`}, ${now}, ${now})`
      return id
    },
    take: (findings, options = {}) =>
      w.t.db.withOrg(org, (tx) => addFindings(tx, world.env, PLATFORM, { repositoryId: world.repository, branch: 'main', commit: 'a'.repeat(40), seenAt: new Date(w.clock.now), source: OURS, whole: { areas: ['security'] }, ...options, findings }), { name: 'test.take' }),
    rows: async (repositoryId = world.repository) => (await admin`select to_jsonb(f) as row from security_findings f where repository_id = ${repositoryId} order by first_seen_at, id`).map(({ row }: { row: Record<string, any> }) => row),
    events: async (findingId) => [...(await admin`select what, from_state as "from", to_state as "to", details, reason from security_finding_events where finding_id = ${findingId} order by at, id`)],
    async anew() {
      world.repository = await world.newRepository(`acme/shop-${++count}`)
      world.told.length = 0
    },
    after(ms) {
      w.clock.now += ms
    },
    close: () => w.close(),
  }
  return world
}

/** A made-up file with `count` weak places, each in a function of its own. */
export function weakFile(name: string, places: number): string[] {
  const lines = [`import { db } from '../db'`, `import { app } from '../app'`, '']
  for (let i = 0; i < places; i++) {
    lines.push(
      `export async function ${name}${i}(c, input${i}) {`,
      `  const wanted${i} = input${i}.query('${name}-${i}')`,
      `  const rows = await db.query('select * from ${name}_${i} where id = ' + wanted${i})`,
      `  if (rows.length === 0) return c.notFound()`,
      `  return c.json({ ${name}${i}: rows[0], page: ${i} })`,
      `}`,
      '',
    )
  }
  return lines
}

/** What a scan finds in made-up files: every line that puts a query together out of texts. */
export function scan(files: Readonly<Record<string, readonly string[]>>): IncomingFinding[] {
  const found: IncomingFinding[] = []
  for (const [path, lines] of Object.entries(files)) {
    lines.forEach((line, i) => {
      if (!/query\(\s*$|query\(.*\+/.test(line)) return
      const first = Math.max(0, i - 15)
      found.push({ cwe: [89], rule: 'code.sql-concatenation', severity: 'high', title: 'A query is put together out of texts', path, startLine: i + 1, endLine: i + 1, code: { startLine: first + 1, lines: lines.slice(first, i + 16) } })
    })
  }
  return found
}
