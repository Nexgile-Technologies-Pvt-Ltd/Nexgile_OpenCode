/**
 * All that the Runtime holds of one case, for the person who asks for a copy (RTM-8, #1637): the records of its runs, what the signs in them stand
 * for, and the files that people gave with an answer. Whoever has it needs no other part of the Runtime to read it.
 */
import type { Json, JsonObject } from '../contracts/index.ts'
import { createSealer } from '../content-checks/seal.ts'
import { signOf } from '../content-checks/signs.ts'
import { openHiddenValue } from '../content-checks/stored-hidden-values.ts'
import { canonicalJson } from '../ledger/key.ts'
import { getCase, listFilesOfCase, listHiddenValues, listRunsByCase, type QuestionFile, sha256, type Store } from '../store/index.ts'
import type { RuntimeKeys } from './case-keys.ts'
import { type ExportCount, exportRecords } from './export.ts'

export interface CaseCopy extends ExportCount {
  hiddenValues: number
  files: number
  /** Files whose bytes are gone from the object store or were changed there. */
  lostFiles: string[]
}

/**
 * Writes one line for the case, one for each hidden value (`hidden-value`), then what `exportRecords` writes for its runs, and one for each file
 * (`file`). `saveFile` gets the bytes of each and answers the name under which it keeps them; without it, the lines alone say that there are files.
 * A key or a password is named and never given out. Null: there is no such case.
 */
export async function exportCase({ store, keys }: { store: Store; keys: RuntimeKeys }, { areaId, caseId }: { areaId: string; caseId: string }, write: (line: string) => Promise<void> | void, saveFile?: (file: QuestionFile, bytes: Uint8Array) => Promise<string>): Promise<CaseCopy | null> {
  const writeLine = (value: JsonObject): Promise<void> | void => write(`${canonicalJson(value)}\n`)
  const found = await store.inArea(areaId, async (tx) => ({ row: await getCase(tx, caseId), hidden: await listHiddenValues(tx, caseId), files: await listFilesOfCase(tx, caseId) }), 'record.copy')
  if (!found.row) return null

  const { key, package: name, workflow, isTry, createdAt } = found.row
  await writeLine({ kind: 'case', areaId, caseId, key, package: name, workflow, isTry, createdAt: createdAt.toISOString() })
  const sealer = createSealer(keys)
  for (const row of found.hidden) {
    const sign = signOf(row.kind, row.number, row.tag)
    const line = { kind: 'hidden-value', caseId, sign }
    if (row.kind === 'secret') await writeLine({ ...line, value: null, why: 'a key or a password is never given out' })
    else if (keys.lost?.includes(row.keyId)) await writeLine({ ...line, value: null, why: 'nobody has the key any more that opens it' })
    else await writeLine({ ...line, value: openHiddenValue(sealer, { areaId, caseId }, row) })
  }
  for (let after: { caseId: string; runId: string } | undefined; ; ) {
    const page = await store.inArea(areaId, (tx) => listRunsByCase(tx, { caseId, limit: 1000, ...(after && { after }) }), 'record.copy')
    if (page.length === 0) break
    for (const { runId, subject } of page) if (subject !== null) await writeLine({ kind: 'run-name', runId, name: subject })
    after = { caseId, runId: page.at(-1)!.runId }
  }

  const count = await exportRecords({ store, keys }, { areaId, caseId }, write)
  const lostFiles: string[] = []
  for (const { runId, ...file } of found.files) {
    const bytes = saveFile ? await store.objects.get(`${areaId}/runs/${runId}/${file.digest}`) : null
    const isWhole = bytes !== null && sha256(bytes) === file.digest
    if (saveFile && !isWhole) lostFiles.push(file.name)
    const savedAs: Json = isWhole ? await saveFile!(file, bytes) : null
    const { id, questionId, personId, field, name: fileName, type, digest, size, addedAt } = file
    await writeLine({ kind: 'file', runId, questionId, id, field, name: fileName, type, digest, size, person: personId, at: addedAt.toISOString(), savedAs, ...(saveFile && !isWhole ? { lost: true } : {}) })
  }
  return { ...count, hiddenValues: found.hidden.length, files: found.files.length, lostFiles }
}

/** A name under which a file can lie in a folder on every system, also when somebody gave it one that leads out of it. Its id makes it the only one. */
export function fileNameFor({ id, name }: Pick<QuestionFile, 'id' | 'name'>): string {
  const [, stem = '', ending = ''] = /^(.*?)(\.[A-Za-z0-9]{1,10})?$/s.exec(name.normalize('NFC'))!
  const safe = stem.replace(/[^\p{L}\p{N}\p{M}_-]+/gu, '-').replace(/^-+|-+$/g, '')
  return `${id}${safe === '' ? '' : `-${[...safe].slice(0, 60).join('')}`}${ending}`
}
