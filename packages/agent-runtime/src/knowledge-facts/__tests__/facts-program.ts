/** A program that reads documents for facts, and compares them with their newer texts, until somebody kills it (`killed.integration.ts`). */
import { systemClock } from '../../clock/index.ts'
import { Drafts } from '../../knowledge-bases/drafts.ts'
import { FolderObjects, openStore } from '../../store/index.ts'
import { ScriptedModel } from '../../testing/index.ts'
import { FactKeeper } from '../index.ts'
import { careful } from './company.ts'
import { AREA } from './world.ts'

const { url, folder, heldMs } = JSON.parse(process.env.FACTS_PROGRAM!) as { url: string; folder: string; heldMs: number }
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 6 })
const model = new ScriptedModel(async (...asked) => (await Bun.sleep(2 + Math.random() * 6), careful(...asked)))
const drafts = new Drafts({ store, clock: systemClock, models: model, roleOf: () => 'main', labelsOf: async () => [], allowed: async (_area, text) => text })
const say = (event: string, details: object) => console.log(JSON.stringify({ event, ...details }))
console.log('{"event":"ready"}')
await new FactKeeper({ store, clock: systemClock, drafts, areas: () => [AREA], isStopped: async () => false, log: { info: say, warn: say }, heldMs, restMs: 50 }).run(new AbortController().signal)
