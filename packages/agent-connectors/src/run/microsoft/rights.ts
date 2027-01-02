/**
 * Who may open a site, a list, a library or a file of SharePoint, and changes of that (ACT-3, #2137).
 * https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/set-custom-permissions-on-a-list-by-using-the-rest-interface
 *
 * Microsoft Graph gives a program rights on these and shares files, and that is all, so this asks SharePoint's own interface.
 *
 * Everything has the rights of what is above it, until somebody ends that for one thing. From then on it has a list of its own: who (`principal`) with
 * which level (`Read`, `Contribute`, one that the company has made itself). Every change here is worked out as single steps before anything happens:
 * whom it adds, whom it removes. A person sees who may do what before and after, the same steps are done, and the steps the other way round are what
 * takes it back. No step makes a right wider than that, also when the program dies between two of them.
 *
 * "Limited access" is no right: SharePoint gives it by itself to whoever may open something further below.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, KeptClosed, NotAllowed } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { type Asks, got, isAddress, refusalIn } from '../asking.ts'
import { inAnswer, isSameText, isText } from '../common.ts'
import type { AppFunction, FunctionParts, PrepareParts } from '../index.ts'
import type { Show, ShownBefore, ShownRight } from '../shown.ts'
import { byNumber, type DriveItem, isForAll, itemIn, permissionsOf, roleOf, whoOf } from './files.ts'
import { listNamed } from './lists.ts'
import { atSite, inQuotes, isAtHome, listedAt, pathOfSite, readAt } from './sharepoint.ts'
import { nameOfSite, siteAt } from './sites.ts'

type Reads = Pick<PrepareParts, 'ask' | 'input' | 'settings'>

// ── What it is about ──────────────────────────────────────────────────────────────────

interface Thing { kind: 'site' | 'list' | 'library' | 'file' | 'folder'; name: string; link: string; /** The site in which it lies. */ place: string; path: string; values: JsonObject; /** Of a file: its number in the drive. */ item?: string }
const WEB = '/_api/web'
const LIST = `${WEB}/lists(guid'{list}')`
const ENTRY = `${LIST}/items({entry})`

interface Ids { listId?: string; listItemId?: string; siteUrl?: string }
interface WithIds { id: string; name?: string; webUrl?: string; folder?: JsonObject; root?: JsonObject; sharepointIds?: Ids; parentReference?: DriveItem['parentReference'] }
const placeOf = (parts: Reads, siteUrl: string | undefined): string => {
  if (!isText(siteUrl)) throw new TypeError('Graph did not say in which site this lies.')
  isAtHome(siteUrl, parts.settings)
  return pathOfSite(siteUrl)
}
/** Something in a library, by its number. At the top of the library, it is the library itself. */
async function inLibrary(parts: Reads, id: string): Promise<{ thing: Thing; folder: string | null }> {
  const at = byNumber(parts.input, id)
  const item = (await got(parts, at.path, { values: at.values, query: { $select: 'id,name,webUrl,folder,root,sharepointIds,parentReference' } })) as unknown as WithIds
  const { listId, listItemId, siteUrl } = item.sharepointIds ?? {}
  if (!isText(listId)) throw new TypeError('Graph did not say which list this is.')
  const place = placeOf(parts, siteUrl)
  const link = item.webUrl ?? ''
  if (item.root !== undefined || !isText(listItemId)) return { thing: { kind: 'library', name: decodeURIComponent(link.split('/').at(-1) ?? ''), link, place, path: LIST, values: { list: listId } }, folder: null }
  return { thing: { kind: item.folder === undefined ? 'file' : 'folder', name: item.name ?? '', link, place, path: ENTRY, values: { list: listId, entry: listItemId }, item: id }, folder: item.parentReference?.id ?? null }
}
interface Found { thing: Thing; /** What it has the rights of, when it has none of its own. Null: nothing is above it. */ above(): Promise<Thing | null> }
const siteAsThing = (webUrl: string, name: string): Thing => ({ kind: 'site', name, link: webUrl, place: pathOfSite(webUrl), path: WEB, values: {} })

async function thingIn(parts: Reads): Promise<Found> {
  const { site, list, library, file } = parts.input
  if ([site, list, library].filter(isText).length !== 1) throw new BadInput('Say one of these: "site" for a whole site, "list" for a list, or "library" for a library, with "file" for something in it.')
  if (isText(file) && !isText(library)) throw new BadInput('Say in "library" in which one the file lies. For a file in the own OneDrive there are "read-file-facts", "share-file" and "unshare-file".')
  if (isText(site)) {
    const its = await siteAt(parts, site)
    isAtHome(its.webUrl!, parts.settings)
    const thing = siteAsThing(its.webUrl!, nameOfSite(its))
    return {
      thing,
      async above() {
        const { ServerRelativeUrl: path, Title: name = '' } = (await readAt<{ ServerRelativeUrl?: string; Title?: string } | null>(parts, thing.place, `${WEB}/ParentWeb`, { query: { $select: 'ServerRelativeUrl,Title' } })) ?? {}
        return isText(path) ? siteAsThing(new URL(encodeURI(path), its.webUrl).href, name) : null
      },
    }
  }
  if (isText(list)) {
    const its = await listNamed(parts, list)
    const { webUrl = '', displayName } = (await got(parts, '/sites/{site}', { values: { site: its.site }, query: { $select: 'id,webUrl,displayName' } })) as { webUrl?: string; displayName?: string }
    return { thing: { kind: 'list', name: its.title, link: its.webUrl ?? webUrl, place: placeOf(parts, webUrl), path: LIST, values: { list: its.list } }, above: async () => siteAsThing(webUrl, displayName ?? '') }
  }
  const { id } = await itemIn(parts, parts.input, isText(file) ? file : null)
  const { thing, folder } = await inLibrary(parts, id)
  return {
    thing,
    async above() {
      if (folder !== null) return (await inLibrary(parts, folder)).thing
      const { origin } = new URL(thing.link)
      const { Title: name = '' } = await readAt<{ Title?: string }>(parts, thing.place, WEB, { query: { $select: 'Title' } })
      return siteAsThing(`${origin}${encodeURI(thing.place)}`, name)
    },
  }
}

// ── Who may open it ───────────────────────────────────────────────────────────────────

interface Level { Id: number; Name: string; RoleTypeKind: number }
interface Member { Id: number; Title?: string; LoginName?: string; Email?: string; PrincipalType?: number; UserPrincipalName?: string | null; Users?: Array<Pick<Member, 'Id' | 'Title' | 'Email'>> }
interface Assignment { PrincipalId: number; Member: Member; RoleDefinitionBindings: Level[] }
type Who = 'person' | 'group' | 'site_group' | 'everybody'
interface Holder { principal: number; name: string; mail: string | null; kind: Who; isGuest: boolean; members: Array<{ name: string; mail: string | null }>; levels: Level[] }
interface State { isInherited: boolean; holders: Holder[] }

/** https://learn.microsoft.com/en-us/previous-versions/office/sharepoint-csom/ee536725(v=office.15) */
const LIMITED = 1
const READ = 2
const OWN = 5
const RANKS: Readonly<Record<number, string>> = { [READ]: 'read', 3: 'change', 4: 'change', 6: 'change', [OWN]: 'own' }
const ORDER = ['read', 'change', 'own']
/** What these levels allow together. One that the company has made keeps its name, because nobody here knows what is in it. */
function mayWith(levels: readonly Level[]): string | null {
  if (levels.length === 0) return null
  const known = ORDER.findLast((one) => levels.some(({ RoleTypeKind }) => RANKS[RoleTypeKind] === one))
  const own = levels.filter(({ RoleTypeKind }) => RANKS[RoleTypeKind] === undefined).map(({ Name }) => Name)
  return known === 'own' || own.length === 0 ? known! : [...(known === undefined ? [] : [known]), ...own].join(', ')
}
/** "Everyone" and "Everyone except external users". */
const isEverybody = (login: string): boolean => /^c:0\(\.s\|true$/i.test(login) || /spo-grid-all-users/i.test(login)
/** A link that somebody has made is a group to SharePoint. Graph says what it opens and for whom. */
const isLink = ({ Title = '' }: Member): boolean => /^SharingLinks\./.test(Title)
const SITE_GROUP = 8
const PERSON = 1
const kindOf = ({ PrincipalType: type, LoginName: login = '' }: Pick<Member, 'PrincipalType' | 'LoginName'>): Who => (isEverybody(login) ? 'everybody' : type === SITE_GROUP ? 'site_group' : type === PERSON ? 'person' : 'group')
/** Somebody from outside, with an account here as a guest: https://learn.microsoft.com/en-us/entra/external-id/user-properties */
const isGuest = ({ LoginName: login = '' }: Pick<Member, 'LoginName'>): boolean => /#ext#/i.test(login)
const mailOf = ({ Email: mail, UserPrincipalName: principal }: Pick<Member, 'Email' | 'UserPrincipalName'>): string | null => (isText(mail) ? mail : isText(principal ?? undefined) ? principal! : null)

async function holdersOf(parts: Asks, { place, path, values }: Thing): Promise<Holder[]> {
  const { all } = await listedAt<Assignment>(parts, place, `${path}/roleassignments`, 5_000, { values, query: { $expand: 'Member/Users,RoleDefinitionBindings' } })
  return all.filter(({ Member: member }) => !isLink(member)).flatMap(({ PrincipalId: principal, Member: member, RoleDefinitionBindings: bindings }) => {
    const levels = bindings.filter(({ RoleTypeKind }) => RoleTypeKind !== LIMITED)
    return levels.length === 0 ? [] : [{ principal, name: member.Title ?? '', mail: mailOf(member), kind: kindOf(member), isGuest: isGuest(member), members: (member.Users ?? []).map((one) => ({ name: one.Title ?? '', mail: isText(one.Email) ? one.Email : null })), levels }]
  })
}
async function stateOf(parts: Asks, thing: Thing): Promise<State> {
  const { HasUniqueRoleAssignments: isOwn } = await readAt<{ HasUniqueRoleAssignments?: boolean }>(parts, thing.place, thing.path, { values: thing.values, query: { $select: 'HasUniqueRoleAssignments' } })
  if (typeof isOwn !== 'boolean') throw new TypeError('SharePoint did not say whether this has rights of its own.')
  return { isInherited: !isOwn, holders: await holdersOf(parts, thing) }
}

const MOST_NAMED = 25
const namesIn = ({ members }: Holder): string => [...members.slice(0, MOST_NAMED).map(({ name }) => name), ...(members.length > MOST_NAMED ? [`+${members.length - MOST_NAMED}`] : [])].join(', ')
const shownHolder = (one: Holder): JsonObject => ({ principal: one.principal, who: one.name, mail: one.mail, kind: one.kind, may: ORDER.includes(mayWith(one.levels)!) ? mayWith(one.levels) : 'other', level: one.levels.map(({ Name }) => Name).join(', '), members: one.members.slice(0, 200).map(({ name, mail }) => ({ who: name, mail })) })
const answerFor = ({ kind, name, link }: Thing, { isInherited, holders }: State): JsonObject => ({ of: kind, name, link, isInherited, people: holders.map(shownHolder) })

const whoMayOpen: AppFunction = async (parts) => {
  const { thing } = await thingIn(parts)
  const state = await stateOf(parts, thing)
  const links = thing.item === undefined ? [] : (await permissionsOf(parts, parts.input, thing.item)).filter(({ link }) => link !== undefined)
  return { ...answerFor(thing, state), links: links.map((one) => ({ permission: one.id, who: whoOf(one), may: roleOf(one) === 'read' ? 'read' : 'change', isForEverybody: isForAll(one, 'anonymous') })) }
}

// ── Steps ─────────────────────────────────────────────────────────────────────────────

/** `[principal, level]`, each with the name for whoever reads it. */
type Pair = [number, number]
interface Steps { /** True: it gets the rights of what is above it again, and its own ones go. False: from now on it has rights of its own. */ inherits?: boolean; /** With `inherits: false`: nobody of above comes along. */ isBare?: boolean; add: Pair[]; remove: Pair[] }
interface Change { thing: Thing; now: State; after: Holder[]; steps: Steps; note?: string }

const pairsOf = (holders: readonly Holder[]): Pair[] => holders.flatMap(({ principal, levels }) => levels.map(({ Id }): Pair => [inAnswer(principal, 'the number of somebody who has a right'), inAnswer(Id, 'the number of a right')]))
const has = (pairs: readonly Pair[], [principal, level]: Pair): boolean => pairs.some((one) => one[0] === principal && one[1] === level)
const isSame = (one: readonly Pair[], other: readonly Pair[]): boolean => one.length === other.length && one.every((pair) => has(other, pair))
const levelsOf = async (parts: Asks, { place }: Thing): Promise<Level[]> => (await listedAt<Level>(parts, place, `${WEB}/roledefinitions`, 1_000, { query: { $select: 'Id,Name,RoleTypeKind' } })).all

/** Only what is not so yet, so that it can stop between any two steps and go on. The one that adds comes first where somebody gets another level: nobody is without a right for a moment who has one before and after. */
async function done(parts: FunctionParts, thing: Thing, { inherits, isBare = false, add, remove }: Steps): Promise<void> {
  const { place, path, values } = thing
  const post = (rest: string, more: JsonObject = {}) => atSite(parts, 'POST', place, `${path}${rest}`, { values: { ...values, ...more }, how: { mayRepeat: true } })
  let now = await stateOf(parts, thing)
  if (inherits === true) {
    if (!now.isInherited) await post('/resetroleinheritance')
    return
  }
  if (inherits === false && now.isInherited) {
    // without the others, only the account that asks may open it until the next step: https://learn.microsoft.com/en-us/previous-versions/office/developer/sharepoint-rest-reference/dn531433(v=office.15)
    await post(`/breakroleinheritance(copyRoleAssignments=${String(!isBare)},clearSubscopes=false)`)
    now = await stateOf(parts, thing)
  }
  const there = pairsOf(now.holders)
  for (const [principal, level] of add) if (!has(there, [principal, level])) await post('/roleassignments/addroleassignment(principalid={principal},roledefid={level})', { principal, level })
  const over = isBare ? there.filter((pair) => !has(add, pair)) : remove
  for (const [principal, level] of over) if (has(there, [principal, level])) await post('/roleassignments/removeroleassignment(principalid={principal},roledefid={level})', { principal, level })
}

const changedBy = (parts: FunctionParts, plan: () => Promise<Change>) => async (): Promise<JsonObject> => {
  const { known, writeDown } = parts
  if (known !== null) {
    const { thing } = await thingIn(parts)
    await done(parts, thing, known.steps as unknown as Steps)
    return { ...answerFor(thing, await stateOf(parts, thing)), before: known.before! }
  }
  const { thing, now, steps, note } = await plan()
  if (note !== undefined) parts.note(note)
  // the steps the other way round, as they are done when somebody takes it back
  const before = JSON.stringify(backFrom(now, steps))
  const isNothing = steps.inherits === undefined && steps.add.length === 0 && steps.remove.length === 0
  if (!isNothing) {
    await writeDown({ steps: steps as unknown as Json, before }, 'before')
    await done(parts, thing, steps)
  }
  return { ...answerFor(thing, isNothing ? now : await stateOf(parts, thing)), before }
}
/** `expects`: how it has to stand for that. Whoever has changed something since would lose it. */
interface Back extends Steps { expects?: Pair[] }
function backFrom({ isInherited, holders }: State, { inherits, add, remove }: Steps): Back {
  const were = pairsOf(holders)
  if (inherits === true && !isInherited) return { inherits: false, isBare: true, add: were, remove: [] }
  if (inherits === false && isInherited) return { inherits: true, add: [], remove: [], expects: were }
  return { add: remove, remove: add.filter((pair) => !has(were, pair)) }
}

/** Everybody before and after, those with a difference first. The names are those of people, and the members of a group stand beside it. */
function shownChange({ thing, now, after }: Change): ShownBefore {
  const all = new Map([...now.holders, ...after].map((one) => [one.principal, one]))
  const rows = [...all.values()].map((one): ShownRight => {
    const about = [one.mail ?? '', namesIn(one)].filter((part) => part !== '').join(' · ')
    const of = (holders: readonly Holder[]) => mayWith(holders.find(({ principal }) => principal === one.principal)?.levels ?? [])
    return { who: one.name, ...(about !== '' && { about }), before: of(now.holders), after: of(after) }
  })
  const isOther = ({ before, after: then }: ShownRight) => before !== then
  return { parts: [{ title: thing.name }], rights: [...rows.filter(isOther), ...rows.filter((one) => !isOther(one))], facts: [{ kind: 'stands_in', value: thing.link }] }
}

/** Who gets a right that no program gives: one for everybody or for a guest, or that of an owner. */
const beyond = (before: readonly Holder[], after: readonly Holder[]): Holder[] => after.filter(({ principal, kind, isGuest: isOutside, levels }) => {
  const [had, may] = [mayWith(before.find((one) => one.principal === principal)?.levels ?? []), mayWith(levels)]
  const isMore = may !== had && ORDER.indexOf(may ?? '') >= ORDER.indexOf(had ?? '')
  return isMore && (kind === 'everybody' || isOutside || may === 'own')
})

// ── The changes ───────────────────────────────────────────────────────────────────────

const ofItsOwn = ({ thing: { name }, now: { isInherited } }: Pick<Change, 'thing' | 'now'>): void => {
  if (isInherited) throw new BadInput(`"${name}" has the rights of what is above it. End that first with "end-inherited-rights", or change the rights there.`)
}

async function toEnd(parts: Reads): Promise<Change> {
  const { thing } = await thingIn(parts)
  const now = await stateOf(parts, thing)
  if (!now.isInherited) return { thing, now, after: now.holders, steps: { add: [], remove: [] }, note: 'It had rights of its own already, so nothing was changed.' }
  return { thing, now, after: now.holders, steps: { inherits: false, add: [], remove: [] } }
}
async function toInherit(parts: Reads): Promise<Change> {
  const { thing, above } = await thingIn(parts)
  const now = await stateOf(parts, thing)
  if (now.isInherited) return { thing, now, after: now.holders, steps: { add: [], remove: [] }, note: 'It had the rights of what is above it already, so nothing was changed.' }
  const other = await above()
  if (other === null) throw new BadInput(`Nothing is above "${thing.name}" whose rights it could have.`)
  const after = await holdersOf(parts, other)
  const gone = beyond(after, now.holders).map(({ name }) => `"${name}"`)
  return { thing, now, after, steps: { inherits: true, add: [], remove: [] }, ...(gone.length > 0 && { note: `Only a person can give ${gone.join(' and ')} back what they had here.` }) }
}

const PICKER = '/_api/SP.UI.ApplicationPages.ClientPeoplePickerWebServiceInterface.clientPeoplePickerResolveUser'
interface Picked { Key?: string; DisplayText?: string; IsResolved?: boolean; EntityType?: string; EntityData?: { Email?: string; PrincipalType?: string } }
/** Somebody whom the company knows, by the mail address: https://learn.microsoft.com/en-us/previous-versions/office/sharepoint-csom/dn551453(v=office.15) */
async function pickedBy(parts: Asks, { place }: Thing, mail: string): Promise<{ login: string; name: string; kind: Who } | null> {
  // people, lists of addresses and groups with rights, from everywhere
  const { value } = await atSite(parts, 'POST', place, PICKER, { body: { queryParams: { QueryString: mail, MaximumEntitySuggestions: 5, AllowEmailAddresses: false, AllowMultipleEntities: false, PrincipalSource: 15, PrincipalType: 7 } }, how: { mayRepeat: true, prepares: true } })
  const text = (value as { value?: string } | undefined)?.value
  if (!isText(text)) throw new TypeError('SharePoint did not say who this is.')
  const { Key: login, DisplayText: name = mail, IsResolved: isKnown, EntityData: data } = JSON.parse(text) as Picked
  if (isKnown !== true || !isText(login) || data?.PrincipalType === 'UNVALIDATED_EMAIL_ADDRESS') return null
  return { login, name, kind: isEverybody(login) ? 'everybody' : /\|membership\|/i.test(login) ? 'person' : 'group' }
}
const NEW = -1
type Named = Omit<Holder, 'levels'> & { login?: string }
/** Who gets a right. `principal: -1`: this site has not met them yet, and gets to know them with the change. */
async function named(parts: Reads, thing: Thing, now: State, text: string): Promise<Named> {
  const its = heldBy(now, text)
  if (its) return its
  if (isAddress(text)) {
    const picked = await pickedBy(parts, thing, text)
    if (picked === null) throw new BadInput(`Your company does not know "${startOf(text, 200)}". "share-file" invites somebody from outside to one file.`)
    const { all } = await listedAt<Member>(parts, thing.place, `${WEB}/siteusers`, 1, { query: { $filter: `LoginName eq '${inQuotes(picked.login)}'` } })
    return { principal: all[0]?.Id ?? NEW, name: picked.name, mail: text, kind: picked.kind, isGuest: isGuest({ LoginName: picked.login }), members: [], login: picked.login }
  }
  const { all } = await listedAt<Member>(parts, thing.place, `${WEB}/sitegroups`, 5_000, { query: { $expand: 'Users' } })
  const group = all.filter((one) => !isLink(one)).find(({ Title = '' }) => isSameText('text', Title, text))
  if (!group) throw new BadInput(`"${startOf(text, 200)}" is no mail address, and this site has no group with this name.`)
  return { principal: group.Id, name: group.Title!, mail: null, kind: 'site_group', isGuest: false, members: (group.Users ?? []).map((one) => ({ name: one.Title ?? '', mail: isText(one.Email) ? one.Email : null })) }
}
/** Somebody who has a right here already, by the number, the mail address or the name. */
function heldBy({ holders }: State, text: string): Holder | undefined {
  const wanted = text.toLowerCase()
  const found = holders.filter(({ principal, mail, name }) => String(principal) === wanted || mail?.toLowerCase() === wanted || name.toLowerCase() === wanted)
  if (found.length > 1) throw new BadInput(`Several have the name "${startOf(text, 100)}" here. Say the mail address, or the number from "read-who-may-open".`)
  return found[0]
}

const KINDS: Readonly<Record<string, readonly number[]>> = { read: [READ], change: [3, 6] }
async function toGive(parts: Reads): Promise<Change> {
  const { thing } = await thingIn(parts)
  const now = await stateOf(parts, thing)
  ofItsOwn({ thing, now })
  const may = String(parts.input.may)
  const who = await named(parts, thing, now, String(parts.input.who).trim())
  if (who.kind === 'everybody') throw new KeptClosed('Only a person opens something to everybody.')
  if (who.isGuest) throw new KeptClosed(`Only a person lets somebody from outside in here, and "${who.name}" is a guest. "share-file" shares a file with the addresses that the settings of the area list.`)
  const had = now.holders.find(({ principal }) => principal === who.principal)?.levels ?? []
  const rank = (levels: readonly Level[]): number => Math.max(-1, ...levels.map(({ RoleTypeKind }) => ORDER.indexOf(RANKS[RoleTypeKind] ?? '')))
  if (rank(had) >= ORDER.indexOf(may)) return { thing, now, after: now.holders, steps: { add: [], remove: [] }, note: 'They had this right before, so nothing was changed.' }
  const all = await levelsOf(parts, thing)
  const level = KINDS[may]!.flatMap((kind) => all.find(({ RoleTypeKind }) => RoleTypeKind === kind) ?? [])[0]
  if (!level) throw new BadInput(`This site has no level of rights for "${may}". Somebody has deleted it, and an owner of the site can make it again.`)
  // one level takes the place of the smaller one, and what the company has made itself stays
  const less = had.filter(({ RoleTypeKind }) => RANKS[RoleTypeKind] !== undefined)
  const holder: Holder = { ...who, levels: [...had.filter((one) => !less.includes(one)), level] }
  return {
    thing, now, after: [...now.holders.filter(({ principal }) => principal !== who.principal), holder],
    steps: { add: [[who.principal, level.Id]], remove: less.map(({ Id }): Pair => [who.principal, Id]) },
    ...(who.principal === NEW && { login: who.login! }),
  } as Change
}
/** Lets the site get to know somebody, which gives no right: https://learn.microsoft.com/en-us/previous-versions/office/developer/sharepoint-rest-reference/dn499819(v=office.15) */
async function met(parts: FunctionParts, change: Change & { login?: string }): Promise<Change> {
  if (change.login === undefined) return change
  const { value } = await atSite(parts, 'POST', change.thing.place, `${WEB}/ensureuser`, { body: { logonName: change.login }, how: { mayRepeat: true, prepares: true } })
  const id = (value as unknown as Member | undefined)?.Id
  if (typeof id !== 'number') throw new TypeError('SharePoint did not say who this is.')
  const known = (pairs: Pair[]): Pair[] => pairs.map(([principal, level]) => [principal === NEW ? id : principal, level])
  return { ...change, steps: { ...change.steps, add: known(change.steps.add), remove: known(change.steps.remove) } }
}

async function toTake(parts: Reads): Promise<Change> {
  const { thing } = await thingIn(parts)
  const now = await stateOf(parts, thing)
  const text = String(parts.input.who).trim()
  ofItsOwn({ thing, now })
  const who = heldBy(now, text)
  const through = now.holders.filter(({ kind, members }) => kind === 'site_group' && members.some(({ mail, name }) => mail?.toLowerCase() === (who?.mail ?? text).toLowerCase() || name.toLowerCase() === text.toLowerCase())).map(({ name }) => `"${name}"`)
  if (!who) throw new BadInput(`"${startOf(text, 200)}" has no right of their own on "${thing.name}".${through.length === 0 ? '' : ` They may open it through ${through.join(' and ')}.`}`)
  if (mayWith(who.levels) === 'own') throw new KeptClosed(`"${who.name}" looks after "${thing.name}". Only a person takes the right of an owner away.`)
  return {
    thing, now, after: now.holders.filter((one) => one !== who), steps: { add: [], remove: who.levels.map(({ Id }): Pair => [who.principal, Id]) },
    ...(through.length > 0 && { note: `"${who.name}" may still open it through ${through.join(' and ')}.` }),
  }
}

/** The steps that an action of this file has given for the way back. */
function stepsIn(value: Json | undefined): Back {
  const wrong = (): BadInput => new BadInput('"before" is what an action that changes rights has given.')
  let back: Back
  try {
    back = JSON.parse(String(value)) as Back
  } catch {
    throw wrong()
  }
  const isPairs = (one: unknown): one is Pair[] => Array.isArray(one) && one.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isInteger))
  if (typeof back !== 'object' || back === null || !isPairs(back.add) || !isPairs(back.remove) || (back.expects !== undefined && !isPairs(back.expects))) throw wrong()
  return { ...(typeof back.inherits === 'boolean' && { inherits: back.inherits }), ...(back.isBare === true && { isBare: true }), add: back.add, remove: back.remove, ...(back.expects && { expects: back.expects }) }
}
async function toPutBack(parts: Reads): Promise<Change> {
  const { thing, above } = await thingIn(parts)
  const now = await stateOf(parts, thing)
  const { expects, ...steps } = stepsIn(parts.input.before)
  if (expects !== undefined && !now.isInherited && !isSame(expects, pairsOf(now.holders))) throw new BadInput(`Somebody has changed the rights of "${thing.name}" since, and that would be lost. Look at them, and change them by hand.`)
  if (steps.inherits === true) {
    const other = await above()
    return { thing, now, after: other === null ? now.holders : await holdersOf(parts, other), steps }
  }
  if (steps.inherits === undefined) ofItsOwn({ thing, now })
  const levels = await levelsOf(parts, thing)
  if (steps.add.some(([, id]) => !levels.some((one) => one.Id === id))) throw new BadInput('This site does not have the level of rights any more that they had.')
  const after = new Map((steps.isBare ? [] : now.holders).map((one) => [one.principal, one]))
  for (const [principal, id] of steps.add) {
    const its = after.get(principal) ?? { ...(now.holders.find((one) => one.principal === principal) ?? (await memberWith(parts, thing, principal))), levels: [] }
    after.set(principal, { ...its, levels: [...its.levels.filter((one) => one.Id !== id), levels.find((one) => one.Id === id)!] })
  }
  for (const [principal, id] of steps.remove) {
    const its = after.get(principal)
    if (its) after.set(principal, { ...its, levels: its.levels.filter((one) => one.Id !== id) })
  }
  const then = [...after.values()].filter(({ levels: left }) => left.length > 0)
  // "before" comes from whoever asks, so it opens nothing that the other actions here do not open
  const closed = beyond(now.holders, then)[0]
  if (closed) throw new KeptClosed(closed.kind === 'everybody' ? 'Only a person opens something to everybody.' : closed.isGuest ? `Only a person lets somebody from outside in here, and "${closed.name}" is a guest.` : `Only a person makes somebody an owner, and "${closed.name}" was one here.`)
  return { thing, now, after: then, steps }
}
/** Somebody by the number in the site, who has no right on this at the moment. */
async function memberWith(parts: Asks, { place }: Thing, principal: number): Promise<Omit<Holder, 'levels'>> {
  const ask = (path: string, query: Record<string, string>) => atSite(parts, 'GET', place, path, { values: { principal }, query, how: { takes: [404] } })
  const person = await ask(`${WEB}/siteusers/getbyid({principal})`, {})
  const { status, value } = person.status === 404 ? await ask(`${WEB}/sitegroups/getbyid({principal})`, { $expand: 'Users' }) : person
  if (status === 404) throw new BadInput('Somebody who had a right is not known to this site any more, so it cannot be put back.')
  const member = value as unknown as Member
  return { principal, name: member.Title ?? '', mail: mailOf(member), kind: kindOf(member), isGuest: isGuest(member), members: (member.Users ?? []).map((one) => ({ name: one.Title ?? '', mail: isText(one.Email) ? one.Email : null })) }
}

const NO_OWNER = 'The account of the connection may not see or change who may open this. That takes "Full Control" of the site, which its owners have.'
/** SharePoint only says "Access denied", also to an account that has every right which the connection can have. */
const asOwner = async <Made>(work: Promise<Made>): Promise<Made> => work.catch((error: unknown) => {
  throw refusalIn(error) === 'not_allowed' ? new NotAllowed(NO_OWNER) : error
})
const shows = (plan: (parts: Reads) => Promise<Change>): Show => async (parts) => {
  // begun already, so there is no "before" to show any more
  if (parts.known !== null) return { parts: [] }
  return shownChange(await asOwner(plan(parts)))
}
const changes = (plan: (parts: FunctionParts) => Promise<Change>): AppFunction => (parts) => asOwner(changedBy(parts, () => plan(parts))())
export const RUN: Readonly<Record<string, AppFunction>> = {
  'read-who-may-open': (parts) => asOwner(whoMayOpen(parts)), 'end-inherited-rights': changes(toEnd), 'inherit-rights-again': changes(toInherit),
  'give-right': changes(async (parts) => met(parts, await toGive(parts))), 'take-right-away': changes(toTake), 'put-rights-back': changes(toPutBack),
}
export const SHOW: Readonly<Record<string, Show>> = { 'rights-of-its-own': shows(toEnd), 'rights-from-above': shows(toInherit), 'right-given': shows(toGive), 'right-taken': shows(toTake), 'rights-put-back': shows(toPutBack) }
