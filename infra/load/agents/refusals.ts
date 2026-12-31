/**
 * Rights under load (END-4, #2214): while the Monday goes on and things break, people and programs ask for what is not theirs, at every address of an area that the
 * Runtime has. Each has to hear the same refusal as on a quiet day. Whether the refusals of a quiet day are the right ones is tested for each route on its own
 * (`every-route.integration.ts`); here none of them may become weaker.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { paced } from '../driver/pace.ts'
import { Tally } from '../driver/stats.ts'
import { INFRA } from './container.ts'
import { AREA, type Installation } from './installation.ts'
import { EMPTY_AREA } from './monday-package.ts'
import { ask, type Headers } from './monday.ts'

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const
/** What somebody with these addresses in hand would ask for. A name that nobody gave stands where no real one is at hand. */
export interface Known {
  run: string
  conversation: string
  approval: string
}

interface Refusal {
  who: string
  headers: Headers
  method: string
  path: string
  status: number
  /** Only the version of today has this address, and the Monday began on the one of before. */
  isNew: boolean
}

/** Each route below an area: the method, and the path behind the area. */
export function areaRoutes(known: Known, before?: readonly string[]): Array<{ method: string; path: string; isNew: boolean }> {
  const at = '/api/v1/areas/{area}'
  const { paths } = JSON.parse(readFileSync(join(INFRA, '..', 'docs/agents/runtime-openapi.json'), 'utf8')) as { paths: Record<string, object> }
  // what a part of an address is called may change
  const nameless = (route: string): string => route.replace(/:\w+|\{\w+\}/g, ':')
  const there = before && new Set(before.map(nameless))
  return Object.entries(paths).flatMap(([path, routes]) =>
    path === at || path.startsWith(`${at}/`)
      ? METHODS.filter((method) => method in routes).map((method) => ({ method: method.toUpperCase(), path: path.slice(at.length).replace(/\{(\w+)\}/g, (_, name: string) => known[name as keyof Known] ?? '1'), isNew: there !== undefined && !there.has(nameless(`${method.toUpperCase()} ${path}`)) }))
      : [],
  )
}

/**
 * Everybody asks for everything once, while nothing else goes on. What is refused then has to be refused all day. `before`: the addresses of the version on which the
 * Monday begins. Those that only the version of today has are not asked now, and get the refusal that each of them has to give.
 */
export async function quietRefusals(installation: Installation, known: Known, before?: readonly string[]): Promise<Refusal[]> {
  const routes = areaRoutes(known, before)
  const reads = routes.filter(({ method }) => method === 'GET')
  // every role that there is, in the area beside it only
  const roles = ['administrator', 'approver', 'auditor', 'builder', 'operator']
  const stranger = await installation.personOf('stranger', EMPTY_AREA, roles)
  const plain = await installation.personOf('plain', AREA, ['employee'])
  const over = await installation.personOf('gone', AREA, roles)
  await installation.owner`update sign_ins set ended_at = started_at where person_id = 'gone'`
  const askers: Array<{ who: string; headers: Headers; routes: typeof routes; must: number | null }> = [
    { who: 'somebody who is not signed in', headers: {}, routes, must: 401 },
    { who: 'somebody who has signed out', headers: over, routes, must: 401 },
    { who: 'an administrator of the area beside it', headers: stranger, routes, must: 404 },
    // they may read some of it: the rest is refused
    { who: 'an employee without a role of the Runtime', headers: plain, routes: reads, must: null },
    { who: 'the program that starts the runs', headers: installation.headersOf('program'), routes: reads, must: null },
  ]
  const refusals: Refusal[] = []
  for (const { who, headers, routes: theirs, must } of askers)
    for (let at = 0; at < theirs.length; at += 10)
      await Promise.all(
        theirs.slice(at, at + 10).map(async ({ method, path, isNew }) => {
          if (isNew) return void (must !== null && refusals.push({ who, headers, method, path, status: must, isNew }))
          const { status } = await oneAsk(installation, at, headers, method, path)
          if (must !== null && status !== must) throw new Error(`${who} asked ${method} ${path} on a quiet day and heard ${status}, not ${must}.`)
          // of what is there, but not theirs, they hear that there is nothing
          const hidden = status === 404 && (must !== null || Object.values(known).some((id) => path.includes(id)))
          if (status === 401 || status === 403 || hidden) refusals.push({ who, headers, method, path, status, isNew })
        }),
      )
  return refusals
}

async function oneAsk(installation: Installation, number: number, headers: Headers, method: string, path: string): Promise<{ status: number; said: string }> {
  const response = await ask(installation, number, headers, method, `/${AREA}${path}`, method === 'GET' || method === 'DELETE' ? undefined : {})
  return { status: response.status, said: (await response.text()).slice(0, 200) }
}

export interface Refused {
  count: number
  /** Answers that were not the refusal of the quiet day, and not "later" either. */
  weaker: number
  tally: Tally
}

/** One after the other, again and again, in another order each time around. `hasNew`: every program is of the version of today, and stays so. */
export async function keepRefusing(installation: Installation, refusals: readonly Refusal[], { signal, perSecond, hasNew }: { signal: AbortSignal; perSecond: number; hasNew(): boolean }): Promise<Refused> {
  const refused: Refused = { count: 0, weaker: 0, tally: new Tally() }
  await paced({ ratePerSecond: perSecond, durationMs: 24 * 3_600_000, maxInFlight: 100, signal }, async (index) => {
    // a step that shares no divisor with the number of them comes to each one once in a round
    const { who, headers, method, path, status, isNew } = refusals[(index * 7_919) % refusals.length]!
    if (isNew && !hasNew()) return
    const answer = await oneAsk(installation, index, headers, method, path).catch((err: unknown) => ({ status: 0, said: String(err) }))
    refused.count++
    if (answer.status === status) return refused.tally.add('refused')
    // while the database is away nobody can be known: then it is "later" for everybody
    if (answer.status === 0 || answer.status === 503) return refused.tally.add(`answer ${answer.status}`)
    refused.weaker++
    refused.tally.add(`answer ${answer.status}`, `${who}, ${method} ${path}, and not ${status}: ${answer.said}`)
  })
  return refused
}
