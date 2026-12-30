/**
 * The teams and channels of the made-up Teams over Microsoft Graph (ACT-2, #2136): who is in them, how they are made, changed, archived and
 * brought back. What people write into them is in `talk.ts`.
 *
 * - https://learn.microsoft.com/en-us/graph/api/user-list-joinedteams, team-get, team-post, team-update, team-archive, team-unarchive
 * - https://learn.microsoft.com/en-us/graph/api/channel-list, channel-get, channel-post, channel-patch, team-list-incomingchannels, channel-get-filesfolder
 * - https://learn.microsoft.com/en-us/graph/api/team-list-members, team-post-members, team-delete-members, and the same for channel and chat
 * - https://learn.microsoft.com/en-us/graph/api/teamsasyncoperation-get
 */
import { randomUUID } from 'node:crypto'
import { BadCommand, isRecord, onlyFields, textIn, uuidOf, type Answer, type Input, type Person, type Refusal } from '../core.ts'
import type { Member, Place, Team } from '../teams.ts'
import { DEV_ENTRA, entraId, GRAPH } from './entra.ts'
import type { FilesArea } from './files.ts'
import { DOCS, ownerOf, type Area, type GraphBase, type GraphCall } from './graph.ts'
import { createPlaces, failure, FIRST_DAY, timeText as time } from './places.ts'

/** "Prebuilt templates available only with Microsoft Graph": https://learn.microsoft.com/en-us/microsoftteams/get-started-with-teams-templates */
const KINDS = ['standard', 'educationClass', 'educationStaff', 'educationProfessionalLearningCommunity', 'retailStore', 'retailManagerCollaboration', 'healthcareWard', 'healthcareHospital']
/** What a name of a channel cannot hold: https://learn.microsoft.com/en-us/microsoftteams/limits-specifications-teams#channel-names */
const NOT_IN_NAMES = /[~#%&*{}+/\\:<>?|'"]|\.\.|^[_.]|\.$/u
const SETTINGS: Readonly<Record<string, readonly string[]>> = {
  memberSettings: ['allowCreateUpdateChannels', 'allowCreatePrivateChannels', 'allowDeleteChannels', 'allowAddRemoveApps', 'allowCreateUpdateRemoveTabs', 'allowCreateUpdateRemoveConnectors'],
  guestSettings: ['allowCreateUpdateChannels', 'allowDeleteChannels'],
  messagingSettings: ['allowUserEditMessages', 'allowUserDeleteMessages', 'allowOwnerDeleteMessages', 'allowTeamMentions', 'allowChannelMentions'],
  funSettings: ['allowGiphy', 'giphyContentRating', 'allowStickersAndMemes', 'allowCustomMemes'],
}
interface Operation { id: string; kind: string; team: Team; target: string; at: number; looks: number; ends(): void; error: string | null }
/** A channel of another company that a team of this one is in too. */
interface Foreign { with: string; name: string; company: string }

export function createTeamsArea(base: GraphBase, files: () => FilesArea): Area {
  const places = createPlaces(base)
  const { rooms, isIn, everybody, seenBy, teamOf, channelOf, chatOf, open, ownerOnly, slow, onceASecond } = places
  const now = () => base.around.now().getTime()
  let operations = new Map<string, Operation>()
  /** How often somebody has to look before a team is there. */
  let looks = 1
  /** Whether the program breaks a team that is being made. */
  let breaks: string | null = null
  let foreign: Foreign[] = []
  const foreignShown = (one: Foreign) => {
    const [tenant, team, id] = [uuidOf(`tenant/${one.company}`), uuidOf(`team/${one.company}`), `19:${uuidOf(`channel/${one.company}/${one.name}`).replaceAll('-', '')}@thread.tacv2`]
    return { '@odata.id': `${GRAPH}/v1.0/tenants/${tenant}/teams/${team}/channels/${id}`, id, createdDateTime: time(FIRST_DAY), displayName: one.name, description: null, email: '', membershipType: 'shared', isArchived: false, tenantId: tenant, webUrl: `https://teams.microsoft.com/l/channel/${encodeURIComponent(id)}/${encodeURIComponent(one.name)}?groupId=${team}&tenantId=${tenant}` }
  }
  /** Teams that are not there yet for anybody. */
  const waiting = new Set<Team>()

  const wrong = (message: string) => failure(400, 'BadRequest', message)
  const webUrl = (p: Place) => `https://teams.microsoft.com/l/channel/${encodeURIComponent(p.id)}/${encodeURIComponent(p.name)}?groupId=${p.team!.groupId}&tenantId=${DEV_ENTRA.tenantId}`
  const teamShown = (t: Team, isShort: boolean) => ({
    id: t.groupId, createdDateTime: isShort ? null : time(t.madeAt ?? FIRST_DAY), displayName: t.name, description: t.about ?? t.name, internalId: isShort ? null : t.id, classification: null, specialization: isShort ? null : 'none', visibility: isShort ? null : t.isPublic ? 'public' : 'private',
    webUrl: isShort ? null : `https://teams.microsoft.com/l/team/${encodeURIComponent(t.id)}/conversations?groupId=${t.groupId}&tenantId=${DEV_ENTRA.tenantId}`, isArchived: t.isArchived ?? false, isMembershipLimitedToOwners: null, tenantId: DEV_ENTRA.tenantId,
    ...(isShort ? {} : { ...Object.fromEntries(Object.entries(SETTINGS).map(([group, names]) => [group, { ...Object.fromEntries(names.map(name => [name, name === 'giphyContentRating' ? 'moderate' : !(group === 'guestSettings')])), ...t.settings?.[group] }])), summary: { ownersCount: everybody(t).members.filter(m => m.owner).length, membersCount: everybody(t).members.filter(m => !m.owner && !m.guest).length, guestsCount: everybody(t).members.filter(m => m.guest).length } }),
  })
  const channelShown = (p: Place) => ({
    id: p.id, createdDateTime: time(p.madeAt ?? FIRST_DAY), displayName: p.name, description: p.about ?? null, isFavoriteByDefault: null, email: '', membershipType: p.kind ?? 'standard', isArchived: p.team!.isArchived ?? false, tenantId: DEV_ENTRA.tenantId, webUrl: webUrl(p), layoutType: 'post',
  })
  const memberShown = (place: Place, m: Member) => ({
    '@odata.type': '#microsoft.graph.aadUserConversationMember', id: Buffer.from(`${place.team ? place.team.groupId : place.id}##${m.oid}`).toString('base64'), roles: m.owner || (!place.team && !m.guest) ? ['owner'] : m.guest ? ['guest'] : [], displayName: m.name, userId: m.oid, email: m.email, tenantId: DEV_ENTRA.tenantId, visibleHistoryStartDateTime: '0001-01-01T00:00:00Z',
  })

  function begin(kind: string, team: Team, target: string, ends: () => void): Answer {
    const operation: Operation = { id: randomUUID(), kind, team, target, at: now(), looks, ends, error: breaks }
    operations.set(operation.id, operation)
    if (looks === 0) finish(operation)
    return { status: 202, headers: { location: `/teams('${team.groupId}')/operations('${operation.id}')`, 'content-location': `/teams('${team.groupId}')` }, body: '' }
  }
  function finish(operation: Operation): void {
    operation.looks = 0
    if (operation.error === null) operation.ends()
    operation.ends = () => {}
  }

  /** A person whom `user@odata.bind` names, by the number or by the name of the account. */
  function boundIn(value: unknown): Person {
    const bind = isRecord(value) ? /\/users(?:\('([^']+)'\)|\/([^/]+))$/.exec(String(value['user@odata.bind'])) : null
    if (!isRecord(value) || value['@odata.type'] !== '#microsoft.graph.aadUserConversationMember' || !bind) throw wrong('A member has "@odata.type": "#microsoft.graph.aadUserConversationMember" and "user@odata.bind" with the address of a user.')
    const found = ownerOf(bind[1] ?? bind[2])?.person
    if (!found) throw failure(404, 'NotFound', 'No user found with the given id.')
    return found
  }
  const rolesIn = (value: unknown, allowed: readonly string[]): string[] => {
    const roles = isRecord(value) ? (value.roles ?? []) : []
    if (!Array.isArray(roles) || roles.some(role => !allowed.includes(role))) throw wrong(`Invalid role specified for member: ${allowed.length > 0 ? allowed.join(' or ') : 'none is allowed'}.`)
    return roles as string[]
  }
  function memberIn(value: unknown): Member {
    const person = boundIn(value)
    const roles = rolesIn(value, ['owner', 'guest'])
    return { ...rooms().memberOf(person), ...(roles.includes('owner') && { owner: true }) }
  }

  function named(value: unknown, what: 'team' | 'channel'): string {
    if (typeof value !== 'string' || value.trim() === '') throw wrong(`displayName of the ${what} is missing.`)
    if (value.length > (what === 'team' ? 256 : 50)) throw wrong(`${what === 'team' ? 'Team' : 'Channel'} name exceeds the limit.`)
    if (what === 'channel' && NOT_IN_NAMES.test(value)) throw wrong(`Channel name '${value.slice(0, 50)}' is not valid: it holds a sign that is not allowed.`)
    return value
  }
  function aboutIn(value: unknown): string | null {
    if (value === undefined || value === null) return null
    if (typeof value !== 'string' || value.length > 1024) throw wrong('description is a text of at most 1024 characters.')
    return value
  }
  const isTaken = (team: Team, name: string, but: Place | null = null) => team.channels.some(p => p !== but && p.name.toLowerCase() === name.toLowerCase())

  function makeTeam(c: GraphCall): Answer {
    slow(c, 'teams', 10, 10)
    const extra = Object.keys(c.body).filter(name => !['template@odata.bind', 'displayName', 'description', 'firstChannelName', 'visibility', 'members', 'channels', ...Object.keys(SETTINGS)].includes(name))
    if (extra.length > 0) throw wrong(`The property '${extra[0]!.slice(0, 40)}' does not exist on type 'microsoft.graph.team'.`)
    const kind = /\/teamsTemplates(?:\('([\w.]+)'\)|\/([\w.]+))$/.exec(String(c.body['template@odata.bind']))
    if (!kind) throw wrong("template@odata.bind is missing, such as https://graph.microsoft.com/v1.0/teamsTemplates('standard').")
    if (!KINDS.includes(kind[1] ?? kind[2]!)) throw failure(404, 'NotFound', `Template '${(kind[1] ?? kind[2]!).slice(0, 80)}' was not found.`)
    const name = named(c.body.displayName, 'team')
    const first = c.body.firstChannelName === undefined || c.body.firstChannelName === null ? 'General' : named(c.body.firstChannelName, 'channel')
    const { visibility = 'public', members = [], channels = [] } = c.body
    if (visibility !== 'private' && visibility !== 'public' && visibility !== 'Private' && visibility !== 'Public') throw wrong('visibility is private or public.')
    if (!Array.isArray(members) || !Array.isArray(channels)) throw wrong('members and channels are lists.')
    if (members.length > 1 || (!c.person && members.length !== 1)) throw wrong('members holds one owner: whoever makes it in the own name of an app names one, and others come later.')
    const about = aboutIn(c.body.description)
    const owner = members.length === 1 ? boundIn(members[0]) : c.person!
    const more = (channels as unknown[]).map(one => ({ name: named(isRecord(one) ? one.displayName : undefined, 'channel'), about: aboutIn(isRecord(one) ? one.description : null) }))
    if (new Set([first, ...more.map(one => one.name)].map(one => one.toLowerCase())).size !== more.length + 1) throw wrong('Two channels have the same name.')
    const made = rooms().team(name, first, owner)
    Object.assign(made, { about, isPublic: String(visibility).toLowerCase() === 'public' })
    for (const one of more) rooms().channel(made, one.name, null, null).about = one.about
    waiting.add(made)
    return begin('createTeam', made, `/teams('${made.groupId}')`, () => waiting.delete(made))
  }
  function makeChannel(c: GraphCall): Answer {
    const team = teamOf(c)
    open(team)
    slow(c, `${team.groupId}/change`, 4, 4)
    const { membershipType = 'standard', members } = c.body
    if (membershipType !== 'standard' && membershipType !== 'private' && membershipType !== 'shared') throw wrong('membershipType is standard, private or shared.')
    const name = named(c.body.displayName, 'channel')
    const about = aboutIn(c.body.description)
    if (isTaken(team, name)) throw wrong('Channel name already existed, please use other name.')
    if (membershipType === 'standard') {
      if (members !== undefined) throw wrong('members is for private and shared channels.')
      const allowed = team.settings?.memberSettings?.allowCreateUpdateChannels !== false
      if (!allowed) ownerOnly(everybody(team), c.person)
      const made = rooms().channel(team, name, null, null)
      made.about = about
      return { status: 201, body: { '@odata.context': `${GRAPH}/v1.0/$metadata#teams('${team.groupId}')/channels/$entity`, ...channelShown(made) } }
    }
    const list = members === undefined && c.person ? [{ ...rooms().memberOf(c.person), owner: true }] : Array.isArray(members) ? (members as unknown[]).map(memberIn) : []
    if (!list.some(m => m.owner)) throw wrong('A private or shared channel needs an owner in members.')
    if (membershipType === 'shared' && list.length !== 1) throw wrong('For shared channels, only one owner can be named in members when it is made.')
    for (const m of list) if (membershipType === 'private' && !everybody(team).members.some(one => one.oid === m.oid)) throw wrong('A member of a private channel has to be in the team.')
    const made = rooms().channel(team, name, membershipType, list)
    made.about = about
    if (membershipType === 'private') return { status: 201, body: { '@odata.context': `${GRAPH}/v1.0/$metadata#teams('${team.groupId}')/channels/$entity`, ...channelShown(made) } }
    const answer = begin('createChannel', team, `/teams('${team.groupId}')/channels('${made.id}')`, () => {})
    // "a 202 Accepted response code and a link to the teamsAsyncOperation"
    return { ...answer, headers: { location: answer.headers!.location! } }
  }

  function join(c: GraphCall, place: Place, everywhere: () => Place[]): Answer {
    open(place.team)
    slow(c, `${place.team && !place.kind ? place.team.groupId : place.id}/members`, 4, 4 / 60)
    if (place.team) ownerOnly(place, c.person)
    const person = boundIn(c.body)
    const roles = rolesIn(c.body, place.team ? ['owner', 'guest'] : ['owner', 'guest'])
    if (!place.team && !roles.length) throw wrong('Each member must be assigned a role of owner or guest.')
    if (place.kind === 'private' && !everybody(place.team!).members.some(m => m.person?.key === person.key)) throw wrong('A member of a private channel has to be in the team.')
    const member: Member = { ...rooms().memberOf(person), ...(roles.includes('owner') && place.team && { owner: true }) }
    if (!place.team && place.members.some(m => m.oid === member.oid)) throw wrong('The user is already a member of the chat.')
    for (const one of everywhere()) one.members = [...one.members.filter(m => m.oid !== member.oid), member]
    return { status: 201, headers: place.team ? {} : { location: `/chats/${place.id}/members/${memberShown(place, member).id}` }, body: { '@odata.context': `${GRAPH}/v1.0/$metadata#members/$entity`, ...memberShown(place, member) } }
  }
  function leave(c: GraphCall, place: Place, everywhere: () => Place[]): Answer {
    open(place.team)
    slow(c, `${place.team && !place.kind ? place.team.groupId : place.id}/members`, 4, 4 / 60)
    const member = place.members.find(m => memberShown(place, m).id === c.at.member)
    if (!member) throw failure(404, 'NotFound', 'The member is not there.')
    if (place.team && member.person?.key !== c.person?.key) ownerOnly(place, c.person)
    if (place.team && member.owner && place.members.filter(m => m.owner).length === 1) throw wrong('The last owner cannot be taken out: name another one first.')
    for (const one of everywhere()) one.members = one.members.filter(m => m.oid !== member.oid)
    return { status: 204 }
  }
  /** Whoever leaves a team leaves its private channels too. */
  const ofTeam = (team: Team, isLeaving: boolean) => () => team.channels.filter(p => !p.kind || (isLeaving && p.kind === 'private'))

  const GROUP = ['Group.Read.All', 'Group.ReadWrite.All']
  const TEAM = ['Team.ReadBasic.All', 'TeamSettings.Read.All', 'TeamSettings.ReadWrite.All']
  const CHANNEL = ['Channel.ReadBasic.All', 'ChannelSettings.Read.All', 'ChannelSettings.ReadWrite.All', ...GROUP]
  const SET = ['TeamSettings.ReadWrite.All', 'Group.ReadWrite.All']
  const members = (at: string, read: readonly string[], write: readonly string[], place: (c: GraphCall) => Place, app: { read: readonly string[]; write: readonly string[] }, everywhere: (place: Place, isLeaving: boolean) => () => Place[]) => [
    { on: `GET ${at}/members`, person: read, app: app.read, run(c: GraphCall) {
      const found = place(c)
      if (found.team && !found.kind) slow(c, `${found.team.groupId}/members/read`, 4, 4)
      else slow(c, found.id, 1, 1)
      return base.list(c, found.members.map(m => memberShown(found, m)), { usual: 100, most: 999, context: 'members' })
    } },
    { on: `POST ${at}/members`, person: write, app: app.write, run: (c: GraphCall) => join(c, place(c), everywhere(place(c), false)) },
    { on: `DELETE ${at}/members/{member}`, person: write, app: app.write, run: (c: GraphCall) => leave(c, place(c), everywhere(place(c), true)) },
  ]
  const team = (c: GraphCall): Team => {
    const found = teamOf(c)
    if (waiting.has(found)) throw failure(404, 'NotFound', `No team found with Group Id ${found.groupId}`)
    return found
  }

  return {
    speaks: 'teams',
    routes: [
      { on: 'GET ~/joinedTeams', person: TEAM, app: TEAM, run(c) {
        // a team gets ready also when nobody asks how far it is
        for (const one of operations.values()) if (waiting.has(one.team) && one.looks > 0 && --one.looks === 0) finish(one)
        return base.list(c, rooms().teams().filter(t => !waiting.has(t) && isIn(everybody(t), c.owner.person)).map(t => teamShown(t, true)), { context: 'teams' })
      } },
      { on: 'POST /teams', person: ['Team.Create', 'Group.ReadWrite.All'], app: ['Team.Create', 'Group.ReadWrite.All'], run: makeTeam },
      { on: 'GET /teams/{team}', person: TEAM, app: TEAM, run(c) {
        const found = team(c)
        slow(c, `${found.groupId}/read`, 4, 4)
        return base.one(c, { '@odata.context': `${GRAPH}/v1.0/$metadata#teams/$entity`, ...teamShown(found, false) })
      } },
      { on: 'PATCH /teams/{team}', person: SET, app: SET, run(c) {
        const found = team(c)
        open(found)
        slow(c, `${found.groupId}/change`, 4, 4)
        ownerOnly(everybody(found), c.person)
        const next: Record<string, Record<string, unknown>> = { ...found.settings }
        const change: Partial<Team> = {}
        for (const [name, value] of Object.entries(c.body)) {
          if (name === 'displayName') change.name = named(value, 'team')
          else if (name === 'description') change.about = aboutIn(value)
          else if (name === 'visibility') {
            if (value !== 'private' && value !== 'public') throw wrong('visibility is private or public.')
            change.isPublic = value === 'public'
          } else if (SETTINGS[name] && isRecord(value) && Object.entries(value).every(([key, one]) => SETTINGS[name]!.includes(key) && (key === 'giphyContentRating' ? one === 'strict' || one === 'moderate' : typeof one === 'boolean'))) next[name] = { ...next[name], ...value }
          else throw wrong(`Invalid property '${name.slice(0, 40)}' for a team.`)
        }
        Object.assign(found, change, { settings: next })
        return { status: 204 }
      } },
      ...(['archive', 'unarchive'] as const).map(what => ({ on: `POST /teams/{team}/${what}`, person: SET, app: SET, run(c: GraphCall): Answer {
        const found = team(c)
        ownerOnly(everybody(found), c.person)
        slow(c, `${found.groupId}/change`, 4, 4)
        if ((found.isArchived ?? false) === (what === 'archive')) throw wrong(what === 'archive' ? 'Team is already archived.' : 'Team is not archived.')
        return begin(`${what}Team`, found, `/teams('${found.groupId}')`, () => (found.isArchived = what === 'archive'))
      } })),
      { on: 'GET /teams/{team}/operations/{operation}', person: ['Team.Create', ...SET, 'Channel.Create', 'TeamSettings.Read.All', 'Team.ReadBasic.All'], app: ['Team.Create', ...SET, 'Channel.Create'], run(c) {
        const found = operations.get(c.at.operation!)
        if (!found || found.team.groupId !== c.at.team) throw failure(404, 'NotFound', 'The operation is not there.')
        const status = found.looks > 0 ? 'inProgress' : found.error === null ? 'succeeded' : 'failed'
        const body = { id: found.id, operationType: found.kind, createdDateTime: time(found.at), status, lastActionDateTime: time(now()), attemptsCount: 1, targetResourceId: found.team.groupId, targetResourceLocation: found.target, Value: '{"apps":[],"channels":[],"WorkflowId":"made-up"}', error: status === 'failed' ? { code: 'InternalServerError', message: found.error } : null }
        if (found.looks > 0 && --found.looks === 0) finish(found)
        return { status: 200, body: { '@odata.context': `${GRAPH}/v1.0/$metadata#teams('${found.team.groupId}')/operations/$entity`, ...body } }
      } },
      { on: 'GET /teams/{team}/channels', person: CHANNEL, app: CHANNEL, run(c) {
        const found = team(c)
        slow(c, `${found.groupId}/channels`, 4, 4)
        return base.list(c, seenBy(found, c.person).map(channelShown), { context: 'channels' })
      } },
      { on: 'POST /teams/{team}/channels', person: ['Channel.Create', 'Group.ReadWrite.All'], app: ['Channel.Create', 'Group.ReadWrite.All'], run: makeChannel },
      // Channels of other teams, also of another company, that were shared with this one
      { on: 'GET /teams/{team}/incomingChannels', person: CHANNEL, app: CHANNEL, run(c) {
        const found = team(c)
        const own = everybody(found).members.map(m => m.oid)
        const shared = rooms().teams().filter(t => t !== found).flatMap(t => t.channels.filter(p => p.kind === 'shared' && p.members.some(m => own.includes(m.oid))))
        return base.list(c, [...shared.map(p => ({ '@odata.id': `${GRAPH}/v1.0/tenants/${DEV_ENTRA.tenantId}/teams/${p.team!.groupId}/channels/${p.id}`, ...channelShown(p) })), ...foreign.filter(one => one.with === found.name).map(foreignShown)], { context: 'channels' })
      } },
      { on: 'GET /teams/{team}/channels/{channel}', person: CHANNEL, app: CHANNEL, run(c) {
        const place = channelOf(c)
        slow(c, place.id, 1, 1)
        return base.one(c, { '@odata.context': `${GRAPH}/v1.0/$metadata#teams('${place.team!.groupId}')/channels/$entity`, ...channelShown(place) })
      } },
      { on: 'PATCH /teams/{team}/channels/{channel}', person: ['ChannelSettings.ReadWrite.All', 'Group.ReadWrite.All'], app: ['ChannelSettings.ReadWrite.All', 'Group.ReadWrite.All'], run(c) {
        const place = channelOf(c)
        open(place.team)
        slow(c, place.id, 1, 1)
        const extra = Object.keys(c.body).find(name => !['displayName', 'description'].includes(name))
        if (extra !== undefined) throw wrong(extra === 'membershipType' ? 'You cannot update the membershipType value for an existing channel.' : `Invalid property '${extra.slice(0, 40)}' for a channel.`)
        if (place.kind) ownerOnly(place, c.person)
        if (c.body.displayName !== undefined) {
          const name = named(c.body.displayName, 'channel')
          if (place === everybody(place.team!)) throw wrong('The General channel cannot be renamed here.')
          if (isTaken(place.team!, name, place)) throw wrong('Channel name already existed, please use other name.')
          place.name = name
        }
        if (c.body.description !== undefined) place.about = aboutIn(c.body.description)
        return { status: 204 }
      } },
      { on: 'DELETE /teams/{team}/channels/{channel}', person: ['Channel.Delete.All', 'Group.ReadWrite.All'], app: ['Channel.Delete.All', 'Group.ReadWrite.All'], run(c) {
        const place = channelOf(c)
        open(place.team)
        slow(c, place.id, 1, 1)
        if (place === everybody(place.team!)) throw wrong('The General channel cannot be deleted.')
        if (place.kind || place.team!.settings?.memberSettings?.allowDeleteChannels === false) ownerOnly(place.kind ? place : everybody(place.team!), c.person)
        place.team!.channels = place.team!.channels.filter(p => p !== place)
        return { status: 204 }
      } },
      { on: 'GET /teams/{team}/channels/{channel}/filesFolder', person: ['Files.Read.All', 'Files.ReadWrite.All', 'Sites.Read.All', 'Sites.ReadWrite.All', ...GROUP], app: ['Files.Read.All', 'Files.ReadWrite.All', 'Sites.Read.All', 'Sites.ReadWrite.All', ...GROUP], run(c) {
        const place = channelOf(c)
        return base.one(c, { '@odata.context': `${GRAPH}/v1.0/$metadata#driveItem`, ...files().folderFor(place.team!, place.name, place.members.flatMap(m => (m.person ? [m.person.key] : []))) })
      } },
      ...members('/teams/{team}', ['TeamMember.Read.All', 'TeamMember.ReadWrite.All', ...GROUP], ['TeamMember.ReadWrite.All', 'Group.ReadWrite.All'], c => everybody(team(c)), { read: ['TeamMember.Read.All', 'TeamMember.ReadWrite.All', ...GROUP], write: ['TeamMember.ReadWrite.All', 'Group.ReadWrite.All'] }, (place, isLeaving) => ofTeam(place.team!, isLeaving)),
      ...members('/teams/{team}/channels/{channel}', ['ChannelMember.Read.All', 'ChannelMember.ReadWrite.All'], ['ChannelMember.ReadWrite.All'], (c) => {
        const place = channelOf(c)
        if (c.call.method !== 'GET' && !place.kind) throw wrong('Members can be added to and removed from private and shared channels only.')
        return place
      }, { read: ['ChannelMember.Read.All', 'ChannelMember.ReadWrite.All'], write: ['ChannelMember.ReadWrite.All'] }, place => () => [place]),
      ...members('/chats/{chat}', ['ChatMember.Read', 'ChatMember.ReadWrite', 'Chat.ReadBasic', 'Chat.Read', 'Chat.ReadWrite'], ['ChatMember.ReadWrite', 'Chat.ReadWrite'], (c) => {
        const place = chatOf(c)
        if (c.call.method !== 'GET' && place.oneOnOne) throw wrong('The members of a chat of two cannot be changed.')
        return place
      }, { read: ['ChatMember.Read.All', 'ChatMember.ReadWrite.All', 'Chat.Read.All', 'Chat.ReadWrite.All'], write: ['ChatMember.ReadWrite.All', 'Chat.ReadWrite.All'] }, place => () => [place]),
    ],
    commands: {
      'teams-take': {
        takes: '{ looks, breaks } how often somebody has to ask before a new, archived or brought back team is ready, or why it is never ready',
        run(input: Input) {
          onlyFields(input, 'looks', 'breaks')
          if (input.looks !== undefined && (typeof input.looks !== 'number' || !Number.isInteger(input.looks) || input.looks < 0)) throw new BadCommand('looks is a whole number')
          looks = typeof input.looks === 'number' ? input.looks : looks
          breaks = typeof input.breaks === 'string' ? input.breaks : null
          return { looks, breaks }
        },
      },
      'shared-channel': {
        takes: '{ with, name, company } another company shares a channel with a team of this one: { "with": "Finance", "name": "Joint delivery", "company": "Adatum" }',
        run(input: Input) {
          onlyFields(input, 'with', 'name', 'company')
          foreign.push({ with: textIn(input, 'with'), name: textIn(input, 'name'), company: textIn(input, 'company', 'Adatum') })
          return { channel: foreignShown(foreign.at(-1)!).id }
        },
      },
    },
    state: () => ({ teams: rooms().teams().map(t => ({ team: t.groupId, name: t.name, about: t.about ?? null, isArchived: t.isArchived ?? false, isPublic: t.isPublic ?? false, isReady: !waiting.has(t), settings: t.settings ?? {}, channels: t.channels.map(p => ({ channel: p.id, name: p.name, about: p.about ?? null, kind: p.kind ?? 'standard', members: p.members.map(m => ({ name: m.name, email: m.email, isOwner: m.owner ?? false })) })) })) }),
    reset() {
      operations = new Map()
      looks = 1
      breaks = null
      waiting.clear()
      foreign = []
    },
  }
}
export const TEAMS_FOLLOWS: readonly string[] = ['user-list-joinedteams', 'team-get', 'team-post', 'team-update', 'team-archive', 'team-unarchive', 'channel-post', 'channel-patch', 'team-list-incomingchannels', 'channel-get-filesfolder', 'team-list-members', 'team-post-members', 'team-delete-members', 'channel-post-members', 'chat-post-members', 'chat-delete-members', 'teamsasyncoperation-get'].map(page => `${DOCS}/api/${page}`)
export const TEAMS_REFUSALS: readonly Refusal[] = [
  { what: 'A team without a template, with one that Microsoft does not offer, or with more than one owner at the beginning', answer: '400 BadRequest, 404 NotFound', document: `${DOCS}/api/team-post` },
  { what: 'A channel whose name is taken, is longer than 50 characters or holds a sign such as a slash', answer: '400 BadRequest', document: `${DOCS}/api/channel-post` },
  { what: 'A shared channel that names more than one owner, a private one with somebody who is not in the team', answer: '400 BadRequest', document: `${DOCS}/api/channel-post` },
  { what: 'A change of an archived team, and one by somebody who is no owner of it', answer: '403 Forbidden', document: `${DOCS}/api/team-archive` },
  { what: 'More than four new members in a minute for one team or chat', answer: '429 TooManyRequests with retry-after', document: `${DOCS}/throttling-limits#microsoft-teams-service-limits` },
  { what: 'Another kind for a channel that is there', answer: '400 BadRequest', document: `${DOCS}/api/channel-patch` },
]
