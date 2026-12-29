/** The tree of a document system in the database of the Runtime, as its readers ask for it (`@nexgile/document-systems/source-tree`). Each call is a transaction of its own. */
import type { NodesOfSource } from './document-system.ts'
import {
  addressesOfPages, type AreaTx, chooseNodes, chosenAmong, chosenNodes, chosenPages, dropNodes, dropOldAttachments, foldersAmong, keepNodesBelow, knownNodes, lastKnownNodes, nodeOf, nodesBelow, nodesToAsk, type Store, storeNodes,
} from '../store/index.ts'

export function nodesOfSource(store: Pick<Store, 'inArea'>, areaId: string, source: string): NodesOfSource {
  const run = <T>(what: string, work: (tx: AreaTx) => Promise<T>): Promise<T> => store.inArea(areaId, work, `sources.nodes_${what}`)
  return {
    store: (listing, nodes) => run('store', (tx) => storeNodes(tx, source, listing, nodes)),
    // a source here takes a space or a page and what is below it, and no labels
    label: () => Promise.resolve(),
    mark: () => Promise.resolve(),
    known: (listing, ids) => run('known', (tx) => knownNodes(tx, source, listing, ids)),
    choose: (listing, choice) => run('choose', (tx) => chooseNodes(tx, source, listing, choice)),
    chosenPages: (after, limit) => run('pages', (tx) => chosenPages(tx, source, after, limit)),
    chosenAmong: (ids) => run('chosen', (tx) => chosenAmong(tx, source, ids)),
    chosen: (listing, after, limit) =>
      run('out', async (tx) => {
        if (after === '') await dropOldAttachments(tx, source, listing)
        return chosenNodes(tx, source, after, limit)
      }),
    one: (id) => run('one', (tx) => nodeOf(tx, source, id)),
    toAsk: (listing, limit) => run('to_ask', (tx) => nodesToAsk(tx, source, listing, limit)),
    lastKnown: (ids) => run('last_known', (tx) => lastKnownNodes(tx, source, ids)),
    below: (listing, parent) => run('below', (tx) => nodesBelow(tx, source, listing, parent)),
    drop: (id, withBelow = false) =>
      run('drop', async (tx) => {
        if (withBelow) await dropNodes(tx, source, { below: id })
        await dropNodes(tx, source, { ids: [id] })
      }),
    table: (listing, table, files, { rows, except }) =>
      run('rows', async (tx) => {
        if (rows) await keepNodesBelow(tx, source, listing, table, except)
        else await dropNodes(tx, source, { below: table })
        await storeNodes(tx, source, listing, files)
      }),
    folders: (ids) => run('folders', (tx) => foldersAmong(tx, source, ids)),
    addresses: (titles) => run('addresses', (tx) => addressesOfPages(tx, source, titles)),
  }
}
