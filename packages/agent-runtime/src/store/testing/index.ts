/** A database of the Runtime for one test file, on the server of TEST_DATABASE_URL, and a small company in it. */
import { SQL } from 'bun'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { createTestDatabase, startTcpProxy } from '@nexgile/db/src/testing.ts'
import { addRelease, addRun, beginRecoveries, FolderObjects, migrateStore, openAfterRestore, openStore, putArea, putIdentity, putPerson, sha256, takeCase, type OpenStoreOptions, type Store } from '../index.ts'

export interface TestStore {
  store: Store
  /** The address with every right: for looking at what the program did, or for harming it on purpose. Never print it. */
  ownerUrl: string
  folder: string
  /** With `countsTrips`: how often the store has waited for the database so far. */
  trips(): number
  drop(): Promise<void>
}

/**
 * How often PostgreSQL has ended a transaction of this database because two of them waited for each other. Ask when the programs of the test
 * have closed their connections: each hands in its number at its end.
 */
export async function countDeadlocks(ownerUrl: string): Promise<number> {
  const sql = new SQL(ownerUrl, { max: 1 })
  try {
    for (let look = 0; look < 30; look++) {
      const [{ open }] = (await sql`select count(*)::int as open from pg_stat_activity where datname = current_database() and backend_type = 'client backend' and pid <> pg_backend_pid()`) as [{ open: number }]
      if (open === 0) break
      await Bun.sleep(10)
    }
    const [{ deadlocks }] = (await sql`select deadlocks::int as deadlocks from pg_stat_database where datname = current_database()`) as [{ deadlocks: number }]
    return deadlocks
  } finally {
    await sql.close().catch(() => {})
  }
}

/** Why a test fails at its end although nothing was wrong in it. Null: no two transactions waited for each other. */
export async function deadlockProblem(ownerUrl: string): Promise<string | null> {
  const count = await countDeadlocks(ownerUrl)
  if (count === 0) return null
  return `${count === 1 ? 'Once' : `${count} times`}, two transactions waited for each other, and PostgreSQL ended one. Its log says "deadlock detected" with both statements. The order of the rows is in docs/agents/database.md.`
}

/**
 * Areas `finance` and `sales`, without anything in them. Work that asks for a second connection while it holds one fails, and `drop` fails then
 * too: the code around it may have taken the failure for another one. It fails for the same reason when two transactions waited for each
 * other, unless the test `mayDeadlock`.
 */
export async function createTestStore({ mayDeadlock = false, countsTrips = false, ...options }: Partial<Omit<OpenStoreOptions, 'url'>> & { mayDeadlock?: boolean; countsTrips?: boolean } = {}): Promise<TestStore> {
  // an empty database: the migrations of @nexgile/db are platform-api's
  const database = await createTestDatabase({ migrate: false, report: false })
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-agents-'))
  const { hostname, port } = new URL(database.url)
  const proxy = countsTrips ? startTcpProxy({ host: hostname, port: Number(port || 5432) }) : null
  const url = proxy ? Object.assign(new URL(database.url), { hostname: '127.0.0.1', port: String(proxy.port) }).href : database.url
  try {
    await migrateStore({ url: database.url, version: '0.0.0-test' })
    const inside = new Set<string>()
    const onInside: OpenStoreOptions['onInside'] = ({ outer, inner }) => inside.add(`"${inner}" asked for a connection to the database while "${outer}" held one.`)
    const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, onInside, ...options })
    const at = new Date('2026-12-01T08:00:00Z')
    await store.asAdministrator(async (tx) => {
      await putArea(tx, { id: 'finance', name: 'Finance', timeZone: 'Europe/Berlin', at })
      await putArea(tx, { id: 'sales', name: 'Sales', timeZone: 'America/New_York', at })
    })
    return {
      store,
      ownerUrl: database.url,
      folder,
      trips() {
        if (!proxy) throw new Error('This store does not count its trips.')
        return proxy.trips
      },
      async drop() {
        await store.close()
        proxy?.stop()
        const deadlock = mayDeadlock ? null : await deadlockProblem(database.url)
        await database.drop()
        await rm(folder, { recursive: true, force: true })
        if (deadlock) throw new Error(deadlock)
        if (inside.size > 0) throw new Error([...inside].join('\n'))
      },
    }
  } catch (err) {
    proxy?.stop()
    await database.drop()
    await rm(folder, { recursive: true, force: true })
    throw err
  }
}

/** What `work` gives while this area waits after a restore from a backup. Then an operator opens it. */
export async function whileRestored<T>(store: Store, area: string, work: () => Promise<T>): Promise<T> {
  const [id, at] = [`recovery-${crypto.randomUUID()}`, new Date()]
  await store.asAdministrator((tx) => beginRecoveries(tx, { id, why: 'by_hand', at, backTo: null }))
  try {
    return await work()
  } finally {
    await store.inArea(area, (tx) => openAfterRestore(tx, id, { by: 'server:test', reason: 'Compared it.', at, lookUntil: at }))
  }
}

/** A release of the package `refunds` in an area. Returns its id. */
export async function addTestRelease(store: Store, area: string, version = '1.0.0'): Promise<string> {
  const id = `${area}-refunds-${version}`
  const at = new Date('2026-12-01T09:00:00Z')
  await store.inArea(area, (tx) =>
    addRelease(tx, {
      id,
      package: 'refunds',
      version,
      digest: sha256(`refunds ${version}`),
      format: 'nexgile.agents/v1',
      signer: 'test-key',
      signedAt: at,
      statement: { name: 'refunds', version },
      archive: { digest: sha256(`archive ${version}`), size: 1000 },
      needsConnections: ['service-desk'],
      keyIds: [],
      installedBy: 'operator-1',
      installedAt: at,
    }),
  )
  return id
}

/** A run of `refunds` for a case of its own; it runs. Returns its id. */
export async function addTestRun(store: Store, area: string, options: { releaseId?: string; id?: string; at?: Date; workflow?: string } = {}): Promise<string> {
  const { workflow = 'refund' } = options
  const releaseId = options.releaseId ?? (await addTestRelease(store, area))
  const id = options.id ?? Bun.randomUUIDv7()
  const at = options.at ?? new Date('2026-12-02T10:00:00Z')
  await store.inArea(area, async (tx) => {
    const { caseId } = await takeCase(tx, { package: 'refunds', workflow, key: `case of ${id}`, caseId: Bun.randomUUIDv7(), runId: id, until: new Date(at.getTime() + 30 * 86_400_000), at })
    await addRun(tx, { id, caseId, releaseId, package: 'refunds', workflow, state: 'running', startedBy: { kind: 'person', id: 'person-1' }, input: { inline: { order: 4711 } }, at })
  })
  return id
}

/** The last day on which somebody answers for an agent or a workflow of a test: far ahead, because a program that starts pauses one whose day is over. */
export const LAST_DAY = new Date(Date.now() + 400 * 86_400_000).toISOString().slice(0, 10)

/**
 * Lets each agent and each workflow of a package use every connection that the package names, with its own account. Who answers for them came through the sign-in service of `test-program.ts`: a
 * program that finds somebody of another one does not start.
 */
export async function openConnections(store: Store, area: string, pkg: Pick<AgentPackage, 'manifest' | 'agents' | 'workflows' | 'connections'>, options: { except?: string[] } = {}): Promise<void> {
  const at = new Date('2026-12-01T09:30:00Z')
  const { id: sponsor } = await store.asAdministrator((tx) => putPerson(tx, { id: 'answers-for-agents', issuer: 'https://sign-in.example.com', subject: 'answers-for-agents', email: 'answers-for-agents@acme.test', name: 'Ann Answers', at }))
  const connections = Object.fromEntries(Object.keys(pkg.connections?.connections ?? {}).map((name) => [name, name]))
  const all = [...Object.keys(pkg.agents).map((id) => ({ kind: 'agent' as const, id })), ...Object.keys(pkg.workflows).map((id) => ({ kind: 'workflow' as const, id }))]
  await store.inArea(area, async (tx) => {
    for (const who of all) if (!options.except?.includes(who.id)) await putIdentity(tx, { ...who, package: pkg.manifest.name, sponsor, until: LAST_DAY, connections, by: 'test', at })
  })
}
