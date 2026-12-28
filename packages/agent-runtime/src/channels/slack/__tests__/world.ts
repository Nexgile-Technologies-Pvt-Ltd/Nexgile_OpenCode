/** The desk of `channels/__tests__/world.ts` with the bot for Slack, against the made-up Slack of `infra/dev`, over HTTP in both directions, or over a line that the bot opens. */
import { DEV_SLACK_APP, type FakeApps, PEOPLE, slackUser, startFakeApps, type World } from '../../../../../../infra/dev/fake-apps.ts'
import { setChannels } from '../../../store/index.ts'
import { type ChannelWorld, channelWorld } from '../../__tests__/world.ts'
import { ChannelProblem } from '../../channel.ts'
import type { ChannelDesk, ChannelDeskDeps, ChannelOfArea } from '../../desk.ts'
import { greets, RIGHTS, type SlackBot, SlackChannel } from '../index.ts'

export const TEAM = 'T0MADEUPTM'
const personOf = (key: string) => PEOPLE.find((one) => one.key === key)!
/** `U0…`: a made-up person, as Slack names them. */
export const userOf = (key: string): string => slackUser(personOf(key))
/** The same as a channel writes it. */
export const outsideOf = (key: string): string => `${TEAM}/${userOf(key)}`

export interface Shown {
  ts: string
  user: string
  bot: boolean
  text: string
  blocks: Array<Record<string, any>> | null
  thread: string | null
  files: string[]
  edited: string | null
  deleted: boolean
  /** Only this person sees it. */
  only: string | null
}

export interface SlackWorld extends Pick<ChannelWorld, 'sql' | 't' | 'clock' | 'talks' | 'logged' | 'give' | 'approvals' | 'questions' | 'newRun'> {
  slack: World
  channel: SlackChannel
  desk: ChannelDesk
  /** The statuses with which the address for events has answered. */
  heard: number[]
  /** What was asked of Slack, `chat.postMessage`, and the values of the call. */
  asked: Array<{ method: string; values: Record<string, string> }>
  /** Slack answers this in place of its own answer. */
  instead: ((address: string, init: RequestInit) => Response | Promise<Response | null> | null) | null
  /** Where Slack sends its events. */
  url: string
  /** Somebody does something in Slack, and everything that is due is done. */
  do(command: string, input: object): Promise<any>
  round(): Promise<void>
  /** Everything in a place: `dm/mia`, `finance`. */
  in(place: string): Shown[]
  /** What the bot has said there. */
  said(place: string): string[]
  last(place: string): Shown
  /** What stands on the page of the bot for somebody, and the words on it. */
  home(person: string): { blocks: Array<Record<string, any>>; words: string[] } | null
  /** Mia, who is Ada here, by the link. */
  link(person: string, as: string): Promise<void>
  another(more: Partial<SlackBot>, of?: Partial<ChannelOfArea>, deps?: Partial<ChannelDeskDeps>): void
  /** The page of the app in Slack, as an administrator fills it in after it was made with our file. */
  setUp(more?: object): Promise<void>
  drop(): Promise<void>
}

/** What a person reads in blocks, one text for each. Buttons are no words. */
export const wordsIn = (blocks: ReadonlyArray<Record<string, any>>): string[] =>
  blocks.flatMap(({ type, text, elements }) => {
    if (type === 'markdown') return [text as string]
    if (type === 'header') return [text.text as string]
    if (type === 'context') return [elements.map((one: { text: string }) => one.text).join('')]
    if (type === 'rich_text') return [elements.flatMap((section: { elements: Array<{ text: string; url?: string }> }) => section.elements.map((one) => (one.url === undefined ? one.text : `${one.text}<${one.url}>`))).join('')]
    return []
  })
export const words = ({ text, blocks, files }: Shown): string => [...(blocks && blocks.length > 0 ? wordsIn(blocks) : [text]), ...files.map((name) => `[${name}]`)].filter((one) => one !== '' && one !== '…').join(' | ')
export const buttonsIn = (blocks: ReadonlyArray<Record<string, any>> | null): Array<{ action_id: string; text: { text: string }; url?: string; value?: string }> => (blocks ?? []).flatMap(({ type, elements }) => (type === 'actions' ? elements : []))

export async function slackWorld(): Promise<SlackWorld> {
  const w = await channelWorld()
  await w.t.store.inArea('finance', (tx) => setChannels(tx, ['slack'], w.clock.now()))
  const apps: FakeApps = await startFakeApps({ port: 0, now: w.clock.now })
  const slack = apps.openWorld()
  slack.limits(false)
  const heard: number[] = []
  const asked: SlackWorld['asked'] = []
  const bot: SlackBot = {
    botToken: () => Promise.resolve(DEV_SLACK_APP.botToken), signingSecret: () => Promise.resolve(DEV_SLACK_APP.signingSecret), appToken: () => Promise.resolve(DEV_SLACK_APP.appToken),
    isOverSocket: false, shared: [], mostOfAFile: 1000,
  }
  const channelOf = (more: Partial<SlackBot>) =>
    new SlackChannel({ ...bot, ...more }, {
      now: w.clock.now, at: slack.url, socket: (address) => new WebSocket(address),
      fetch: async (address, init) => {
        const { host, method } = /^\/(?<host>[^/]+)(?:\/api)?\/(?<method>[^?]*)/.exec(String(address).slice(slack.url.length))!.groups as { host: string; method: string }
        asked.push({ method: host === 'slack.com' ? method : host, values: init?.body instanceof URLSearchParams ? Object.fromEntries(init.body) : {} })
        return (await world.instead?.(String(address), init ?? {})) ?? fetch(address, init)
      },
    })
  const deskOf = (channel: SlackChannel, of: Partial<ChannelOfArea> = {}, deps: Partial<ChannelDeskDeps> = {}) => w.newDesk({ channels: new Map([['finance', [{ channel, agents: ['help.desk'], inChannels: true, ...of }]]]), ...deps })
  const channel = channelOf({})
  const door = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const raw = { headers: request.headers, body: new Uint8Array(await request.arrayBuffer()) }
      const greeting = greets(raw)
      if (greeting !== null) return new Response(greeting)
      const taken = await world.desk.take('finance', 'slack', raw).catch((err: unknown) => {
        if (!(err instanceof ChannelProblem)) console.error(err)
        return { kind: 'failed' as const }
      })
      const status = taken.kind === 'not_proven' ? 401 : taken.kind === 'failed' ? 503 : 200
      heard.push(status)
      return new Response(null, { status })
    },
  })
  const url = `http://127.0.0.1:${door.port}/`
  const world: SlackWorld = {
    ...w, slack, channel, desk: deskOf(channel), heard, asked, url, instead: null,
    another(more, of, deps) {
      world.channel = channelOf(more)
      world.desk = deskOf(world.channel, of, deps)
    },
    async round() {
      for (let i = 0; i < 5; i++) {
        await world.desk.round()
        await slack.settle(1000)
      }
    },
    async do(command, input) {
      const answer = await slack.do('slack', command, input as Record<string, unknown>)
      await world.round()
      return answer
    },
    in(place) {
      const [kind, person] = place.split('/')
      const all = slack.state('slack').channels as Array<{ name: string; type: string; members: string[]; messages: Shown[] }>
      return (kind === 'dm' ? all.find(({ type, members }) => type === 'im' && members.includes(userOf(person!))) : all.find(({ name }) => name === place))?.messages ?? []
    },
    said: (place) => world.in(place).filter(({ bot: isBot, deleted }) => isBot && !deleted).map(words),
    last: (place) => world.in(place).filter(({ bot: isBot }) => isBot).at(-1)!,
    home(person) {
      const view = slack.state('slack').homes[userOf(person)] as { blocks: Array<Record<string, any>> } | undefined
      return view ? { blocks: view.blocks, words: wordsIn(view.blocks) } : null
    },
    async link(person, as) {
      await world.do('say', { person, text: 'Hello' })
      const [button] = buttonsIn(world.last(`dm/${person}`).blocks)
      const claimed = await world.desk.links.claim('finance', new URL(button!.url!).searchParams.get('link')!, as)
      if (claimed.kind !== 'claimed') throw new Error(claimed.kind)
      // the greeting is no question of the test
      await w.sql`update channel_events set state = 'done', next_at = null, content = null, key_id = null, ended_at = received_at, result = 'not_linked' where state = 'asked' and turn is null`
      await world.do('say', { person, text: claimed.code })
    },
    async setUp(more = {}) {
      await slack.do('slack', 'app', { request_url: url, interactivity_url: url, commands_url: url, scopes: [...RIGHTS], ...more })
    },
    async drop() {
      await door.stop(true)
      await apps.stop()
      await w.drop()
    },
  }
  await world.setUp()
  return world
}
