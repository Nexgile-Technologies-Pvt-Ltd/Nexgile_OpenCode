/** Channels for tests: a chat program that lies in memory, in which two agents answer. */
import type { RawEvent } from '@nexgile/agent-runtime/channels'
import { MadeUpChannel, MadeUpTalks } from '@nexgile/agent-runtime/channels/testing'
import { getChannelPerson, linkChannelPerson, seeChannelPerson } from '@nexgile/agent-runtime/store'
import type { ChannelsOf } from '../channels-part.ts'
import type { Program } from '../program.ts'

export interface MadeUpChannels extends ChannelsOf {
  areas: Map<string, Array<{ channel: MadeUpChannel; agents: string[] }>>
  talks: MadeUpTalks
  chat: MadeUpChannel
}

/** `finance` has the chat program, and no other area has one. */
export function madeUpChannels(now: () => Date = () => new Date()): MadeUpChannels {
  const chat = new MadeUpChannel('chat', 'a made-up secret for the made-up chat program', now)
  const talks = new MadeUpTalks()
  return { chat, talks, areas: new Map([['finance', [{ channel: chat, agents: ['help.desk', 'refunds.agent'] }]]]) }
}

/** What the chat program sends to the Runtime. */
export const sendEvent = (program: Program, { headers, body }: RawEvent, { place = 'finance', channel = 'chat', type = 'application/json' } = {}): Promise<Response> =>
  fetch(`${program.url}/api/v1/channels/${channel}/${place}`, { method: 'POST', headers: { ...Object.fromEntries(headers), 'content-type': type }, body: Uint8Array.from(body) })

/** Somebody who has written to the bot. `person`: whom they are linked with, if they are. */
export async function seenThere({ runtime: { store, clock } }: Program, more: { name?: string; person?: string; at?: Date; area?: string } = {}): Promise<string> {
  const { name = 'Mia M.', person, at = clock.now(), area = 'finance' } = more
  const id = Bun.randomUUIDv7()
  return store.inArea(area, async (tx) => {
    await seeChannelPerson(tx, { id, kind: 'chat', outsideId: `T1/${id}`, name, privatePlace: `dm:T1/${id}`, at })
    if (person) await linkChannelPerson(tx, id, person, at)
    return (await getChannelPerson(tx, id))!.id
  })
}
