/**
 * Who may open a page, and who may change it.
 *
 * A page is open to everybody who may open its space, until somebody names those who may read it, or those who may change it. What stands below a page that
 * is closed is closed too: whoever opens it has to be named at each page above.
 *
 * - The cloud: https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-content-permissions/
 * - Own servers: https://developer.atlassian.com/server/confluence/rest/v10223/api-group-content-restrictions/
 *
 * The cloud takes the names and the state in two calls. The names go first and the state comes after them, so that a program that is ended between the two
 * leaves the page as narrow as before, or narrower, and never open to somebody whom nobody has named.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, KeptClosed, NotYet } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { inAnswer, isText, NOTHING_BEGUN, textOrNull } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import type { Show, ShownRight } from '../shown.ts'
import { type Asks, contentOf, get, openPage, type OpenPage, ownAccount, pageIn, type PageV2, type Person, some, spaceOf, type User, type Way } from './shared.ts'

/** Somebody who is named at a page. `id`: what stands in an input: the number of a person, or `group:` and the name of a group. */
interface Named { id: string; name: string; isGroup: boolean; /** How the system itself names them in a change. */ key: string }
/** Null: everybody whom the space lets in. Whoever may change a page is among those who may open it. */
interface Doors { open: Named[] | null; change: Named[] | null }
const OPEN: Doors = { open: null, change: null }
const GROUP = 'group:'
/** https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-content-permissions/#api-pages-id-permissions-put: at most 500 entries, and whoever may change a page has two */
const MOST_NAMED = 200

// ── Who somebody is ─────────────────────────────────────────────────────────────

const groupsById = async (parts: Asks, ids: readonly string[]): Promise<Map<string, string>> => new Map(await Promise.all([...new Set(ids)].map(async (id): Promise<[string, string]> => {
  const { value, status } = await get(parts, '/rest/api/group/by-id', {}, { id }, { takes: [403, 404] })
  return [id, (status === 200 ? textOrNull((value as JsonObject).name) : null) ?? id]
})))
async function groupCalled(way: Way, parts: Asks, name: string): Promise<Named> {
  const none = () => new BadInput(`Confluence has no group "${startOf(name, 200)}", or the account may not see it.`)
  if (way.isCloud) {
    const all = await some<{ id: string; name: string }>(parts, { path: '/rest/api/group/picker', query: { query: name }, each: 200 }, 1, (one) => one.name.toLowerCase() === name.toLowerCase())
    if (!all[0]) throw none()
    return { id: `${GROUP}${all[0].name}`, name: all[0].name, isGroup: true, key: inAnswer(all[0].id, 'the number of the group') }
  }
  const { value, status } = await get(parts, '/rest/api/group/{group}', { group: name }, {}, { takes: [404] })
  if (status === 404) throw none()
  const its = inAnswer((value as { name?: string }).name, 'the name of the group')
  return groupNamed(its)
}
/** Own servers name a person by one thing in an answer and by another in a change, so both have to be there. */
const userNamed = ({ userKey, username, displayName }: User): Named => {
  const key = inAnswer(username, 'the name with which somebody signs in')
  return { id: inAnswer(userKey, 'the number of a person'), name: displayName ?? key, isGroup: false, key }
}
const groupNamed = (name: string): Named => ({ id: `${GROUP}${name}`, name, isGroup: true, key: name })
async function personCalled(way: Way, parts: Asks, id: string): Promise<Named> {
  const none = () => new BadInput(`"${startOf(id, 200)}" is nobody in Confluence. Give the number of a person from "find-people", or a group as "${GROUP}Finance".`)
  if (!/^[\w:-]{1,128}$/.test(id)) throw none()
  if (way.isCloud) {
    const name = (await way.named(parts, [{ id, name: null }])).get(id)
    if (name === undefined) throw none()
    return { id, name, isGroup: false, key: id }
  }
  const { value, status } = await get(parts, '/rest/api/user', {}, { key: id }, { takes: [404] })
  if (status === 404) throw none()
  return userNamed(value as User)
}
/** The two lists of one page name the same people again and again: each of them is asked for once. */
const namesOf = (way: Way, parts: Asks) => {
  const known = new Map<string, Named>()
  return (list: Json | undefined, field: string) => namedIn(way, parts, list, field, known)
}
async function namedIn(way: Way, parts: Asks, list: Json | undefined, field: string, known: Map<string, Named>): Promise<Named[] | null> {
  if (list === undefined || list === null) return null
  const ids = [...new Set((list as string[]).map((one) => one.trim()))]
  if (ids.some((one) => one === '')) throw new BadInput(`"${field}" has an empty line in it.`)
  if (ids.length > MOST_NAMED) throw new BadInput(`"${field}" takes at most ${MOST_NAMED} people and groups. Make a group of them in Confluence.`)
  const all: Named[] = []
  for (const id of ids) {
    const one = known.get(id) ?? (id.startsWith(GROUP) ? await groupCalled(way, parts, id.slice(GROUP.length).trim()) : await personCalled(way, parts, id))
    known.set(id, one)
    all.push(one)
  }
  return all
}
export async function ourselves(way: Way, parts: Asks): Promise<Named> {
  return personCalled(way, parts, await ownAccount(way, parts))
}

// ── What holds now ────────────────────────────────────────────────────────────

const KINDS = { open: 'read', change: 'update' } as const
type State = 'OPEN' | 'EDIT_RESTRICTED' | 'VIEW_RESTRICTED'
const stateOf = async (parts: Asks, kind: string, id: string): Promise<State> =>
  inAnswer(((await get(parts, `/api/v2/${kind}/{id}/restriction-state`, { id })).value as { state?: State }).state, 'who may open the page')
interface Entry { operation: 'read' | 'update'; principal: { principalType: 'user' | 'group'; principalId: string } }
interface Restrictions { restrictions?: { user?: { results?: Array<{ userKey?: string; username?: string; displayName?: string }> }; group?: { results?: Array<{ name: string }> } } }
const EXPAND = Object.values(KINDS).flatMap((kind) => ['user', 'group'].map((who) => `${kind}.restrictions.${who}`)).join(',')

async function doorsOf(way: Way, parts: Asks, page: string): Promise<Doors> {
  if (!way.isCloud) {
    const { value } = await get(parts, '/rest/api/content/{page}/restriction/byOperation', { page }, { expand: EXPAND })
    const of = (kind: 'read' | 'update'): Named[] | null => {
      // a list that is not there is no list with nobody in it
      const { user, group } = inAnswer((value as unknown as Record<string, Restrictions | undefined>)[kind]?.restrictions, `who may ${kind === 'read' ? 'open' : 'change'} the page`)
      const all = [
        ...inAnswer(user?.results, 'the people whom a page names').map(userNamed),
        ...inAnswer(group?.results, 'the groups that a page names').map(({ name }): Named => groupNamed(inAnswer(name, 'the name of a group'))),
      ]
      return all.length === 0 ? null : all
    }
    return { open: of('read'), change: of('update') }
  }
  const state = await stateOf(parts, 'pages', page)
  if (state === 'OPEN') return OPEN
  const entries = await some<Entry>(parts, { path: '/api/v2/pages/{page}/permissions', values: { page }, each: 250 }, 1_000)
  const ids = (type: 'user' | 'group') => [...new Set(entries.filter(({ principal }) => principal.principalType === type).map(({ principal }) => inAnswer(principal.principalId, 'the number of a person')))]
  const [people, groups] = [await way.named(parts, ids('user').map((id): Person => ({ id, name: null }))), await groupsById(parts, ids('group'))]
  const of = (kind: 'read' | 'update'): Named[] => entries.filter(({ operation }) => operation === kind).map(({ principal: { principalType, principalId } }): Named => {
    const isGroup = principalType === 'group'
    const name = (isGroup ? groups : people).get(principalId) ?? principalId
    return { id: isGroup ? `${GROUP}${name}` : principalId, name, isGroup, key: principalId }
  })
  const change = of('update')
  return { open: state === 'VIEW_RESTRICTED' ? [...new Map([...change, ...of('read')].map((one) => [one.id, one])).values()] : null, change }
}

/** What stands above a page and is closed itself, the highest first. */
export async function closedAbove(way: Way, parts: Asks, page: Pick<OpenPage, 'id'>): Promise<Array<{ page: string; title: string }>> {
  if (!way.isCloud) {
    const above = inAnswer((await contentOf(parts, page.id, { expand: 'ancestors' })).ancestors, 'what stands above the page')
    const all = await Promise.all(above.map(async ({ id: its, title }) => {
      const id = String(inAnswer(its, 'the number of a page above it'))
      return { page: id, title: title ?? '', isClosed: (await doorsOf(way, parts, id)).open !== null }
    }))
    return all.filter(({ isClosed }) => isClosed).map(({ page: id, title }) => ({ page: id, title }))
  }
  // from the page up, with the rights that reading a page needs anyway
  const found: Array<{ page: string; title: string }> = []
  let { value: at } = (await get(parts, '/api/v2/pages/{id}', { id: page.id })) as unknown as { value: PageV2 }
  for (let level = 0; level < MOST_LEVELS && isText(at.parentId) && (at.parentType === 'page' || at.parentType === 'folder'); level++) {
    const [place, id] = [at.parentType === 'page' ? 'pages' : 'folders', at.parentId]
    // folders need a right of their own. Without it nobody hears here what is above one
    const { value, status } = await get(parts, `/api/v2/${place}/{id}`, { id }, {}, { takes: [401, 403, 404] })
    if (status !== 200) break
    at = value as unknown as PageV2
    if ((await stateOf(parts, place, id)) === 'VIEW_RESTRICTED') found.unshift({ page: id, title: at.title })
  }
  return found
}
const MOST_LEVELS = 50
/**
 * What is below a closed page is closed with it. So a page that goes elsewhere, and a copy of it, would be open to more people than before. Nobody hears of
 * that when a page is moved, so it is refused, unless the page names its own people or the new place is below the same closed pages.
 */
export async function staysClosed(way: Way, parts: Asks, page: Pick<OpenPage, 'id' | 'title'>, below: string | null): Promise<void> {
  const above = await closedAbove(way, parts, page)
  if (above.length === 0 || (await doorsOf(way, parts, page.id)).open !== null) return
  const there = new Set(below === null ? [] : [...(await closedAbove(way, parts, { id: below })).map((one) => one.page), ...((await doorsOf(way, parts, below)).open === null ? [] : [below])])
  const lost = above.filter((one) => !there.has(one.page))
  if (lost.length > 0) throw new KeptClosed(`"${page.title}" is closed, because it stands below ${lost.map(({ title }) => `"${title}"`).join(', ')}. In the new place more people could open it. Say first who may open the page itself, with "restrict-page".`)
}

const mayOf = ({ open, change }: Doors, id: string): 'read' | 'change' | null => {
  const isIn = (all: Named[] | null) => all === null || all.some((one) => one.id === id)
  return !isIn(open) ? null : isIn(change) ? 'change' : 'read'
}
const everyone = ({ open, change }: Doors): 'read' | 'change' | null => (open !== null ? null : change !== null ? 'read' : 'change')
const allNamed = (...doors: Doors[]): Named[] => [...new Map(doors.flatMap(({ open, change }) => [...(open ?? []), ...(change ?? [])]).map((one) => [one.id, one])).values()]
const idsOf = (doors: Doors): JsonObject => ({ mayOpen: doors.open?.map(({ id }) => id) ?? null, mayChange: doors.change?.map(({ id }) => id) ?? null })
const answerOf = (doors: Doors): JsonObject => ({
  everybody: everyone(doors) ?? 'nothing', named: allNamed(doors).map((one) => ({ who: one.id, name: one.name, isGroup: one.isGroup, may: mayOf(doors, one.id) ?? 'nothing' })),
})

const readWho = (way: Way): AppFunction => async ({ input, ask }) => {
  const page = await openPage(way, { ask }, pageIn(input))
  return { page: page.id, title: page.title, ...answerOf(await doorsOf(way, { ask }, page.id)), closedAbove: await closedAbove(way, { ask }, page) }
}

// ── A change ──────────────────────────────────────────────────────────────────

const isSame = (one: Doors, other: Doors): boolean => ([['open', one.open, other.open], ['change', one.change, other.change]] as const).every(([, a, b]) => {
  const key = (all: Named[] | null) => (all === null ? null : [...all.map(({ id }) => id)].sort().join('\n'))
  return key(a) === key(b)
})
/** What an action wants: exactly these, or what was there before one of ours. */
interface Wanted { page: OpenPage; now: Doors; then: Doors; us: Named }
type Reads = Asks & Pick<FunctionParts, 'input'>
async function beforeIn(way: Way, parts: Asks, before: Json): Promise<Doors> {
  const { mayOpen, mayChange } = isObject(before) ? before : {}
  const named = namesOf(way, parts)
  return { open: await named(mayOpen, 'mayOpen'), change: await named(mayChange, 'mayChange') }
}
async function toRestrict(way: Way, { input, ask }: Reads): Promise<Wanted> {
  const page = await openPage(way, { ask }, pageIn(input))
  const [now, us] = [await doorsOf(way, { ask }, page.id), await ourselves(way, { ask })]
  if (input.before !== undefined) return { page, now, then: withUs(await beforeIn(way, { ask }, input.before), us), us }
  if (input.mayOpen === undefined && input.mayChange === undefined) throw new BadInput('Say who may open the page in "mayOpen", or who may change it in "mayChange". "open-page-again" opens it to everybody.')
  const named = namesOf(way, { ask })
  const [open, change] = [await named(input.mayOpen, 'mayOpen'), (await named(input.mayChange, 'mayChange')) ?? []]
  return { page, now, then: withUs({ open, change }, us), us }
}
async function toOpen(way: Way, { input, ask }: Reads): Promise<Wanted> {
  const page = await openPage(way, { ask }, pageIn(input))
  const [now, us] = [await doorsOf(way, { ask }, page.id), await ourselves(way, { ask })]
  return { page, now, then: input.before === undefined ? OPEN : withUs(await beforeIn(way, { ask }, input.before), us), us }
}
/** Whoever may change it may open it, and the account of the connection keeps both: without that nobody could take this back from here. */
function withUs({ open, change }: Doors, us: Named): Doors {
  const joined = (...all: Named[]) => [...new Map(all.map((one) => [one.id, one])).values()]
  const changes = change === null ? null : joined(us, ...change)
  return { open: open === null ? null : joined(us, ...(changes ?? []), ...open), change: changes }
}

/** One call, or two where the cloud has two things to change. A page that says something else afterwards is looked at again later. */
async function setDoors(way: Way, parts: Asks, page: string, now: Doors, then: Doors): Promise<void> {
  if (!way.isCloud) {
    const list = (all: Named[] | null): JsonObject => ({ user: (all ?? []).filter(({ isGroup }) => !isGroup).map(({ key }) => ({ type: 'known', username: key })), group: (all ?? []).filter(({ isGroup }) => isGroup).map(({ key }) => ({ type: 'group', name: key })) })
    const restrictions = [{ operation: 'read', restrictions: list(then.open) }, { operation: 'update', restrictions: list(then.change) }]
    await parts.ask({ method: 'PUT', path: '/rest/api/content/{page}/restriction', body: '${input.restrictions}' }, { page, restrictions }, { mayRepeat: true })
    return
  }
  const stateIn = ({ open, change }: Doors): State => (open !== null ? 'VIEW_RESTRICTED' : change !== null ? 'EDIT_RESTRICTED' : 'OPEN')
  const put = (path: string, body: JsonObject) => parts.ask({ method: 'PUT', path: `/api/v2/pages/{page}/${path}`, body: '${input.body}' }, { page, body }, { mayRepeat: true })
  const state = stateIn(then)
  if (state !== 'OPEN') {
    const principals = (all: Named[]): Json => all.map(({ isGroup, key }) => ({ principalType: isGroup ? 'group' : 'user', principalId: key }))
    // on a page where only those who change it are named, everybody else reads it
    const permissions = [...(then.open === null ? [] : [{ operation: 'read', principals: principals(then.open) }]), { operation: 'update', principals: principals(then.change ?? then.open!) }]
    await put('permissions', { permissions })
  }
  if (state !== stateIn(now) || state === 'OPEN') await put('restriction-state', { state })
}

/** Without a name of its own for "whoever opens it may change it", the cloud wants everybody named in both lists. */
const asItWillBe = (way: Way, { open, change }: Doors): Doors => ({ open, change: way.isCloud && open !== null && change === null ? open : change })
const changed = (way: Way, wanted: (way: Way, parts: Reads) => Promise<Wanted>): AppFunction => async ({ input, known, writeDown, ask, note }) => {
  const { page, now, then: asked } = await wanted(way, { input, ask })
  const then = asItWillBe(way, asked)
  const before = isObject(known?.before) ? known.before : idsOf(now)
  if (known === null) await writeDown({ before }, 'before')
  if (isSame(now, then)) note('It was like this already, so nothing was changed.')
  else {
    await setDoors(way, { ask }, page.id, now, then)
    const found = await doorsOf(way, { ask }, page.id)
    if (!isSame(found, then)) throw new NotYet('Confluence took the names, and does not show them all yet.')
  }
  const above = await closedAbove(way, { ask }, page)
  if (then.open === null && above.length > 0) note(`Not everybody can open it: ${above.map(({ title }) => `"${title}"`).join(', ')} above it is closed, and what is below a closed page is closed too.`)
  return { page: page.id, title: page.title, ...answerOf(then), before }
}
const changedAlready = (way: Way, wanted: (way: Way, parts: Reads) => Promise<Wanted>): AppFunction => async ({ input, known, ask }) => {
  if (known === null) return NOTHING_BEGUN
  const { page, now, then: asked } = await wanted(way, { input, ask })
  const then = asItWillBe(way, asked)
  return { found: isSame(now, then) && isObject(known.before) ? [{ page: page.id, title: page.title, ...answerOf(then), before: known.before }] : [] }
}

/** Everybody by name, before and after. */
const shownChange = (way: Way, wanted: (way: Way, parts: Reads) => Promise<Wanted>): Show => async ({ input, ask, known }) => {
  if (known !== null) return { parts: [] }
  const { page, now, then: asked, us } = await wanted(way, { input, ask })
  const then = asItWillBe(way, asked)
  const rows: ShownRight[] = [
    { who: spaceOf(page), standsFor: 'everybody', before: everyone(now), after: everyone(then) },
    ...allNamed(now, then).map((one): ShownRight => ({ who: one.name, ...(one.id === us.id ? { standsFor: 'us' as const } : one.isGroup ? { standsFor: 'group' as const } : {}), before: mayOf(now, one.id), after: mayOf(then, one.id) })),
  ]
  const isOther = ({ before, after }: ShownRight) => before !== after
  const above = await closedAbove(way, { ask }, page)
  return { parts: [{ title: page.title }], rights: [...rows.filter(isOther), ...rows.filter((one) => !isOther(one))], ...(above.length > 0 && { facts: above.map(({ title }) => ({ kind: 'closed_above' as const, value: title })) }) }
}

export const whoFunctions = (way: Way): Readonly<Record<string, AppFunction>> => ({
  'read-who': readWho(way), restrict: changed(way, toRestrict), restricted: changedAlready(way, toRestrict), 'open-again': changed(way, toOpen), 'opened-again': changedAlready(way, toOpen),
})
export const whoShows = (way: Way): Readonly<Record<string, Show>> => ({ 'who-may-open': shownChange(way, toRestrict), 'who-may-open-again': shownChange(way, toOpen) })
