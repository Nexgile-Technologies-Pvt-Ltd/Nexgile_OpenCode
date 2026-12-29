/** A program that reads documents of knowledge bases until somebody kills it (`killed.integration.ts`). `pages`: a file in which it writes which page of a scan it reads (`scans-killed.integration.ts`). */
import { appendFileSync } from 'node:fs'
import { systemClock } from '../../clock/index.ts'
import { Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { ReadPages } from '../../recognition/index.ts'
import { pageOf } from '../../recognition/__tests__/support.ts'
import { FolderObjects, openStore } from '../../store/index.ts'
import { BaseKeeper } from '../index.ts'
import { AREA, KEYS } from './world.ts'

const { url, folder, heldMs, pages = null } = JSON.parse(process.env.KEEPER!) as { url: string; folder: string; heldMs: number; pages?: string | null }
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 6 })
const files = new Files({ store, keys: KEYS, clock: systemClock, rulesOf: () => USUAL_FILE_RULES, onError: (error) => console.error(error) })
const log = { info: (event: string, details: object) => console.log(JSON.stringify({ event, ...details })), warn: (event: string, details: object) => console.log(JSON.stringify({ event, ...details })) }
const pictures = pages === null ? {} : {
  readsEveryKind: () => true,
  pictures: new ReadPages({
    store, keys: KEYS, clock: systemClock, languagesOf: () => ({ codes: ['eng'], folder: null }), leaseMs: heldMs,
    reader: {
      async read(_bytes, { page }) {
        await Bun.sleep(20)
        appendFileSync(pages, `${page}\n`)
        return { ok: true as const, read: { ...pageOf(`Page ${page} speaks of the zeppelin${page}`), isBlank: false } }
      },
    },
  }),
}
const keeper = new BaseKeeper({ store, clock: systemClock, files, areas: () => [AREA], isStopped: async () => false, log, heldMs, ...pictures })
console.log('{"event":"ready"}')
await keeper.run(new AbortController().signal)
