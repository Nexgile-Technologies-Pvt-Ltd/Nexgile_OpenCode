/**
 * Made-up past work for the tests of PAS-2 and PAS-3 and for pictures: a reading that is done, with phases, items and their sources, as the
 * service leaves it, without a repository on the disk and without an agent. Development and test only
 * (`scripts/seed-past-work.ts` refuses any other `NEXGILE_ENV`).
 */
import type { OrgTx } from '@nexgile/db'
import type { PastWorkLeftOut } from '@nexgile/platform-client'
import { addRepositories, datesOfPhases, insertItems, insertPastWork, insertPhases, insertSources, pastWorkOf, putIntoPhases, repositoriesOf, topPlace, writeJoined, writePastWork, writeRepository, type NewSource } from './store.ts'

export interface SeedSource {
  /** A pull request with this number; without one a commit. */
  request?: number
  /** A finished ticket with this key. */
  ticket?: string
  title: string
  /** `2024-03-05`, or a moment. */
  day: string
  files?: string[]
  url?: string
  /** Which repository of the project, in the order of their names; the first without it. */
  repository?: number
}
export interface SeedItem {
  title: string
  phase?: string
  /** A feature's id, or only a name. */
  feature?: { id?: string; name: string }
  sources: SeedSource[]
}
export interface SeedPastWork {
  projectId: string
  startedBy: string
  at: Date
  items: readonly SeedItem[]
  leftOut?: ReadonlyArray<SeedSource & { reason: PastWorkLeftOut }>
}

const momentOf = (day: string) => new Date(day.length === 10 ? `${day}T12:00:00.000Z` : day)
let shas = 0
const nextSha = () => new Bun.CryptoHasher('sha1').update(`past-work-seed-${process.pid}-${performance.now()}-${++shas}`).digest('hex')

/** Adds what is given to the project's reading, which is made when there is none. The ids of the items, in their order. */
export async function seedPastWork(tx: OrgTx, p: SeedPastWork): Promise<{ pastWorkId: string; itemIds: string[]; phases: Map<string, string> }> {
  await insertPastWork(tx, { id: Bun.randomUUIDv7(), projectId: p.projectId, since: null, budgetUsd: 3, startedBy: p.startedBy, at: p.at })
  const past = (await pastWorkOf(tx, p.projectId, { lock: true }))!
  await addRepositories(tx, past, p.at)
  const repositories = await repositoriesOf(tx, past.id)
  const places = new Map<string, number>()
  for (const r of repositories) {
    places.set(r.id, await topPlace(tx, r.id))
    await writeRepository(tx, { ...r, state: 'read', worksOver: true, commitSha: nextSha(), readAt: p.at })
  }
  const sourceOf = (s: SeedSource): NewSource => {
    const repository = s.ticket === undefined ? repositories[s.repository ?? 0] : undefined
    if (s.ticket === undefined && !repository) throw new Error('The project has no repository for this source.')
    const place = repository ? places.get(repository.id)! + 1 : 0
    if (repository) places.set(repository.id, place)
    return {
      id: Bun.randomUUIDv7(),
      kind: s.ticket !== undefined ? 'ticket' : s.request !== undefined ? 'merge' : 'commit',
      repositoryRow: repository?.id ?? null,
      trackerItemId: null,
      sha: repository ? nextSha() : null,
      place,
      at: momentOf(s.day),
      title: s.title,
      note: '',
      raw: null,
      requestNumber: s.request ?? null,
      name: s.ticket ?? (s.request === undefined ? null : `#${s.request}`),
      url: s.url ?? null,
      tickets: [],
      files: s.files ?? [],
      leftOut: null,
    }
  }
  const items = p.items.map((i) => {
    const sources = i.sources.map(sourceOf)
    const days = sources.map((s) => s.at.getTime())
    return { id: Bun.randomUUIDv7(), title: i.title, featureId: i.feature?.id ?? null, featureName: i.feature?.name ?? null, gathered: true, from: new Date(Math.min(...days)), to: new Date(Math.max(...days)), sources, phase: i.phase }
  })
  const leftOut = (p.leftOut ?? []).map((s) => ({ ...sourceOf(s), leftOut: s.reason }))
  await insertItems(tx, past, items.map(({ sources: _s, phase: _p, ...i }) => i), p.at)
  await insertSources(tx, past, [...items.flatMap((i) => i.sources), ...leftOut], p.at)
  await writeJoined(tx, items.flatMap((i) => i.sources.map((s) => ({ id: s.id, title: s.title, note: '', tickets: [], requestNumber: s.requestNumber, bundle: s.id, leftOut: null, itemId: i.id }))))
  const known = (await tx.named('specs.past_work.seed_phases')<{ id: string; name: string }>`select id, name from past_work_phases where org_id = ${tx.orgId} and past_work_id = ${past.id}`).map((x) => [x.name, x.id] as const)
  const phases = new Map<string, string>(known)
  const news = [...new Set(items.flatMap((i) => (i.phase !== undefined && !phases.has(i.phase) ? [i.phase] : [])))]
  for (const name of news) phases.set(name, Bun.randomUUIDv7())
  await insertPhases(tx, past, news.map((name) => ({ id: phases.get(name)!, name, from: p.at, to: p.at })), p.at)
  await putIntoPhases(tx, items.flatMap((i) => (i.phase === undefined ? [] : [{ itemId: i.id, phaseId: phases.get(i.phase)! }])))
  await datesOfPhases(tx, past.id)
  await writePastWork(tx, { ...past, state: 'done', endedAt: p.at }, p.at)
  return { pastWorkId: past.id, itemIds: items.map((i) => i.id), phases }
}

const VERBS = ['Add', 'Speed up', 'Show', 'Repair', 'Check', 'Send', 'Import', 'Print']
const THINGS = ['the price list', 'the basket', 'a customer', 'the delivery note', 'an invoice', 'the stock', 'a discount', 'the order list', 'a return', 'the search']

/** `count` items over `phases` phases, the same each time: many items for the tests of time and of long lists. Pure. */
export function manyItems(count: number, opts: { phases?: number; features?: ReadonlyArray<{ id?: string; name: string }>; firstRequest?: number } = {}): SeedItem[] {
  const phases = opts.phases ?? 7
  const start = Date.parse('2022-01-10T12:00:00.000Z')
  return Array.from({ length: count }, (_, n) => {
    const day = (more: number) => new Date(start + Math.floor((n * 1_400) / count) * 86_400_000 + more * 86_400_000).toISOString().slice(0, 10)
    const title = `${VERBS[n % VERBS.length]} ${THINGS[(n * 7) % THINGS.length]}, part ${n + 1}`
    const request = (opts.firstRequest ?? 1) + n
    const files = [`src/part-${n % 20}/file-${n}.ts`]
    // one of eight has commits only, one of sixteen only a ticket
    const sources: SeedSource[] = n % 16 === 15 ? [{ ticket: `OLD-${n + 1}`, title, day: day(0) }] : n % 8 === 3 ? [{ title, day: day(0), files }, { title: `${title}, once more`, day: day(2), files }] : [{ request, title, day: day(1), files }]
    const feature = opts.features?.length ? opts.features[n % opts.features.length] : undefined
    return { title, phase: `Phase ${Math.floor((n * phases) / count) + 1}`, ...(feature ? { feature } : {}), sources }
  })
}
