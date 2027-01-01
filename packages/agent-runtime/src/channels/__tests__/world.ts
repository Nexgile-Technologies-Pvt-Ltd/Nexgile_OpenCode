/** The small company of the inbox (`people/__tests__/world.ts`) with a chat program in which its people write, and agents that answer. */
import { peopleWorld, type PeopleWorld } from '../../people/__tests__/world.ts'
import { setChannels } from '../../store/index.ts'
import type { ChannelEvent } from '../../chat/index.ts'
import { ChannelDesk, type ChannelDeskDeps, type TakenEvent } from '../desk.ts'
import { MadeUpChannel, MadeUpTalks } from '../testing/index.ts'

export const KEYS = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
export const SECRET = 'a made-up secret for the made-up chat program'

export interface ChannelWorld extends Omit<PeopleWorld, 'drop'> {
  chat: MadeUpChannel
  other: MadeUpChannel
  talks: MadeUpTalks
  desk: ChannelDesk
  logged: Array<{ event: string; details: Record<string, string | number | null> }>
  /** Another program with the same database. */
  newDesk(more?: Partial<ChannelDeskDeps>): ChannelDesk
  /** Somebody writes, and everything that is due is done. */
  write(event: Partial<ChannelEvent>, on?: MadeUpChannel): Promise<TakenEvent>
  /** Mia writes, opens the link, signs in as `person` and writes the number. What she wrote first is not answered here. */
  link(person: string, event?: Partial<ChannelEvent>, on?: MadeUpChannel): Promise<void>
  tokenIn(place: string, on?: MadeUpChannel): string
  drop(): Promise<void>
}

export async function channelWorld(options: { connections?: number } = {}): Promise<ChannelWorld> {
  const w = await peopleWorld(options)
  const [chat, other] = ['chat', 'other'].map((kind) => new MadeUpChannel(kind, SECRET, w.clock.now)) as [MadeUpChannel, MadeUpChannel]
  const talks = new MadeUpTalks()
  const logged: ChannelWorld['logged'] = []
  for (const area of ['finance', 'sales']) await w.t.store.inArea(area, (tx) => setChannels(tx, ['chat', 'other'], w.clock.now()))
  const newDesk = (more: Partial<ChannelDeskDeps> = {}) =>
    new ChannelDesk({
      store: w.t.store, clock: { now: w.clock.now, waitUntil: () => Bun.sleep(5) }, keys: KEYS, talks, address: 'https://agents.acme.test', log: { warn: (event, details) => void logged.push({ event, details }) },
      channels: new Map([['finance', [chat, other].map((channel) => ({ channel, agents: ['help.desk', 'refunds.agent'] }))]]), ...more,
    })
  const desk = newDesk()
  let count = 0
  const world: ChannelWorld = {
    ...w, chat, other, talks, desk, logged, newDesk,
    async write(event, on = chat) {
      const taken = await desk.take('finance', on.kind, on.event({ key: `e${(count += 1)}`, ...event }))
      await desk.round()
      return taken
    },
    tokenIn(place, on = chat) {
      const link = on.sent.filter((one) => one.place === place).flatMap(({ message }) => message.buttons ?? []).at(-1)
      return new URL((link as { link: string }).link).searchParams.get('link')!
    },
    async link(person, event = {}, on = chat) {
      await world.write({ text: 'Hello', ...event }, on)
      await w.sql`update channel_events set state = 'done', next_at = null, content = null, key_id = null, ended_at = received_at, result = 'not_linked' where state = 'asked' and turn is null`
      const from = event.person?.id ?? 'T1/mia'
      const claimed = await desk.links.claim('finance', world.tokenIn(`dm:${from}`, on), person)
      if (claimed.kind !== 'claimed') throw new Error(claimed.kind)
      await world.write({ ...event, text: claimed.code, place: { id: `dm:${from}`, isPrivate: true } }, on)
    },
    drop: () => w.drop(),
  }
  return world
}
