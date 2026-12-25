/** A database of the Runtime for one test file, on the server of TEST_DATABASE_URL, and a small company in it. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { addRelease, addRun, FolderObjects, migrateStore, openStore, putArea, putIdentity, putPerson, sha256, takeCase, type OpenStoreOptions, type Store } from '../index.ts'

export interface TestStore {
  store: Store
  /** The address with every right: for looking at what the program did, or for harming it on purpose. Never print it. */
  ownerUrl: string
  folder: string
  drop(): Promise<void>
}

/** Areas `finance` and `sales`, without anything in them. Work that asks for a second connection while it holds one fails, and `drop` fails then too: the code around it may have taken the failure for another one. */
export async function createTestStore(options: Partial<Omit<OpenStoreOptions, 'url'>> = {}): Promise<TestStore> {
  // an empty database: the migrations of @nexgile/db are platform-api's
  const database = await createTestDatabase({ migrate: false, report: false })
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-agents-'))
  try {
    await migrateStore({ url: database.url, version: '0.0.0-test' })
    const inside = new Set<string>()
    const onInside: OpenStoreOptions['onInside'] = ({ outer, inner }) => inside.add(`"${inner}" asked for a connection to the database while "${outer}" held one.`)
    const store = await openStore({ url: database.url, objects: new FolderObjects(folder), allowOwner: true, onInside, ...options })
    const at = new Date('2026-12-01T08:00:00Z')
    await store.asAdministrator(async (tx) => {
      await putArea(tx, { id: 'finance', name: 'Finance', timeZone: 'Europe/Berlin', at })
      await putArea(tx, { id: 'sales', name: 'Sales', timeZone: 'America/New_York', at })
    })
    return {
      store,
      ownerUrl: database.url,
      folder,
      async drop() {
        await store.close()
        await database.drop()
        await rm(folder, { recursive: true, force: true })
        if (inside.size > 0) throw new Error([...inside].join('\n'))
      },
    }
  } catch (err) {
    await database.drop()
    await rm(folder, { recursive: true, force: true })
    throw err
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

/** Lets each agent and each workflow of a package use every connection that the package names, with its own account. */
export async function openConnections(store: Store, area: string, pkg: Pick<AgentPackage, 'manifest' | 'agents' | 'workflows' | 'connections'>, options: { except?: string[] } = {}): Promise<void> {
  const at = new Date('2026-12-01T09:30:00Z')
  const { id: sponsor } = await store.asAdministrator((tx) => putPerson(tx, { id: 'answers-for-agents', issuer: 'https://id.example.com', subject: 'answers-for-agents', email: 'answers-for-agents@acme.test', name: 'Ann Answers', at }))
  const connections = Object.fromEntries(Object.keys(pkg.connections?.connections ?? {}).map((name) => [name, name]))
  const all = [...Object.keys(pkg.agents).map((id) => ({ kind: 'agent' as const, id })), ...Object.keys(pkg.workflows).map((id) => ({ kind: 'workflow' as const, id }))]
  await store.inArea(area, async (tx) => {
    for (const who of all) if (!options.except?.includes(who.id)) await putIdentity(tx, { ...who, package: pkg.manifest.name, sponsor, until: LAST_DAY, connections, by: 'test', at })
  })
}
