import { BadInput } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { attemptAt, CLOCKS_MS, inAnswer, isText, textOrNull } from '../common.ts'
import type { AskedAnswer, FunctionParts } from '../index.ts'
import { withMentions } from '../mentions.ts'

export type Asks = Pick<FunctionParts, 'ask'>
export type Repo = { owner: string; name: string }

export const PAGE = 100
/** GitHub keeps a text of at most so many characters. */
const MOST_OF_A_TEXT = 65_536
const MOST_OF_A_TITLE = 256
/** The largest file that a case takes. GitHub gives up to 100 MB. */
export const MOST_BYTES = 50_000_000
export const list = <T>(value: Json | undefined): T[] => (Array.isArray(value) ? (value as T[]) : [])
export const textsIn = (value: Json | undefined): string[] => list<string>(value).filter(isText).map((one) => one.trim())
export const loginOf = (value: Json | undefined): string | null => (isObject(value) && isText(value.login) ? value.login : null)
/** The account of a program is called `robot[bot]` in one answer and `robot` in another one. */
export const isSamePerson = (one: string | null, other: string | null): boolean => one !== null && other !== null && one.replace(/\[bot\]$/, '').toLowerCase() === other.replace(/\[bot\]$/, '').toLowerCase()
export const named = (names: readonly string[]): string => names.slice(0, 30).map((one) => `"${one}"`).join(', ') + (names.length > 30 ? ` and ${names.length - 30} more` : '')

// ── What an input names ───────────────────────────────────────────────────────

const REPO = /^[\w-]+\/[\w.-]+$/
/** `acme/shop`. Another word in the address would ask for something else. */
export function repoOf(value: Json | undefined, field = 'repo'): Repo {
  if (typeof value !== 'string' || !REPO.test(value) || /\/\.{1,2}$/.test(value)) throw new BadInput(`"${field}" has to be the name of a repository with its owner, such as "acme/shop".`)
  const [owner, name] = value.split('/') as [string, string]
  return { owner, name }
}
export const nameOf = ({ owner, name }: Repo): string => `${owner}/${name}`
export function numberIn(input: JsonObject, field: 'issue' | 'pull'): number {
  const value = input[field]
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new BadInput(`"${field}" has to be a number, such as 12.`)
  return value
}
export const REPO_PATH = '/repos/{owner}/{name}'
export const ISSUE_PATH = `${REPO_PATH}/issues/{issue}`

/** Answers without GraphQL's envelope. What it refuses is known by the description of the system. */
export async function graph({ ask }: Asks, query: string, variables: JsonObject = {}): Promise<JsonObject> {
  const { value } = await ask({ method: 'POST', path: '/graphql', body: { query: '${input.query}', variables: '${input.variables}' } }, { query, variables }, { prepares: true, mayRepeat: true })
  return (value as JsonObject).data as JsonObject
}
/** What this way of asking changes, and the other one does not have. */
export async function changeGraph({ ask }: Asks, query: string, variables: JsonObject): Promise<JsonObject> {
  const { value } = await ask({ method: 'POST', path: '/graphql', body: { query: '${input.query}', variables: '${input.variables}' } }, { query, variables })
  return (value as JsonObject).data as JsonObject
}
/** Whose account this is. A program that is installed has one too, and only this way of asking tells it. */
export const ownLogin = async (parts: Asks): Promise<string> => loginOf((await graph(parts, '{ viewer { login } }')).viewer)!

/** So many pages are read at most, which is ten thousand entries. */
export const MOST_PAGES = 100
interface Paging {
  most: number
  /** Whether something after this page can still count. */
  goesOn?(page: readonly JsonObject[]): boolean
  /** Which entries count. */
  isWanted?(one: JsonObject): boolean
  /** Not everything was read. */
  onCut?(): void
}
export async function pagesOf(ask: (page: number) => Promise<AskedAnswer>, { most, goesOn = () => true, isWanted = () => true, onCut }: Paging, listIn = (value: Json | undefined) => value): Promise<JsonObject[]> {
  const all: JsonObject[] = []
  for (let page = 1; all.length < most; page++) {
    const answer = await ask(page)
    const entries = listIn(answer.value)
    if (!Array.isArray(entries)) throw new TypeError('GitHub gave no list.')
    all.push(...(entries as JsonObject[]).filter(isWanted))
    // a page can be shorter than it was asked to be, and only the header says whether another one follows
    if (entries.length === 0 || !/rel="next"/.test(answer.headerOf('link') ?? '') || !goesOn(entries as JsonObject[])) break
    if (page === MOST_PAGES) {
      onCut?.()
      break
    }
  }
  return all
}

// ── An issue in our words ─────────────────────────────────────────────────────

export const repoIn = (one: JsonObject): string => {
  const at = String(one.repository_url ?? one.issue_url ?? one.url)
  return inAnswer(/\/repos\/([^/]+\/[^/]+)/.exec(at)?.[1], 'the repository of an issue')
}
export const isPull = (one: JsonObject): boolean => isObject(one.pull_request)
/** `https://api.github.com/repos/acme/shop/issues/3` is `acme/shop#3`. */
export const refIn = (address: Json | undefined): string | null => {
  const [, repo, number] = /\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)$/.exec(String(address ?? '')) ?? []
  return repo ? `${repo}#${number}` : null
}
export const wordOf = (value: Json | undefined): string | null => (isObject(value) && isText(value.name) ? value.name : null)
export const labelsOf = (one: JsonObject): string[] => list<string | JsonObject>(one.labels).map((label) => (typeof label === 'string' ? label : label.name)).filter(isText)

const LOGIN = /^[A-Za-z0-9][\w-]*(?:\[bot\])?$/
/** The account of a program is written in another way in the search. */
export function personFor(value: Json | undefined, field: string): string {
  const login = String(value).replace(/^@/, '')
  if (!LOGIN.test(login)) throw new BadInput(`"${field}" has to be the name with which somebody signs in to GitHub, such as "octocat".`)
  return login
}
export const since = (value: string, field: string): string => {
  if (Number.isNaN(Date.parse(value))) throw new BadInput(`"${field}" is no time.`)
  return new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z')
}
export const nodesIn = (value: Json | undefined): JsonObject[] => (isObject(value) ? list<JsonObject | null>(value.nodes).filter((one) => one !== null) : [])
/** The names among which somebody chooses. */
export const namesIn = (all: readonly JsonObject[]): string[] => all.flatMap(({ name }) => (isText(name) ? [name] : []))
const PERSON = /^[A-Za-z0-9][\w-]*(?:\[bot\])?(?:\/[\w.-]+)?$/
/** A text as GitHub has it: somebody is named with "@" and the name with which they sign in, and a team with its organisation before it. */
export function textOf(value: string, field = 'text'): string {
  const text = withMentions(value, (id) => {
    if (!PERSON.test(id)) throw new BadInput(`"${field}" names somebody with "mention:${id}", and that is no name on GitHub, such as "octocat".`)
    return `@${id}`
  })
  if (text.length > MOST_OF_A_TEXT) throw new BadInput(`"${field}" has at most ${MOST_OF_A_TEXT} characters.`)
  return text
}
export function titleOf(value: Json | undefined): string {
  if (!isText(value) || /[\r\n]/.test(value)) throw new BadInput('"title" has to be one line with something in it.')
  if ([...value.trim()].length > MOST_OF_A_TITLE) throw new BadInput(`"title" has at most ${MOST_OF_A_TITLE} characters.`)
  return value.trim()
}
/** What was there before our call, written down so that no other one with the same words is taken for ours. A number that is not there yet is a newer one. */
export async function noteLast({ ask, writeDown }: Pick<FunctionParts, 'ask' | 'writeDown'>, path: string, values: JsonObject, number: 'id' | 'number'): Promise<void> {
  const { value } = await ask({ method: 'GET', path, query: { ...(number === 'number' && { state: 'all' }), sort: 'created', direction: 'desc', per_page: 1 } }, values, { prepares: true, mayRepeat: true })
  await writeDown({ after: Number(list<JsonObject>(value)[0]?.[number] ?? 0) })
}
/** Whether it can be ours: it came after what was there before. If that was not written down, its time has to do. */
export const isAfter = ({ known, run }: Pick<FunctionParts, 'known' | 'run'>, number: 'id' | 'number') => (one: JsonObject): boolean =>
  typeof known?.after === 'number' ? Number(one[number]) > known.after : Date.parse(String(one.created_at)) >= Date.parse(attemptAt(run)) - CLOCKS_MS
/** The newest first, until they are older than our attempt. */
export async function madeSince({ ask }: Asks, path: string, values: JsonObject, from: number, query: Record<string, string> = {}): Promise<JsonObject[]> {
  const all = await pagesOf((page) => ask({ method: 'GET', path, query: { ...query, sort: 'created', direction: 'desc', per_page: PAGE, page } }, values), { most: 100 * PAGE, goesOn: (page) => Date.parse(String(page.at(-1)!.created_at)) >= from })
  return all.filter((one) => Date.parse(String(one.created_at)) >= from)
}
export const isBetween = (at: Json | undefined, { since: from, until }: FunctionParts['run']): boolean => Date.parse(String(at)) >= Date.parse(from!) && Date.parse(String(at)) <= Date.parse(until!)
/** Without `alsoOwn`, an agent would begin work because of what it has done itself. */
export async function isOthers(parts: Asks, { alsoOwn }: JsonObject): Promise<(by: string | null) => boolean> {
  if (alsoOwn === true) return () => true
  const me = await ownLogin(parts)
  return (by) => !isSamePerson(by, me)
}
export const commentFrom = (one: JsonObject): JsonObject => ({ comment: textOrNull(one.id), by: loginOf(one.user), text: String(one.body ?? ''), at: one.created_at!, changedAt: one.updated_at!, link: one.html_url! })
