/**
 * Who builds in Studio for any days (SEE-4, docs/agents/who-builds.md). It is read as the person who asks. What single people do is for Owners and Admins, as
 * long as the organisation shows it at all; everybody has their own line.
 */
import type { OrgTx } from '@nexgile/db'
import type {  StudioBuildersBy, StudioBuildersKey, StudioBuildersLine, StudioBuildersQuery, StudioBuildersReport, StudioBuildersSums } from '@nexgile/platform-client'
import { type Who } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { ApiError } from '../../http/errors.ts'
import { daysAsked } from '../all-runtimes/use.ts'
import { isTime, keysOf, NOT_TOLD, todayOf } from '../all-runtimes/use-store.ts'
import { namesOf } from '../units/store.ts'
import { peopleOf, showsPeople, sumBuilders, titlesOf, triesFrom } from './store.ts'

export interface BuildersAsked {
  query: Pick<StudioBuildersQuery, 'time' | 'from' | 'to' | 'beside' | 'by' | 'then'>
  who: Who
  /** Who asks. */
  userId: string
  now: number
  /** So many lines: for a page, or all of them for a file. */
  most: { lines: number; inner: number }
}

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
interface Found {
  /** What it is sorted by where the numbers say nothing: a name, or a time. */
  text: string
  line: StudioBuildersLine
}
/** Whoever changed the most comes first, and times stand in their order. */
const order = (by: StudioBuildersBy) => (a: Found, b: Found): number =>
  (isTime(by) ? 0 : b.line.sums.changes - a.line.sums.changes || b.line.sums.tries - a.line.sums.tries || b.line.sums.releases - a.line.sums.releases) || byName.compare(a.text, b.text)

export async function readBuilders(tx: OrgTx, { query, who, userId, now, most }: BuildersAsked): Promise<StudioBuildersReport> {
  const { by, then = null } = query
  if (by === then) throw new ApiError('validation_failed', 'The second grouping is the same as the first one.', { details: [{ path: 'then', message: 'The second grouping is the same as the first one.' }] })
  const { days, beside } = daysAsked(query, await todayOf(tx, now))
  const people = !(await showsPeople(tx)) ? 'off' : memberAllows(who, 'studio.runtime.manage') ? 'all' : 'role'

  const places = await sumBuilders(tx, { days, beside, by, then })
  const isShown = (kind: StudioBuildersBy, key: string): boolean => kind !== 'person' || people === 'all' || key === userId
  const known = [...places].map(([place, sums]) => ({ keys: keysOf(place), sums })).filter(({ keys }) => keys.every((key, at) => isShown(at === 0 ? by : then!, key)))
  const all = (kind: StudioBuildersBy): string[] => [...new Set([...(by === kind ? known.flatMap(({ keys: [one] }) => one ?? []) : []), ...(then === kind ? known.flatMap(({ keys: [, two] }) => two ?? []) : [])])].filter((key) => key !== '' && key !== NOT_TOLD)
  const [names, titles, units] = [
    new Map((await peopleOf(tx, all('person'))).map((one) => [one.id, one.name])),
    new Map((await titlesOf(tx, all('project'))).map((one) => [one.id, one.title])),
    new Map((await namesOf(tx, all('unit'))).map((one) => [one.id, one.name])),
  ]
  const keySaid = (kind: StudioBuildersBy, key: string): { text: string; key: StudioBuildersKey } => {
    switch (kind) {
      case 'person': {
        const person = names.has(key) ? { id: key, name: names.get(key)! } : null
        return { text: person?.name ?? '\uffff', key: { by: kind, person, isYou: key === userId } }
      }
      case 'project': return { text: titles.get(key) ?? '', key: { by: kind, id: key, title: titles.get(key) ?? '' } }
      case 'unit': return { text: units.get(key) ?? '\uffff', key: { by: kind, unit: units.has(key) ? { id: key, name: units.get(key)! } : null } }
      default: return { text: key, key: { by: kind, at: key } }
    }
  }
  const lineOf = (kind: StudioBuildersBy, key: string, sums: StudioBuildersSums): Found => {
    const said = keySaid(kind, key)
    return { text: said.text, line: { key: said.key, sums } }
  }
  const within = Map.groupBy(known.filter(({ keys }) => keys.length === 2), ({ keys }) => keys[0]!)
  const outer = known.filter(({ keys }) => keys.length === 1).map(({ keys: [key], sums }) => ({ id: key!, ...lineOf(by, key!, sums) })).toSorted(order(by))
  let room = most.inner
  const lines = outer.slice(0, most.lines).map(({ id, line }) => {
    const inner = then ? (within.get(id) ?? []).map(({ keys, sums }) => lineOf(then, keys[1]!, sums)).toSorted(order(then)) : []
    const shown = inner.slice(0, room)
    room -= shown.length
    return { ...line, lines: shown.map((one) => one.line), moreLines: inner.length - shown.length }
  })
  return { days, beside, by, then, total: places.get('')!, lines, moreLines: outer.length - lines.length, people, triesFrom: await triesFrom(tx) }
}
