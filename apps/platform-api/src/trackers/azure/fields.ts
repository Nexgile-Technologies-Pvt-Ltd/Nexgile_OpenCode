/**
 * JSY-4 (#1093): what Azure DevOps Boards answers, read into the same shape as the tickets of Jira (`client.ts`). As there,
 * nothing trusts an answer: a value of another kind than expected is as if it were not there, names are one line and cut, and
 * people are their names only; of the assignee the id is kept too.
 *
 * Where a work item differs from a ticket:
 * - **Its key** is its number, written as people write it there: `#1234`. The number is one of the whole organisation.
 * - **Its text** is the steps of a bug, in types that have them, and else the description.
 * - **It says its state and type by name only.** What they are comes from the project's types (`AzureTypes`): a state of one
 *   name may be new for a requirement and in progress for a bug.
 * - **The reason** says why it is in its state, also in the first one. It is a resolution once the work item is done.
 * - **A day** was picked in somebody's time zone and is written as its midnight in UTC: the nearest day is the one they saw.
 */
import { createHash } from 'node:crypto'
import { TRACKER_LIMITS, type TrackerChange, type TrackerFieldKind, type TrackerLink } from '@nexgile/platform-client'
import type { ReadComment, ReadFile, ReadTicket, TrackerShape } from '../client.ts'
import { cut, idOf, isObject, lineOf, listOf, momentOf, numberIdOf, type Json } from '../jira/fields.ts'
import { categoryOf, levelOf, readyMapping, type AzureState, type AzureType } from './processes.ts'
import { textHere, type TextFormat } from './texts.ts'

export const keyOf = (id: string): string => `#${id}`
/** The number in a key, or in the address of a work item. */
export const idOfKey = (key: string): string | null => /^#(\d{1,15})$/.exec(key)?.[1] ?? null

export const TITLE = 'System.Title'
export const DESCRIPTION = 'System.Description'
export const STEPS = 'Microsoft.VSTS.TCM.ReproSteps'
export const STATE = 'System.State'
export const TYPE = 'System.WorkItemType'
export const PRIORITY = 'Microsoft.VSTS.Common.Priority'
/** Each type has at most one or two of them; the first that is filled counts. */
export const DUE_FIELDS = ['Microsoft.VSTS.Scheduling.DueDate', 'Microsoft.VSTS.Scheduling.TargetDate', 'Microsoft.VSTS.Scheduling.FinishDate'] as const
export const TAGS = 'System.Tags'
export const ASSIGNEE = 'System.AssignedTo'

// ── types and states ─────────────────────────────────────────────────────────

export interface TypeThere extends AzureType {
  states: AzureState[]
  /** The states it can go to, by the name of the one it is in. */
  moves: ReadonlyMap<string, readonly string[]>
  fields: ReadonlySet<string>
  hidden: boolean
}
/** The project's types, by name. */
export type AzureTypes = ReadonlyMap<string, TypeThere>

/** An id for what has none there. */
const idFor = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 20)

/**
 * States have no id: the same name in the same category is one state for every type. Resolved counts as in progress for that,
 * because a person sees one word for both: Agile and CMMI have the state Resolved in progress for a requirement and resolved
 * for a bug.
 */
const stateId = (name: string, category: string | null): string => idFor(`${name.normalize('NFC').toLowerCase()}\n${category === 'Resolved' ? 'InProgress' : (category ?? '')}`)

export function statesOf(value: unknown): AzureState[] {
  return listOf(value).flatMap((s): AzureState[] => {
    const [name, category] = [lineOf(s.name), lineOf(s.category)]
    return name ? [{ id: stateId(name, category), name, in: category }] : []
  })
}

/** `states`: of the types whose own answer has none. */
export function typesOf(types: unknown, categories: unknown, states: ReadonlyMap<string, AzureState[]> = new Map()): AzureTypes {
  const inCategories = new Map<string, string[]>()
  for (const c of listOf(isObject(categories) ? categories.value : null)) {
    const reference = lineOf(c.referenceName)
    if (reference) for (const t of listOf(c.workItemTypes)) if (lineOf(t.name)) inCategories.set(lineOf(t.name)!, [...(inCategories.get(lineOf(t.name)!) ?? []), reference])
  }
  return new Map(listOf(isObject(types) ? types.value : null).slice(0, 500).flatMap((t): Array<[string, TypeThere]> => {
    const [name, reference] = [lineOf(t.name), lineOf(t.referenceName)]
    if (!name || !reference) return []
    const moves = new Map(Object.entries(isObject(t.transitions) ? t.transitions : {}).map(([from, to]) => [from, listOf(to).flatMap((x) => lineOf(x.to) ?? [])]))
    const mine = inCategories.get(name) ?? []
    const known = statesOf(t.states)
    return [[name, {
      id: idOf(reference) ?? idFor(reference),
      name,
      reference,
      categories: mine,
      states: known.length > 0 ? known : (states.get(name) ?? []),
      moves,
      fields: new Set(listOf(t.fieldInstances ?? t.fields).flatMap((f) => lineOf(f.referenceName) ?? [])),
      hidden: mine.includes('Microsoft.HiddenCategory') || t.isDisabled === true,
    }]]
  }))
}

const FIELD_KINDS: Readonly<Record<string, TrackerFieldKind>> = { string: 'text', plainText: 'text', html: 'text', integer: 'number', double: 'number', dateTime: 'date', identity: 'person', treePath: 'choice', picklistString: 'choice', picklistInteger: 'number', picklistDouble: 'number', boolean: 'choice' }
/** Azure DevOps' own fields, which the copy reads by itself or nobody would pick. */
const OWN = /^(?:System|Microsoft)\./

export function shapeOf(types: AzureTypes, fields: unknown): TrackerShape {
  // hidden ones are the work of tools, such as a review of code: a project has no board for them
  const shown = [...types.values()].filter((t) => !t.hidden)
  const states = new Map(shown.flatMap((t) => t.states).map((s) => [s.id, s]))
  const ready = readyMapping(shown, [...states.values()])
  // a field that no type of the project has is nothing to ask for
  const used = <T extends { id: string }>(field: T | null) => (field && (shown.every((t) => t.fields.size === 0) || shown.some((t) => t.fields.has(field.id))) ? field : null)
  return {
    types: shown.map((t) => ({ id: t.id, name: t.name, level: levelOf(t) })),
    statuses: [...states.values()].map((s) => ({ id: s.id, name: s.name, category: categoryOf(s.in) })).slice(0, 1000),
    fields: listOf(isObject(fields) ? fields.value : null)
      .flatMap((f) => {
        const [id, name] = [idOf(f.referenceName), lineOf(f.name)]
        return id && name && !OWN.test(id) && f.isDeleted !== true ? [{ id, name, kind: f.isIdentity === true ? ('person' as const) : f.isPicklist === true ? ('choice' as const) : (FIELD_KINDS[String(f.type)] ?? ('other' as const)) }] : []
      })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .slice(0, 2000),
    linkTypes: [],
    epicField: null,
    sprintField: null,
    ready: { ...ready, fields: { acceptance: used(ready.fields.acceptance), estimate: used(ready.fields.estimate) } },
  }
}

// ── a work item ──────────────────────────────────────────────────────────────

const personOf = (value: unknown): string | null => (isObject(value) ? (lineOf(value.displayName) ?? lineOf(value.uniqueName)) : typeof value === 'string' ? lineOf(value.replace(/\s*<[^>]*>\s*$/, '')) : null)
const accountOf = (value: unknown): string | null => (isObject(value) ? lineOf(value.id) : null)
/** Service principals and services of Azure DevOps, by how their descriptor begins. */
const isApp = (value: unknown): boolean => isObject(value) && typeof value.descriptor === 'string' && /^(?:svc|aadsp|s2s|imp|scp|ab|uauth)\./i.test(value.descriptor)

const HALF_A_DAY = 12 * 3_600_000
export function dayOf(value: unknown): string | null {
  const at = momentOf(value)
  return at && new Date(at.getTime() + HALF_A_DAY).toISOString().slice(0, 10)
}
/** The last parts of an area or iteration, without the project's own name in front. */
const pathOf = (value: unknown): string[] => (lineOf(value, 4_000) ?? '').split('\\').slice(1).filter(Boolean)
export const tagsOf = (value: unknown): string[] => (typeof value === 'string' ? [...new Set(value.split(';').flatMap((t) => lineOf(t) ?? []))].slice(0, 100) : [])

/** How a text is written there: as the work item says, else by what is in it. HTML from their editor always has tags. */
export function formatOf(item: Json, field: string): TextFormat {
  const said = isObject(item.multilineFieldsFormat) ? item.multilineFieldsFormat[field] : null
  if (typeof said === 'string') return /^markdown$/i.test(said) ? 'markdown' : 'html'
  const value = isObject(item.fields) ? item.fields[field] : null
  return typeof value === 'string' && value.trim() !== '' && !/<\/?[a-z][^>]*>|&(?:[a-z]+|#\d+);/i.test(value) ? 'markdown' : 'html'
}

/** The field that holds a work item's text. */
export function bodyField(type: Pick<TypeThere, 'fields'> | undefined, fields: Json): typeof STEPS | typeof DESCRIPTION {
  const has = (id: string) => typeof fields[id] === 'string' && (fields[id] as string).trim() !== ''
  return has(STEPS) || (!has(DESCRIPTION) && type?.fields.has(STEPS) === true) ? STEPS : DESCRIPTION
}

export function valueOf(item: Json, field: string): string | number | null {
  const raw = isObject(item.fields) ? item.fields[field] : null
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (typeof raw === 'boolean') return raw ? 'Yes' : 'No'
  if (isObject(raw)) return personOf(raw)
  if (typeof raw !== 'string') return null
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(raw)) return dayOf(raw)
  return cut(textHere(raw, formatOf(item, field)), TRACKER_LIMITS.fieldChars) || null
}

/** `https://dev.azure.com/contoso/_apis/wit/workItems/12`. */
const linkedId = (url: unknown): string | null => (typeof url === 'string' ? (/\/workItems\/(\d{1,15})$/i.exec(url)?.[1] ?? null) : null)
const TREE = 'System.LinkTypes.Hierarchy-'
const attributesOf = (relation: Json): Json => (isObject(relation.attributes) ? relation.attributes : {})

function linksOf(relations: readonly Json[]): TrackerLink[] {
  return relations.flatMap((r): TrackerLink[] => {
    const [id, rel] = [linkedId(r.url), lineOf(r.rel)]
    if (!id || !rel || rel.startsWith(TREE)) return []
    const name = lineOf(attributesOf(r).name)
    return [{ type: rel.replace(/^.*\./, '').replace(/-(?:Forward|Reverse)$/, ''), words: (name ?? 'Related').toLowerCase(), key: keyOf(id) }]
  }).slice(0, 200)
}

function filesOf(relations: readonly Json[]): ReadFile[] {
  return relations
    .flatMap((r): ReadFile[] => {
      if (r.rel !== 'AttachedFile') return []
      const a = attributesOf(r)
      const [externalId, name, createdAt] = [numberIdOf(a.id), lineOf(a.name), momentOf(a.resourceCreatedDate) ?? momentOf(a.authorizedDate)]
      return externalId && name && createdAt ? [{ externalId, name, type: 'application/octet-stream', size: typeof a.resourceSize === 'number' && Number.isSafeInteger(a.resourceSize) && a.resourceSize >= 0 ? a.resourceSize : 0, by: null, createdAt }] : []
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (BigInt(a.externalId) < BigInt(b.externalId) ? 1 : -1))
    .slice(0, TRACKER_LIMITS.files)
}
/** The id under which the attached file's bytes are asked for. */
export function attachmentOf(item: Json, externalId: string): string | null {
  const found = listOf(item.relations).find((r) => r.rel === 'AttachedFile' && numberIdOf(attributesOf(r).id) === externalId)
  return typeof found?.url === 'string' ? (/\/attachments\/([0-9a-f-]{36})(?:[/?#]|$)/i.exec(found.url)?.[1] ?? null) : null
}

export interface ItemThere {
  item: Json
  id: string
  /** Its comments, as its field counts them. */
  comments: number
  /** Its state changed since it was made: its changes are worth a request. */
  moved: boolean
}
export function itemOf(item: Json): ItemThere | null {
  const id = numberIdOf(item.id)
  if (!id) return null
  const f = isObject(item.fields) ? item.fields : {}
  const [made, changed] = [momentOf(f['System.CreatedDate']), momentOf(f['Microsoft.VSTS.Common.StateChangeDate'])]
  const count = f['System.CommentCount']
  return { item, id, comments: typeof count === 'number' && Number.isInteger(count) && count > 0 ? count : 0, moved: made === null || changed === null || changed.getTime() !== made.getTime() }
}

/** `updates` and `comments`: null when they were not asked for. */
export function ticketOf(types: AzureTypes, { item, id }: ItemThere, picked: readonly string[], asked: { updates: unknown; comments: unknown; withComments: boolean }): ReadTicket {
  const f = isObject(item.fields) ? item.fields : {}
  const relations = listOf(item.relations)
  const [typeName, stateName] = [lineOf(f[TYPE]) ?? '', lineOf(f[STATE]) ?? '']
  const type = types.get(typeName)
  // a work item keeps a state that was taken out of its type, or that the process of its new project never had
  const state = type?.states.find((s) => s.name === stateName) ?? { id: stateId(stateName, null), in: null }
  const category = categoryOf(state.in)
  const text = bodyField(type, f)
  const changedAt = momentOf(f['System.ChangedDate']) ?? momentOf(f['System.CreatedDate']) ?? new Date(0)
  const area = pathOf(f['System.AreaPath'])
  const priority = f[PRIORITY]
  const parent = numberIdOf(f['System.Parent']) ?? linkedId(relations.find((r) => r.rel === `${TREE}Reverse`)?.url)
  return {
    externalId: id,
    key: keyOf(id),
    title: lineOf(f[TITLE], 500) ?? keyOf(id),
    typeId: type?.id ?? idFor(typeName),
    type: typeName,
    statusId: state.id,
    status: stateName,
    category,
    resolution: category === 'done' ? (lineOf(f['Microsoft.VSTS.Common.ResolvedReason']) ?? lineOf(f['System.Reason'])) : null,
    priority: typeof priority === 'number' || typeof priority === 'string' ? lineOf(String(priority)) : null,
    body: cut(textHere(f[text], formatOf(item, text)), TRACKER_LIMITS.bodyChars),
    parentKey: parent && keyOf(parent),
    links: linksOf(relations),
    labels: tagsOf(f[TAGS]),
    components: area.length > 0 ? [cut(area.join('\\'), 255)] : [],
    fixVersions: [],
    affectsVersions: [lineOf(f['Microsoft.VSTS.Build.FoundIn'])].filter((v) => v !== null),
    reporter: personOf(f['System.CreatedBy']),
    assignee: personOf(f[ASSIGNEE]),
    assigneeId: personOf(f[ASSIGNEE]) ? accountOf(f[ASSIGNEE]) : null,
    sprint: pathOf(f['System.IterationPath']).at(-1) ?? null,
    dueOn: DUE_FIELDS.map((id) => dayOf(f[id])).find((day) => day !== null) ?? null,
    createdAt: momentOf(f['System.CreatedDate']) ?? changedAt,
    changedAt,
    resolvedAt: category === 'done' ? (momentOf(f['Microsoft.VSTS.Common.ClosedDate']) ?? momentOf(f['Microsoft.VSTS.Common.StateChangeDate'])) : null,
    fields: Object.fromEntries(picked.flatMap((field) => {
      const value = valueOf(item, field)
      return value === null ? [] : [[field, value]]
    })),
    history: historyOf(asked.updates),
    comments: asked.withComments ? commentsOf(asked.comments) : null,
    files: asked.withComments ? filesOf(relations) : null,
  }
}

const KEPT_CHANGES: ReadonlyArray<readonly [string, TrackerChange['what']]> = [[STATE, 'status'], ['Microsoft.VSTS.Common.ResolvedReason', 'resolution'], [TYPE, 'type']]

/** The first update is its making. `revisedDate` is when the next one came, in the year 9999 when none did, so it dates that one. */
function historyOf(updates: unknown): TrackerChange[] {
  return listOf(isObject(updates) ? updates.value : null)
    .map((u, i, all) => {
      const fields = isObject(u.fields) ? u.fields : {}
      const of = (field: string): Json => (isObject(fields[field]) ? (fields[field] as Json) : {})
      const at = momentOf(of('System.ChangedDate').newValue) ?? momentOf(all[i - 1]?.revisedDate)
      if (!at || at.getUTCFullYear() > 9000) return []
      return KEPT_CHANGES.flatMap(([field, what]): TrackerChange[] => {
        const [from, to] = [lineOf(of(field).oldValue), lineOf(of(field).newValue)]
        return from === to || (what === 'status' && from === null) || (what === 'type' && from === null) ? [] : [{ at: at.toISOString(), what, from, to }]
      })
    })
    // two of the same moment: the later one first
    .reverse()
    .flat()
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .slice(0, TRACKER_LIMITS.history)
}

/** The names of attached files that a text shows or links. */
const filesNamedIn = (html: string): string[] => [...new Set([...html.matchAll(/\/attachments\/[0-9a-f-]{36}\?(?:[^"'\s)]*&(?:amp;)?)?fileName=([^"'\s&)]{1,1000})/gi)].flatMap((m) => {
  try {
    return lineOf(decodeURIComponent(m[1]!.replaceAll('+', ' '))) ?? []
  } catch {
    return []
  }
}))].slice(0, 100)

/** The newest comments, oldest first. Azure DevOps shows each of them to everybody who sees the work item. */
export function commentsOf(answer: unknown): NonNullable<ReadTicket['comments']> {
  const total = isObject(answer) && typeof answer.totalCount === 'number' && Number.isInteger(answer.totalCount) ? Math.min(answer.totalCount, 1_000_000) : 0
  const read = listOf(isObject(answer) ? answer.comments : null).flatMap((c): Array<Omit<ReadComment, 'number'>> => {
    const [externalId, createdAt] = [numberIdOf(c.id ?? c.commentId), momentOf(c.createdDate)]
    if (!externalId || !createdAt || c.isDeleted === true) return []
    // the shown form has the names of the people who are mentioned, also for Markdown
    const [text, format]: [unknown, TextFormat] = typeof c.renderedText === 'string' && c.renderedText !== '' ? [c.renderedText, 'html'] : [c.text, /^markdown$/i.test(String(c.format)) ? 'markdown' : 'html']
    return [{
      externalId,
      author: personOf(c.createdBy),
      app: isApp(c.createdBy),
      limited: false,
      body: cut(textHere(text, format), TRACKER_LIMITS.commentChars),
      files: filesNamedIn(typeof c.text === 'string' ? c.text : ''),
      createdAt,
      changedAt: momentOf(c.modifiedDate) ?? createdAt,
    }]
  })
  const all = [...new Map(read.map((c) => [c.externalId, c])).values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (BigInt(a.externalId) < BigInt(b.externalId) ? -1 : 1)).slice(-TRACKER_LIMITS.comments)
  const count = Math.max(all.length, total)
  return { total: count, read: all.map((c, i) => ({ ...c, number: count - all.length + i + 1 })) }
}
