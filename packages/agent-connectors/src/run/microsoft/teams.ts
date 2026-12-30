/**
 * Teams, their channels, and who is in them: https://learn.microsoft.com/en-us/graph/teams-concept-overview. All of it goes in the name of a person, who
 * can do in it what they can do in Teams themselves.
 *
 * A team is not there at once: Graph takes the order, and says later how it went. The number of the order is written down, so another try asks how far it
 * is and orders nothing twice. When the answer to the order was lost, the new team is found among those of the account.
 */
import { BadInput, ChangedThere, NotDone, NotYet } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { addressesIn, type Asks, instant, isAddress, sent } from '../asking.ts'
import { isText } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import type { Show, ShownBefore, ShowParts } from '../shown.ts'
import { listed, timeOf } from './common.ts'
import { calledAs, peopleWith, type User } from './people.ts'
import { type Channel, channelIn, chatIn, isChat, numberOf, oneASecond, teamIn } from './talk-places.ts'
import { chatWith, memberOf } from './talk-write.ts'

type Flags = Record<string, boolean | string | null | undefined>
interface Team {
  id: string
  displayName: string
  description?: string | null
  visibility?: string | null
  isArchived?: boolean | null
  createdDateTime?: string | null
  webUrl?: string | null
  memberSettings?: Flags | null
  guestSettings?: Flags | null
  messagingSettings?: Flags | null
}
interface ChannelThere { id: string; displayName: string; description?: string | null; membershipType?: string; webUrl?: string | null; createdDateTime?: string | null; tenantId?: string | null; '@odata.id'?: string }
interface Member { id: string; roles?: string[]; displayName?: string | null; userId?: string | null; email?: string | null; tenantId?: string | null }

const CHANNEL = '/teams/{team}/channels/{channel}'
const wordsIn = ({ words }: JsonObject): string[] => (isText(words) ? words.trim().toLowerCase().split(/\s+/) : [])
const hasAll = (words: readonly string[], ...texts: ReadonlyArray<string | null | undefined>): boolean => words.every((word) => texts.some((text) => text?.toLowerCase().includes(word)))
const same = (one: string, other: string): boolean => one.trim().toLowerCase() === other.trim().toLowerCase()
/** Until a name that somebody has just given is seen everywhere, and what a lost request has begun can be found. */
const SETTLED = 5 * 60_000
/** Our clock and the one of Teams are not the same. */
const SKEW = 120_000

// ── Looking ──────────────────────────────────────────────────────────────────────────

const teamsOf = async (parts: Asks): Promise<Team[]> => (await listed<Team>(parts, '/me/joinedTeams', Infinity, { page: null })).all
const teamAt = async (parts: Asks, team: string): Promise<Team> => {
  const { value } = await parts.ask({ method: 'GET', path: '/teams/{team}' }, { team })
  if (!isText((value as unknown as Team | undefined)?.id)) throw new TypeError('This is no team.')
  return value as unknown as Team
}
const channelsOf = async (parts: Asks, team: string): Promise<ChannelThere[]> => (await listed<ChannelThere>(parts, '/teams/{team}/channels', Infinity, { values: { team }, page: null })).all

const listTeams: AppFunction = async (parts) => {
  const words = wordsIn(parts.input)
  const all = (await teamsOf(parts)).filter(({ displayName, description }) => hasAll(words, displayName, description))
  return { teams: all.slice(0, parts.limit + 1).map(({ id, displayName, description, isArchived }) => ({ team: id, name: displayName, about: description || null, isArchived: isArchived === true })) }
}

/** What an owner lets others do, in our words. */
const MAY: Readonly<Record<string, readonly [group: 'memberSettings' | 'guestSettings' | 'messagingSettings', name: string]>> = {
  membersMakeChannels: ['memberSettings', 'allowCreateUpdateChannels'], membersMakePrivateChannels: ['memberSettings', 'allowCreatePrivateChannels'], membersDeleteChannels: ['memberSettings', 'allowDeleteChannels'],
  guestsMakeChannels: ['guestSettings', 'allowCreateUpdateChannels'], guestsDeleteChannels: ['guestSettings', 'allowDeleteChannels'],
  peopleChangeMessages: ['messagingSettings', 'allowUserEditMessages'], peopleDeleteMessages: ['messagingSettings', 'allowUserDeleteMessages'], ownersDeleteMessages: ['messagingSettings', 'allowOwnerDeleteMessages'],
  callTeam: ['messagingSettings', 'allowTeamMentions'], callChannel: ['messagingSettings', 'allowChannelMentions'],
}
const mayOf = (team: Team): JsonObject => Object.fromEntries(Object.entries(MAY).flatMap(([word, [group, name]]) => (typeof team[group]?.[name] === 'boolean' ? [[word, team[group]![name] as boolean]] : [])))
const kindOf = (one: ChannelThere): string => (one.membershipType === 'private' || one.membershipType === 'shared' ? one.membershipType : 'open')
const shownChannel = (team: string, one: ChannelThere): JsonObject => ({ channel: `${team}/${one.id}`, name: one.displayName, kind: kindOf(one), about: one.description || null, link: one.webUrl || null })
/** `…/tenants/{tenant}/teams/{team}/channels/{channel}`: whose channel it is that was shared with this team. */
const hostOf = (one: ChannelThere): string | null => /\/teams\/([0-9a-f-]{36})\/channels\//i.exec(one['@odata.id'] ?? '')?.[1] ?? null

const readTeam: AppFunction = async (parts) => {
  const team = teamIn(parts.input.team)
  const [there, own] = [await teamAt(parts, team), await channelsOf(parts, team)]
  const { status, value } = await parts.ask({ method: 'GET', path: '/teams/{team}/incomingChannels' }, { team }, { takes: [403, 404] })
  if (status !== 200) parts.note('Whether other teams share a channel with this one, the account may not see.')
  const others = status === 200 ? (value as unknown as { value: ChannelThere[] }).value : []
  return {
    team, name: there.displayName, about: there.description || null, isPublic: there.visibility?.toLowerCase() === 'public', isArchived: there.isArchived === true, madeAt: isText(there.createdDateTime) ? timeOf(there.createdDateTime) : null,
    link: there.webUrl || null, may: mayOf(there),
    channels: [...own.map((one) => ({ ...shownChannel(team, one), isOfOthers: false })), ...others.flatMap((one) => { const host = hostOf(one); return host === null || own.some(({ id }) => id === one.id) ? [] : [{ ...shownChannel(host, one), isOfOthers: true }] })],
  }
}

/** A team, a channel or a chat, of which there are members. */
interface Room { path: string; values: JsonObject; what: 'team' | 'channel' | 'chat'; named: JsonObject }
function roomIn({ team, channel, chat }: JsonObject): Room {
  if ([team, channel, chat].filter(isText).length !== 1) throw new BadInput('Say one of "team", "channel" and "chat".')
  if (isText(team)) return { path: '/teams/{team}', values: { team: teamIn(team) }, what: 'team', named: { team: teamIn(team) } }
  if (isText(chat)) return { path: '/chats/{chat}', values: { chat: chatIn(chat) }, what: 'chat', named: { chat: chatIn(chat) } }
  const found = channelIn(channel)
  return { path: CHANNEL, values: { ...found }, what: 'channel', named: { channel: numberOf(found) } }
}
const membersOf = async (parts: Asks, { path, values, what }: Room): Promise<Member[]> => (await listed<Member>(parts, `${path}/members`, Infinity, { values, ...(what === 'chat' ? { page: null } : { page: 999, isSome: true }) })).all
const roleOf = (room: Room, { roles = [] }: Member): string => (roles.includes('guest') ? 'guest' : room.what !== 'chat' && roles.includes('owner') ? 'owner' : 'member')
const listMembers: AppFunction = async (parts) => {
  const room = roomIn(parts.input)
  const words = wordsIn(parts.input)
  const all = (await membersOf(parts, room)).filter(({ displayName, email }) => hasAll(words, displayName, email))
  return { members: all.slice(0, parts.limit + 1).map((one) => ({ name: one.displayName ?? null, email: one.email ?? null, person: one.userId ?? null, role: roleOf(room, one) })) }
}

// ── What takes a while ──────────────────────────────────────────────────────────────────

/** So long a call waits for Teams. After that it says that it is still at it, and is asked again later. */
const WAITS = [500, 1_000, 2_000, 4_000, 6_000, 8_000]
interface Operation { status?: string; error?: { code?: string; message?: string } | null }
/** Teams has taken an order and done nothing of it yet. */
const ORDERED = { hasDone: () => false } as const
const NOT_SEEN = 'Teams is at it, and how far it is could not be seen.'
/** An order is on its way, so whatever goes wrong with a question about it, nobody knows how it ends. */
async function afterOrder<Of>(question: () => Promise<Of>): Promise<Of> {
  try {
    return await question()
  } catch {
    throw new NotYet(NOT_SEEN)
  }
}
/** Comes back when Teams has done what it was asked for. `location`: where Graph says how far it is. `forget`: writes down that this order has come to nothing, so that the next try gives a new one. */
async function finished(parts: FunctionParts, location: string, what: string, forget: JsonObject): Promise<void> {
  const [team, operation] = OPERATION.exec(location)!.slice(1).filter((one) => one !== undefined) as [string, string]
  for (const pause of [0, ...WAITS]) {
    if (pause > 0) await afterOrder(() => parts.wait(pause))
    // the team of an order can be unknown for some moments
    const { status, value } = await afterOrder(() => parts.ask({ method: 'GET', path: '/teams/{team}/operations/{operation}' }, { team, operation }, { takes: [404] }))
    const { status: state, error }: Operation = status !== 404 && isObject(value) ? value : {}
    if (status !== 404 && !isText(state)) throw new NotYet(NOT_SEEN)
    if (state === 'succeeded') return
    if (state === 'failed' || state === 'invalid') {
      await parts.writeDown(forget)
      throw new NotDone(`Teams could not ${what}${isText(error?.message) ? `: ${error.message}` : '.'}`)
    }
  }
  throw new NotYet(`Teams is still at it: it takes longer than usual to ${what}.`)
}
/** `/teams('…')/operations('…')` or the same with strokes. */
const OPERATION = /\/teams(?:\('([^']+)'\)|\/([^/]+))\/operations(?:\('([^']+)'\)|\/([^/]+))$/
const TEAM = /\/teams(?:\('([^']+)'\)|\/([^/]+))$/
/** Teams has taken the order, so an answer without its address says nothing about what comes of it. */
const headerIn = (answer: { headerOf(name: string): string | null }, name: string, form: RegExp): string => {
  const found = answer.headerOf(name)
  if (found === null || !form.test(found)) throw new NotYet('Teams has taken it, and did not say how far it is.')
  return found
}

// ── Teams ────────────────────────────────────────────────────────────────────────────

/** "Prebuilt templates available only with Microsoft Graph": https://learn.microsoft.com/en-us/microsoftteams/get-started-with-teams-templates */
const KINDS: Readonly<Record<string, string>> = {
  standard: 'standard', class: 'educationClass', staff: 'educationStaff', learning_community: 'educationProfessionalLearningCommunity', shop: 'retailStore', shop_managers: 'retailManagerCollaboration', ward: 'healthcareWard', hospital: 'healthcareHospital',
}
const nameOfTeam = (name: Json | undefined): string => {
  const text = String(name).trim()
  if (text === '') throw new BadInput('The team needs a name.')
  return text
}
const makeTeam: AppFunction = async (parts) => {
  const { input } = parts
  const name = nameOfTeam(input.name)
  const what = 'make this team'
  let known = parts.known as { others: string[]; begunAt: string; team?: string; location?: string; isOver?: true } | null
  if (known === null) {
    await parts.turn(`team ${name.toLowerCase()}`)
    const others = (await teamsOf(parts)).filter(({ displayName }) => same(displayName, name)).map(({ id }) => id)
    if (others.length > 0 && input.sameName !== 'keep_both') throw new BadInput(`The account is in a team with the name "${name}" already. Take another name, or say in "sameName" that both can be there.`)
    known = { others, begunAt: instant(parts.now().getTime()) }
  } else if (known.team === undefined && known.isOver !== true) {
    const { others, begunAt } = known
    const since = Date.parse(begunAt)
    // nobody has told its number: it is the one with this name that was not there before
    for (const { id } of (await teamsOf(parts)).filter((one) => same(one.displayName, name) && !others.includes(one.id))) {
      const { createdDateTime } = await teamAt(parts, id)
      if (Date.parse(createdDateTime ?? '') >= since - SKEW) known = { ...known, team: id }
    }
    const left = since + SETTLED - parts.now().getTime()
    if (known.team === undefined && left > 0) throw new NotYet('Nobody knows yet whether Teams has begun to make this team. It is looked for again later.', Math.min(left, 60_000))
  }
  if (known.team === undefined) {
    known = { others: known.others, begunAt: instant(parts.now().getTime()) }
    await parts.writeDown(known as unknown as JsonObject)
    const answer = await sent(parts, 'POST', '/teams', {
      how: ORDERED,
      body: {
        'template@odata.bind': `https://graph.microsoft.com/v1.0/teamsTemplates('${KINDS[String(input.kind ?? 'standard')]!}')`, displayName: name, description: isText(input.about) ? input.about : name,
        visibility: input.isPublic === true ? 'public' : 'private', ...(isText(input.firstChannel) && { firstChannelName: nameOfChannel(input.firstChannel) }),
      },
    })
    const [, quoted, plain] = TEAM.exec(headerIn(answer, 'content-location', TEAM))!
    known = { ...known, team: (quoted ?? plain)!, location: headerIn(answer, 'location', OPERATION) }
    await parts.writeDown(known as unknown as JsonObject)
  }
  const { others, begunAt, location, team: made } = known
  if (location !== undefined) await finished(parts, location, what, { others, begunAt, isOver: true })
  const team = await afterOrder(() => teamAt(parts, made!))
  return { team: team.id, name: team.displayName, isPublic: team.visibility?.toLowerCase() === 'public', link: team.webUrl || null }
}

/** What stands there of the fields that are to change. */
const factsOf = (team: Team, wanted: JsonObject): JsonObject => {
  const may = mayOf(team)
  return {
    ...(Object.hasOwn(wanted, 'name') && { name: team.displayName }), ...(Object.hasOwn(wanted, 'about') && { about: team.description ?? '' }), ...(Object.hasOwn(wanted, 'isPublic') && { isPublic: team.visibility?.toLowerCase() === 'public' }),
    ...(isObject(wanted.may) && { may: Object.fromEntries(Object.keys(wanted.may).map((word) => [word, may[word] ?? null])) }),
  }
}
const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
/** The fields of the input that say something. */
function wantedOf({ name, about, isPublic, may }: JsonObject): JsonObject {
  const flags = isObject(may) ? Object.fromEntries(Object.entries(may).filter(([, value]) => typeof value === 'boolean')) : {}
  const wanted: JsonObject = { ...(isText(name) && { name: nameOfTeam(name) }), ...(typeof about === 'string' && { about }), ...(typeof isPublic === 'boolean' && { isPublic }), ...(Object.keys(flags).length > 0 && { may: flags }) }
  if (Object.keys(wanted).length === 0) throw new BadInput('Say what to change.')
  return wanted
}
const isSame = (one: JsonObject, other: JsonObject): boolean => {
  const inOrder = (value: Json): Json => (isObject(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, inside]) => [name, inOrder(inside!)])) : value)
  return JSON.stringify(inOrder(one)) === JSON.stringify(inOrder(other))
}
/** `before`: what has to stand there now. Null: whatever does. */
async function changedTeam(parts: FunctionParts, wanted: JsonObject, before: JsonObject | null): Promise<JsonObject> {
  const team = teamIn(parts.input.team)
  const there = await teamAt(parts, team)
  const now = factsOf(there, wanted)
  if (there.isArchived === true) throw new BadInput('This team is archived, and nothing in it can be changed. "bring-team-back" opens it again.')
  const first = (parts.known?.before as JsonObject | undefined) ?? now
  if (!isSame(now, wanted)) {
    if (before !== null && !isSame(now, before)) throw new ChangedThere('Somebody has changed this team in the meantime, so nothing was changed.')
    if (parts.known === null) await parts.writeDown({ before: now }, 'before')
    const { name, about, isPublic, may } = wanted
    const settings: Record<string, JsonObject> = {}
    for (const [word, value] of Object.entries((may as JsonObject | undefined) ?? {})) (settings[MAY[word]![0]] ??= {})[MAY[word]![1]] = value
    const body = { ...(name !== undefined && { displayName: name }), ...(about !== undefined && { description: about }), ...(isPublic !== undefined && { visibility: isPublic === true ? 'public' : 'private' }), ...settings }
    await sent(parts, 'PATCH', '/teams/{team}', { values: { team }, body, how: { mayRepeat: true } })
  } else if (parts.known === null) parts.note('It is like this already, so nothing was changed.')
  return { team, before: first, now: wanted }
}
const changeTeam: AppFunction = (parts) => changedTeam(parts, wantedOf(parts.input), null)
const putTeamBack: AppFunction = async (parts) => ({ team: (await changedTeam(parts, parts.input.before as JsonObject, parts.input.now as JsonObject)).team! })

async function archived(parts: FunctionParts, isArchived: boolean): Promise<JsonObject> {
  const team = teamIn(parts.input.team)
  const there = await teamAt(parts, team)
  const facts = { team, name: there.displayName }
  if ((there.isArchived === true) === isArchived) {
    if (parts.known === null) parts.note(isArchived ? 'It was archived before, so nothing was changed.' : 'It is not archived, so nothing was changed.')
    return facts
  }
  const what = isArchived ? 'archive this team' : 'bring this team back'
  let location = parts.known?.location
  if (!isText(location)) {
    await parts.writeDown({ begun: true })
    const answer = isArchived ? await sent(parts, 'POST', '/teams/{team}/archive', { values: { team }, body: { shouldSetSpoSiteReadOnlyForMembers: parts.input.filesToo === true }, how: { ...ORDERED, mayRepeat: true } })
      : await parts.ask({ method: 'POST', path: '/teams/{team}/unarchive' }, { team }, { ...ORDERED, mayRepeat: true })
    location = headerIn(answer, 'location', OPERATION)
    await parts.writeDown({ location })
  }
  await finished(parts, location, what, { begun: true })
  return facts
}

// ── Channels ───────────────────────────────────────────────────────────────────────────

/** https://learn.microsoft.com/en-us/microsoftteams/limits-specifications-teams#channel-names */
const NOT_IN_NAMES = /[~#%&*{}+/\\:<>?|'"]|\.\./u
function nameOfChannel(value: Json | undefined): string {
  const name = String(value).trim()
  if (name === '') throw new BadInput('The channel needs a name.')
  if ([...name].length > 50) throw new BadInput('The name of a channel has at most 50 signs.')
  const sign = NOT_IN_NAMES.exec(name)?.[0]
  if (sign !== undefined) throw new BadInput(`The name of a channel cannot have ${sign} in it. "Sales - North" goes, for example.`)
  if (/^[_.]|\.$/.test(name)) throw new BadInput('The name of a channel cannot begin with _ or a point, nor end with a point.')
  return name
}
const CHANNEL_KINDS: Readonly<Record<string, string>> = { open: 'standard', private: 'private', shared: 'shared' }
const makeChannel: AppFunction = async (parts) => {
  const { input } = parts
  const [team, name, kind] = [teamIn(input.team), nameOfChannel(input.name), String(input.kind ?? 'open')]
  await parts.turn(`channels of ${team}`)
  const at = (one: ChannelThere | undefined): JsonObject | null => (one === undefined ? null : shownChannel(team, one))
  const there = async () => (await channelsOf(parts, team)).find((one) => same(one.displayName, name))
  const found = await there()
  if (found !== undefined) {
    if (parts.known !== null && Date.parse(found.createdDateTime ?? '') >= Date.parse(String(parts.known.begunAt)) - SKEW) return at(found)!
    throw new BadInput(`This team has a channel with the name "${name}" already.`)
  }
  const what = 'make this channel'
  const begunAt = parts.known?.begunAt ?? instant(parts.now().getTime())
  let location = parts.known?.location
  if (!isText(location)) {
    if (parts.known === null) await parts.writeDown({ begunAt })
    // whoever makes a private or a shared one owns it
    const owner: JsonObject = kind === 'open' ? {} : { members: [memberOf(await parts.me())] }
    const body = { displayName: name, membershipType: CHANNEL_KINDS[kind]!, ...(isText(input.about) && { description: input.about }), ...owner }
    const answer = await sent(parts, 'POST', '/teams/{team}/channels', { values: { team }, body, how: kind === 'shared' ? ORDERED : {} })
    if (answer.status !== 202) return at(answer.value as unknown as ChannelThere)!
    location = headerIn(answer, 'location', OPERATION)
    await parts.writeDown({ begunAt, location })
  }
  await finished(parts, location, what, { begunAt })
  const made = at(await afterOrder(there))
  if (made === null) throw new NotYet('Teams has made this channel, and does not show it yet.')
  return made
}
const channelAt = async (parts: Asks, channel: Channel): Promise<ChannelThere> => {
  const { value } = await parts.ask({ method: 'GET', path: CHANNEL }, { ...channel }, { spaced: oneASecond(CHANNEL, channel.channel) })
  if (!isText((value as unknown as ChannelThere | undefined)?.id)) throw new TypeError('This is no channel.')
  return value as unknown as ChannelThere
}
async function changedChannel(parts: FunctionParts, wanted: JsonObject, before: JsonObject | null): Promise<JsonObject> {
  const channel = channelIn(parts.input.channel)
  const there = await channelAt(parts, channel)
  const now: JsonObject = { ...(Object.hasOwn(wanted, 'name') && { name: there.displayName }), ...(Object.hasOwn(wanted, 'about') && { about: there.description ?? '' }) }
  const first = (parts.known?.before as JsonObject | undefined) ?? now
  if (!isSame(now, wanted)) {
    if (before !== null && !isSame(now, before)) throw new ChangedThere('Somebody has changed this channel in the meantime, so nothing was changed.')
    if (parts.known === null) await parts.writeDown({ before: now }, 'before')
    await sent(parts, 'PATCH', CHANNEL, { values: { ...channel }, body: { ...(wanted.name !== undefined && { displayName: wanted.name }), ...(wanted.about !== undefined && { description: wanted.about }) }, how: { mayRepeat: true } })
  } else if (parts.known === null) parts.note('It is like this already, so nothing was changed.')
  return { channel: numberOf(channel), before: first, now: wanted }
}
const changeChannel: AppFunction = (parts) => {
  const { name, about } = parts.input
  if (!isText(name) && typeof about !== 'string') throw new BadInput('Say what to change.')
  return changedChannel(parts, { ...(isText(name) && { name: nameOfChannel(name) }), ...(typeof about === 'string' && { about }) }, null)
}
const putChannelBack: AppFunction = async (parts) => ({ channel: (await changedChannel(parts, parts.input.before as JsonObject, parts.input.now as JsonObject)).channel! })

const deleteChannel: AppFunction = async (parts) => {
  const channel = channelIn(parts.input.channel)
  const { status, value } = await parts.ask({ method: 'GET', path: CHANNEL }, { ...channel }, { spaced: oneASecond(CHANNEL, channel.channel), takes: parts.known === null ? [] : [404] })
  if (status === 404) return { channel: numberOf(channel), name: String(parts.known!.name) }
  const { displayName: name } = value as unknown as ChannelThere
  if (parts.known === null) await parts.writeDown({ name })
  await parts.ask({ method: 'DELETE', path: CHANNEL }, { ...channel }, { mayRepeat: true, takes: [404] })
  return { channel: numberOf(channel), name }
}
const showChannel: Show = async (parts: ShowParts): Promise<ShownBefore> => {
  if (parts.known !== null) return { parts: [] }
  const channel = channelIn(parts.input.channel)
  const [team, there] = [await teamAt(parts, channel.team), await channelAt(parts, channel)]
  return { parts: [{ title: there.displayName, ...(isText(there.description) && { text: there.description }), raw: { channel: numberOf(channel) } }], records: 1, facts: [{ kind: 'stands_in', value: team.displayName }] }
}

// ── Chats and people ──────────────────────────────────────────────────────────────────────

/** Whoever comes from another company is a guest: https://learn.microsoft.com/en-us/entra/external-id/user-properties */
const isGuest = ({ userPrincipalName }: User): boolean => /#EXT#/i.test(userPrincipalName ?? '')
interface ChatThere { id: string; topic?: string | null; chatType: string; createdDateTime?: string | null; webUrl?: string | null; members?: Member[] }
const makeChat: AppFunction = async (parts) => {
  const { input } = parts
  const mails = addressesIn(input.people)
  if (mails.length === 0) throw new BadInput('"people" is needed: whom to talk with.')
  const name = isText(input.name) ? input.name.trim() : null
  if (mails.length === 1) {
    if (name !== null) throw new BadInput('A chat with one person has no name. Leave "name" out, or name more people.')
    return { chat: await chatWith(parts, mails[0]!), name, people: mails }
  }
  const [people, me] = [await peopleWith(parts, mails), await parts.me()]
  const all = new Set([me, ...people.map(({ id }) => id)])
  if (parts.known !== null) {
    const begun = Date.parse(String(parts.known.begunAt))
    const { all: found } = await listed<ChatThere>(parts, '/me/chats', 1, { query: { $expand: 'members' }, page: 50, isSome: true, spaced: oneASecond('/me/chats', 'me'), stop: (pages) => pages >= 4 }, (page) => page.filter((one) =>
      one.chatType === 'group' && (one.topic || null) === name && Date.parse(one.createdDateTime ?? '') >= begun - SKEW && one.members?.length === all.size && one.members.every(({ userId }) => isText(userId) && all.has(userId))))
    if (found.length > 0) return { chat: found[0]!.id, name, people: mails }
  } else await parts.writeDown({ begunAt: instant(parts.now().getTime()) })
  const members = [memberOf(me), ...people.filter(({ id }) => id !== me).map((one) => memberOf(one.id, [isGuest(one) ? 'guest' : 'owner']))]
  const { value } = await sent(parts, 'POST', '/chats', { body: { chatType: 'group', ...(name !== null && { topic: name }), members } })
  const chat = String((value as { id?: string } | undefined)?.id ?? '')
  if (!isChat(chat)) throw new TypeError('Teams did not say which chat this is.')
  return { chat, name, people: mails }
}

async function personIn(parts: Asks, input: JsonObject): Promise<User> {
  const mail = String(input.person).trim()
  if (!isAddress(mail)) throw new BadInput(`"${mail.slice(0, 100)}" is no mail address.`)
  return (await peopleWith(parts, [mail]))[0]!
}
const addMember: AppFunction = async (parts) => {
  const { input } = parts
  const [room, person] = [roomIn(input), await personIn(parts, input)]
  if (room.what === 'chat' && input.isOwner === true) throw new BadInput('Nobody owns a chat. Leave "isOwner" out.')
  if (room.what !== 'chat' && input.seesBefore !== undefined && input.seesBefore !== null) throw new BadInput('"seesBefore" is for a chat. In a team everybody sees what was written before.')
  const isThere = (await membersOf(parts, room)).find(({ userId }) => userId === person.id)
  const facts = { ...room.named, person: calledAs(person), name: person.displayName ?? null, isOwner: input.isOwner === true }
  if (isThere !== undefined) {
    if (parts.known !== null) return facts
    if (input.isOwner === true && roleOf(room, isThere) !== 'owner') throw new BadInput('This person is in it already, and owns it not. An owner changes that in Teams.')
    throw new BadInput('This person is in it already.')
  }
  if (parts.known === null) await parts.writeDown({ begun: true })
  const roles = room.what === 'chat' ? [isGuest(person) ? 'guest' : 'owner'] : input.isOwner === true ? ['owner'] : isGuest(person) ? ['guest'] : []
  // without a time, nobody who comes later sees what was written before
  const sees: JsonObject = room.what === 'chat' && input.seesBefore === true ? { visibleHistoryStartDateTime: '0001-01-01T00:00:00Z' } : {}
  await sent(parts, 'POST', `${room.path}/members`, { values: room.values, body: { ...memberOf(person.id, roles), ...sees } })
  return facts
}
const removeMember: AppFunction = async (parts) => {
  const { input } = parts
  const [room, person] = [roomIn(input), await personIn(parts, input)]
  if (person.id === (await parts.me())) throw new BadInput('This is the account itself. Without it, nobody could bring it back from here.')
  const isThere = (await membersOf(parts, room)).find(({ userId }) => userId === person.id)
  const facts = (isOwner: boolean) => ({ ...room.named, person: calledAs(person), name: person.displayName ?? null, isOwner })
  if (isThere === undefined) {
    if (parts.known === null) throw new BadInput('This person is not in it.')
    return facts(parts.known.isOwner === true)
  }
  const isOwner = roleOf(room, isThere) === 'owner'
  if (parts.known === null) await parts.writeDown({ isOwner })
  await parts.ask({ method: 'DELETE', path: `${room.path}/members/{member}` }, { ...room.values, member: isThere.id }, { mayRepeat: true, takes: [404] })
  return facts(isOwner)
}
/** Whom it is about, and where. */
const showMember: Show = async (parts: ShowParts): Promise<ShownBefore> => {
  if (parts.known !== null) return { parts: [] }
  const room = roomIn(parts.input)
  const person = await personIn(parts, parts.input)
  const { value } = await parts.ask({ method: 'GET', path: room.path }, room.values)
  const { displayName, topic } = value as { displayName?: string; topic?: string | null }
  const where = displayName ?? topic ?? ''
  return { parts: [{ to: `${person.displayName ?? ''}${person.displayName ? ', ' : ''}${calledAs(person)}`, raw: { person: person.id } }], people: 1, ...(where !== '' && { facts: [{ kind: 'stands_in' as const, value: where }] }) }
}
const showTeam: Show = async (parts: ShowParts): Promise<ShownBefore> => {
  if (parts.known !== null) return { parts: [] }
  const team = await teamAt(parts, teamIn(parts.input.team))
  return { parts: [{ title: team.displayName, ...(isText(team.description) && { text: team.description }), raw: { team: team.id } }], records: 1 }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'list-teams': listTeams, 'read-team': readTeam, 'list-members': listMembers, 'make-team': makeTeam, 'change-team': changeTeam, 'put-team-back': putTeamBack,
  'archive-team': (parts) => archived(parts, true), 'bring-team-back': (parts) => archived(parts, false), 'make-channel': makeChannel, 'change-channel': changeChannel, 'put-channel-back': putChannelBack, 'delete-channel': deleteChannel,
  'make-chat': makeChat, 'add-member': addMember, 'remove-member': removeMember,
}
export const SHOWS: Readonly<Record<string, Show>> = { 'going-channel': showChannel, 'member-there': showMember, 'team-there': showTeam }
