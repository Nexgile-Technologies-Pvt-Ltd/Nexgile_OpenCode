/**
 * Slack as a chat program of a test (DOR-5): the made-up Slack of `infra/dev/fake-apps/slack.ts` with an app that is made from our own file and comes in over
 * the page of Slack. What Slack sends is caught, so that a test can bring it late, twice, or with a wrong signature.
 */
import type { RawEvent } from '@nexgile/agent-runtime/chat'
import { DEV_SLACK_APP, startFakeApps, type World } from '../../../../infra/dev/fake-apps.ts'
import { SLACK } from '../../src/cowork/chat/slack/kind.ts'
import { SPEAKER } from '../../src/cowork/chat/words.ts'
import type { Account, ChatFake, FakeProblem, Room, Shown, Spot, Written } from './chat-world.ts'

type Block = { type: string; elements?: Array<Record<string, any>>; text?: any } & Record<string, unknown>
interface SlackMessage {
  ts: string
  user: string
  bot: boolean
  text: string
  blocks: Block[] | null
  thread: string | null
  deleted: boolean
  changes: number
  only: string | null
}
interface SlackRoom {
  id: string
  name: string
  type: string
  members: string[]
  shared: boolean
  messages: SlackMessage[]
}

const pieces = (all: Array<Record<string, any>>): string => all.map((one) => (Array.isArray(one.elements) ? pieces(one.elements) : (one.text ?? ''))).join('')
function textOf(block: Block): string | null {
  switch (block.type) {
    case 'markdown':
      return String(block.text)
        .replace(/^```[^\n]*$\n?/gm, '')
        .replace(/\*\*|^_|_$/gm, '')
        .replace(/\\([\\`*_{}[\]()#+\-.!|<>~&@:])/g, '$1')
    case 'rich_text': return pieces(block.elements!)
    case 'context': return pieces(block.elements!) === SPEAKER ? null : pieces(block.elements!)
    case 'header': return block.text.text
    default: return null
  }
}
const buttonsOf = (blocks: Block[]) => blocks.filter(({ type }) => type === 'actions').flatMap(({ elements }) => elements!)
const shownOf = (m: SlackMessage): Shown => ({
  id: m.ts,
  text: (m.blocks ?? []).flatMap((block) => textOf(block) ?? []).join('\n'),
  buttons: buttonsOf(m.blocks ?? []).map(({ text, url, value }) => ({ label: text.text, ...(url === undefined ? { choice: value } : { link: url }) })),
  changed: m.changes,
})

const FAULTS: Partial<Record<FakeProblem, 'limit_429' | 'error_500' | 'lost_answer'>> = { busy: 'limit_429', away: 'error_500', lost_answer: 'lost_answer' }

export interface SlackChat extends ChatFake {
  slack: World
  room(name: string, isClosed: boolean, people?: readonly Account[]): Promise<Room>
  /** The key of a person at the made-up Slack. */
  keyOf(account: Account): string
  /** What was caught since the last call, for what the helper has no name for. */
  caught(): RawEvent[]
  state(): { app: Record<string, any>; channels: SlackRoom[]; homes: Record<string, { blocks: Block[] }>; rights_used: string[]; problems: string[]; sockets: number }
}

/** `line`: the platform opens the line itself, and what somebody does arrives over it: what a call here gives then is empty. */
export const slackLine = (now: () => number): Promise<SlackChat> => slackChat(now, 'line')

export async function slackChat(now: () => number, way: 'address' | 'line' = 'address'): Promise<SlackChat> {
  const apps = await startFakeApps({ port: 0, now: () => new Date(now()) })
  const slack = apps.openWorld()
  let post: ((raw: RawEvent) => Promise<{ status: number; body: string }>) | null = null
  let inbox: RawEvent[] = []
  const strays = new Set<Promise<unknown>>()
  // the address that Slack knows: it leads to the platform, unless a test holds on to what comes
  const door = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const body = new Uint8Array(await request.arrayBuffer())
      const headers = new Headers([...request.headers].filter(([name]) => name.startsWith('x-slack-') || name === 'content-type'))
      const text = new TextDecoder().decode(body)
      const isOwn = text.includes(`"bot_id":"B0MADEUPBOT"`) && text.includes('"type":"message"') && !text.startsWith('payload=')
      if (text.includes('"type":"url_verification"')) {
        const answer = await post!({ headers, body })
        return new Response(answer.body, { status: answer.status, headers: { 'content-type': 'application/json' } })
      }
      // what the bot itself says comes back too, at any time
      if (isOwn) {
        const work: Promise<unknown> = post!({ headers, body }).finally(() => strays.delete(work))
        strays.add(work)
      } else inbox.push({ headers, body })
      return new Response(null, { status: 200 })
    },
  })
  const state = () => slack.state('slack') as ReturnType<SlackChat['state']>
  const roomIn = (id: string): SlackRoom => {
    const found = state().channels.find((one) => one.id === id)
    if (!found) throw new Error(`the made-up Slack has no channel ${id}`)
    return found
  }

  // ── one thing after the other ──────────────────────────────────────────────────────────
  let line: Promise<unknown> = Promise.resolve()
  /** Somebody does something, and this is what Slack sends for it. */
  function does(work: () => Promise<unknown>): Promise<RawEvent> {
    const mine = line.then(async () => {
      inbox = []
      await work()
      const [first, ...also] = inbox
      inbox = []
      if (!first && way === 'line') return { headers: new Headers(), body: new Uint8Array() }
      if (!first) throw new Error('Slack sent nothing for it')
      return also.length === 0 ? first : Object.assign(first, { also })
    })
    line = mine.catch(() => undefined)
    return mine
  }

  const keys = new Map<string, string>()
  const threads = new Map<Spot, string>()
  const written = new Map<string, { channel: string; ts: string }>()
  let n = 0
  async function person(account: Account, stranger?: Written['stranger']): Promise<string> {
    const known = keys.get(account.id)
    if (known) return known
    // the name that people have chosen for themselves is what others see
    const key = [...keys.values()].includes(account.name) ? `${account.name} ${++n}` : account.name
    account.name = key
    const { id } = (await slack.do('slack', 'person', { key, name: account.name, ...(stranger === 'guest' && { guest: true }), ...(stranger === 'bot' && { bot: true }), ...(stranger === 'other_company' && { outside: true }) })) as { id: string }
    keys.set(account.id, key)
    keys.set(id, key)
    account.id = id
    return key
  }
  const nameOf = (account: Account) => keys.get(account.id)!
  async function inRoom(room: Room | null, key: string, id: string): Promise<{ channel?: string }> {
    if (room === null) return {}
    if (!roomIn(room.id).members.includes(id)) await slack.do('slack', 'join', { person: key, channel: room.id })
    return { channel: room.id }
  }
  /** Where a message of the bot in this place stands. */
  const below = (at: Spot): SlackMessage[] => {
    const channel = at.room ? at.room.id : at.id
    const found = state().channels.find((one) => one.id === channel)
    const thread = threads.get(at) ?? [...threads].find(([one]) => one.id === at.id && one.room)?.[1]
    return (found?.messages ?? []).filter((m) => m.bot && !m.deleted && (at.room === null || (thread !== undefined && m.thread === thread)))
  }
  const owns = new Map<string, Spot>()

  return {
    slack,
    kind: SLACK,
    way,
    state,
    keyOf: nameOf,
    caught() {
      const all = inbox
      inbox = []
      return all
    },
    leadsTo: (to) => void (post = to),
    async fields(prepared): Promise<Record<string, string>> {
      await slack.do('slack', 'file', { manifest: JSON.parse(prepared.file!.text) })
      if (way === 'line') {
        await fetch(`${slack.at('api.slack.com')}/apps/${DEV_SLACK_APP.appId}/install`, { method: 'POST', body: new URLSearchParams(), redirect: 'manual' })
        return { botToken: DEV_SLACK_APP.botToken, appToken: DEV_SLACK_APP.appToken }
      }
      const url = `http://127.0.0.1:${door.port}${new URL(prepared.address).pathname}`
      await slack.do('slack', 'app', { request_url: url, interactivity_url: url, commands_url: url })
      return { clientId: DEV_SLACK_APP.clientId, clientSecret: DEV_SLACK_APP.clientSecret, signingSecret: DEV_SLACK_APP.signingSecret }
    },
    at: slack.url,
    async agrees(open) {
      const answer = await fetch(`${open}&as=adam`, { redirect: 'manual' })
      const to = answer.headers.get('location')
      if (!to) throw new Error(`the page of Slack did not send anybody back: ${answer.status} ${await answer.text()}`)
      return to
    },
    async person(name) {
      const account = { id: `new:${name}`, name }
      await person(account)
      return account
    },
    async room(name, isClosed, people) {
      const { id } = (await slack.do('slack', 'channel', { name, private: isClosed, ...(people && { people: ['adam', ...people.map(nameOf)] }) })) as { id: string }
      return { id, name, ...(isClosed ? { isClosed } : {}) }
    },
    async shared(name, people) {
      const { id } = (await slack.do('slack', 'channel', { name, shared: true, people: ['adam', ...people.map(nameOf)] })) as { id: string }
      return { id, name }
    },
    thread: (room, name) => ({ id: `${room.id}/${name}`, room }),
    own(account) {
      const key = keys.get(account.id) ?? account.id
      const found = owns.get(key)
      if (found) return found
      const user = account.id
      // the chat of the bot with one person has no name: it is the one in which only the two are
      const at = {
        get id() {
          return state().channels.find((one) => one.type === 'im' && one.members.includes(user))?.id ?? `nobody has written to ${user}`
        },
        room: null,
      }
      owns.set(key, at)
      return at
    },
    write: ({ by, in: at, text, at: when, key, files = [], aside, stranger }) =>
      does(async () => {
        const who = await person(by, stranger)
        const thread = threads.get(at)
        const place = await inRoom(at.room, who, by.id)
        const said = (await slack.do('slack', 'say', {
          person: who, ...place, text, mention: !aside, ...(thread === undefined ? {} : { thread_ts: thread }), ...(when ? { at: when.toISOString() } : {}),
          ...(files.length > 0 ? { files: files.map(({ name, type, bytes, size }) => ({ name, type, base64: Buffer.from(size === undefined ? bytes : new Uint8Array(size)).toString('base64') })) } : {}),
        })) as { channel: string; ts: string }
        if (at.room && thread === undefined) {
          threads.set(at, said.ts)
          at.id = `${said.channel}/${said.ts}`
        }
        if (key !== undefined) written.set(key, said)
      }),
    press: (by, at, shown, label, inputs) =>
      does(async () => {
        const who = await person(by)
        const button = shown.buttons.find((one) => one.label === label)
        if (!button?.choice) throw new Error(`no button "${label}" that can be pressed: ${shown.buttons.map((one) => one.label).join(', ')}`)
        const place = await inRoom(at.room, who, by.id)
        await slack.do('slack', 'press', { person: who, ...place, ts: shown.id, action_id: `choose:${shown.buttons.indexOf(button)}`, value: button.choice, before: true, ...(inputs ? { inputs: Object.fromEntries(Object.entries(inputs).map(([name, value]) => [`field:${name}`, value])) } : {}) })
      }),
    types: (by, room, text) => does(async () => slack.do('slack', 'command', { person: await person(by), ...(await inRoom(room, await person(by), by.id)), command: '/nexgile', text })),
    edit: ({ by, key, text }) =>
      does(async () => {
        const { channel, ts } = written.get(key)!
        await slack.do('slack', 'edit', { person: await person(by), ...(channel.startsWith('D') ? {} : { channel }), ts, text })
      }),
    erase: ({ by, key }) =>
      does(async () => {
        const { channel, ts } = written.get(key)!
        await slack.do('slack', 'remove', { person: await person(by), ...(channel.startsWith('D') ? {} : { channel }), ts })
      }),
    mark: (by, { in: at, key, mark, stranger }) =>
      does(async () => {
        const { channel, ts } = written.get(key)!
        const who = await person(by, stranger)
        await inRoom(at.room, who, by.id)
        await slack.do('slack', 'react', { person: who, channel, ts, reaction: mark })
      }),
    program: (name, room, { key, ...said }) =>
      does(async () => {
        const sent = (await slack.do('slack', 'program', { name, channel: room.id, ...said })) as { channel: string; ts: string }
        if (key !== undefined) written.set(key, sent)
      }),
    async moves(account, room, isIn, stranger) {
      await slack.do('slack', 'join', { person: await person(account, stranger), channel: room.id, ...(isIn ? {} : { leave: true }) })
    },
    added: (room) => does(() => slack.do('slack', 'invite', { person: 'adam', channel: room.id })),
    async opens(room, isClosed = false) {
      await slack.do('slack', 'open', { channel: room.id, ...(isClosed ? { undo: true } : {}) })
    },
    removed: (room) => does(() => slack.do('slack', 'invite', { person: 'adam', channel: room.id, remove: true })),
    renamed: ({ id, name, isArchived }) => does(() => (isArchived === undefined ? slack.do('slack', 'rename', { channel: id, name }) : slack.do('slack', 'archive', { channel: id, ...(isArchived ? {} : { undo: true }) }))),
    forged: ({ headers, body }) => ({ headers: new Headers({ ...Object.fromEntries(headers), 'x-slack-signature': `v0=${'0'.repeat(64)}` }), body }),
    shown: (at) => below(at).map(shownOf),
    under(room, { id }) {
      const at = { id: `${room.id}/${id}`, room }
      threads.set(at, id)
      return at
    },
    begun: (room) => roomIn(room.id).messages.filter((m) => m.bot && !m.deleted && m.only === null && (m.thread === null || m.thread === m.ts)).map(shownOf),
    fail(...problems) {
      for (const problem of problems) {
        const fault = FAULTS[problem]
        if (!fault) throw new Error(`the made-up Slack has no fault for ${problem}`)
        slack.fault({ fault, service: 'slack', path: '/api/chat.' })
      }
    },
    // whether the bot is in a channel is known there
    without: () => undefined,
    count: () => state().channels.reduce((sum, { messages }) => sum + messages.filter((m) => m.bot && !m.deleted).length, 0),
    async rest() {
      await slack.settle(0)
      while (strays.size > 0) await Promise.all(strays)
    },
    async stop() {
      await line
      await door.stop(true)
      await apps.stop()
    },
  }
}
