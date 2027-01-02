/**
 * The page Settings, Chat programs (DOR-4, docs/cloud/chat-programs.md) with made-up programs: the answers of the platform come from here, so that a test can show
 * every state, 1,000 channels and somebody else's change at the same moment. What the platform answers is tested against its database
 * (`apps/platform-api/src/cowork/chat/__tests__`), and the whole way with a made-up chat program in `chat-program-*.e2e.ts`.
 */
import { randomUUID } from 'node:crypto'
import { expect, type APIRequestContext, type Locator, type Page, type Route } from '@playwright/test'
import type { ChatAccount, ChatHome, ChatPerson, ChatProblem, ChatProgram, ChatProgramList, ChatRoom, ChatRoomDetails, ChatWorkstreams, ConnectChatHomeBody, UpdateChatRoomBody } from '@nexgile/platform-client'
import { setFlag } from './admin.ts'
import type { TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'

export const CHAT_FLAG = 'cloud.chat_programs'
export async function setChatPrograms(request: APIRequestContext, org: Pick<TestOrg, 'id' | 'slug'>, on: boolean): Promise<void> {
  await setFlag(CHAT_FLAG, on ? '--allow-org' : '--remove-allow-org', org.slug)
  await expect.poll(async () => (await platformClient(request).call('flags.org', { params: { orgId: org.id } })).flags[CHAT_FLAG], { timeout: 30_000 }).toBe(on)
}
/** The platform itself answers too: beside its own switch the page needs the one of everything from outside. */
export async function setChatProgramsWhole(request: APIRequestContext, org: Pick<TestOrg, 'id' | 'slug'>): Promise<void> {
  await setFlag('cloud.start_outside', '--enabled', 'true', '--allow-org', org.slug)
  await setChatPrograms(request, org, true)
  await expect.poll(() => platformClient(request).call('chatPrograms.list', { params: { orgId: org.id } }).then(() => 'on', (error: { code?: string }) => error.code), { timeout: 30_000 }).toBe('on')
}

/** Somebody did something in the chat program and comes back to the settings that stood open: what is new there shows by itself. */
export async function comesBackTo(page: Page, row: Locator): Promise<void> {
  await expect(async () => {
    await page.evaluate(() => void window.dispatchEvent(new Event('focus')))
    await expect(row).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 45_000 })
}

/** Where the made-up chat program has its pages. */
export const SLACK_PAGES = 'https://slack.test'
export const TEAMS_PLACE = 'https://admin.teams.microsoft.com/policies/manage-apps'
export const RIGHTS = [
  { name: 'app_mentions:read', why: 'Hears a message that names the bot.' },
  { name: 'chat:write', why: 'Writes the answers, and changes them while the work goes on.' },
  { name: 'files:read', why: 'Reads pictures and files that belong to a task.' },
]
/** What Microsoft Teams calls a consent that somebody gives for one team, and the ways to sign in there. */
export const TEAM_RIGHT = { name: 'ChannelMessage.Read.Group', why: 'Reads the message above a task, and what is written below it without a mention.' }
const TEAMS_BOTH = [{ name: 'appId', label: 'Microsoft App ID', hint: 'On the page Configuration of the bot.', isSecret: false }, { name: 'tenant', label: 'Tenant', hint: 'App Tenant ID on the same page, or the domain of the tenant.', isSecret: false }]
const TEAMS_WAYS = [
  { way: 'secret', hasFile: true, fileAfter: true, asksThere: false, rights: [TEAM_RIGHT], fields: [...TEAMS_BOTH, { name: 'secret', label: 'Client secret', hint: 'What stands under "Value".', isSecret: true }] },
  { way: 'certificate', hasFile: true, fileAfter: true, asksThere: false, rights: [TEAM_RIGHT], fields: [...TEAMS_BOTH, { name: 'certificate', label: 'Certificate and its key', hint: 'One text with both, as PEM.', isSecret: true, isLong: true }] },
]
/** What a made-up app file of Teams holds. */
export const TEAMS_FILE = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0x80, 0x0a])
const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString()
export const PEOPLE = ['Dana Bright', 'Sam Okafor', 'Vera Lindt', 'Mika Sato'].map((displayName) => ({ userId: randomUUID() as string, displayName }))
const [dana, sam, vera, mika] = PEOPLE as [Named, Named, Named, Named]
type Named = (typeof PEOPLE)[number]

export const programOf = (over: Partial<ChatProgram> = {}): ChatProgram => ({
  id: randomUUID(), kind: 'slack', title: 'Slack', name: 'acme', botName: 'nexgile', state: 'works', word: null, since: null, heardAt: ago(4), rooms: 6, linked: 12,
  way: 'address', missing: [], appPage: `${SLACK_PAGES}/apps/A0MADEUP/oauth`, address: `https://app.nexgile.test/api/v1/webhooks/chat/${randomUUID()}`, connectedBy: { userId: randomUUID(), displayName: 'Adam Admin' }, createdAt: '2026-12-04T09:00:00.000Z', version: 1, ...over,
})
export const roomOf = (program: ChatProgram, name: string | null, over: Partial<ChatRoom> = {}): ChatRoom => ({
  id: randomUUID(), programId: program.id, name, isPrivate: false, isThere: true, isArchived: false, isShared: false, repository: null, who: 'linked', people: [], shows: { reports: true, code: false, cost: false }, version: 1, ...over,
})
export const accountOf = (program: ChatProgram, name: string, over: Partial<ChatAccount> = {}): ChatAccount => ({
  id: randomUUID(), programId: program.id, outsideId: `U${randomUUID().slice(0, 8).toUpperCase()}`, name, state: 'linked', refused: 0, lastMessageAt: ago(4), ...over,
})
/** AUT-8: a workstream that lives in a channel. */
export const homeOf = (room: ChatRoom, name: string, over: Partial<ChatHome> = {}): ChatHome => ({
  id: randomUUID(), programId: room.programId, title: 'Slack', room: { id: room.id, name: room.name, isPrivate: room.isPrivate }, workspace: { id: randomUUID(), name: 'Checkout' }, workstream: { projectId: name.toLowerCase().replaceAll(' ', '-'), name, isPaused: false },
  every: 'week', day: 1, at: '09:00', timeZone: 'UTC', nextAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), held: null, owner: dana, lastAt: null, version: 1, ...over,
})

export interface ChatWorld {
  list: ChatProgramList
  rooms: ChatRoom[]
  homes: ChatHome[]
  /** The workspaces in which the person may work, and the workstreams of each. */
  workspaces: Array<{ id: string; name: string; workstreams: ChatWorkstreams['items'] }>
  repositories: ChatRoomDetails['repositories']
  people: ChatPerson[]
  problems: ChatProblem[]
  /** The next request whose path ends so is answered with this instead. */
  refuse(ends: string, status: number, code: string, details?: Record<string, unknown> | unknown[]): void
  /** What was sent, the newest last. */
  sent: Array<{ method: string; path: string; body: unknown }>
  /** Somebody allows the app on the page of the chat program. */
  comesIn?(): void
  /** Holds each answer until it is let go. */
  hold(): () => void
}

/** Two programs, one of which misses a consent, with channels and people as a team has them. */
export function teamWorld(): Pick<ChatWorld, 'list' | 'rooms' | 'repositories' | 'people' | 'problems'> {
  const slack = programOf()
  const teams = programOf({ kind: 'teams', title: 'Microsoft Teams', name: 'Acme GmbH', state: 'missing', word: TEAM_RIGHT.name, missing: [{ ...TEAM_RIGHT, where: ['Support', 'Finance'] }], way: 'secret', appPage: null, rooms: 1, linked: 3, heardAt: ago(90) })
  const repositories = ['acme/shop', 'acme/backend', 'acme/website'].map((fullName) => ({ id: randomUUID() as string, fullName }))
  return {
    list: {
      items: [slack, teams], mayChange: true, mine: [{ accountId: randomUUID(), programId: slack.id, name: 'olivia.owner', linkedAt: ago(9_000) }],
      kinds: [
        {
          kind: 'slack', title: 'Slack', guide: 'cowork-slack',
          ways: [
            { way: 'address', hasFile: true, fileAfter: false, asksThere: true, rights: RIGHTS, fields: [{ name: 'clientId', label: 'Client ID', hint: 'In the app at Slack: Basic Information.', isSecret: false }, { name: 'clientSecret', label: 'Client Secret', hint: null, isSecret: true }] },
            { way: 'line', hasFile: true, fileAfter: false, asksThere: false, rights: RIGHTS, fields: [{ name: 'botToken', label: 'Bot User OAuth Token', hint: 'It begins with xoxb-.', isSecret: true }, { name: 'appToken', label: 'App-Level Token', hint: 'It begins with xapp-.', isSecret: true }] },
          ],
        },
        { kind: 'teams', title: 'Microsoft Teams', guide: 'cowork-teams', ways: TEAMS_WAYS },
      ],
    },
    rooms: [
      roomOf(slack, 'dev-orders', { repository: repositories[0]! }),
      roomOf(slack, 'team-backend', { repository: repositories[1]!, who: 'people', people: [dana, sam], shows: { reports: true, code: true, cost: true } }),
      roomOf(slack, 'management', { isPrivate: true, who: 'editors', shows: { reports: true, code: false, cost: true } }),
      roomOf(teams, 'Support', {}),
      roomOf(slack, 'old-project', { isArchived: true, shows: { reports: false, code: false, cost: false } }),
    ],
    repositories,
    people: [
      { person: dana, accounts: [accountOf(slack, 'dana'), accountOf(teams, 'Dana Bright', { lastMessageAt: ago(300) })] },
      { person: sam, accounts: [accountOf(slack, 'sam.o', { lastMessageAt: ago(2_000) })] },
      { person: vera, accounts: [] },
      { person: mika, accounts: [accountOf(teams, 'Mika Sato', { lastMessageAt: null })] },
      { person: null, accounts: [accountOf(slack, 'mstone', { outsideId: 'U04KMSTONE', state: 'refused', refused: 2 })] },
      { person: null, accounts: [accountOf(slack, 'guest.of.shop', { state: 'guest' })] },
    ],
    problems: [{ at: ago(12), code: 'busy', word: '429', room: 'dev-orders' }, { at: ago(700), code: 'gone', word: 'channel_not_found', room: null }],
  }
}

/** Answers every route of the page from `world`; what the page changes is changed there. */
export async function answerChat(page: Page, org: Pick<TestOrg, 'id' | 'slug'>, start: Partial<ChatWorld> = teamWorld()): Promise<ChatWorld> {
  const refusals: Array<{ ends: string; status: number; code: string; details?: Record<string, unknown> | unknown[] }> = []
  let held: Promise<void> | null = null
  const nextId = randomUUID()
  const world: ChatWorld = {
    list: { items: [], kinds: [], mine: [], mayChange: true }, rooms: [], homes: [], workspaces: [], repositories: [], people: [], problems: [], ...start,
    sent: [],
    refuse: (ends, status, code, details) => void refusals.push({ ends, status, code, ...(details && { details }) }),
    hold: () => {
      let go = () => {}
      held = new Promise((resolve) => { go = () => { held = null; resolve() } })
      return go
    },
  }
  const refusal = (status: number, code: string, details?: Record<string, unknown> | unknown[]) => ({ status, json: { error: { code, message: 'x', requestId: randomUUID(), ...(details && { details }) } } })
  const gone = refusal(404, 'not_found')
  const stale = refusal(409, 'conflict', { reason: 'version_conflict' })
  const paged = <T>(rows: T[], url: URL, words: (row: T) => string) => {
    const q = (url.searchParams.get('q') ?? '').toLowerCase()
    const found = q ? rows.filter((row) => words(row).toLowerCase().includes(q)) : rows
    const from = Number(url.searchParams.get('cursor') ?? 0)
    const to = from + Number(url.searchParams.get('limit') ?? 50)
    return { json: { items: found.slice(from, to), nextCursor: to < found.length ? String(to) : null, total: found.length } }
  }
  const ofHomes = (method: string, id: string | undefined, rest: string | undefined, body: Record<string, unknown>): Parameters<Route['fulfill']>[0] => {
    if (!id && method === 'GET') return { json: { items: world.homes } }
    if (id === 'of') {
      const workspace = world.workspaces.find((one) => one.id === rest)
      return workspace ? { json: { items: workspace.workstreams } } : gone
    }
    if (!id) {
      const { roomId, workspaceId, projectId, ...when } = body as ConnectChatHomeBody
      const workspace = world.workspaces.find((one) => one.id === workspaceId)!
      const home = homeOf(world.rooms.find((one) => one.id === roomId)!, workspace.workstreams.find((one) => one.projectId === projectId)!.name, { ...when, workspace: { id: workspaceId, name: workspace.name } })
      world.homes = [...world.homes, home]
      return { json: { item: home } }
    }
    const home = world.homes.find((one) => one.id === id)
    if (!home) return gone
    if (method === 'DELETE') {
      world.homes = world.homes.filter((one) => one.id !== id)
      return { json: {} }
    }
    const { version, takeOver, ...when } = body
    if (version !== home.version) return stale
    const next: ChatHome = { ...home, ...when, ...(takeOver === true && { held: null, owner: vera }), version: home.version + 1 }
    world.homes = world.homes.map((one) => (one.id === id ? next : one))
    return { json: { item: next } }
  }
  const answer = (method: string, path: string, url: URL, body: Record<string, unknown>): Parameters<Route['fulfill']>[0] => {
    const [area, id, rest] = path.split('/')
    const { list } = world
    if (area === 'chat-rooms' && !id) return paged(world.rooms, url, (r) => `${r.name} ${r.repository?.fullName ?? ''}`)
    if (area === 'chat-people') return paged(world.people, url, (p) => `${p.person?.displayName ?? ''} ${p.accounts.map((a) => `${a.name} ${a.outsideId}`).join(' ')}`)
    if (area === 'chat-rooms') {
      const room = world.rooms.find((r) => r.id === id)
      if (!room) return gone
      if (method === 'GET') return { json: { item: room, repositories: world.repositories, people: PEOPLE } }
      const { version, repositoryId, people, shows, who } = body as UpdateChatRoomBody
      if (version !== room.version) return stale
      const next: ChatRoom = {
        ...room, version: room.version + 1, ...(who && { who }), shows: { ...room.shows, ...shows } as ChatRoom['shows'], ...(people && { people: PEOPLE.filter((p) => people.includes(p.userId)) }),
        ...(repositoryId !== undefined && { repository: world.repositories.find((r) => r.id === repositoryId) ?? null }),
      }
      world.rooms = world.rooms.map((r) => (r.id === id ? next : r))
      return { json: { item: next } }
    }
    if (area === 'chat-accounts') {
      list.mine = list.mine.filter((one) => one.accountId !== id)
      world.people = world.people.map((p) => ({ ...p, accounts: p.accounts.filter((a) => a.id !== id) }))
      return { json: {} }
    }
    if (area === 'chat-workstreams') return ofHomes(method, id, rest, body)
    if (area !== 'chat-programs') return gone
    if (!id && method === 'GET') return { json: list }
    if (id === 'prepare' && method === 'POST') {
      const text = JSON.stringify({ display_information: { name: 'Nexgile' }, made: body.way })
      const programId = (body.programId as string | undefined) ?? nextId
      const address = `https://app.nexgile.test/api/v1/webhooks/chat/${programId}`
      if (body.kind === 'teams') {
        // the file names the bot by its number, so it is there once the bot is connected
        const isThere = list.items.some((p) => p.id === programId)
        return { json: { programId, address, file: isThere ? { name: 'nexgile-teams-app.zip', type: 'application/zip', text: Buffer.from(TEAMS_FILE).toString('base64'), isBase64: true } : null, link: isThere ? TEAMS_PLACE : null } }
      }
      return { json: { programId, address, file: { name: 'nexgile-slack-app.json', type: 'application/json', text, isBase64: false }, link: `${SLACK_PAGES}/apps?manifest_json=${encodeURIComponent(text)}` } }
    }
    if (!id) {
      const { kind, way, programId } = body as { kind: string; way: string; programId: string }
      const known = list.kinds.find((k) => k.kind === kind)!
      const made = list.items.find((p) => p.id === programId)
      const program = made ? { ...made, way, state: 'works' as const, word: null, missing: [], version: made.version + 1 } : programOf({ id: programId, kind, way, title: known.title, rooms: 0, linked: 0, heardAt: null, ...(way === 'line' && { address: null }), ...(kind === 'teams' && { name: 'fabrikam.test', appPage: null }) })
      const comesIn = () => { list.items = made ? list.items.map((p) => (p.id === made.id ? program : p)) : [...list.items, program] }
      if (known.ways.find((one) => one.way === way)!.asksThere) {
        world.comesIn = comesIn
        return { json: { item: null, open: `${SLACK_PAGES}/oauth/v2/authorize?state=made-up` } }
      }
      comesIn()
      return { json: { item: program, open: null } }
    }
    const program = list.items.find((p) => p.id === id)
    if (!program) return gone
    if (rest === 'problems') return { json: { items: world.problems } }
    if (method === 'DELETE') {
      list.items = list.items.filter((p) => p.id !== id)
      list.mine = list.mine.filter((one) => one.programId !== id)
      world.rooms = world.rooms.filter((r) => r.programId !== id)
      return { json: {} }
    }
    if (rest !== 'check' && body.version !== program.version) return stale
    const next: ChatProgram = { ...program, version: program.version + 1, word: null, state: rest !== 'check' && body.paused ? 'paused' : 'works' }
    list.items = list.items.map((p) => (p.id === id ? next : p))
    return { json: { item: next } }
  }
  // the page of the chat program that asks: both answers lead back
  await page.route((url) => url.origin === SLACK_PAGES, (route) => {
    // the browser is still on our page when it asks for this one
    const settings = `${new URL(page.url()).origin}/o/${org.slug}/settings/chat-programs`
    return route.fulfill({ contentType: 'text/html', body: `<title>Made-up Slack</title><h1>Nexgile asks to come in</h1><a href="${settings}?connected=ok">Allow</a> <a href="${settings}?connected=denied">Cancel</a>` })
  })
  // the workspaces that a workstream can come from; an administrator may look into others, and start nothing there
  const workspaceOf = ({ id, name }: { id: string; name: string }, myAccess: 'editor' | 'viewer') => ({
    id, name, kind: 'interactive', state: 'stopped', stateReason: 'idle', desiredState: 'stopped', stateChangedAt: ago(60), resourceClass: 'small', idleStopMinutes: 30, timeZone: 'UTC',
    owner: { ...dana, left: false }, repositories: [], lastActiveAt: ago(60), createdAt: ago(9_000), myAccess,
  })
  await page.route((url) => url.pathname === `/api/v1/orgs/${org.id}/workspaces` && url.searchParams.get('kind') === 'interactive', (route) =>
    world.workspaces.length === 0 ? route.fallback() : route.fulfill({ json: { items: [...world.workspaces.map((one) => workspaceOf(one, 'editor')), workspaceOf({ id: randomUUID(), name: 'Only to look at' }, 'viewer')], nextCursor: null } }))
  await page.route((url) => url.pathname.startsWith(`/api/v1/orgs/${org.id}/chat-`), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.slice(`/api/v1/orgs/${org.id}/`.length)
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>
    if (request.method() !== 'GET') world.sent.push({ method: request.method(), path, body })
    if (held) await held
    const at = refusals.findIndex((one) => path.endsWith(one.ends))
    const refused = at < 0 ? undefined : refusals.splice(at, 1)[0]
    await route.fulfill(refused ? refusal(refused.status, refused.code, refused.details) : answer(request.method(), path, url, body)).catch(() => {})
  })
  return world
}
