/**
 * All that the Runtime holds of one case, for the person who asks for a copy (RTM-8, #1637): the records of its runs, what the signs in them stand
 * for, and the files with which its runs began and that people gave with an answer. Whoever has it needs no other part of the Runtime to read it.
 */
import type { Json, JsonObject } from '../contracts/index.ts'
import { createSealer } from '../content-checks/seal.ts'
import { signOf } from '../content-checks/signs.ts'
import { NOT_KEPT, openHiddenValue } from '../content-checks/stored-hidden-values.ts'
import { canonicalJson } from '../ledger/key.ts'
import { FileParts } from '../files/parts.ts'
import { openPage } from '../recognition/kept.ts'
import { openPieces, type KeptPieces } from '../recognition/pieces/kept.ts'
import { joinedLinesOf } from '../recognition/text.ts'
import { wordsOf } from '../recognition/words.ts'
import { getCase, listFilesOfCase, listGivenFilesOfCase, listHiddenValues, listPagePieces, listReadPages, listRunsByCase, loadFile, type QuestionFile, type Store } from '../store/index.ts'
import type { RuntimeKeys } from './case-keys.ts'
import { type ExportCount, exportRecords } from './export.ts'
import { readCaseKey } from './run-record.ts'

export interface CaseCopy extends ExportCount {
  hiddenValues: number
  files: number
  /** Files whose bytes are gone from the object store or were changed there. */
  lostFiles: string[]
}

/**
 * Writes one line for the case, one for each hidden value (`hidden-value`), then what `exportRecords` writes for its runs, with what was said in a conversation, and one for each file
 * (`file`; `draft`: it did not fit the shape of its file, so nobody got it, and the copy has each place that did not) with one for each page of it that a program has read from a picture (`file-text`). `saveFile` gets the bytes of each and answers the name under which it keeps them; without it, the lines alone say that there are files.
 * A key or a password is named and never given out. Null: there is no such case.
 */
export async function exportCase({ store, keys }: { store: Store; keys: RuntimeKeys }, { areaId, caseId }: { areaId: string; caseId: string }, write: (line: string) => Promise<void> | void, saveFile?: (file: Pick<QuestionFile, 'id' | 'name'>, bytes: Uint8Array) => Promise<string>): Promise<CaseCopy | null> {
  const writeLine = (value: JsonObject): Promise<void> | void => write(`${canonicalJson(value)}\n`)
  const found = await store.inArea(areaId, async (tx) => ({ row: await getCase(tx, caseId), hidden: await listHiddenValues(tx, caseId), files: await listFilesOfCase(tx, caseId), given: await listGivenFilesOfCase(tx, caseId, { all: true }) }), 'record.copy')
  if (!found.row) return null

  const { key, package: name, workflow, isTry, createdAt } = found.row
  await writeLine({ kind: 'case', areaId, caseId, key, package: name, workflow, isTry, createdAt: createdAt.toISOString() })
  const sealer = createSealer(keys)
  for (const row of found.hidden) {
    const sign = signOf(row.kind, row.number, row.tag)
    const line = { kind: 'hidden-value', caseId, sign }
    if (row.kind === 'secret') await writeLine({ ...line, value: null, why: 'a key or a password is never given out' })
    else if (keys.lost?.includes(row.keyId)) await writeLine({ ...line, value: null, why: 'nobody has the key any more that opens it' })
    else {
      const value = openHiddenValue(sealer, { areaId, caseId }, row)
      await writeLine(value === NOT_KEPT ? { ...line, value: null, why: 'the rules of the area keep no value of this kind' } : { ...line, value })
    }
  }
  for (let after: { caseId: string; runId: string } | undefined; ; ) {
    const page = await store.inArea(areaId, (tx) => listRunsByCase(tx, { caseId, limit: 1000, ...(after && { after }) }), 'record.copy')
    if (page.length === 0) break
    for (const { runId, subject } of page) if (subject !== null) await writeLine({ kind: 'run-name', runId, name: subject })
    after = { caseId, runId: page.at(-1)!.runId }
  }

  const count = await exportRecords({ store, keys }, { areaId, caseId }, write)
  const lostFiles: string[] = []
  const save = async (file: Pick<QuestionFile, 'id' | 'name'>, load: () => Promise<Uint8Array | null>): Promise<JsonObject> => {
    const bytes = saveFile ? await load() : null
    const isLost = saveFile !== undefined && bytes === null
    if (isLost) lostFiles.push(file.name)
    const savedAs: Json = bytes === null ? null : await saveFile!(file, bytes)
    return { savedAs, ...(isLost ? { lost: true } : {}) }
  }
  const parts = new FileParts({ objects: store.objects, keys })
  const writePages = async (fileId: string): Promise<void> => {
    const { pages, pieces, caseKey } = await store.inArea(areaId, async (tx) => ({ pages: await listReadPages(tx, fileId), pieces: new Map((await listPagePieces(tx, fileId)).map((row) => [row.page, row])), caseKey: await readCaseKey(keys, tx, { areaId, caseId }) }), 'record.copy')
    for (const row of pages) {
      const { content } = openPage(areaId, row, caseKey)
      const seen = pieces.get(row.page)?.content ?? null
      const found: KeptPieces | null = seen && caseKey && openPieces(caseKey, { areaId, fileId, page: row.page }, seen)
      if (content === null && found === null) continue
      const corrected = wordsOf(content ?? { lines: [] }).flatMap(({ text, corrected: by }) => (by ? [{ word: text, ...by }] : []))
      await writeLine({ kind: 'file-text', file: fileId, page: row.page, text: joinedLinesOf(content, found, { saysUnsure: false }).join('\n'), corrected, ...(found && { found: found.pieces as unknown as Json }) })
    }
  }
  for (const file of found.given) {
    const { id, runId, field, name: fileName, type, digest, size, givenBy, lookedBy, addedAt, version, template, madeFrom, drawn, why, link } = file
    await writeLine({ kind: 'file', runId, id, field, name: fileName, type, digest, size, givenBy: { ...givenBy }, lookedBy, at: addedAt.toISOString(), ...(version !== null && { version, template, madeFrom }), ...(drawn && { drawn: { ...drawn } }), ...(why && { draft: true, why }), ...(link && { link: { place: link.title, path: link.path, connection: link.connection, version: link.version, stays: link.stays } }), ...(link?.stays ? { savedAs: null } : await save(file, () => parts.whole(areaId, file))) })
    await writePages(id)
  }
  for (const { runId, ...file } of found.files) {
    const { id, questionId, personId, field, name: fileName, type, digest, size, addedAt } = file
    await writeLine({ kind: 'file', runId, questionId, id, field, name: fileName, type, digest, size, person: personId, at: addedAt.toISOString(), ...(await save(file, () => loadFile(store.objects, areaId, { runId, digest }))) })
    await writePages(id)
  }
  return { ...count, hiddenValues: found.hidden.length, files: found.given.length + found.files.length, lostFiles }
}

/** A name under which a file can lie in a folder on every system, also when somebody gave it one that leads out of it. Its id makes it the only one. */
export function fileNameFor({ id, name }: Pick<QuestionFile, 'id' | 'name'>): string {
  const [, stem = '', ending = ''] = /^(.*?)(\.[A-Za-z0-9]{1,10})?$/s.exec(name.normalize('NFC'))!
  const safe = stem.replace(/[^\p{L}\p{N}\p{M}_-]+/gu, '-').replace(/^-+|-+$/g, '')
  return `${id}${safe === '' ? '' : `-${[...safe].slice(0, 60).join('')}`}${ending}`
}
