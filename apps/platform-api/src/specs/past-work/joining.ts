/**
 * PAS-1: when every repository is read, what belongs together becomes one piece of work (join.ts), and what is not told is
 * counted with its reason (left-out.ts). No agent is asked.
 *
 * It is worked out outside of a transaction and written in one, so a program that stops in the middle leaves nothing half
 * joined. Of a second reading only what is new is joined: with each other, and with an item of before for whose ticket it was.
 * From here on the names of those who wrote the commits, and the texts as they were written, are gone.
 */
import type { OrgTx } from '@nexgile/db'
import { ticketAddress } from '../../trackers/client.ts'
import type { PastWorkEnv } from './env.ts'
import { JOIN_LIMITS, joinWork, type JoinableWork } from './join.ts'
import { leftOutWithoutReading } from './left-out.ts'
import { cut, kept, People, SOURCE_LIMITS, textOf } from './sources.ts'
import {
  datesFromSources,
  finishedTickets,
  forgetPeople,
  insertSources,
  itemsOfTickets,
  looseSources,
  readPastWork,
  repositoriesOf,
  writeJoined,
  writePastWork,
  type JoinedSource,
  type LooseSource,
  type PastWorkRow,
  type RepositoryRow,
} from './store.ts'

const TICKETS = 50_000
const AT_ONCE = 2_000
const DAY = 86_400_000
/** The issues of a Git host are numbers of one repository; keys of a tracker are the same everywhere. */
const isOfRepository = (ticket: string) => /^[#!]/.test(ticket)

/** Whether every repository is over, so that nothing more comes to join. */
export const isCollected = (repositories: readonly RepositoryRow[]): boolean => repositories.every((r) => r.state === 'read' || r.state === 'failed')

/** Everybody whose name may stand in a text: those who wrote the commits, and the members of the organisation. */
export async function everybody(tx: OrgTx, repositories: ReadonlyArray<Pick<RepositoryRow, 'people'>>, others: readonly string[] = []): Promise<People> {
  const members = await tx.named('specs.past_work.members')<{ name: string }>`
    select u.display_name as name from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and u.display_name is not null limit 20000`
  return new People([...new Set([...repositories.flatMap((r) => r.people), ...members.map((m) => m.name), ...others])])
}

/** The finished tickets that are in no source yet become sources of their own; the joining puts them to the merges that name them. */
async function addTickets(env: PastWorkEnv, tx: OrgTx, past: PastWorkRow, people: People): Promise<void> {
  const tickets = await finishedTickets(tx, past, TICKETS)
  await insertSources(
    tx,
    past,
    tickets.map((t) => ({
      id: Bun.randomUUIDv7(),
      kind: 'ticket',
      repositoryRow: null,
      trackerItemId: t.id,
      sha: null,
      place: 0,
      at: t.at.getTime() > env.now() ? new Date(env.now()) : t.at,
      title: cut(kept(t.title, people), SOURCE_LIMITS.titleChars),
      note: '',
      raw: { message: '', subjects: [], isMerge: false, joins: 0, commits: 0, fileCount: null, request: null },
      requestNumber: null,
      name: t.key,
      url: ticketAddress(t.address, t.key),
      tickets: [t.key],
      files: [],
      leftOut: null,
    })),
    new Date(env.now()),
  )
}

/** What each source says, as it is kept: its words, and the number of its pull request only where it is known to be one. */
function read(source: LooseSource, repository: RepositoryRow | undefined, people: People): { joinable: JoinableWork; note: string; requestNumber: number | null } {
  const raw = source.raw!
  const isTicket = source.kind === 'ticket'
  const { title, note, tickets } = isTicket ? source : textOf(raw, raw.request, people)
  // a host that was asked and does not know the number: it is an issue, or of another repository
  const requestNumber = source.name !== null || repository?.withoutRequests ? source.requestNumber : null
  const leftOut = isTicket ? null : leftOutWithoutReading({ title, message: raw.message, files: source.files, fileCount: raw.fileCount, joins: raw.joins, commits: raw.commits, isMerge: raw.isMerge, isHidden: false })
  return {
    joinable: { id: source.id, repository: source.repositoryRow, sha: source.sha, at: source.at.getTime(), place: source.place, title, note, request: requestNumber, tickets, files: source.files, leftOut },
    note,
    requestNumber,
  }
}

/** Joins what was read since the last time, once every repository is over. */
export async function joinHistory(env: PastWorkEnv, orgId: string, id: string, run: { userId?: string; name: string }): Promise<void> {
  const begun = await env.db.withOrg(
    orgId,
    async (tx) => {
      const past = await readPastWork(tx, id, { lock: true })
      const repositories = past?.state === 'collecting' ? await repositoriesOf(tx, id) : []
      if (!past || past.state !== 'collecting' || !isCollected(repositories)) return null
      const people = await everybody(tx, repositories)
      await addTickets(env, tx, past, people)
      return { past, repositories, people }
    },
    run,
  )
  if (!begun) return
  const { past, repositories, people } = begun
  const byRow = new Map(repositories.map((r) => [r.id, r]))
  const works: Array<ReturnType<typeof read>> = []
  for (let after: string | null = null; ; ) {
    const page: LooseSource[] = await env.db.withOrg(orgId, (tx) => looseSources(tx, id, after, AT_ONCE), run)
    works.push(...page.map((s) => read(s, s.repositoryRow === null ? undefined : byRow.get(s.repositoryRow), people)))
    after = page.at(-1)?.id ?? null
    if (page.length < AT_ONCE) break
  }
  const { bundles, leftOut } = joinWork(works.map((w) => w.joinable))
  const bundleOf = new Map(bundles.flatMap((of) => of.map((source) => [source, of[0]!] as const)))

  await env.db.withOrg(
    orgId,
    async (tx) => {
      const now = await readPastWork(tx, id, { lock: true })
      // another look did it meanwhile
      if (now?.state !== 'collecting' || now.round !== past.round) return
      const known = await itemsBefore(tx, past, bundles, new Map(works.map((w) => [w.joinable.id, w.joinable])))
      await writeJoined(
        tx,
        works.map(({ joinable, note, requestNumber }): JoinedSource => {
          const bundle = bundleOf.get(joinable.id) ?? null
          return { id: joinable.id, title: joinable.title, note, tickets: [...joinable.tickets], requestNumber, bundle, leftOut: leftOut.get(joinable.id) ?? null, itemId: (bundle && known.get(bundle)) ?? null }
        }),
      )
      await datesFromSources(tx, [...new Set(known.values())])
      await forgetPeople(tx, id)
      await writePastWork(tx, { ...now, state: 'reading' }, new Date(env.now()))
    },
    run,
  )
  env.logger.info('Past work: what belongs together is joined', { event: 'specs.past_work.joined', past_work_id: id, sources: works.length, works: bundles.length, left_out: leftOut.size })
}

/** The items of earlier readings to which these pieces of work belong, because they were done for the same ticket not long after. */
async function itemsBefore(tx: OrgTx, past: PastWorkRow, bundles: readonly string[][], works: ReadonlyMap<string, JoinableWork>): Promise<Map<string, string>> {
  if (past.round === 1) return new Map()
  const tickets = [...new Set([...works.values()].flatMap((w) => w.tickets))]
  const items = Map.groupBy(await itemsOfTickets(tx, past.id, tickets), (i) => i.ticket)
  const out = new Map<string, string>()
  for (const of of bundles) {
    const own = of.map((id) => works.get(id)!)
    const first = Math.min(...own.map((w) => w.at))
    const found = own
      .flatMap((w) => w.tickets.flatMap((t) => (items.get(t) ?? []).filter((i) => !isOfRepository(t) || i.repositoryRow === w.repository)))
      .filter((i) => first - i.to.getTime() <= JOIN_LIMITS.ticketPauseDays * DAY)
      .sort((a, b) => b.to.getTime() - a.to.getTime() || (a.itemId < b.itemId ? -1 : 1))[0]
    if (found) out.set(of[0]!, found.itemId)
  }
  return out
}
