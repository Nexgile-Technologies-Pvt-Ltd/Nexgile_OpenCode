/** The common list of tests against the made-up stores. They run in each pull request; the programs themselves: `programs.integration.ts`. */
import type { StoreName } from '../index.ts'
import { everyStore } from './every-store.ts'
import { MADE_UP } from './made-up-stores.ts'
import { mongodb as itsOwnIds, otherWay, WAYS } from './other-ways.ts'

for (const { also, ...about } of MADE_UP) everyStore({ ...about, what: also === undefined ? 'made up' : `made up, ${also}` })

const HEADERS: Partial<Record<StoreName, Record<string, string>>> = { weaviate: { authorization: 'Bearer made-up-weaviate-key' }, milvus: { authorization: 'Bearer reader:made-up-word' } }
// a second name for an index is something that only the programs themselves know
for (const store of ['weaviate', 'milvus', 'mongodb-atlas'] as const) {
  otherWay(store, 'made up', async () => {
    const opened = await MADE_UP.find((one) => one.store === store)!.open(16)
    const { url, port } = opened.settings
    return { ...opened, fillOther: (parts, foreign) => (store === 'mongodb-atlas' ? itsOwnIds(`mongodb://reader:made-up-word@127.0.0.1:${port}/?directConnection=true`, parts) : WAYS[store]!.fill({ url: url!, headers: HEADERS[store]! }, parts, foreign)) }
  })
}
