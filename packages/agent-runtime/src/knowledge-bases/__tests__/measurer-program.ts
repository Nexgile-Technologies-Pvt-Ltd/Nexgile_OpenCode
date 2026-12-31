/** A program that asks the known questions of knowledge bases, and of several as one, until somebody kills it (`measuring-killed.integration.ts`, `as-one-killed.integration.ts`). */
import { systemClock } from '../../clock/index.ts'
import { DocumentSearch } from '../../search/index.ts'
import { FolderObjects, openStore } from '../../store/index.ts'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import { Measurer } from '../index.ts'
import { asOneIn } from './as-one.ts'
import { AREA } from './world.ts'

const { url, folder, heldMs, quietMs, slowMs = 0 } = JSON.parse(process.env.MEASURER!) as { url: string; folder: string; heldMs: number; quietMs: number; slowMs?: number }
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 6 })
const models = madeUpModels(madeUpVectorModel({ scale: { from: 0.3, to: 0.95, alike: 0.9 }, least: null }))
const search = new DocumentSearch({ store, clock: systemClock, models, forVendor: async (_area, text) => text })
const log = { info: (event: string, details: object) => console.log(JSON.stringify({ event, ...details })), warn: (event: string, details: object) => console.log(JSON.stringify({ event, ...details })) }
const measurer = new Measurer({
  store, clock: systemClock, search, areas: () => [AREA], isStopped: async () => false, modelOf: () => models.of(AREA)!.model.name, log, heldMs, quietMs, groups: asOneIn({ store, clock: systemClock, models, search: { ask: async (question) => (await Bun.sleep(slowMs), search.ask(question)) } }).measurer({ log, heldMs }),
  // each one is written from its text alone, so a text that is asked twice would give the same question twice
  drafts: { of: async () => ({ why: 'no_model' }), write: async (_for, { text }) => (await Bun.sleep(5), `What about ${/rule (\w+)/.exec(text)![1]}?`) },
})
console.log('{"event":"ready"}')
await measurer.run(new AbortController().signal)
