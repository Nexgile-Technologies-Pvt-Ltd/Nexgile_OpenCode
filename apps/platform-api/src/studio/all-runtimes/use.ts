/**
 * Reports of the use of agents for any days, over all Runtimes of an organisation (SEE-4, docs/agents/all-runtimes.md). Every part is read as the person who
 * asks, so each sum is of what that person may see. What is missing is named: a Runtime that was not heard, and an area that lets Studio know less.
 */
import { daysBeside, daysOf, daysIn } from '@nexgile/agent-spec/use-times'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_USE_APART, STUDIO_USE_LIMITS as L, type StudioUseBy, type StudioUseKey, type StudioUseLine, type StudioUseQuery, type StudioUseReport, type StudioUseSums,
} from '@nexgile/platform-client'
import { type Who } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { ApiError } from '../../http/errors.ts'
import { hiddenFor } from '../runtimes/routes.ts'
import { listRuntimes, stateOf, type RuntimeRow } from '../runtimes/store.ts'
import { unitOfThing } from '../units/store.ts'
import { saidOfThemselves } from './store.ts'
import { isTime, keysOf, NOT_TOLD, SEAM, sumUseOfAll, todayOf, toldNow, type Days, type PersonOfUse } from './use-store.ts'

const DAY_MS = 86_400_000
const USUAL_TIME = '30_days'

const refuse = (path: string, message: string): never => {
  throw new ApiError('validation_failed', message, { details: [{ path, message }] })
}

/** The days that somebody asks for, and those beside them. What is older than what Studio keeps has nothing beside it. */
export function daysAsked({ time, from, to, beside }: Pick<StudioUseQuery, 'time' | 'from' | 'to' | 'beside'>, today: string): { days: Days; beside: Days | null } {
  if (time && (from || to)) refuse('time', 'Give a time with a name, or two days.')
  if (!from !== !to) refuse(from ? 'to' : 'from', 'Give both days.')
  const days = from && to ? { from, to } : daysOf(time ?? USUAL_TIME, today)
  if (days.from > days.to) refuse('to', 'The last day is before the first one.')
  if (daysIn(days) > L.days) refuse('from', `A report has at most ${L.days} days.`)
  if (beside === 'nothing') return { days, beside: null }
  const other = daysBeside(beside, from ? null : (time ?? USUAL_TIME), days, today)
  const oldest = new Date(Date.parse(today) - L.days * DAY_MS).toISOString().slice(0, 10)
  return { days, beside: other.from < oldest ? null : other }
}

interface Names {
  runtimes: ReadonlyMap<string, RuntimeRow>
  units: ReadonlyMap<string, { id: string; name: string }>
  people: ReadonlyMap<string, PersonOfUse>
}
function keySaid(by: StudioUseBy, text: string, { runtimes, units, people }: Names): StudioUseKey {
  const [first, second = ''] = text.split(SEAM) as [string, string?]
  const name = second === NOT_TOLD ? null : second
  const runtime = (id: string) => ({ id, name: runtimes.get(id)?.name ?? '' })
  switch (by) {
    case 'runtime': return { by, ...runtime(first) }
    case 'area': return { by, runtime: runtime(first), area: second }
    case 'unit': return { by, unit: units.get(first) ?? null }
    case 'package': return { by, package: first }
    case 'agent': return { by, package: first, agent: name }
    case 'workflow': return { by, package: first, workflow: name }
    case 'release': return { by, package: first, version: name }
    case 'model': return { by, model: first === NOT_TOLD ? null : first }
    case 'person': return { by, ...(people.get(text) ?? { kind: 'not_told' as const, name: null, email: null }) }
    case 'cost_centre': return { by, costCentre: first === NOT_TOLD ? null : first }
    default: return { by, at: text }
  }
}

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
type Found = { text: string; line: StudioUseLine }
/** The dearest first, and times in their order. */
const order = (by: StudioUseBy) => (a: Found, b: Found): number =>
  (isTime(by) ? 0 : Number(b.line.sums.costUsd ?? 0) - Number(a.line.sums.costUsd ?? 0) || (b.line.sums.allRuns ?? 0) - (a.line.sums.allRuns ?? 0)) || byName.compare(a.text, b.text)

/** Of these the areas tell less than all of it, one word for each number that they keep back. */
const KEPT = ['runs', 'failed', 'cost', 'waiting', 'quality', 'agents'] as const

/** What is not in the report, by name: a Runtime that was not heard, and an area that lets Studio know less. */
async function missing(tx: OrgTx, runtimes: readonly RuntimeRow[], { from, to }: Days, now: number): Promise<Pick<StudioUseReport, 'holes' | 'tellsLess' | 'moreTellsLess'>> {
  const [ofThemselves, areas] = [await saidOfThemselves(tx), await toldNow(tx)]
  const tells = new Map(areas.map((one) => [`${one.runtimeId} ${one.area}`, one.tells]))
  const named = ({ id, name }: RuntimeRow) => ({ runtime: { id, name } })
  // it tells what it did as soon as it is back, so a hole goes on until today
  const holes = runtimes.flatMap((row) => {
    const heard = row.lastSeenAt ?? row.pairedAt
    const state = stateOf(row, now)
    if (!heard || (state !== 'silent' && state !== 'taken_back')) return []
    const since = heard.toISOString().slice(0, 10)
    return since > to || since === new Date(now).toISOString().slice(0, 10) ? [] : [{ ...named(row), heardAt: heard.toISOString(), isTakenBack: state === 'taken_back', from: since < from ? from : since }]
  })
  const less = runtimes.filter((row) => stateOf(row, now) !== 'waiting').flatMap((row) => {
    const kept = ofThemselves.get(row.id)?.keepsBack ?? null
    const keepsBack = KEPT.filter((word) => kept?.has(word))
    const said = 'areas' in row.said ? row.said.areas.filter(({ isTest }) => !isTest) : []
    return said.map(({ id: area }) => ({ ...named(row), area, tells: tells.get(`${row.id} ${area}`) ?? ('old' as const), keepsBack })).filter((one) => one.tells !== 'people' || one.keepsBack.length > 0)
  })
  return { holes: holes.slice(0, L.places), tellsLess: less.slice(0, L.places), moreTellsLess: Math.max(0, less.length - L.places) }
}

export interface UseAsked {
  query: Pick<StudioUseQuery, 'time' | 'from' | 'to' | 'beside' | 'by' | 'then'>
  who: Who
  now: number
  /** So many lines: for a page, or all of them for a file. */
  most: { lines: number; inner: number }
}

export async function readUse(tx: OrgTx, { query, who, now, most }: UseAsked): Promise<StudioUseReport> {
  const { by, then = null } = query
  if (by === then) refuse('then', 'The second grouping is the same as the first one.')
  if (then && STUDIO_USE_APART.includes(by) && STUDIO_USE_APART.includes(then)) refuse('then', 'A report is by agents, workflows, releases or models, and not by two of them. The Console of the Runtime has it for one area.')
  const seesPeople = memberAllows(who, 'studio.runtime.manage')
  if (!seesPeople && (by === 'person' || then === 'person')) throw new ApiError('forbidden', 'Only an Owner or an Admin sees what single people have used.', { details: { reason: 'people' } })
  const { days, beside } = daysAsked(query, await todayOf(tx, now))

  const runtimes = await listRuntimes(tx)
  const [names, units] = [new Map(runtimes.map((row) => [row.id, row])), new Map<string, { id: string; name: string }>()]
  const unitOf = new Map<string, string>()
  for (const row of runtimes) {
    const { unit } = unitOfThing(row)
    if (!unit) continue
    units.set(unit.id, { id: unit.id, name: unit.name })
    unitOf.set(row.id, unit.id)
  }
  const { places, people } = await sumUseOfAll(tx, { days, beside, by, then, runtimes: [...names.keys()], units: unitOf, hidden: (await hiddenFor(tx, who)).packages })

  const known = [...places].filter(([place]) => place !== '').map(([place, sums]) => ({ keys: keysOf(place), sums }))
  const lineOf = (kind: StudioUseBy, text: string, sums: StudioUseSums): Found => ({ text, line: { key: keySaid(kind, text, { runtimes: names, units, people }), sums } })
  const within = Map.groupBy(known.filter(({ keys }) => keys.length === 2), ({ keys }) => keys[0]!)
  const outer = known.filter(({ keys }) => keys.length === 1).map(({ keys: [text], sums }) => lineOf(by, text!, sums)).toSorted(order(by))
  let room = most.inner
  const lines = outer.slice(0, most.lines).map(({ text, line }) => {
    const inner = then ? (within.get(text) ?? []).map(({ keys, sums }) => lineOf(then, keys[1]!, sums)).toSorted(order(then)) : []
    const shown = inner.slice(0, room)
    room -= shown.length
    return { ...line, lines: shown.map((one) => one.line), moreLines: inner.length - shown.length }
  })
  return { days, beside, by, then, total: places.get('')!, lines, moreLines: outer.length - lines.length, hasRuntimes: runtimes.some((row) => stateOf(row, now) !== 'waiting'), ...(await missing(tx, runtimes, days, now)), seesPeople }
}
