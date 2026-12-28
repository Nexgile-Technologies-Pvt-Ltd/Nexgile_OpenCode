/** A program that works at the desk of the channels until somebody kills it (`killed.integration.ts`). Its chat program and its agents are in the program that started it. */
import { pause, systemClock } from '../../clock/index.ts'
import { FolderObjects, openStore } from '../../store/index.ts'
import { ChannelProblem, type Channel } from '../channel.ts'
import { ChannelDesk } from '../desk.ts'
import type { Talks } from '../talks.ts'

const { url, folder, server, leaseMs } = JSON.parse(process.env.DESK!) as { url: string; folder: string; server: string; leaseMs: number }

const ask = async <T>(what: string, body: object): Promise<T> => {
  const response = await fetch(`${server}/${what}`, { method: 'POST', body: JSON.stringify(body) })
  if (!response.ok) throw new ChannelProblem('away', `status_${response.status}`)
  return (await response.json()) as T
}

const channel: Channel = {
  kind: 'chat', title: 'Made-up chat',
  check: () => Promise.resolve('wrong'),
  read: () => ({ kind: 'nothing' }),
  parts: (message) => [message],
  answer: async (place, message, key) => (await ask<{ id: string }>('answer', { place, message, key })).id,
  change: async (place, id, message) => void (await ask('change', { place, id, message })),
  sendFile: () => Promise.reject(new Error('no files here')),
  openPrivate: (person) => Promise.resolve(`dm:${person}`),
  find: async (place, key) => (await ask<{ id: string | null }>('find', { place, key })).id,
  about: () => Promise.resolve({ bot: 'Bot', place: 'acme-dev' }),
}
const talks: Talks = {
  agents: () => Promise.resolve([{ id: 'help.desk', title: 'Help desk' }]),
  say: ({ key, text, conversation, seenBy }) => ask('say', { key, text, conversation, seenBy }),
  turn: (_area, at) => ask('turn', at),
  stop: () => Promise.resolve(false),
  file: () => Promise.resolve(null),
}

const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 10 })
const desk = new ChannelDesk({
  store, clock: systemClock, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }, talks, address: 'https://agents.acme.test', leaseMs,
  channels: new Map([['finance', [{ channel, agents: ['help.desk'] }]]]), log: { warn: () => {} },
})
console.log('ready')
await Promise.race([desk.run(new AbortController().signal), pause(systemClock, 120_000)])
process.exit(0)
