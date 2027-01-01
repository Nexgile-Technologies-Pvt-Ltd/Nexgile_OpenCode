/** A program that brings the memory of `finance` to its service until somebody kills it (`killed.integration.ts`). */
import type { RuntimeKeys } from '../../../record/index.ts'
import { FolderObjects, openStore } from '../../../store/index.ts'
import { dropServiceKey, MemoryCarrier, MemoryServices, ServiceIdentities } from '../../index.ts'
import { fastClock } from './world.ts'

const { url, folder, clock: given, key } = JSON.parse(process.env.CARRIER!) as { url: string; folder: string; clock: Parameters<typeof fastClock>[0]; key: string }
const clock = fastClock(given)
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 10 })
const keys: RuntimeKeys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
const forOutside = async (_area: string, text: string) => text
const services = new MemoryServices({ store, clock, keys, fetch, isOn: () => true, forOutside, key: async () => key, identities: new ServiceIdentities({ fetch, clock }) })
const carrier = new MemoryCarrier({
  store, clock, services, areas: () => ['finance'], isStopped: async () => false, forOutside, onOver: (tx, kind) => dropServiceKey(tx, clock, kind, { kind: 'system' }), onReplaced: async () => {}, onError: (_area, error) => console.error(error),
})
console.log('ready')
await carrier.run(new AbortController().signal)
