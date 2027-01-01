/**
 * The contract pages without React (DSI-1): which view the address asks for, a file a person picked, the words of a
 * refused request and of a change, and the routes as the reading view lists them.
 */
import type { ContractChangeJson, ContractComparisonResult } from '@nexgile/platform-client'
import { contractNameFor, isContractName, MAX_CONTRACT_BYTES, MAX_CONTRACT_NAME_CHARS, sniffContractFormat } from '@nexgile/spec-model/contracts/files'
import { DEVICE_NAME_PATTERN } from '@nexgile/spec-model/spec-names'
import type { ContractRouteSummary, SchemaRow } from '@nexgile/spec-model/contracts/view'
import { bytesOf, FileGone } from '../../host/files/file-gone'
import { codeOf, detailNumber, detailString, invalidFields, reasonOf } from '../../shell/errors'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import { fileText } from '../file-text'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export type ContractViewName = 'source' | 'read' | 'changes' | 'callers'
export const CONTRACT_VIEWS: readonly ContractViewName[] = ['source', 'read', 'changes', 'callers']

/**
 * The views that a person has. With a role on a part of the project, or as its guest (`part`), there is no comparison and
 * nobody who calls: the server answers both only to people with a role on all of it.
 */
export function contractViews({ callersOn, part }: { callersOn: boolean; part: boolean }): ContractViewName[] {
  return CONTRACT_VIEWS.filter((name) => (name === 'callers' ? callersOn && !part : name !== 'changes' || !part))
}

/** The view of `?view=`; the source text without one, for one that the person does not have, and for a link to a comment (`?thread=`), which is in it. */
export function contractViewOf(search: string, views: readonly ContractViewName[] = CONTRACT_VIEWS): ContractViewName {
  const params = new URLSearchParams(search)
  const view = views.find((name) => name === params.get('view'))
  return params.has('thread') ? 'source' : (view ?? 'source')
}

/** The part of a contract that an address of the search opens; `turn` counts the results chosen while it is open. */
export interface ContractPart {
  kind: 'route' | 'component'
  /** `GET /orders/{id}`, `schemas/Order`. */
  name: string
  turn: number
}

export function contractPartOf(search: string, view: ContractViewName, turn = 0): ContractPart | null {
  const kind = view === 'read' ? 'route' : view === 'source' ? 'component' : null
  const name = kind && new URLSearchParams(search).get(kind)
  return kind && name ? { kind, name, turn } : null
}

// ── a picked file ───────────────────────────────────────────────────────────

export type PickedFile = { ok: true; text: string } | { ok: false; key: string; values?: Record<string, number> }

/** Byte for byte, its byte order mark too. An old tool's file in other characters is read as what it is. */
async function textOf(file: Blob): Promise<string | null> {
  const bytes = await bytesOf(file)
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    return text.includes('\u0000') ? null : text
  } catch {
    return fileText(new Blob([bytes]))
  }
}

/** The text of a file, or why it is not a contract's. */
export async function readPickedFile(file: Blob): Promise<PickedFile> {
  if (file.size > MAX_CONTRACT_BYTES) return { ok: false, key: 'specs.contracts.file.tooLarge', values: { max: MAX_CONTRACT_BYTES / 1024 / 1024 } }
  let text: string | null
  try {
    text = await textOf(file)
  } catch (error) {
    if (error instanceof FileGone) return { ok: false, key: 'specs.project.errors.fileGone' }
    throw error
  }
  if (text === null) return { ok: false, key: 'specs.contracts.file.notText' }
  return text.trim() === '' ? { ok: false, key: 'specs.contracts.file.empty' } : { ok: true, text }
}

/** The name a contract takes from the file or path a person chose: `Orders API (1).yaml` gives `Orders-API-1.yaml`. */
export function nameOfFile(file: string): string {
  const base = file.split(/[\\/]/).at(-1) ?? ''
  const match = /^(.*)\.(yaml|yml|json)$/i.exec(base)
  if (!match) return ''
  const end = `.${match[2]!.toLowerCase()}`
  const stem = match[1]!
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+(?:-[^A-Za-z0-9._-]+)*/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, MAX_CONTRACT_NAME_CHARS - 1 - end.length)
    .replace(/[-.]+$/, '')
  return stem === '' ? '' : `${stem}${end}`
}

/** The same for a chosen file whose name has no letter that may stand in a repository's file name (`团购.yaml`): the spec's title gives it. */
export function nameOfPicked(picked: { name: string; text: string }, title: string): string {
  const isJson = /\.json$/i.test(picked.name) || /^\s*\{/.test(picked.text)
  return nameOfFile(picked.name) || contractNameFor(title, sniffContractFormat(picked.text) ?? 'openapi', isJson ? 'json' : 'yaml')
}

/** What is wrong with a name before it is sent (the server checks the same). */
export function nameFault(name: string): string | null {
  if (name.trim() === '') return 'specs.contracts.name.required'
  if (!isContractName(name.trim())) return 'specs.contracts.name.rule'
  return DEVICE_NAME_PATTERN.test(name.trim().split('.')[0]!.toLowerCase()) ? 'specs.productDocs.new.nameDevice' : null
}

/** What is wrong with a repository path before it is sent. */
export function pathFault(path: string): string | null {
  const value = path.trim()
  if (value === '') return 'specs.contracts.path.required'
  return value.length <= 400 && /\.(?:yaml|yml|json)$/i.test(value) && !/^\/|\/\/|\\|\p{Cc}|(?:^|\/)\.{1,2}(?:\/|$)/u.test(value) ? null : 'specs.contracts.path.rule'
}

// ── a refused request ───────────────────────────────────────────────────────

export type ContractProblemField = 'name' | 'path' | 'text'
export type ContractRequestProblem = Omit<SpecsProblem, 'field'> & { field?: ContractProblemField; /** The contract changed since: read it again. */ stale?: boolean }

/**
 * What stands under a field of the form for a new contract. A file that could not be read leaves the text empty, so its
 * reason comes before "choose a file"; a name or a path that cannot be right comes before what the service said earlier.
 */
export function fieldWords(field: ContractProblemField, fault: string | null, problem: ContractRequestProblem | null): { key: string; values?: Record<string, unknown> } | null {
  const said = problem?.field === field ? { key: problem.key, ...(problem.values ? { values: problem.values } : {}) } : null
  const missing = fault ? { key: fault } : null
  return field === 'text' ? (said ?? missing) : (missing ?? said)
}

export function contractProblem(error: unknown): ContractRequestProblem {
  const code = codeOf(error)
  switch (code) {
    case 'name_taken':
      return { key: 'specs.contracts.errors.nameTaken', field: 'name' }
    case 'name_locked':
      return { key: 'specs.contracts.errors.nameLocked', field: 'name' }
    case 'document_locked':
      return { key: 'specs.contracts.errors.locked' }
    case 'stale_revision':
      return { key: 'specs.contracts.errors.stale', stale: true }
    case 'feature_disabled':
      return { key: 'specs.contracts.errors.off' }
    case 'limit_reached': {
      const limit = detailString(error, 'limit')
      const max = detailNumber(error, 'max') ?? 0
      if (limit === 'contracts_per_spec') return { key: 'specs.contracts.errors.tooMany', values: { max } }
      if (limit === 'document_bytes') return { key: 'specs.contracts.file.tooLarge', values: { max: MAX_CONTRACT_BYTES / 1024 / 1024 }, field: 'text' }
      if (limit === 'contract_references') return { key: 'specs.contracts.errors.tooManyReferences' }
      break
    }
    case 'validation_failed': {
      const fields = invalidFields(error)
      if (fields.includes('name')) return { key: 'specs.contracts.name.rule', field: 'name' }
      if (fields.includes('repository')) return { key: 'specs.contracts.path.rule', field: 'path' }
      if (fields.includes('text')) return { key: 'specs.contracts.file.notText', field: 'text' }
      break
    }
    case 'not_found':
      if (reasonOf(error) === 'repository_file_missing') return { key: 'specs.contracts.errors.fileMissing', values: { path: detailString(error, 'path') ?? '', branch: detailString(error, 'branch') ?? '' }, field: 'path' }
      break
  }
  const { field, ...problem } = specsProblem(error)
  return field === 'name' ? { ...problem, field } : problem
}

// ── the changes ─────────────────────────────────────────────────────────────

/** The sentence of a change, in the person's language. */
export const changeText = (change: Pick<ContractChangeJson, 'messageKey' | 'values' | 'message'>, t: Translate): string =>
  t(`specs.contracts.changes.${change.messageKey}`, { ...change.values, defaultValue: change.message })

/** Where in the route a change is: "Answer 200, items[].price". */
export function changePlace(change: Pick<ContractChangeJson, 'where' | 'trail'>, t: Translate): string {
  const { part, name = '', status = '' } = change.where
  if (part === 'schema') return change.trail === '' || change.trail.startsWith('[') ? `${name}${change.trail}` : `${name}.${change.trail}`
  const base = t(`specs.contracts.changes.place.${part}`, { name, status, defaultValue: name || part })
  return change.trail === '' ? base : t('specs.contracts.changes.placeWithin', { place: base, field: change.trail })
}

/** The sentence said instead of a list when there is nothing to compare, or it cannot be read. */
export const COMPARISON_STATE_KEYS: Readonly<Record<Exclude<ContractComparisonResult['state'], 'compared'>, string>> = {
  never_approved: 'specs.contracts.compare.neverApproved',
  no_repository_file: 'specs.contracts.compare.noRepositoryFile',
  repository_file_missing: 'specs.contracts.compare.repositoryFileMissing',
  base_unreadable: 'specs.contracts.compare.baseUnreadable',
  unreadable: 'specs.contracts.compare.unreadable',
  other_format: 'specs.contracts.compare.otherFormat',
}

// ── the reading view ────────────────────────────────────────────────────────

/** The routes whose method, path, summary, group or requirement holds every word of `query`. */
export function filterRoutes(routes: readonly ContractRouteSummary[], query: string): ContractRouteSummary[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...routes]
  return routes.filter((route) => {
    const text = [route.id, route.summary ?? '', route.tag ?? '', ...route.requirements].join('\n').toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

export interface RouteGroup {
  /** Null for the routes without a group. */
  tag: string | null
  routes: ContractRouteSummary[]
}

/** By their first tag, in the order the tags come; the routes without one last. */
export function groupRoutes(routes: readonly ContractRouteSummary[]): RouteGroup[] {
  const groups = new Map<string | null, ContractRouteSummary[]>()
  for (const route of routes) {
    const group = groups.get(route.tag)
    if (group) group.push(route)
    else groups.set(route.tag, [route])
  }
  const untagged = groups.get(null)
  groups.delete(null)
  return [...[...groups].map(([tag, list]) => ({ tag, routes: list })), ...(untagged ? [{ tag: null, routes: untagged }] : [])]
}

/** What stands before each row's name in its whole path (`items[].` of `items[].price`), for people who hear the list. */
export function rowPrefixes(rows: ReadonlyArray<Pick<SchemaRow, 'depth' | 'name'>>): string[] {
  const above: string[] = []
  return rows.map((row) => {
    above.length = Math.max(0, row.depth)
    let prefix = ''
    // `1.` is the first form of a value that has several
    for (const name of above.map((one) => (one.length > 1 && one.endsWith('.') ? one.slice(0, -1) : one))) prefix += name === '[]' ? '[]' : prefix === '' ? name : `.${name}`
    above[row.depth] = row.name
    return prefix === '' ? '' : row.name === '[]' ? prefix : `${prefix}.`
  })
}
