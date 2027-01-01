/**
 * Is the data of a process ready for an agent? One page for the person to whom the process belongs, who has never seen a database.
 *
 * It says "record" and not "row", and names no key and no value. The word at the top is the worst one below it.
 */
import type { Agent, Workflow } from '@nexgile/agent-spec/schema'
import { promptReadsOf, toolOf, walkSteps } from '@nexgile/agent-spec/schema'
import { keyOf, type BusinessMap, type MapEntry } from '../entry/entry.ts'
import type { LinkNumbers } from './links.ts'
import { objectOfSide, type Checked, type Finding } from './look.ts'
import type { ObjectNumbers } from './objects.ts'
import type { Looks } from './run.ts'
import { count, listed, percent, quote } from './say.ts'
import { daysBetween } from './time.ts'

export const READY = ['ready', 'ready with limits', 'not ready'] as const
export type Ready = (typeof READY)[number]

/** What a process uses, by the ids of the entries. */
export interface Process {
  title: string
  objects: string[]
  /** `read/get-invoice`, `rule/refund-allowed`, `action/book-refund`, in the order of the process. */
  tools: string[]
}

/** `stops`: an agent would take a wrong record, or find none. Otherwise it can work, and somebody should know this. */
export interface Reason {
  stops: boolean
  text: string
}
export interface PartReport {
  entry: string
  title: string
  ready: Ready
  reasons: Reason[]
}
export interface ObjectReport extends PartReport {
  /** `role:finance-head`, or null when nobody is named. */
  owner: string | null
  /** Records that were looked at. Null: nobody could look. */
  records: number | null
  /** Whether these are all of them. */
  all: boolean
  newest: { day: string; days: number } | null
  /** The share of values that hold nothing, from 0 to 1. */
  empty: number | null
  /** Records with a value that leads to another object, and those of them that lead to nothing. Null: no link was looked at. */
  leads: { of: number; toNothing: number } | null
}
export interface ProcessReport {
  title: string
  ready: Ready
  objects: ObjectReport[]
  tools: PartReport[]
}

/**
 * What a workflow uses: its steps, those of the workflows that it starts, and the tools of its agents. `unknown`: workflows and agents that it
 * names and that were not given, such as `agent "letter-reader"`. What they use is not in it.
 */
export function processOf(id: string, { workflows, agents }: { workflows: Readonly<Record<string, Workflow>>; agents: Readonly<Record<string, Agent>> }, map: BusinessMap): Process & { unknown: string[] } {
  const [objects, tools, seen, unknown] = [new Set<string>(), new Set<string>(), new Set<string>(), new Set<string>()]
  const entries = new Map(map.entries.map((entry) => [keyOf(entry), entry]))
  const add = (kind: string, name: string): void => {
    if (kind === 'object') { objects.add(name); return }
    if (tools.has(`${kind}/${name}`)) return
    tools.add(`${kind}/${name}`)
    const content = entries.get(`${kind}/${name}`)?.content
    if (typeof content?.object === 'string') objects.add(content.object)
    const check = (content?.check as { read?: unknown } | undefined)?.read
    if (typeof check === 'string') add('read', check)
  }
  const go = (name: string): void => {
    const workflow = Object.hasOwn(workflows, name) ? workflows[name] : undefined
    if (!workflow) unknown.add(`workflow ${quote(name)}`)
    if (!workflow || seen.has(name)) return
    seen.add(name)
    walkSteps(workflow, (step) => {
      if (step.kind === 'read') add('read', step.read)
      if (step.kind === 'action') add('action', step.action)
      if (step.kind === 'rule') add('rule', step.rule)
      if (step.kind === 'workflow') go(step.workflow)
      const agent = step.kind === 'agent' && Object.hasOwn(agents, step.agent) ? agents[step.agent] : undefined
      if (step.kind === 'agent' && !agent) unknown.add(`agent ${quote(step.agent)}`)
      for (const ref of agent ? [...agent.tools, ...promptReadsOf(agent), ...(agent.knows ?? [])] : []) { const { kind, id: tool } = toolOf(ref); add(kind, tool) }
    })
  }
  go(id)
  return { title: Object.hasOwn(workflows, id) ? workflows[id]!.title : id, objects: [...objects], tools: [...tools], unknown: [...unknown] }
}

/** `looks`: what the checks have just found. An entry that is not in it was not looked at. */
export function reportOn({ title, objects, tools }: Process, map: BusinessMap, looks: Looks, today: string): ProcessReport {
  const entries = new Map(map.entries.map((entry) => [keyOf(entry), entry]))
  const titleOf = (id: string) => entries.get(`object/${id}`)?.content.title ?? id
  const links = map.entries.filter(({ kind }) => kind === 'link')
  const reports = objects.map((id): ObjectReport => {
    const entry = entries.get(`object/${id}`)
    const look = looks.get(`object/${id}`)
    const own = links.filter(({ content }) => objectOfSide(content, 'from') === id && objectOfSide(content, 'to') !== null).map((link) => ({ link, to: objectOfSide(link.content, 'to')!, look: looks.get(keyOf(link)) }))
    const reasons = entry ? [...(ownerOf(entry) === null ? [limits('Nobody is named as its owner, so nobody can answer a question about it.')] : []), ...aboutObject(look?.results, look?.object, today)] : [stops('It is not in the business map.')]
    for (const one of own) if (one.look || objects.includes(one.to)) reasons.push(...aboutLink(one.look?.link, one.look?.results, titleOf(one.to)))
    const counted = own.flatMap(({ look: found }) => (found?.link && found.link.rows !== null ? [found.link as LinkNumbers & { rows: number }] : []))
    const shares = Object.values(look?.object?.empty ?? {})
    const newest = look?.object?.newest
    return {
      ...part(`object/${id}`, titleOf(id), reasons), owner: entry ? ownerOf(entry) : null, records: look?.object?.rows ?? null, all: look?.object?.all ?? false,
      newest: newest ? { day: newest.day, days: Math.max(0, daysBetween(newest.day, today)) } : null,
      empty: shares.length === 0 ? null : shares.reduce((sum, share) => sum + share, 0) / shares.length,
      leads: counted.length === 0 ? null : { of: counted.reduce((sum, { rows }) => sum + rows, 0), toNothing: counted.reduce((sum, { rows, found }) => sum + rows - found, 0) },
    }
  })
  const parts = tools.map((key) => { const entry = entries.get(key); return part(key, entry?.content.title ?? key, entry ? aboutTool(entry, looks.get(key)?.results) : [stops('It is not in the business map.')]) })
  return { title, ready: worst([...reports, ...parts].map(({ ready }) => ready)), objects: reports, tools: parts }
}

const limits = (text: string): Reason => ({ stops: false, text })
const stops = (text: string): Reason => ({ stops: true, text })
const worst = (all: readonly Ready[]): Ready => READY[Math.max(0, ...all.map((one) => READY.indexOf(one)))]!
const part = (entry: string, title: string, reasons: Reason[]): PartReport => ({ entry, title, reasons, ready: reasons.some((one) => one.stops) ? 'not ready' : reasons.length > 0 ? 'ready with limits' : 'ready' })
const ownerOf = ({ content }: MapEntry): string | null => (typeof content.owner === 'string' ? content.owner : null)
const some = (part: number, whole: number): string => (part === whole ? (whole === 1 ? 'The only record' : `All ${count(whole, 'record')}`) : `${part.toLocaleString('en-US')} of ${count(whole, 'record')}`)
const has = (part: number, whole: number, one: string, many: string): string => (part === 1 || whole === 1 ? one : many)

function aboutObject(results: readonly Checked[] | undefined, numbers: ObjectNumbers | undefined, today: string): Reason[] {
  if (!results) return [stops('Nobody has looked at its data yet.')]
  if (numbers?.rows === 0) return [stops('There is no record of it.')]
  if (!numbers || numbers.rows === null) return [stops(`Nobody could look at its data. ${results.filter(({ outcome }) => outcome !== 'passed').map(({ note }) => note ?? '').join(' ')}`.trim())]
  return results.flatMap(({ name, outcome, findings = [], note }) => {
    const found = findings.flatMap((finding) => aboutFinding(finding, today))
    if (found.length > 0 || outcome === 'passed') return found
    if (name === 'key') return outcome === 'failed' ? [stops(note ?? 'Nobody can tell two of them apart.')] : [limits('Nobody knows whether two of them can be told apart.')]
    return [limits(note ?? 'A part of it could not be looked at.')]
  })
}
function aboutFinding({ code, fields, count: n, of }: Finding, today: string): Reason[] {
  switch (code) {
    case 'no_key': return [stops('Nobody has said how to tell two of them apart.')]
    case 'key_twice': return [stops(`${some(n, of)} cannot be told apart from another one: the same ${listed(fields)} ${fields.length === 1 ? 'is' : 'are'} there more than once. An agent could take the wrong one.`)]
    case 'key_empty': return [stops(`${some(n, of)} ${has(n, of, 'has', 'have')} no ${listed(fields, 'or')}, and without it nobody finds the right one.`)]
    case 'field_empty': return [limits(`${quote(fields[0]!)} should always be there, and it is empty in ${some(n, of).replace(/^[A-Z]/, (sign) => sign.toLowerCase())}.`)]
    case 'mostly_empty': return [limits(`${quote(fields[0]!)} is empty in ${some(n, of).replace(/^[A-Z]/, (sign) => sign.toLowerCase())}.`)]
    case 'some_rows': return [limits('The database has rules for its records, and shows this account only those that they let through. Nobody has looked at the others.')]
    case 'masked': return [stops(`The database does not show this account what stands in ${listed(fields)}, and gives something else in its place, such as 0. An agent would take that for the real value.`)]
    case 'mask_there': return [limits(`The database has a mask for ${listed(fields)}, so something else can stand in the place of the real value.`)]
    case 'stale': return [limits(`Nobody has added or changed a record for more than a year.`)]
    default: return []
  }
}
function aboutLink(numbers: LinkNumbers | undefined, results: readonly Checked[] | undefined, to: string): Reason[] {
  if (!numbers || numbers.rows === null) return [limits(`Nobody has checked the way from it to ${quote(to)}.`)]
  const { rows, found, several } = numbers
  const isBroken = results?.some(({ name, outcome }) => name === 'partner' && outcome === 'failed') ?? false
  const lost = rows - found
  return [
    ...(lost > 0 ? [(isBroken ? stops : limits)(`${some(lost, rows)} ${has(lost, rows, 'names', 'name')} a ${quote(to)} that does not exist.`)] : []),
    ...(several > 0 && results?.some(({ findings }) => findings?.some(({ code }) => code === 'several_partners')) ? [limits(`${some(several, rows)} ${has(several, rows, 'leads', 'lead')} to more than one ${quote(to)}, and nobody can say to which.`)] : []),
  ]
}

const TRIED = { read: 'Nobody has tried it on the system.', action: 'Nobody has tried it on a test system.', rule: 'Nobody has tried it on past cases.' } as const
function aboutTool({ kind, content }: MapEntry, results: readonly Checked[] | undefined): Reason[] {
  // a person decides there, and that needs no past case
  if (kind === 'rule' && typeof content.decided_by === 'string') return []
  if (!results) return [limits(TRIED[kind as keyof typeof TRIED])]
  return results.flatMap(({ outcome, note, findings = [] }) => {
    if (outcome === 'failed') return [stops(note ?? 'It does not work.')]
    if (outcome === 'not_run') return [limits(`${TRIED[kind as keyof typeof TRIED]} ${note ?? ''}`.trim())]
    return findings.filter(({ code }) => code === 'other_decision').map(({ count: n, of }) => limits(`In ${percent(n, of)} of the past cases, a person decided something else.`))
  })
}

/** As lines for a person. Indented with spaces: what belongs together. */
export function sayReport({ title, ready, objects, tools }: ProcessReport): string[] {
  const owner = (name: string | null) => (name === null ? 'nobody' : name.replace(/^role:/, '').replace(/^person:/, ''))
  const reasons = (all: readonly Reason[]) => all.map(({ text }) => `  - ${text}`)
  return [
    `${title}: ${ready}`,
    ...(objects.length > 0 ? ['', 'The data'] : []),
    ...objects.flatMap((one) => [
      '', `${one.title}: ${one.ready}`,
      `  Owner: ${owner(one.owner)}`,
      `  Records looked at: ${one.records === null ? 'none' : `${one.records.toLocaleString('en-US')}${one.all ? ', which is all of them' : ''}`}`,
      ...(one.records ? [
        `  Newest record: ${one.newest === null ? 'nobody can tell, because no field says when a record was made' : `${one.newest.day}, ${one.newest.days === 0 ? 'today' : `${count(one.newest.days, 'day')} ago`}`}`,
        `  Empty: ${one.empty === null ? 'nobody could look' : one.empty === 0 ? 'no value' : `${percent(one.empty, 1)} of the values`}`,
        `  Leading to nothing: ${one.leads === null ? 'no way to another object was checked' : `${one.leads.toNothing.toLocaleString('en-US')} of ${one.leads.of.toLocaleString('en-US')} ways to another object`}`,
      ] : []),
      ...reasons(one.reasons),
    ]),
    ...(tools.length > 0 ? ['', 'What the process does with it'] : []),
    ...tools.flatMap((one) => ['', `${one.title}: ${one.ready}`, ...reasons(one.reasons)]),
    '', 'This is about the data and the systems. It approves nothing: each entry of the business map still needs the yes of its owner.',
  ]
}
