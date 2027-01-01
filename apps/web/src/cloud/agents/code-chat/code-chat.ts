/**
 * WIS-2: questions about code in the chat that needs no workspace (docs/cloud/home.md, "Ask about your code"): in which repositories it looks and how deep, what
 * it does meanwhile, and what the end of an answer says. Without React.
 */
import type { CoworkCodeAsk, CoworkCodeDepth, CoworkCodePlace, CoworkCodeSaid, CoworkCodeStep, SpecsRepositoryProvider } from '@nexgile/platform-client'
import { formatNumber, formatRelative } from '../../../format'
import { usd } from '../../../budgets/model'
import { apart } from '../../../shell/display'

export type Say = (key: string, values?: Record<string, string | number>) => string

/** A repository to look in. */
export interface LookedIn { id: string; fullName: string }
export interface Look {
  depth: CoworkCodeDepth
  /** Null: in all of them, and the chat finds the right ones. */
  repositories: readonly LookedIn[] | null
}

const DEPTH_KEY = 'cowork-code-depth/'
/** How deep the person asked last, in this browser. */
export function readDepth(owner: string): CoworkCodeDepth {
  try { return localStorage.getItem(DEPTH_KEY + owner) === 'thorough' ? 'thorough' : 'quick' } catch { return 'quick' }
}
export function keepDepth(owner: string, depth: CoworkCodeDepth): void {
  try { localStorage.setItem(DEPTH_KEY + owner, depth) } catch { /* Quick next time. */ }
}

export const askOf = ({ depth, repositories }: Look): CoworkCodeAsk => ({ depth, ...(repositories?.length ? { repositoryIds: repositories.map((one) => one.id) } : {}) })

/** `shop` for `acme/shop`, where no other of them has this name. */
export function shortNames(repositories: ReadonlyArray<Pick<LookedIn, 'fullName'>>): Map<string, string> {
  const short = (name: string) => name.slice(name.lastIndexOf('/') + 1)
  const count = new Map<string, number>()
  for (const { fullName } of repositories) count.set(short(fullName).toLowerCase(), (count.get(short(fullName).toLowerCase()) ?? 0) + 1)
  return new Map(repositories.map(({ fullName }) => [fullName, count.get(short(fullName).toLowerCase()) === 1 ? short(fullName) : fullName]))
}

/** So many repositories stand above the chat by name while it looks in all of them. */
const NAMED = 4
/** The repositories that stand above the chat, each with a cross; null: one word for all of them. `known`: every one with an index; null while nobody knows, or when there are too many to say. */
export function shownRepositories({ repositories }: Look, known: readonly LookedIn[] | null): readonly LookedIn[] | null {
  if (repositories) return repositories
  return known && known.length > 0 && known.length <= NAMED ? known : null
}
/** Without this one. Without the last one it looks in all of them again. */
export function withoutRepository(shown: readonly LookedIn[], id: string): readonly LookedIn[] | null {
  const rest = shown.filter((one) => one.id !== id)
  return rest.length > 0 ? rest : null
}

// ---- while it looks ----

const STEPS = {
  search: ['cloud.cowork.code.step.search', 'cloud.cowork.code.step.searchIn'],
  names: ['cloud.cowork.code.step.names', 'cloud.cowork.code.step.namesIn'],
  uses: ['cloud.cowork.code.step.uses', 'cloud.cowork.code.step.usesIn'],
  read: ['cloud.cowork.code.step.read', 'cloud.cowork.code.step.read'],
  files: ['cloud.cowork.code.step.files', 'cloud.cowork.code.step.filesIn'],
  repositories: ['cloud.cowork.code.step.repositories', 'cloud.cowork.code.step.repositories'],
  check: ['cloud.cowork.code.step.check', 'cloud.cowork.code.step.check'],
} as const
/** What it does now, as "Looking at refund.py". Of a file only its name: the rest says the list of steps. */
export function stepWords({ do: doing, of, repository }: CoworkCodeStep, say: Say, isWhole = false): string {
  const known = Object.hasOwn(STEPS, doing) ? STEPS[doing] : STEPS.search
  const what = doing !== 'read' ? of : isWhole && repository ? `${repository}/${of}` : of.slice(of.lastIndexOf('/') + 1)
  return say(known[repository ? 1 : 0], { of: apart(what), repository: apart(repository ?? '') })
}

// ---- the places of an answer ----

/** Pieces of code, words in backticks and links: what stands there is not looked at. */
const APART = /(^ {0,3}(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}(?:`{3,}|~{3,})[^\S\n]*$|(?![\s\S]))|`[^`\n]+`|\[[^\]\n]*\]\([^)\n]*\))/m
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Each place in the words of an answer, wherever it stands but in pieces of code and in links. */
function eachPlace(answer: string, at: readonly string[], write: (at: string, isInCode: boolean) => string): string {
  if (at.length === 0) return answer
  const names = [...new Set(at)].sort((a, b) => b.length - a.length)
  // `a.ts:5` is not a part of `a.ts:58`, nor of `shop/a.ts:5`
  const plain = new RegExp(`(?<![\\w./@-])(?:${names.map(escaped).join('|')})(?!\\w|[-–]\\d)`, 'g')
  const known = new Set(names)
  return answer.split(APART).map((part, i) => {
    if (i % 2 === 0) return part.replace(plain, (one) => write(one, false))
    const code = /^`([^`\n]+)`$/.exec(part)?.[1]
    return code !== undefined && known.has(code) ? write(code, true) : part
  }).join('')
}

/** The answer with each of its places in backticks, so that it is drawn as one. */
export const withPlacesMarked = (answer: string, { places, lost }: Pick<CoworkCodeSaid, 'places' | 'lost'>): string =>
  eachPlace(answer, [...places.map((place) => place.at), ...lost], (at) => `\`${at}\``)

/** The answer to paste somewhere else: each place is a link to the line at its Git host. */
export function withLinks(answer: string, { places }: Pick<CoworkCodeSaid, 'places'>): string {
  const urls = new Map(places.map((place) => [place.at, place.url]))
  return eachPlace(answer, places.map((place) => place.at), (at, isInCode) => {
    const url = urls.get(at)
    return url ? `[${at}](${url})` : isInCode ? `\`${at}\`` : at
  })
}

/** Whether a link of an answer about code may be opened by a click: only to the Git hosts of the code. What a file says is not followed (docs/cloud/home.md). */
export function mayOpen(href: string, { places }: Pick<CoworkCodeSaid, 'places'>): boolean {
  const hostOf = (url: string | null) => {
    try { return url === null ? null : new URL(url).host } catch { return null }
  }
  const host = hostOf(href)
  return host !== null && /^https?:/i.test(href) && places.some((place) => hostOf(place.url) === host)
}

/** `src/send.ts:21`, `src/send.ts:21-24`, for a place in its own repository. */
export const placeWords = ({ path, line, to }: Pick<CoworkCodePlace, 'path' | 'line' | 'to'>): string => `${path}:${line}${to ? `-${to}` : ''}`

/** The repository in which it goes on in a workspace: the one with the most places of the answer. Null: the person chooses. */
export function repositoryToGoOn({ places }: Pick<CoworkCodeSaid, 'places'>): (LookedIn & { provider: SpecsRepositoryProvider }) | null {
  const count = new Map<string, number>()
  for (const { repositoryId } of places) count.set(repositoryId, (count.get(repositoryId) ?? 0) + 1)
  const [first] = [...count].sort((a, b) => b[1] - a[1])
  const place = first && places.find((one) => one.repositoryId === first[0])
  return place ? { id: place.repositoryId, fullName: place.repository, provider: place.provider } : null
}
/** What was found, for the agent of the workspace: the path in the repository, and of which commit it is. */
export const foundFor = ({ places }: Pick<CoworkCodeSaid, 'places'>): string[] => places.map((place) => `${placeWords(place)} in ${place.repository} at ${place.commit.slice(0, 10)}`)

// ---- the end of an answer ----

/** "Read 9 pieces in 3 repositories · 4 seconds · 0.02 US dollars · no machine was started". */
export function restsOn({ pieces, repositories, seconds, usd: cost }: CoworkCodeSaid, locale: string, say: Say): string[] {
  const rounded = Math.max(1, Math.round(seconds))
  return [
    say('cloud.cowork.code.read', { count: repositories, number: formatNumber(repositories), pieces: say('cloud.cowork.code.pieces', { count: pieces, number: formatNumber(pieces) }) }),
    say('cloud.cowork.code.seconds', { count: rounded, number: formatNumber(rounded) }),
    ...(cost === null ? [] : [say('cloud.cowork.code.cost', { amount: usd(cost, locale, say) })]),
    say('cloud.cowork.code.noMachine'),
  ]
}

const MISSING: Record<CoworkCodeSaid['missing'][number]['why'], string> = {
  building: 'cloud.cowork.code.missing.building', failed: 'cloud.cowork.code.missing.failed', off: 'cloud.cowork.code.missing.off', loading: 'cloud.cowork.code.missing.loading',
  not_available: 'cloud.cowork.code.missing.notAvailable', rules: 'cloud.cowork.code.missing.rules',
}
const ENDED: Record<NonNullable<CoworkCodeSaid['ended']>, string> = { steps: 'cloud.cowork.code.ended.steps', time: 'cloud.cowork.code.ended.time', room: 'cloud.cowork.code.ended.room' }

const list = (names: readonly string[]) => names.map(apart).join(', ')

/** What the reader has to know about this answer, a sentence each: what it could not look at, how old an index is, and where it had to stop. */
export function notesOf(said: CoworkCodeSaid, depth: CoworkCodeDepth, now: number, say: Say): string[] {
  const { missing, missingCount, old, gone, heldBack, problem, ended, lost } = said
  const notes: string[] = []
  if (problem === 'not_linked') notes.push(say('cloud.cowork.code.notLinked'))
  if (problem === 'host_unavailable') notes.push(say('cloud.cowork.code.hostAway'))
  if (gone.length > 0) notes.push(say('cloud.cowork.code.gone', { count: gone.length, number: formatNumber(gone.length) }))
  for (const why of Object.keys(MISSING) as Array<keyof typeof MISSING>) {
    const names = missing.filter((one) => one.why === why).map((one) => one.repository)
    if (names.length > 0) notes.push(say(MISSING[why], { count: names.length, names: list(names) }))
  }
  if (missingCount > missing.length) notes.push(say('cloud.cowork.code.missing.more', { count: missingCount - missing.length, number: formatNumber(missingCount - missing.length) }))
  for (const { repository, builtAt } of old) notes.push(say('cloud.cowork.code.old', { name: apart(repository), when: formatRelative(builtAt, now) }))
  if (heldBack > 0) notes.push(say('cloud.cowork.code.heldBack', { count: heldBack, number: formatNumber(heldBack) }))
  if (lost.length > 0) notes.push(say('cloud.cowork.code.lost', { count: lost.length, names: list(lost) }))
  if (ended) notes.push(`${say(ENDED[ended])} ${say(depth === 'quick' ? 'cloud.cowork.code.ended.askThorough' : 'cloud.cowork.code.ended.askLess')}`)
  return notes
}
