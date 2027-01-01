/**
 * Settings > Benefit (CTL-11): the switch for one organisation, and made-up pasts of an organisation through platform-api's script `seed-benefit.ts`. All days
 * lie before now, so that the page's own time ("Last 3 months") holds them whenever a test runs.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SeedPast } from '../../../platform-api/scripts/seed-benefit-past.ts'
import { platformScript, setFlag } from './admin.ts'
import type { FakeGithubHelpers } from './fixtures.ts'

export const BENEFIT_FLAG = 'cloud.adoption_numbers'
export const benefitOn = (org: { slug: string }): Promise<string> => setFlag(BENEFIT_FLAG, '--enabled', 'true', '--allow-org', org.slug)

const DAY = 86_400_000
const HOUR = 3_600_000

export async function seedPast(org: { id: string }, past: SeedPast): Promise<{ people: string[]; groups: string[]; repositories: string[] }> {
  const folder = await mkdtemp(join(tmpdir(), 'benefit-'))
  try {
    const file = join(folder, 'past.json')
    await writeFile(file, JSON.stringify(past))
    return JSON.parse(await platformScript(['scripts/seed-benefit.ts', '--org', org.id, '--file', file])) as { people: string[]; groups: string[]; repositories: string[] }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

/** Midnight (UTC) of the first day of the page's own time, and of today: yesterday is the last day that is counted. */
export function ownTime(now = Date.now()): { from: number; until: number } {
  const today = Math.floor(now / DAY) * DAY
  const last = new Date(today - DAY)
  return { from: Date.UTC(last.getUTCFullYear(), last.getUTCMonth() - 2, 1), until: today }
}

/**
 * The shop of the target picture: 62 people beside the owner, 41 of them used an agent this month, 212 pull requests of agents were merged, each cost 1.90 US
 * dollars. `Design` has four people. The numbers grow from week to week.
 */
export const SHOP = { people: 63, used: 41, merged: 212, byPeople: 410, programs: 38, finished: 268, groups: { 'Shop team': [118, 26], Data: [36, 11], Trainees: [44, 18], Design: [14, 3] } } as const

export function shopPast(now = Date.now()): SeedPast {
  const { from, until } = ownTime(now)
  const sizes = { 'Shop team': [24, 18], Data: [13, 9], Trainees: [15, 11], Design: [4, 3] } as const
  const groups = Object.keys(sizes) as Array<keyof typeof sizes>
  const people: NonNullable<SeedPast['people']> = []
  const active: number[][] = []
  groups.forEach((name, g) => {
    active.push(Array.from({ length: sizes[name][1] }, (_, i) => people.length + i))
    for (let i = 0; i < sizes[name][0]; i++) people.push({ name: `${name} ${i + 1}`, groups: [g] })
  })
  while (people.length < SHOP.people - 1) people.push({ name: `Somebody ${people.length}`, groups: [] })

  // Everything ends some hours before midnight of the last day; `part` 0 to 1 is the place in the time, and more happens towards its end
  const at = (part: number, hours: number) => new Date(from + Math.floor(part * (until - from - 2 * DAY)) + 8 * HOUR + Math.floor(part * 977) % 5 * HOUR - Math.max(0, hours - 14) * HOUR).toISOString()
  const growing = (i: number, of: number) => ((i + 0.5) / of) ** 0.62
  const requests: NonNullable<SeedPast['requests']> = []
  const works = ['thread', 'thread', 'thread', 'ticket', 'automation', 'message', 'repair', 'thread'] as const
  // the groups take turns, so that each one has some in every week
  const turns = groups.flatMap((name, g) => Array.from({ length: SHOP.groups[name][0] }, (_, i) => ({ g, i, part: (i + 0.5) / SHOP.groups[name][0], isChanged: i % Math.ceil(SHOP.groups[name][0] / SHOP.groups[name][1]) === 0 }))).sort((a, b) => a.part - b.part || a.g - b.g)
  const left = groups.map((name) => SHOP.groups[name][1] as number)
  turns.forEach((turn, i) => {
    const isChanged = turn.isChanged && left[turn.g]! > 0
    if (isChanged) left[turn.g]!--
    const hours = [1.4, 3.4, 7.5][i % 3]!
    requests.push({ repository: i % 3, madeBy: 'agent', openedAt: at(growing(i, SHOP.merged), hours), hours, isChanged, work: works[i % works.length], person: active[turn.g]![i % active[turn.g]!.length]!, usd: 1.9 })
  })
  // what is left of the changed ones, wherever the turns did not reach them
  groups.forEach((_, g) => turns.forEach((turn, i) => { if (turn.g === g && left[g]! > 0 && !requests[i]!.isChanged) { requests[i]!.isChanged = true; left[g]!-- } }))
  for (let i = 0; i < SHOP.byPeople; i++) {
    const hours = [3.1, 9.1, 30][i % 3]!
    requests.push({ repository: i % 3, madeBy: 'person', openedAt: at((i + 0.5) / SHOP.byPeople, hours), hours, isChanged: i % 4 === 0, person: i % 2 === 0 ? i % 56 : null })
  }
  for (let i = 0; i < SHOP.programs; i++) requests.push({ repository: i % 3, madeBy: 'program', openedAt: at((i + 0.5) / SHOP.programs, 1), hours: 1 })
  for (let i = 0; i < 9; i++) requests.push({ repository: i % 3, madeBy: 'agent', openedAt: at(i / 9, 5), hours: 5, isMerged: false, person: active[0]![i]! })
  // One of twenty is taken back some days later by somebody
  const backs = (madeBy: 'agent' | 'person', every: number) => requests.map((r, place) => ({ r, place })).filter(({ r }) => r.madeBy === madeBy && r.isMerged !== false).filter((_, i) => i % every === 7)
  for (const { r, place } of [...backs('agent', 17), ...backs('person', 20)]) {
    const openedAt = Date.parse(r.openedAt) + 3 * DAY
    if (openedAt < until - 2 * DAY) requests.push({ repository: r.repository, madeBy: 'program', openedAt: new Date(openedAt).toISOString(), hours: 1, takesBack: place })
  }
  const all = active.flat()
  const use: NonNullable<SeedPast['use']> = all.map((person) => ({ person, at: new Date(until - 14 * HOUR).toISOString() }))
  for (let day = from; day < until - DAY; day += DAY) {
    const part = (day - from) / (until - from)
    if (![0, 6].includes(new Date(day).getUTCDay())) for (let i = 0; i < 6 + part * 20; i++) use.push({ person: all[(i * 7 + Math.floor(day / DAY)) % Math.floor(12 + part * 29)]!, at: new Date(day + 10 * HOUR).toISOString() })
  }
  // Most of them made a pull request, some answered a question
  const finished: NonNullable<SeedPast['finished']> = Array.from({ length: SHOP.finished }, (_, i) => ({ person: all[i % all.length]!, repository: i % 3, at: at(growing(i, SHOP.finished), 3), work: works[i % works.length] }))
  return { people, groups, repositories: ['acme-shop/web', 'acme-shop/api', 'acme-shop/reports'], requests, use, finished }
}

/** A year of `people` people: ten groups, twenty repositories, 25 pull requests a day. */
export function yearPast(people: number, now = Date.now()): SeedPast {
  const today = Math.floor(now / DAY) * DAY
  const requests: NonNullable<SeedPast['requests']> = []
  const use: NonNullable<SeedPast['use']> = []
  for (let day = 365; day >= 1; day--) {
    const morning = today - day * DAY + 7 * HOUR
    for (let i = 0; i < people / 6; i++) use.push({ person: (day * 31 + i * 7) % people, at: new Date(morning + 2 * HOUR).toISOString(), usd: 0.2 })
    for (let i = 0; i < 25; i++) {
      const hours = 1 + ((day * 13 + i * 5) % 9)
      requests.push({ repository: (day + i) % 20, madeBy: i % 25 < 5 + (365 - day) / 40 ? 'agent' : i % 11 === 0 ? 'program' : 'person', openedAt: new Date(morning + i * 60_000).toISOString(), hours, isChanged: (day + i) % 4 === 0, person: (day * 17 + i * 3) % people, usd: 1.2, isMerged: (day + i) % 9 !== 0 })
    }
  }
  return {
    people: Array.from({ length: people }, (_, i) => ({ name: `Person ${i + 1}`, groups: i < people * 0.9 ? [i % 10] : [] })),
    groups: Array.from({ length: 10 }, (_, i) => `Team ${i + 1}`), repositories: Array.from({ length: 20 }, (_, i) => `acme-shop/part-${i + 1}`), requests, use,
  }
}

/** `count` groups of five people, or `count` repositories, each with one pull request of an agent. */
export function manyPast(count: number, now = Date.now()): SeedPast {
  const morning = Math.floor(now / DAY) * DAY - DAY + 7 * HOUR
  return {
    people: Array.from({ length: 5 * 40 }, (_, i) => ({ name: `Person ${i + 1}`, groups: [i % 40] })), groups: Array.from({ length: 40 }, (_, i) => `Team ${i + 1}`),
    repositories: Array.from({ length: count }, (_, i) => `acme-shop/part-${i + 1}`),
    requests: Array.from({ length: count }, (_, i) => ({ repository: i, madeBy: 'agent' as const, openedAt: new Date(morning + (i % 300) * 60_000).toISOString(), hours: 1, person: i % 200, usd: 1 })), use: [],
  }
}

/** A pull request that was merged before, at the made-up Git host, with commits that have their real days. */
export interface MergedBefore {
  head: string
  title: string
  body?: string
  author?: string
  openedAt: number
  mergedAt: number
  /** Days of the commits: those before `openedAt` are the work, those after it changes. */
  commits: Array<{ at: number; by: 'agent' | 'person' | 'program'; title?: string }>
  isSquashed?: boolean
}
/** `CO_AUTHOR_TRAILER` of `@nexgile/shared/config`, whose module reads files. */
const CO_AUTHOR_TRAILER = 'Co-Authored-By: Nexgile Code <noreply@nexgile.com>'
const WRITERS = { agent: ['Nexgile', 'agents@nexgile.test'], person: ['Lena Lead', 'lena@acme.test'], program: ['renovate[bot]', 'renovate[bot]@users.noreply.example.test'] } as const

/** Puts them into the repository, the first one as number `first`; the commits of an agent end with the line that ours do. */
export async function mergeBefore(github: Pick<FakeGithubHelpers, 'url' | 'inClone'>, repository: string, list: readonly MergedBefore[], first = 1): Promise<void> {
  const made = await github.inClone(repository, (git, _dir, env) => {
    const main = git('rev-parse', '--abbrev-ref', 'HEAD')
    const by = (who: keyof typeof WRITERS, at: number) => {
      const [name, email] = WRITERS[who]
      const day = new Date(at).toISOString()
      Object.assign(env, { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: day, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_COMMITTER_DATE: day })
    }
    const commit = (...rest: string[]) => git('commit', '--quiet', '--allow-empty', ...rest)
    const shas = list.map((one, i) => {
      const baseSha = git('rev-parse', main)
      git('checkout', '--quiet', '-B', one.head, main)
      for (const { at, by: who, title } of one.commits) {
        by(who, at)
        commit('-m', title ?? `Part ${i + 1}`, ...(who === 'agent' ? ['-m', CO_AUTHOR_TRAILER] : []))
      }
      const headSha = git('rev-parse', 'HEAD')
      git('checkout', '--quiet', main)
      by('person', one.mergedAt)
      if (one.isSquashed) commit('-m', `${one.title} (#${first + i})`)
      else git('merge', '--quiet', '--no-ff', '-m', `Merge pull request #${first + i}`, one.head)
      return { baseSha, headSha, mergeSha: git('rev-parse', 'HEAD') }
    })
    git('push', '--quiet', 'origin', main, ...new Set(list.map(({ head }) => head)))
    return shas
  })
  for (const [i, one] of list.entries()) {
    const body = { number: first + i, title: one.title, body: one.body ?? '', head: one.head, author: one.author ?? 'lena-lead', createdAt: new Date(one.openedAt).toISOString(), mergedAt: new Date(one.mergedAt).toISOString(), ...made[i] }
    const answer = await fetch(`${github.url}/_dev/pulls/${repository}/before`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!answer.ok) throw new Error(`POST /_dev/pulls/${repository}/before answered ${answer.status}: ${(await answer.text()).slice(0, 300)}`)
  }
}
