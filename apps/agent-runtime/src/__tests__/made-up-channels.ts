/** Channels for tests: a chat program that lies in memory, in which two agents answer. */
import type { RawEvent } from '@nexgile/agent-runtime/channels'
import { MadeUpChannel, MadeUpTalks } from '@nexgile/agent-runtime/channels/testing'
import { DEV_ENTRA, DEV_SLACK_APP, DEV_TELEGRAM_BOT } from '../../../../infra/dev/fake-apps.ts'
import { getChannelPerson, linkChannelPerson, listAreaPeople, seeChannelPerson } from '@nexgile/agent-runtime/store'
import type { ChannelsOf } from '../channels-part.ts'
import type { Program } from '../program.ts'

export interface MadeUpChannels extends ChannelsOf {
  areas: Map<string, Array<{ channel: MadeUpChannel; agents: string[] }>>
  talks: MadeUpTalks
  chat: MadeUpChannel
}

/** What each area has. `finance` has the chat program, and no other area has one. */
const ONE = { finance: [['chat']] } as const
type Areas = Readonly<Record<string, ReadonlyArray<readonly [kind: string, title?: string]>>>

/** The first channel of all areas is `chat`. */
export function madeUpChannels(areas: Areas = ONE): MadeUpChannels {
  const all = new Map(Object.entries(areas).map(([area, channels]) => [area, channels.map(([kind, title]) => ({ channel: new MadeUpChannel(kind, 'a made-up secret for the made-up chat program', () => new Date(), title), agents: ['help.desk', 'refunds.agent'] }))]))
  return { chat: [...all.values()].flat()[0]!.channel, talks: new MadeUpTalks(), areas: all }
}

/** The settings with channels switched on in `finance`. */
export const withChannels = (text: string): string => text.replace('    name: Finance\n', '$&    features: [channels]\n')

/** What the chat program sends to the Runtime. */
export const sendEvent = (program: Program, { headers, body }: RawEvent, { place = 'finance', channel = 'chat', type = 'application/json' } = {}): Promise<Response> =>
  fetch(`${program.url}/api/v1/channels/${channel}/${place}`, { method: 'POST', headers: { ...Object.fromEntries(headers), 'content-type': type }, body: Uint8Array.from(body) })

/** Somebody who has written to the bot. `person`: whom they are linked with, if they are. */
export async function seenThere({ runtime: { store, clock } }: Program, more: { name?: string; person?: string; at?: Date; area?: string; kind?: string } = {}): Promise<string> {
  const { name = 'Mia M.', person, at = clock.now(), area = 'finance', kind = 'chat' } = more
  const id = Bun.randomUUIDv7()
  return store.inArea(area, async (tx) => {
    await seeChannelPerson(tx, { id, kind, outsideId: `T1/${id}`, name, privatePlace: `dm:T1/${id}`, at })
    if (person) await linkChannelPerson(tx, id, person, at)
    return (await getChannelPerson(tx, id))!.id
  })
}

/** What an administrator writes on the page of Microsoft Teams. */
export const TEAMS = { appId: DEV_ENTRA.bot.clientId, tenant: DEV_ENTRA.tenantId, name: 'Finance agents', agents: ['helpdesk.refunds'] }

/** The address of this channel on the page, where it is set up with a secret. */
export async function teamsThere({ runtime: { savedChannels, areaSettings, store } }: Program): Promise<string> {
  const by = (await store.inArea('finance', (tx) => listAreaPeople(tx)))[0]!.id
  if (Object.keys(areaSettings.of('finance', 'channels')).length === 0) await savedChannels.save('finance', { kind: 'teams', settings: TEAMS, secrets: {}, replaces: null, reason: 'For a test', by })
  await savedChannels.putSecret('finance', 'teams', 'secret', 'a-made-up-secret', by)
  return '/api/v1/areas/finance/channels/teams'
}

/** What an administrator writes on the page of Slack, and the secrets of the made-up app. */
export const SLACK = { name: 'Finance agents', agents: ['helpdesk.refunds'], inChannels: true }
export const SLACK_SECRETS = { botToken: DEV_SLACK_APP.botToken, signingSecret: DEV_SLACK_APP.signingSecret }

/** What an administrator writes on the page of Telegram, and the token of the made-up bot. */
export const TELEGRAM = { agents: ['helpdesk.refunds'] }
export const TELEGRAM_SECRETS = { botToken: DEV_TELEGRAM_BOT.token }
