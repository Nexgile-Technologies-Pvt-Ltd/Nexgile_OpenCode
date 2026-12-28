/** The desk of `channels/__tests__/world.ts` with the bot for Telegram, against the made-up Telegram of `infra/dev`, over HTTP in both directions. */
import { DEV_TELEGRAM_BOT, type FakeApps, PEOPLE, startFakeApps, telegramUser, type World } from '../../../../../../infra/dev/fake-apps.ts'
import { setChannels } from '../../../store/index.ts'
import { type ChannelWorld, channelWorld } from '../../__tests__/world.ts'
import type { ChannelDesk, ChannelDeskDeps, ChannelOfArea } from '../../desk.ts'
import { type TelegramBot, TelegramChannel } from '../index.ts'

/** The number of a made-up person, which is that of their chat with the bot too. */
export const numberOf = (key: string): string => String(telegramUser(PEOPLE.find((one) => one.key === key)!))
export const GROUP = '-1001700000001'

export interface Shown {
  id: number
  chat: number
  bot: boolean
  text: string
  entities: Array<{ type: string; offset: number; length: number; url?: string }>
  file: string | null
  keyboard: Array<Array<{ text: string; url?: string; callback_data?: string }>> | null
  edited: number | null
  deleted: boolean
}

export interface TelegramWorld extends Pick<ChannelWorld, 'sql' | 't' | 'clock' | 'talks' | 'logged' | 'give' | 'approvals' | 'questions' | 'newRun'> {
  telegram: World
  channel: TelegramChannel
  desk: ChannelDesk
  /** What the address for events has answered. */
  heard: Array<{ status: number; body: string }>
  /** What was asked of Telegram, `sendMessage`, and the values of the call. */
  asked: Array<{ method: string; values: Record<string, any> }>
  /** Telegram answers this in place of its own answer. */
  instead: ((method: string) => Response | Promise<Response | null> | null) | null
  /** Where Telegram sends its events. */
  url: string
  /** Somebody does something in Telegram, and everything that is due is done. */
  do(command: string, input: object): Promise<any>
  round(): Promise<void>
  /** Everything in the chat with this person, or in the group. */
  in(chat: string): Shown[]
  /** What the bot has said there. */
  said(chat: string): string[]
  last(chat: string): Shown
  /** Mia, who is Ada here, by the link. */
  link(person: string, as: string): Promise<void>
  another(more?: Partial<TelegramBot>, of?: Partial<ChannelOfArea>, deps?: Partial<ChannelDeskDeps>): void
  drop(): Promise<void>
}

export async function telegramWorld(): Promise<TelegramWorld> {
  const w = await channelWorld()
  await w.t.store.inArea('finance', (tx) => setChannels(tx, ['telegram'], w.clock.now()))
  const apps: FakeApps = await startFakeApps({ port: 0, now: w.clock.now })
  const telegram = apps.openWorld()
  telegram.limits(false)
  const [heard, asked]: [TelegramWorld['heard'], TelegramWorld['asked']] = [[], []]
  const door = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const taken = await world.desk.take('finance', 'telegram', { headers: request.headers, body: new Uint8Array(await request.arrayBuffer()) }).catch(() => ({ kind: 'failed' as const }))
      const [status, body] = [taken.kind === 'not_proven' ? 401 : taken.kind === 'failed' ? 503 : 200, taken.kind === 'answer' ? taken.body : '']
      heard.push({ status, body })
      return new Response(body, { status, headers: { 'content-type': 'application/json' } })
    },
  })
  const url = `http://127.0.0.1:${door.port}/`
  const channelOf = (more: Partial<TelegramBot> = {}) =>
    new TelegramChannel({ token: () => Promise.resolve(DEV_TELEGRAM_BOT.token), address: url, mostOfAFile: 1000, ...more }, {
      at: telegram.url,
      fetch: async (address, init) => {
        const method = String(address).split('/').at(-1)!
        asked.push({ method, values: init?.body instanceof FormData ? Object.fromEntries([...init.body.keys()].map((key) => [key, (init.body as FormData).get(key)])) : typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, any>) : {} })
        return (await world.instead?.(method)) ?? fetch(address, init)
      },
    })
  const deskOf = (channel: TelegramChannel, of: Partial<ChannelOfArea> = {}, deps: Partial<ChannelDeskDeps> = {}) => w.newDesk({ channels: new Map([['finance', [{ channel, agents: ['help.desk'], ...of }]]]), ...deps })
  const channel = channelOf()
  const world: TelegramWorld = {
    ...w, telegram, channel, desk: deskOf(channel), heard, asked, url, instead: null,
    another(more, of, deps) {
      world.channel = channelOf(more)
      world.desk = deskOf(world.channel, of, deps)
    },
    async round() {
      for (let i = 0; i < 5; i++) {
        await world.desk.round()
        await telegram.settle(1000)
      }
    },
    async do(command, input) {
      const answer = await telegram.do('telegram', command, input as Record<string, unknown>)
      await world.round()
      return answer
    },
    in: (chat) => (telegram.state('telegram').messages as Shown[]).filter((one) => String(one.chat) === (chat === 'group' ? GROUP : numberOf(chat)) && !one.deleted),
    said: (chat) => world.in(chat).filter(({ bot }) => bot).map(({ text, file }) => (file === null ? text : `[${file}]`)),
    last: (chat) => world.in(chat).filter(({ bot }) => bot).at(-1)!,
    async link(person, as) {
      await world.do('start', { person })
      const token = new URL(world.last(person).keyboard![0]![0]!.url!).searchParams.get('link')!
      const claimed = await world.desk.links.claim('finance', token, as)
      if (claimed.kind !== 'claimed') throw new Error(claimed.kind)
      // the greeting is no question of the test
      await w.sql`update channel_events set state = 'done', next_at = null, content = null, key_id = null, ended_at = received_at, result = 'not_linked' where state = 'asked' and turn is null`
      await world.do('say', { person, text: claimed.code })
    },
    async drop() {
      await door.stop(true)
      await apps.stop()
      await w.drop()
    },
  }
  return world
}
