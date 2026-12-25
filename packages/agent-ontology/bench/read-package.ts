/** The business map in the folder of a package, in the short form that is counted. Whoever wrote it: our drafts, or a coding agent (ONT-8). */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import type { DraftedMap, Is } from './count-map.ts'

type Content = { [name: string]: unknown }
type Limit = DraftedMap['rules'][number]['limits'][number]
const isGroup = (value: unknown): value is Content => typeof value === 'object' && value !== null && !Array.isArray(value)
const listOf = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter((one): one is string => typeof one === 'string')

export function readPackage(folder: string): DraftedMap {
  const entries = (kind: string): Content[] => {
    const place = join(folder, 'ontology', kind)
    if (!existsSync(place)) return []
    // a file that nobody can read holds no entry: `nexgile-agents check` refuses the package as well
    return readdirSync(place).sort().flatMap((name) => { try { const read: unknown = name.endsWith('.yaml') ? parse(readFileSync(join(place, name), 'utf8')) : null; return isGroup(read) ? [read] : [] } catch { return [] } })
  }
  const [objects, links, rules, reads, actions] = [entries('objects'), entries('links'), entries('rules'), entries('reads'), entries('actions')]
  const byId = new Map(objects.map((object) => [object.id, object]))
  const callOfRead = new Map(reads.map((read) => [read.id, callIn(read)]))
  const end = (side: unknown) => {
    const { object, fields } = (isGroup(side) ? side : {}) as { object?: unknown; fields?: unknown }
    const own = byId.get(object)
    return { at: own ? atOf(own, byId) : `nothing.${String(object)}`, columns: listOf(fields).map((name) => (own ? columnIn(own, name) : name)) }
  }
  return {
    objects: objects.map((object) => ({ at: atOf(object, byId), key: listOf(object.key).map((name) => columnIn(object, name)) })),
    links: links.map(({ from, to }) => ({ from: end(from), to: end(to) })),
    rules: [
      ...rules.map((rule) => ({ title: String(rule.title ?? rule.id), sentences: quotesIn(rule), limits: limitsIn([rule.table, rule.expressions]), people: peopleIn(rule) })),
      // "More than 150 euros need the team lead" can stand in the action itself. Only when it says which sentence of a document it is from
      ...actions.filter((action) => quotesIn(action).length > 0 && isGroup(action.approval)).map((action) => { const { when, by } = action.approval as Content; return { title: `${String(action.title ?? action.id)}, approval`, sentences: quotesIn(action), limits: limitsIn(when), people: listOf(by).map(nameOf) } }),
    ],
    operations: [
      ...reads.flatMap((read) => { const call = callIn(read); return call === null ? [] : [{ call, kind: 'read' as const, check: null }] }),
      ...actions.flatMap((action) => { const call = callIn(action); return call === null ? [] : [{ call, kind: 'action' as const, check: callOfRead.get((isGroup(action.check) ? action.check : {}).read) ?? null }] }),
    ],
  }
}

const sourcesOf = ({ source }: Content): Content[] => (Array.isArray(source) ? source : [source]).filter(isGroup)
/** Words of a document. The sentence of a service about an operation is no rule. */
const quotesIn = (entry: Content): string[] => sourcesOf(entry).flatMap(({ kind, quote }) => (kind === 'document' && typeof quote === 'string' ? [quote] : []))
/** `taken`: the ids of all objects. The credit note of a second system gets the id `credit-note-2`, and the number says nothing about the thing. */
function atOf(object: Content, taken: ReadonlyMap<unknown, Content>): string {
  if (!sourcesOf(object).some(({ kind }) => kind === 'service')) return typeof object.table === 'string' ? object.table : String(object.id)
  const [id, first] = [String(object.id), String(object.id).replace(/-\d+$/, '')]
  return `finance:${typeof object.table === 'string' ? object.table : taken.has(first) ? first : id}`
}
const columnIn = (object: Content, field: string): string => { const own = isGroup(object.fields) ? object.fields[field] : undefined; return isGroup(own) && typeof own.column === 'string' ? own.column : field }
const callIn = ({ call }: Content): string | null => (isGroup(call) && typeof call.method === 'string' && typeof call.path === 'string' ? `${call.method} ${call.path}` : null)

const SIGN: Record<string, Is> = { '>': 'more', '>=': 'at_least', '<': 'less', '<=': 'at_most' }
const NUMBER = String.raw`(?:decimal\()?['"]?(-?\d+(?:\.\d+)?)`
const FIELD = String.raw`\$\{[^}]+\}\)?`
/** Every number with which something is compared: a range of a table, or `${input.amount} > 150` in an expression, or the other way round. */
function limitsIn(value: unknown): Limit[] {
  if (Array.isArray(value)) return value.flatMap(limitsIn)
  if (typeof value === 'string') return [
    ...[...value.matchAll(new RegExp(`(<=|>=|<|>)\\s*${NUMBER}`, 'g'))].map(([, sign, number]) => ({ is: SIGN[sign!]!, value: Number(number) })),
    ...[...value.matchAll(new RegExp(`${NUMBER}['"]?\\)?\\s*(<=|>=|<|>)\\s*(?:decimal\\()?${FIELD}`, 'g'))].map(([, number, sign]) => ({ is: SIGN[sign!.replace(/[<>]/, (one) => (one === '<' ? '>' : '<'))]!, value: Number(number) })),
  ]
  if (!isGroup(value)) return []
  return Object.entries(value).flatMap(([name, one]) => ((name === 'more' || name === 'at_least' || name === 'less' || name === 'at_most') && one !== '' && Number.isFinite(Number(one)) ? [{ is: name, value: Number(one) }] : limitsIn(one)))
}

const nameOf = (role: string): string => role.replace(/^(role|person):/, '')
/** Who decides, or is asked: as the one who decides the rule, as a value that it gives, or in the title of what it gives. */
function peopleIn({ decided_by, table, output, expressions }: Content): string[] {
  const given = (value: unknown): string[] => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(given) : isGroup(value) ? Object.values(value).flatMap(given) : [])
  const rows = isGroup(table) ? [...(Array.isArray(table.rows) ? table.rows : []).flatMap((row) => (isGroup(row) ? given(row.then) : [])), ...given(table.otherwise)] : []
  const words = given(expressions).flatMap((text) => [...text.matchAll(/'([^']+)'|"([^"]+)"/g)].map(([, one, two]) => one ?? two!).filter((word) => /\p{L}/u.test(word)))
  const fields = isGroup(output) && isGroup(output.properties) ? Object.entries(output.properties).flatMap(([name, one]) => [name.replace(/(_|\b)(needed|decides|approves)$/, ''), ...(isGroup(one) && typeof one.title === 'string' ? [one.title.replace(/: .*$/, '')] : [])]) : []
  return [...listOf(decided_by), ...rows, ...words, ...fields].map(nameOf)
}
