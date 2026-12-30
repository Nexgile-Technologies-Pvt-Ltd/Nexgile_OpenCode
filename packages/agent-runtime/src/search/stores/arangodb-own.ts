/**
 * An index of our own in ArangoDB: a collection with an index over the vectors, which learns once how they lie and never again. So there is none as long as
 * comparing all of them is quick, and a new one is made beside the old one each time when there are four times as many.
 */
import { ask, Beside, type Back, check, countOf, nearest, ONE_BY_ONE, vectorIndexes } from './arangodb-ask.ts'
import { type HttpLine, listOf, loose, mayRead, numberOf, numbers, type OwnIndex, StoreProblem, type StoreRequest } from './store.ts'

const MORE = 4
/** Which index over the vectors is right for so many parts. Null: none yet. */
export const roundOf = (parts: number): number | null => (parts <= ONE_BY_ONE ? null : Math.floor(Math.log(parts / ONE_BY_ONE) / Math.log(MORE)))
const nameOf = (round: number): string => `near_${round}`
/** Learning takes memory for 40 vectors of each group, so there are not more of them, however many parts there are. */
const [MOST_GROUPS, LEARNS_FROM] = [2_000, 40]
const VALUES = ['document', 'number', 'since', 'until', 'readers']

/** It is made while others write and search, and the answer does not wait for it. */
const madeWith = (index: string, name: string, size: number, parts: number): StoreRequest => ({
  method: 'POST', path: 'index', query: { collection: index }, writes: true,
  body: { type: 'vector', name, fields: ['vector'], params: { metric: 'cosine', dimension: size, nLists: Math.min(MOST_GROUPS, Math.ceil(4 * Math.sqrt(parts))), numberOfDocsPerCentroid: LEARNS_FROM }, storedValues: VALUES, inBackground: true },
})
const taken = (index: string, name: string): StoreRequest => ({ method: 'DELETE', path: `index/${encodeURIComponent(index)}/${name}`, writes: true, takes: [404] })

async function tend(line: HttpLine, index: string, size: number, signal: AbortSignal): Promise<void> {
  const parts = await countOf(line, index, signal)
  const round = roundOf(parts)
  if (round === null) return
  const all = await vectorIndexes(line, index, signal)
  const now = all.find(({ name }) => name === nameOf(round))
  if (!now) await ask(line, madeWith(index, nameOf(round), size, parts), signal)
  else if (now.groups !== null) for (const { name } of all) if (name !== now.name) await ask(line, taken(index, name), signal)
}

/** For many documents the answer is a list with what did not go well. */
function allWell(answer: unknown, isFine: (number: number | null) => boolean = () => false): void {
  const wrong = listOf(answer).map(loose).filter(({ error }) => error === true).map(({ errorNum }) => numberOf(errorNum))
  const first = wrong.find((one) => !isFine(one))
  if (first !== undefined) throw new StoreProblem('strange', `ArangoDB did not take a part (number ${first ?? 'unknown'}). Its own log says why.`)
}

const PARTS: Back<{ document: string; number: number; likeness: number }> = {
  text: '{ document: p.document, number: p.number, likeness }',
  hits: (found) => found.map(loose).map(({ document, number, likeness }) => ({ document: String(document), number: Number(number), likeness: numberOf(likeness) ?? 0 })),
}

export const ownInArango: OwnIndex<HttpLine> = {
  atOnce: 500,
  names: { begins: 'nexgile', between: '_' },
  async make(line, index, size, signal, hasBegun = false) {
    await check(line, signal)
    // 1207: something with this name is there
    const { errorNum } = loose(await ask(line, { method: 'POST', path: 'collection', writes: true, takes: [409], body: { name: index } }, signal))
    const isThere = numberOf(errorNum) === 1207
    if (isThere && !hasBegun) return 'there'
    for (const [name, field] of [['readers', 'readers[*]'], ['document', 'document']] as const) await ask(line, { method: 'POST', path: 'index', query: { collection: index }, writes: true, body: { type: 'persistent', name, fields: [field] } }, signal)
    // a server that was started without such an index says so now, and not only when there are many parts
    await ask(line, madeWith(index, 'tried', size, ONE_BY_ONE), signal)
    await ask(line, taken(index, 'tried'), signal)
    return isThere ? 'there' : 'made'
  },
  async put(line, index, parts, signal) {
    if (parts.length === 0) return
    const body = parts.map(({ id, document, number, since, until, readers, vector }) => ({ _key: id, document, number, since, until, readers: [...readers], vector: numbers(vector) }))
    // it answers when all of it is on the disk
    allWell(await ask(line, { method: 'POST', path: `document/${encodeURIComponent(index)}`, query: { overwriteMode: 'replace', silent: 'true', waitForSync: 'true' }, writes: true, body }, signal))
    await tend(line, index, parts[0]!.vector.length, signal)
  },
  async remove(line, index, ids, signal) {
    if (ids.length === 0) return
    // 1202: one that is not there
    allWell(await ask(line, { method: 'DELETE', path: `document/${encodeURIComponent(index)}`, query: { silent: 'true', ignoreRevs: 'true', waitForSync: 'true' }, writes: true, body: [...ids] }, signal), (number) => number === 1202)
  },
  async drop(line, index, signal) {
    await ask(line, { method: 'DELETE', path: `collection/${encodeURIComponent(index)}`, writes: true, takes: [404] }, signal)
  },
  near(line, index, { vector, most, version, readers, documents, signal }) {
    const reader = mayRead(readers)
    const where = (beside: Beside, areFew: boolean): { loops?: string; only: string } => {
      const holds = [`p.since <= ${beside.value(version)}`, `p.until > ${beside.value(version)}`, ...(documents ? [`p.document IN ${beside.value([...documents])}`] : [])]
      if (!reader) return { only: holds.join(' AND ') }
      // the index over the readers finds one at a time
      return areFew ? { loops: `FOR reader IN ${beside.value(reader)}`, only: ['reader IN p.readers', ...holds].join(' AND ') } : { only: [`p.readers ANY IN ${beside.value(reader)}`, ...holds].join(' AND ') }
    }
    const known = async () => (await vectorIndexes(line, index, signal)).filter(({ groups }) => groups !== null).sort((a, b) => b.groups! - a.groups!)[0] ?? null
    return nearest(line, { index, field: 'vector', vector, most, isAll: false, where, known, signal }, () => PARTS)
  },
}
