/**
 * Microsoft Teams as a chat program of a test (DOR-6): the made-up Teams of `infra/dev/fake-apps/teams.ts` with the app of our own file, which an administrator
 * gives to it. What Teams sends is caught, so that a test can bring it late, twice, or with a wrong proof.
 *
 * A channel of a test is the channel "work" of a team of its own: a bot comes into a team, and into no channel alone.
 */
import type { RawEvent } from '@nexgile/agent-runtime/chat'
import { DEV_ENTRA, startFakeApps, type World } from '../../../../infra/dev/fake-apps.ts'
import { shownIn, type TeamsMessage } from '../../../../infra/dev/fake-apps/card-words.ts'
import { TEAMS } from '../../src/cowork/chat/teams/kind.ts'
import type { Account, ChatFake, FakeProblem, Room, Shown, Spot } from './chat-world.ts'

type Json = Record<string, any>
export interface TeamsConversation {
  /** How many people are in it. */
  members: number
  id: string
  name: string
  scope: 'personal' | 'groupChat' | 'channel'
  person?: string
  messages: TeamsMessage[]
}
export interface TeamsState {
  bot: Json
  app: Json | null
  teams: Array<{ id: string; group_id: string; name: string; installed: boolean; consents: string[]; archived: boolean }>
  conversations: TeamsConversation[]
}

export const shownOf = (message: TeamsMessage): Shown => ({ id: message.id, ...shownIn(message), changed: message.edited ? 1 : 0 })

const FAULTS: Partial<Record<FakeProblem, 'limit_429' | 'error_500' | 'lost_answer'>> = { busy: 'limit_429', away: 'error_500', lost_answer: 'lost_answer' }
export const CHANNEL = 'work'

export interface TeamsChat extends ChatFake {
  teams: World
  room(name: string, isClosed: boolean): Promise<Room>
  person(name: string): Promise<Account>
  /** The key of a person at the made-up Teams. */
  keyOf(account: Account): string
  /** Somebody does something for which the helper has no name, and this is what Teams sends for it. */
  does(command: string, input: Json): Promise<RawEvent & { also?: RawEvent[] }>
  /** What the last command gave, such as what Teams shows then. */
  gave(): Json
  state(): TeamsState
}

/** `bundle`: what an administrator pastes, the certificate with its key. `pem`: what Microsoft Entra gets. */
export async function makeCertificate(): Promise<{ pem: string; bundle: string }> {
  const bundle = await Bun.$`openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=bot -keyout - -out - 2>/dev/null`.text()
  return { bundle, pem: /-----BEGIN CERTIFICATE-----[^]+?-----END CERTIFICATE-----/.exec(bundle)![0] }
}

/** `certificate`: the bot signs in with one in place of a secret. */
export async function teamsChat(now: () => number, certificate: { pem: string; bundle: string } | null = null): Promise<TeamsChat> {
  const apps = await startFakeApps({ port: 0, now: () => new Date(now()) })
  const teams = apps.openWorld()
  let post: ((raw: RawEvent) => Promise<{ status: number; body: string }>) | null = null
  let inbox: RawEvent[] = []
  let given: Json = {}
  const door = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const body = new Uint8Array(await request.arrayBuffer())
      const headers = new Headers([...request.headers].filter(([name]) => name === 'authorization' || name === 'content-type'))
      // what waits for its answer goes to the platform at once: the client of Teams shows what comes back
      if (new TextDecoder().decode(body).includes('"type":"invoke"')) {
        const answer = await post!({ headers, body })
        return new Response(answer.body, { status: answer.status, headers: { 'content-type': 'application/json' } })
      }
      inbox.push({ headers, body })
      return new Response(null, { status: 200 })
    },
  })
  const state = () => teams.state('teams') as TeamsState

  let line: Promise<unknown> = Promise.resolve()
  function does(command: string, input: Json | (() => Promise<Json>)): Promise<RawEvent & { also?: RawEvent[] }> {
    const mine = line.then(async () => {
      inbox = []
      given = (await teams.do('teams', command, typeof input === 'function' ? await input() : input)) as Json
      const [first, ...also] = inbox
      inbox = []
      if (!first) return { headers: new Headers(), body: new Uint8Array() }
      return also.length === 0 ? first : Object.assign(first, { also })
    })
    line = mine.catch(() => undefined)
    return mine
  }

  const keys = new Map<string, string>()
  const threads = new Map<Spot, string>()
  const written = new Map<string, string>()
  const owns = new Map<string, Spot>()
  let n = 0
  async function person(account: Account, kind: 'colleague' | 'guest' | 'other_company' = 'colleague'): Promise<string> {
    const known = keys.get(account.id)
    if (known) return known
    const key = `p${++n}`
    const { id, aad, tenant, name } = (await teams.do('teams', 'person', { key, name: account.name, kind })) as { id: string; aad: string; tenant: string; name: string }
    account.name = name
    account.id = `${tenant}/${aad}/${id}`.replace(/^[^/]+\/[^/]+/, (own) => own.toLowerCase())
    keys.set(account.id, key)
    return key
  }
  const joined = new Set<string>()
  async function inRoom(room: Room | null, key: string): Promise<{ in?: string }> {
    if (room === null) return {}
    const place = room.name.replace(' / ', '/')
    if (!joined.has(`${room.id} ${key}`)) await teams.do('teams', 'join', { person: key, in: channelOf(room) })
    joined.add(`${room.id} ${key}`)
    return { in: place }
  }
  const channelOf = (room: Room): string => room.id.slice(room.id.indexOf('/') + 1)
  const teamOf = (room: Room): string => room.id.slice(0, room.id.indexOf('/'))
  /** The chat of the bot with one person. */
  const ownOf = (key: string) => state().conversations.find((one) => one.scope === 'personal' && one.person === key)
  const below = (at: Spot): TeamsMessage[] => {
    const channel = at.room && channelOf(at.room)
    const found = channel === null ? state().conversations.find((one) => one.id === at.id) : state().conversations.find((one) => one.id === channel)
    const thread = threads.get(at)
    return (found?.messages ?? []).filter((m) => m.from === 'bot' && !m.deleted && m.only === undefined && (channel === null || (thread !== undefined && m.root === thread)))
  }

  return {
    teams,
    kind: TEAMS,
    way: certificate === null ? 'secret' : 'certificate',
    proofLastsMs: 65 * 60_000,
    // somebody of another company comes into a shared channel alone, and no bot hears what another one says
    strangers: ['guest'],
    state,
    does,
    gave: () => given,
    keyOf: (account) => keys.get(account.id)!,
    leadsTo: (to) => void (post = to),
    async fields({ address }): Promise<Record<string, string>> {
      await teams.do('teams', 'bot', { messaging_endpoint: `http://127.0.0.1:${door.port}${new URL(address).pathname}` })
      await teams.do('microsoft', 'app', { app: 'bot', application_permissions: ['Files.Read.All'] })
      if (certificate !== null) await teams.do('microsoft', 'certificate', { app: 'bot', pem: certificate.pem })
      const { appId, tenant } = { appId: DEV_ENTRA.bot.clientId, tenant: DEV_ENTRA.domain }
      return { appId, tenant, ...(certificate === null ? { secret: DEV_ENTRA.bot.clientSecret } : { certificate: certificate.bundle }) }
    },
    at: teams.url,
    async takes({ file }) {
      if (!file?.isBase64) throw new Error('there is no app file')
      await teams.do('teams', 'app_file', { base64: file.text })
    },
    async person(name) {
      const account = { id: `new:${name}`, name }
      await person(account)
      return account
    },
    async room(name, isClosed) {
      const team = (await teams.do('teams', 'team', { name, owner: 'adam', channels: isClosed ? [] : [CHANNEL] })) as { id: string; channels: Array<{ id: string; name: string }> }
      const id = isClosed ? ((await teams.do('teams', 'channel', { team: name, name: CHANNEL, kind: 'private' })) as { id: string }).id : team.channels.find((one) => one.name === CHANNEL)!.id
      return { id: `${team.id}/${id}`, name: `${name} / ${CHANNEL}`, ...(isClosed && { isClosed }) }
    },
    async shared(name, people) {
      const team = (await teams.do('teams', 'team', { name, owner: 'adam', channels: [CHANNEL] })) as { id: string }
      // the app comes into the team first
      await post!(await does('install', { person: 'adam', in: `${name}/${CHANNEL}` }))
      const { id } = (await teams.do('teams', 'channel', { team: name, name: 'together', kind: 'shared', people: people.map((one) => keys.get(one.id)!) })) as { id: string }
      return { id: `${team.id}/${id}`, name: `${name} / together` }
    },
    thread: (room, name) => ({ id: `${room.id}/${name}`, room }),
    own(account) {
      const key = keys.get(account.id) ?? account.id
      const found = owns.get(key)
      if (found) return found
      const at = { get id() { return ownOf(key)?.id ?? `nobody has written to ${key}` }, room: null }
      owns.set(key, at)
      return at
    },
    async write({ by, in: at, text, at: when, key, files = [], aside, stranger }) {
      const raw = await does('say', async () => {
        const who = await person(by, stranger === 'guest' || stranger === 'other_company' ? stranger : 'colleague')
        const thread = threads.get(at)
        return {
          person: who, ...(await inRoom(at.room, who)), text, ...(at.room && { mention: !aside }), ...(at.room && thread !== undefined && { reply_to: thread }), ...(when && { at: when.toISOString() }),
          ...(files.length > 0 && { files: files.map(({ name, type, bytes, size }) => ({ name, type, base64: Buffer.from(size === undefined ? bytes : new Uint8Array(size)).toString('base64') })) }),
        }
      })
      const said = given as { id: string }
      if (at.room && !threads.has(at)) {
        threads.set(at, said.id)
        at.id = JSON.stringify([`${channelOf(at.room)};messageid=${said.id}`, teamOf(at.room)])
      }
      if (key !== undefined) written.set(key, said.id)
      return raw
    },
    press: (by, at, shown, label, inputs) =>
      does('press', async () => {
        const who = await person(by)
        const button = shown.buttons.find((one) => one.label === label)
        if (!button?.choice) throw new Error(`no button "${label}" that can be pressed: ${shown.buttons.map((one) => one.label).join(', ')}`)
        await inRoom(at.room, who)
        return { person: who, id: shown.id, button: label, before: true, data: { choice: button.choice }, ...(inputs && { inputs: Object.fromEntries(Object.entries(inputs).map(([name, value]) => [`field:${name}`, value])) }) }
      }),
    edit: ({ by, key, text }) => does('edit', async () => ({ person: await person(by), id: written.get(key)!, text })),
    erase: ({ by, key }) => does('delete', async () => ({ person: await person(by), id: written.get(key)! })),
    async moves(account, room, isIn, stranger) {
      const who = await person(account, stranger === 'guest' || stranger === 'other_company' ? stranger : 'colleague')
      await teams.do('teams', 'join', { person: who, in: channelOf(room), ...(isIn ? {} : { leave: true }) })
      if (isIn) joined.add(`${room.id} ${who}`)
      else joined.delete(`${room.id} ${who}`)
    },
    added: async (room) => does('install', { person: 'adam', in: room.name.replace(' / ', '/') }),
    removed: async (room) => does('install', { person: 'adam', in: room.name.replace(' / ', '/'), remove: true }),
    renamed: async (room) => (room.isArchived === undefined ? does('rename', { channel: channelOf(room), name: room.name.split(' / ').at(-1)! }) : does('archive', { team: teamOf(room), ...(room.isArchived ? {} : { undo: true }) })),
    forged({ headers, body }) {
      const [head, claims, signature = ''] = headers.get('authorization')!.split('.')
      return { headers: new Headers({ ...Object.fromEntries(headers), authorization: [head, claims, signature.slice(0, 20) + (signature[20] === 'A' ? 'B' : 'A') + signature.slice(21)].join('.') }), body }
    },
    shown: (at) => below(at).map(shownOf),
    under(room, { id }) {
      const at = { id: JSON.stringify([`${channelOf(room)};messageid=${id}`, teamOf(room)]), room }
      threads.set(at, id)
      return at
    },
    begun: (room) => (state().conversations.find((one) => one.id === channelOf(room))?.messages ?? []).filter((m) => m.from === 'bot' && !m.deleted && m.root === m.id).map(shownOf),
    fail(...problems) {
      for (const problem of problems) {
        const fault = FAULTS[problem]
        if (!fault) throw new Error(`the made-up Teams has no fault for ${problem}`)
        teams.fault({ fault, service: 'teams', path: '/activities' })
      }
    },
    // whether the bot is in a team is known there
    without: () => undefined,
    count: () => state().conversations.reduce((sum, { messages }) => sum + messages.filter((m) => m.from === 'bot' && !m.deleted).length, 0),
    async rest() {
      await teams.settle(0)
    },
    async stop() {
      await line
      await door.stop(true)
      await apps.stop()
    },
  }
}
