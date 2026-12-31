/**
 * A made-up year of a company with 300 people, and what the numbers have to be (CTL-11): the same list of what happened is once put into the database, and once
 * counted here, in plain loops over days, without a line of the code under test.
 */
import type { SQL } from 'bun'
import type { BenefitWork } from '@nexgile/platform-client'

/** The same numbers in the same order for a seed. */
export function randomOf(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

export interface YearRequest {
  repository: number
  number: number
  madeBy: 'agent' | 'person' | 'program'
  work: BenefitWork | ''
  /** Index of the person; null: nobody whom we know. */
  person: number | null
  thread: string | null
  openedAt: Date
  endedAt: Date | null
  state: 'open' | 'merged' | 'closed'
  isChanged: boolean | null
  takesBack: number | null
}
export interface YearUse {
  day: string
  person: number | null
  thread: string
  microusd: number
}
export interface Year {
  people: number
  /** The people of each group; somebody can be in two. */
  groups: number[][]
  /** The group each person counts in: the oldest of theirs. */
  countsIn: Array<number | null>
  repositories: number
  requests: YearRequest[]
  use: YearUse[]
}

const HOUR = 3_600_000
const text = (at: Date): string => at.toISOString().slice(0, 10)
const berlin = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' })
const days = new Map<number, string>()
/** The day in Berlin, where a day begins an hour or two before the one of UTC. */
function dayOf(at: Date): string {
  let day = days.get(at.getTime())
  if (day === undefined) days.set(at.getTime(), (day = berlin.format(at)))
  return day
}

/** `scale` 1: 300 people, 20 repositories and about 9,000 pull requests from January to December 2026. Somebody opens them by day, and they end at any time. */
export function madeUpYear(seed: number, o: { people?: number; repositories?: number; requestsADay?: number } = {}): Year {
  const random = randomOf(seed)
  const pick = (n: number): number => Math.floor(random() * n)
  const people = o.people ?? 300
  const repositories = o.repositories ?? 20
  // sizes: a few large ones, one of five, one of four, one of two
  const groups: number[][] = []
  const sizes = [0.3, 0.2, 0.15, 0.1, 0.08].map((part) => Math.max(5, Math.round(people * part))).concat([5, 4, 2])
  let next = 0
  for (const size of sizes) groups.push(Array.from({ length: size }, () => next++).filter((p) => p < people))
  // three people of the first group are in the second as well
  groups[1]!.push(...groups[0]!.slice(0, 3))
  const countsIn = Array.from({ length: people }, (_, p) => { const g = groups.findIndex((list) => list.includes(p)); return g < 0 ? null : g })

  const requests: YearRequest[] = []
  const use: YearUse[] = []
  const numbers = Array<number>(repositories).fill(0)
  const merged: YearRequest[] = []
  const works: BenefitWork[] = ['thread', 'thread', 'thread', 'automation', 'ticket', 'message', 'repair', 'api']
  let thread = 0
  for (let at = Date.parse('2026-01-01T09:00:00Z'); at <= Date.parse('2026-12-29T09:00:00Z'); at += 24 * HOUR) {
    const month = new Date(at).getUTCMonth()
    // people who only ask something
    for (let i = 0; i < people / 6; i++) use.push({ day: text(new Date(at)), person: pick(people), thread: '', microusd: pick(400_000) })
    for (let i = 0; i < (o.requestsADay ?? 25); i++) {
      // the last two repositories have no agent
      const repository = pick(repositories)
      const isAgent = repository < repositories - 2 && random() < 0.2 + month * 0.04
      const isProgram = !isAgent && random() < 0.1
      const openedAt = new Date(at + pick(5) * HOUR + pick(3_600) * 1_000)
      const endedAt = new Date(openedAt.getTime() + (random() < 0.8 ? pick(4 * 60) : pick(20 * 24) * 60) * 60_000 + 60_000)
      const state = endedAt.getTime() > Date.parse('2026-12-29T20:00:00Z') || random() < 0.03 ? 'open' : random() < 0.1 ? 'closed' : 'merged'
      const work = isAgent ? works[pick(works.length)]! : ''
      const person = isProgram || work === 'automation' || random() < 0.05 ? null : pick(people)
      const id = isAgent ? (0x10000000 + thread++).toString(16) : null
      const request: YearRequest = {
        repository, number: ++numbers[repository]!, madeBy: isAgent ? 'agent' : isProgram ? 'program' : 'person', work, person, thread: id, openedAt, endedAt: state === 'open' ? null : endedAt, state,
        isChanged: state === 'merged' ? (random() < 0.05 ? null : random() < 0.25) : null, takesBack: null,
      }
      requests.push(request)
      if (id) {
        const days = 1 + pick(3)
        for (let d = 0; d < days; d++) use.push({ day: text(new Date(Math.min(openedAt.getTime() + d * 24 * HOUR, Date.parse('2026-12-29T12:00:00Z')))), person, thread: id, microusd: 10_000 + pick(5_000_000) })
      }
      if (state === 'merged') {
        // now and then it takes one back of its repository that was merged some days before
        const before = merged.filter((m) => m.repository === repository && m.endedAt! < openedAt && m.endedAt!.getTime() > openedAt.getTime() - 25 * 24 * HOUR)
        if (random() < 0.08 && before.length > 0) request.takesBack = before[pick(before.length)]!.number
        merged.push(request)
      }
    }
  }
  return { people, groups, countsIn, repositories, requests, use }
}

export interface Placed {
  personIds: string[]
  groupIds: string[]
  repositoryIds: string[]
}

/** Puts it into the database as the look at the hosts, and the runners, write it. */
export async function putYear(admin: SQL, orgId: string, year: Year, installationId: string, tag: string): Promise<Placed> {
  const ids = (n: number) => Array.from({ length: n }, () => Bun.randomUUIDv7())
  const [personIds, groupIds, repositoryIds] = [ids(year.people), ids(year.groups.length), ids(year.repositories)]
  const json = (rows: unknown) => JSON.stringify(rows)
  await admin`insert into users (id, primary_email, email_verified, display_name) select r.id, r.email, true, r.name from jsonb_to_recordset(${json(personIds.map((id, i) => ({ id, email: `${tag}-p${i}@a.test`, name: `Person ${i}` })))}::text::jsonb) as r(id uuid, email text, name text)`
  await admin`insert into memberships (org_id, user_id, role, created_at) select ${orgId}, x::uuid, 'editor', '2025-12-01T08:00:00Z' from jsonb_array_elements_text(${json(personIds)}::text::jsonb) x`
  await admin`insert into org_groups (id, org_id, name, created_at) select r.id, ${orgId}, r.name, r.at from jsonb_to_recordset(${json(groupIds.map((id, i) => ({ id, name: `${tag} group ${i}`, at: `2026-01-01T00:00:${String(i).padStart(2, '0')}Z` })))}::text::jsonb) as r(id uuid, name text, at timestamptz)`
  await admin`insert into org_group_members (org_id, group_id, user_id) select ${orgId}, r.g, r.p from jsonb_to_recordset(${json(year.groups.flatMap((list, g) => list.map((p) => ({ g: groupIds[g], p: personIds[p] }))))}::text::jsonb) as r(g uuid, p uuid)`
  await admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    select r.id, ${orgId}, ${installationId}, 'github', r.id::text, r.name, 'main', true, 'https://github.com/' || r.name, 'https://github.com/' || r.name || '.git', now(), now() from jsonb_to_recordset(${json(repositoryIds.map((id, i) => ({ id, name: `${tag}/repository-${i}` })))}::text::jsonb) as r(id uuid, name text)`
  const requests = year.requests.map((r) => ({ ...r, repository: repositoryIds[r.repository], person: r.person === null ? null : personIds[r.person], threads: r.thread ? [r.thread] : [], back: r.takesBack ? [r.takesBack] : [] }))
  for (let i = 0; i < requests.length; i += 2_000) {
    await admin`
      insert into benefit_requests (org_id, repository_id, number, state, made_by, work, user_id, threads, opened_at, ended_at, is_changed, takes_back, read_at)
      select ${orgId}, r.repository, r.number, r.state, r."madeBy", r.work, r.person, array(select jsonb_array_elements_text(r.threads)), r."openedAt", r."endedAt", r."isChanged", array(select x::int from jsonb_array_elements_text(r.back) x), now()
      from jsonb_to_recordset(${json(requests.slice(i, i + 2_000))}::text::jsonb) as r(repository uuid, number int, state text, "madeBy" text, work text, person uuid, threads jsonb, "openedAt" timestamptz, "endedAt" timestamptz, "isChanged" boolean, back jsonb)`
  }
  const use = year.use.map((u, i) => ({ id: Bun.randomUUIDv7(), key: `${tag}:${i}`, person: u.person === null ? null : personIds[u.person], at: `${u.day}T12:00:00Z`, microusd: u.microusd, dimensions: { model: 'made-up', connectionKind: 'byok', ...(u.thread ? { threadId: `thr_${u.thread}abcd`, work: 'thread' } : { work: 'chat' }) } }))
  for (let i = 0; i < use.length; i += 5_000) {
    await admin`
      insert into usage_events (id, org_id, meter, quantity, occurred_at, user_id, dimensions, source, idempotency_key)
      select r.id, ${orgId}, 'ai.cost_estimate_microusd', r.microusd, r.at, r.person, r.dimensions, 'test', r.key from jsonb_to_recordset(${json(use.slice(i, i + 5_000))}::text::jsonb) as r(id uuid, key text, person uuid, at timestamptz, microusd bigint, dimensions jsonb)`
  }
  return { personIds, groupIds, repositoryIds }
}

export interface Asked {
  /** Months from 0 (January) to 11, both in it. */
  from: number
  to: number
  /** Index of a group; -1: people in none. */
  group?: number
  repository?: number
  work?: BenefitWork
}

const middle = (list: number[]): number | null => {
  if (list.length === 0) return null
  const sorted = [...list].sort((a, b) => a - b)
  const half = sorted.length / 2
  return sorted.length % 2 === 1 ? sorted[Math.floor(half)]! : (sorted[half - 1]! + sorted[half]!) / 2
}
const monthOf = (at: Date): number => Number(dayOf(at).slice(5, 7)) - 1

/** What the numbers of a made-up year have to be. `size`: how many people a group has; under five it has no numbers. `more`: people of the organisation who are in no group and did nothing. */
export function knownResults(year: Year, more: number) {
  const place = (person: number | null) => (person === null ? -1 : (year.countsIn[person] ?? -1))
  const sizeOf = (group: number) => (group === -1 ? more : 0) + year.countsIn.filter((g) => (g ?? -1) === group).length
  /** The day on which it ended is over for 14 days. */
  const isOld = (r: YearRequest) => dayOf(r.endedAt!) <= '2026-12-15'
  const cost = new Map<YearRequest, number>()
  for (const r of year.requests) if (r.madeBy === 'agent' && r.endedAt) cost.set(r, 0)
  const byThread = new Map(year.requests.flatMap((r) => (r.thread ? [[r.thread, r] as const] : [])))
  const known = new Set<YearRequest>()
  for (const u of year.use) {
    const r = u.thread ? byThread.get(u.thread) : undefined
    if (!r?.endedAt || u.day > dayOf(r.endedAt)) continue
    cost.set(r, cost.get(r)! + u.microusd)
    known.add(r)
  }
  const takers = new Map<string, YearRequest[]>()
  for (const r of year.requests) if (r.takesBack && r.state === 'merged') takers.set(`${r.repository}:${r.takesBack}`, [...(takers.get(`${r.repository}:${r.takesBack}`) ?? []), r])
  const isBack = (r: YearRequest) => (takers.get(`${r.repository}:${r.number}`) ?? []).some((t) => t.endedAt! >= r.endedAt! && t.endedAt!.getTime() - r.endedAt!.getTime() <= 14 * 24 * HOUR)

  function numbers(a: Asked, only: (r: YearRequest) => boolean = () => true) {
    const isIn = (r: YearRequest) => (a.group === undefined || place(r.person) === a.group) && (a.repository === undefined || r.repository === a.repository) && (a.work === undefined || r.madeBy !== 'agent' || r.work === a.work)
    const during = (at: Date | null) => at !== null && monthOf(at) >= a.from && monthOf(at) <= a.to
    const all = year.requests.filter(isIn)
    const there = new Set(all.filter((r) => r.madeBy === 'agent' && (during(r.openedAt) || (r.state === 'merged' && during(r.endedAt)))).map((r) => r.repository))
    const of = (madeBy: YearRequest['madeBy']) => {
      const mine = all.filter((r) => r.madeBy === madeBy && (madeBy === 'agent' || there.has(r.repository)) && only(r))
      const merged = mine.filter((r) => r.state === 'merged' && during(r.endedAt))
      const old = merged.filter(isOld)
      const minutes = middle(merged.map((r) => Math.round((r.endedAt!.getTime() - r.openedAt.getTime()) / 60_000)))
      const microusd = mine.filter((r) => during(r.endedAt)).reduce((n, r) => n + (cost.get(r) ?? 0), 0)
      const costOf = merged.filter((r) => known.has(r)).length
      return {
        base: {
          opened: mine.filter((r) => during(r.openedAt)).length, merged: merged.length, minutesToMerge: minutes, changed: { n: merged.filter((r) => r.isChanged).length, of: merged.filter((r) => r.isChanged !== null).length },
          takenBack: { n: old.filter(isBack).length, of: old.length },
        },
        usd: Math.round(microusd / 100) / 10_000, usdForEach: costOf > 0 ? Math.round(Math.round(microusd / costOf) / 100) / 10_000 : null,
      }
    }
    const [agent, person, program] = [of('agent'), of('person'), of('program')]
    return { agents: { ...agent.base, usd: agent.usd, usdForEach: agent.usdForEach, finished: 0 }, people: person.base, programsMerged: program.base.merged, repositories: there.size }
  }
  /** How many different people used an agent from day to day, both in it. */
  const used = (from: string, to: string, group?: number) => new Set(year.use.filter((u) => u.person !== null && u.day >= from && u.day <= to && (group === undefined || place(u.person) === group)).map((u) => u.person)).size
  return { numbers, used, sizeOf, place, isHidden: (group: number) => sizeOf(group) < 5 }
}
