/**
 * A look at a restored database before the Runtime starts on it (SHP-2, #1438): is the record whole, does the engine know the open runs, are
 * the bytes there that rows name, and are the keys in the settings. It changes nothing.
 */
import { checkEngine } from '../engine/index.ts'
import { type AreaCheck, type CheckOptions, verifyArea } from '../record/index.ts'
import { type AreaFile, countKeyUses, countOpenWork, getAreaFiles, listNamedObjects, listRunsOfEngine, type NamedObject, type ObjectsFrom, type OpenWork, sha256 } from '../store/index.ts'

export interface RestoredArea {
  record: AreaCheck
  work: OpenWork
  /** Open runs that never go on, because the engine does not know them. */
  notInEngine: string[]
  objects: {
    named: number
    /** Names of objects whose bytes are gone or were changed, `most` at the most. */
    lost: string[]
    lostCount: number
    /** Those of `lost` that are of a file of a case. Somebody can have deleted it since the backup. */
    files: Array<Pick<AreaFile, 'id' | 'name' | 'caseKey'>>
  }
  /** Keys that `encryptionKeys` of the settings lacks, and how much was encrypted with each. */
  missingKeys: Array<{ keyId: string; count: number }>
}

export interface RestoredOptions extends CheckOptions {
  databaseUrl: string
  /** The names of the keys of the settings. */
  keyIds: readonly string[]
  /** How many names of lost objects are given. */
  most?: number
}

const PAGE = 500
const READ_AT_ONCE = 8

/** Whether something is missing without which the area cannot go on as before. */
export const isWhole = ({ record, notInEngine, objects, missingKeys }: RestoredArea): boolean => record.problems.length === 0 && notInEngine.length === 0 && objects.lostCount === 0 && missingKeys.length === 0

export async function checkRestored(options: RestoredOptions, areaId: string): Promise<RestoredArea> {
  const { store, databaseUrl, keyIds, most = 20 } = options
  const inArea = store.inArea.bind(store)
  const objects = { named: 0, lost: [] as string[], lostCount: 0, files: [] as RestoredArea['objects']['files'] }
  const lose = (object: string) => {
    if (++objects.lostCount <= most) objects.lost.push(object)
  }

  const notInEngine: string[] = []
  for (let after = ''; ; ) {
    const runIds = await inArea(areaId, (tx) => listRunsOfEngine(tx, { after, limit: PAGE }), 'recovery.check')
    const engine = await checkEngine({ databaseUrl, objects: store.objects }, runIds)
    notInEngine.push(...engine.notKnown)
    for (const { object } of engine.lost) lose(object)
    if (runIds.length < PAGE) break
    after = runIds.at(-1)!
  }

  for (let from: ObjectsFrom | null = { of: 'files', after: '' }; from !== null; ) {
    const at: ObjectsFrom = from
    const { named, next } = await inArea(areaId, (tx) => listNamedObjects(tx, at, PAGE), 'recovery.check')
    objects.named += named.length
    from = next
    const lost = new Set<string>()
    const left = [...named]
    await Promise.all(Array.from({ length: READ_AT_ONCE }, async () => {
      for (let one = left.shift(); one !== undefined; one = left.shift()) if (!(await isThere(options, one))) lost.add(one.object)
    }))
    // in the order of their names: when only the first ones are given, they are the same each time
    for (const { object } of named) if (lost.has(object)) lose(object)
  }
  const ofFiles = new Set(objects.lost.flatMap((object) => /^[^/]+\/files\/([^/]+)\//.exec(object)?.[1] ?? []))
  objects.files = (await inArea(areaId, (tx) => getAreaFiles(tx, [...ofFiles]), 'recovery.check')).map(({ id, name, caseKey }) => ({ id, name, caseKey }))

  const missing = new Map<string, number>()
  for (const { keyId, count } of await inArea(areaId, countKeyUses, 'recovery.check')) if (!keyIds.includes(keyId)) missing.set(keyId, (missing.get(keyId) ?? 0) + count)
  return {
    record: await verifyArea(options, areaId, { most }),
    work: await inArea(areaId, (tx) => countOpenWork(tx), 'recovery.check'),
    notInEngine,
    objects,
    missingKeys: [...missing].map(([keyId, count]) => ({ keyId, count })),
  }
}

async function isThere({ store }: RestoredOptions, { object, digest, size }: NamedObject): Promise<boolean> {
  const bytes = await store.objects.get(object)
  return bytes !== null && (size === null || bytes.length === size) && sha256(bytes) === digest
}
