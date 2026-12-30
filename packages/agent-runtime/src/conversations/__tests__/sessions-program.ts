/** A program that brings the conversations of `finance` to Vertex AI Sessions until somebody kills it (`sessions-killed.integration.ts`). */
import { MemoryCarrier, MemoryServices, ServiceIdentities } from '../../agent-memory/index.ts'
import { systemClock } from '../../clock/index.ts'
import { KEYS } from '../../runs/__tests__/world.ts'
import { FolderObjects, openStore } from '../../store/index.ts'
import { OutsideTalks } from '../index.ts'
import { TalkTexts } from '../texts.ts'
import { clockFrom } from './sessions-world.ts'

const { url, folder, clock: given, env } = JSON.parse(process.env.CARRIER!) as { url: string; folder: string; clock: Parameters<typeof clockFrom>[0]; env: Record<string, string> }
const clock = clockFrom(given)
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 10 })
const forOutside = async (_area: string, text: string) => text
const services = new MemoryServices({ store, clock, keys: KEYS, fetch, identities: new ServiceIdentities({ fetch, clock: systemClock, env }), isOn: () => true, forOutside, key: async () => '' })
const carrier = new MemoryCarrier({
  store, clock, services, forOutside, talks: new OutsideTalks({ store, clock, keys: KEYS, texts: new TalkTexts(store.objects), forOutside }),
  areas: () => ['finance'], isStopped: async () => false, onOver: async () => {}, onReplaced: async () => {}, onError: (_area, error) => console.error(error),
})
console.log('ready')
await carrier.run(new AbortController().signal)
