/** The desk of `channels/__tests__/world.ts` with the bot for Microsoft Teams, against the made-up Teams of `infra/dev`, over HTTP in both directions. */
import { $ } from 'bun'
import { DEV_ENTRA, entraId, type FakeApps, PEOPLE, startFakeApps, type World } from '../../../../../../infra/dev/fake-apps.ts'
import { setChannels } from '../../../store/index.ts'
import { type ChannelWorld, channelWorld } from '../../__tests__/world.ts'
import { ChannelProblem } from '../../channel.ts'
import type { ChannelDesk, ChannelDeskDeps, ChannelOfArea } from '../../desk.ts'
import { type TeamsBot, TeamsChannel } from '../index.ts'

export const [APP, TENANT] = [DEV_ENTRA.bot.clientId, DEV_ENTRA.tenantId]
/** The number of a made-up person in the made-up Microsoft Entra, as a channel writes it. */
export const directoryOf = (person: string): string => `${TENANT}/${entraId(PEOPLE.find(({ key }) => key === person)!)}`

export interface Shown {
  id: string
  from: string
  text: string
  attachments?: Array<{ contentType: string; name?: string; contentUrl?: string; content: any }>
  entities?: any[]
  root: string
  edited: boolean
  deleted?: boolean
  /** What the app of the person did with a card for the sign-in. */
  client?: string
}

export interface TeamsWorld extends Pick<ChannelWorld, 'sql' | 't' | 'clock' | 'talks' | 'logged' | 'give' | 'approvals' | 'questions' | 'newRun'> {
  teams: World
  bot: TeamsBot
  channel: TeamsChannel
  desk: ChannelDesk
  /** The statuses with which the address for events has answered. */
  heard: number[]
  /** What was asked of Microsoft, `POST /emea/…/activities`. */
  asked: string[]
  /** Microsoft answers this in place of its own answer. */
  instead: ((address: string, init: RequestInit) => Response | null) | null
  /** Somebody does something in Teams, and everything that is due is done. */
  do(command: string, input: object): Promise<any>
  round(): Promise<void>
  /** Everything in a place: `personal/mia`, `Refunds`, `Finance/General`. */
  in(place: string): Shown[]
  /** What the bot has said there, with the text of its cards. */
  said(place: string): string[]
  last(place: string): Shown
  /** Mia, who is Ada here, by the link. */
  link(person: string, as: string): Promise<void>
  another(more: Partial<TeamsBot>, of?: Partial<ChannelOfArea>, deps?: Partial<ChannelDeskDeps>): void
  drop(): Promise<void>
}

/** A certificate for the bot with its key, as PEM. */
export const certificate = async (): Promise<string> => $`openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=bot -keyout - -out - 2>/dev/null`.text()

const wordsOf = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(wordsOf)
  if (typeof value !== 'object' || value === null) return []
  const { text, inlines, ...rest } = value as { text?: unknown; inlines?: Array<{ text: string }> }
  return [...(typeof text === 'string' ? [text] : []), ...(inlines ? [inlines.map((run) => run.text).join('')] : []), ...['body', 'items', 'columns', 'rows', 'cells'].flatMap((name) => wordsOf((rest as Record<string, unknown>)[name]))]
}
/** What a person reads in a message of the bot. */
export const words = ({ text, attachments = [] }: Shown): string => [text, ...attachments.flatMap(({ contentType, name, content }) => (contentType.includes('card.file') ? [`[${name}]`] : wordsOf(content)))].filter((one) => one !== '').join(' | ')

export async function teamsWorld(): Promise<TeamsWorld> {
  const w = await channelWorld()
  await w.t.store.inArea('finance', (tx) => setChannels(tx, ['teams'], w.clock.now()))
  const apps: FakeApps = await startFakeApps({ port: 0, now: w.clock.now })
  const teams = apps.openWorld()
  teams.limits(false)
  const [heard, asked]: [number[], string[]] = [[], []]
  const bot: TeamsBot = {
    appId: APP, tenant: TENANT, name: 'Finance agents', knowsPeople: false, mostOfAFile: 1000,
    secret: () => Promise.resolve(DEV_ENTRA.bot.clientSecret), certificate: () => Promise.resolve(null),
  }
  const channelOf = (more: Partial<TeamsBot>) =>
    new TeamsChannel({ ...bot, ...more }, {
      now: w.clock.now, at: teams.url,
      fetch: async (address, init) => {
        asked.push(`${init?.method ?? 'GET'} ${String(address).slice(teams.url.length)}`)
        return world.instead?.(String(address), init ?? {}) ?? fetch(address, init)
      },
    })
  const deskOf = (channel: TeamsChannel, of: Partial<ChannelOfArea> = {}, deps: Partial<ChannelDeskDeps> = {}) => w.newDesk({ channels: new Map([['finance', [{ channel, agents: ['help.desk'], ...of }]]]), ...deps })
  const channel = channelOf({})
  const world: TeamsWorld = {
    ...w, teams, bot, channel, desk: deskOf(channel), heard, asked, instead: null,
    another(more, of, deps) {
      world.channel = channelOf(more)
      world.desk = deskOf(world.channel, of, deps)
    },
    async round() {
      for (let i = 0; i < 5; i++) {
        await world.desk.round()
        await teams.settle()
      }
    },
    async do(command, input) {
      const answer = await teams.do('teams', command, input as Record<string, unknown>)
      await world.round()
      return answer
    },
    in(place) {
      const [kind, person] = place.split('/')
      const all = teams.state('teams').conversations as Array<{ name: string; person: string | null; messages: Shown[] }>
      return (kind === 'personal' ? all.find((one) => one.person === person) : all.find(({ name }) => name === place))?.messages ?? []
    },
    said: (place) => world.in(place).filter(({ from, deleted }) => from === 'bot' && !deleted).map(words),
    last: (place) => world.in(place).filter(({ from }) => from === 'bot').at(-1)!,
    async link(person, as) {
      await world.do('say', { person, text: 'Hello' })
      const [button] = world.last(`personal/${person}`).attachments![0]!.content.actions as Array<{ url: string }>
      const claimed = await world.desk.links.claim('finance', new URL(button!.url).searchParams.get('link')!, as)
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
  const door = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const taken = await world.desk.take('finance', 'teams', { headers: request.headers, body: new Uint8Array(await request.arrayBuffer()) }).catch((err: unknown) => {
        if (!(err instanceof ChannelProblem)) console.error(err)
        return { kind: 'failed' as const }
      })
      const status = taken.kind === 'not_proven' ? 401 : taken.kind === 'failed' ? 503 : taken.kind === 'answer' ? (taken.status ?? 200) : 200
      heard.push(status)
      return new Response(taken.kind === 'answer' ? taken.body : null, { status, headers: taken.kind === 'answer' ? { 'content-type': taken.type } : {} })
    },
  })
  await teams.do('teams', 'bot', { messaging_endpoint: `http://127.0.0.1:${door.port}/` })
  return world
}
