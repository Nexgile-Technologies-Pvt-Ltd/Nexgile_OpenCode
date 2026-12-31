/**
 * A program that looks for everything on the pages of a file until it is killed, as `killed.integration.ts` starts it: the real service and the real store,
 * and in place of a model that sees something that takes a moment and costs a cent. What it begins stands in a file.
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { systemClock } from '../../../clock/index.ts'
import { StoredRunRecord } from '../../../record/index.ts'
import { FolderObjects, openStore } from '../../../store/index.ts'
import { KEYS, pageOf } from '../../__tests__/support.ts'
import { linesOfPage, PagePieces, ReadPages } from '../../index.ts'
import { answered, hand } from './support.ts'

const { url, folder, owner, file, pages, log, most, leaseMs } = JSON.parse(process.env.READER!) as { url: string; folder: string; owner: { areaId: string; caseId: string; runId: string }; file: string; pages: number; log: string; most: string; leaseMs: number }
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 8 })
const pieces = new PagePieces({
  store, clock: systemClock, keys: KEYS, leaseMs, record: new StoredRunRecord({ store, clock: systemClock, keys: KEYS }),
  isStopped: async () => false,
  planOf: async () => ({
    level: 'everything', name: 'main', model: 'eu-model sees-2', atOnce: 3, mostPages: pages, money: { ofPage: '0.03', aDay: '1000', aFile: '1000' },
    reader: {
      async read({ page }) {
        while (readFileSync(log, 'utf8').split('read ').length > Number(readFileSync(most, 'utf8'))) await Bun.sleep(5)
        appendFileSync(log, `begun ${page}\n`)
        await Bun.sleep(20 + 80 * Math.random())
        appendFileSync(log, `read ${page}\n`)
        return answered([hand(3, `Note ${page}`)], '0.01')
      },
    },
  }),
})
const service = new ReadPages({ store, clock: systemClock, keys: KEYS, leaseMs, pieces, languagesOf: () => ({ codes: ['eng'], folder: null }), reader: { read: async (_bytes, { page }) => ({ ok: true, read: { ...pageOf(`Page number ${page}`), marks: 1, isBlank: false } }) } })
console.log('begun')
const read = await service.read(owner, { id: file, form: 'pdf', bytes: new Uint8Array(1) }, Array.from({ length: pages }, (_, index) => index + 1))
appendFileSync(log, `${read.map((page) => `gives ${page.page}: ${linesOfPage(page).join(' / ')}`).join('\n')}\n`)
await store.close()
