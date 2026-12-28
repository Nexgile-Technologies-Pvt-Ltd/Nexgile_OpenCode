/** A program that reads documents of knowledge bases until somebody kills it (`killed.integration.ts`). */
import { systemClock } from '../../clock/index.ts'
import { Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { FolderObjects, openStore } from '../../store/index.ts'
import { BaseKeeper } from '../index.ts'
import { AREA, KEYS } from './world.ts'

const { url, folder, heldMs } = JSON.parse(process.env.KEEPER!) as { url: string; folder: string; heldMs: number }
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 6 })
const files = new Files({ store, keys: KEYS, clock: systemClock, rulesOf: () => USUAL_FILE_RULES, onError: (error) => console.error(error) })
const log = { info: (event: string, details: object) => console.log(JSON.stringify({ event, ...details })), warn: (event: string, details: object) => console.log(JSON.stringify({ event, ...details })) }
const keeper = new BaseKeeper({ store, clock: systemClock, files, areas: () => [AREA], isStopped: async () => false, log, heldMs })
console.log('{"event":"ready"}')
await keeper.run(new AbortController().signal)
