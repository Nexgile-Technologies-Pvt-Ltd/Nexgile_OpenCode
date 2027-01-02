/**
 * The files of a case for a system that opens them (CNX-5): those with which a run began, those that a person gave with an answer, and those that came
 * with the answer of another system. A number can come from anywhere, also from a model, so what is not of this case is not there.
 */
import { isDangerous, kindOfBytes, TYPES } from '@nexgile/agent-spec/file-kinds'
import type { CaseFiles, FileOfCase } from '../agent-step/index.ts'
import type { ContentPolicy, RulesForFiles } from '../content-checks/index.ts'
import type { BesidePages, RunScope, SentFile } from '../contracts/index.ts'
import { LEFT_OUT } from '../documents/index.ts'
import { FileLost, FileParts } from '../files/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { loadFile, type Store } from '../store/index.ts'
import { type FileFound, fileOfCase, toRead } from './case-files.ts'

/** A longer text is not looked through before a call: a person decides about it. That are about 800 pages. */
export const MOST_TO_LOOK_THROUGH = 2_000_000
/** Of these, the text is the file, and no character has more than three bytes in it for each that JavaScript counts. So the size says that one is too long. */
const PLAIN_TEXTS: readonly string[] = [TYPES.text, TYPES.csv, TYPES.markdown, TYPES.json, TYPES.jsonl, TYPES.xml]
/** A larger one lies in the memory as a whole while its text is read, and such files take turns. */
const LARGE = 8 * 1024 * 1024

export interface FilesToSendOptions {
  store: Store
  keys: RuntimeKeys
  /** Reads them for the checks of the content, as for an agent. */
  texts: Pick<CaseFiles, 'read' | 'besidePages'>
  rulesFor(scope: Pick<RunScope, 'areaId' | 'caseId' | 'runId'>): Promise<RulesForFiles>
  /** What follows when one goes to somebody outside with something in it that stands on none of its pages. Left out: nothing, and nobody looks. */
  toOutside?(scope: Pick<RunScope, 'areaId' | 'caseId' | 'runId'>): Promise<ContentPolicy['filesToOutside']>
}

export class StoredFilesToSend {
  private readonly parts: FileParts
  /** The last of those that take turns. */
  private turn: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: FilesToSendOptions) {
    this.parts = new FileParts({ objects: options.store.objects, keys: options.keys })
  }

  rulesFor(scope: Pick<RunScope, 'areaId' | 'caseId' | 'runId'>): Promise<RulesForFiles> {
    return this.options.rulesFor(scope)
  }

  async toOutside(scope: Pick<RunScope, 'areaId' | 'caseId' | 'runId'>): Promise<ContentPolicy['filesToOutside'] | null> {
    return (await this.options.toOutside?.(scope)) ?? null
  }

  /** `toWork`: for a program that works with them here. It gets the open one of a file that came with a password, and nobody outside ever does. */
  async of({ areaId, caseId }: RunScope, ids: readonly string[], toWork?: 'to work here'): Promise<Map<string, SentFile>> {
    const wanted = [...new Set(ids)]
    if (wanted.length === 0) return new Map()
    const found = await this.options.store.inArea(areaId, async (tx) => {
      const files: Array<[string, FileFound]> = []
      for (const id of wanted) {
        const file = await fileOfCase(tx, caseId, id)
        if (file) files.push([id, toWork ? toRead(file) : file])
      }
      return files
    }, 'files.to_send')
    const files = new Map<string, SentFile>()
    for (const [id, file] of found) {
      const sent = await this.sent(areaId, file)
      if (sent) files.set(id, sent)
    }
    return files
  }

  async elsewhere({ areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, ids: readonly string[]): Promise<string | null> {
    return this.options.store.inArea(areaId, async (tx) => {
      for (const id of new Set(ids)) {
        const file = (await fileOfCase(tx, caseId, id))?.ofRun
        if (file?.link?.stays) return `The file "${file.name}" stays in "${file.link.title}", and the Runtime has only a link to it. Its text and its rows can be read here, but its bytes go to no system and into no program.`
      }
      return null
    }, 'files.elsewhere')
  }

  async textsOf({ areaId, caseId }: RunScope, id: string, signal?: AbortSignal): Promise<string[] | null> {
    const found = await this.options.store.inArea(areaId, (tx) => fileOfCase(tx, caseId, id), 'files.to_look_through')
    const { size, type } = found?.ofRun ?? found?.ofAnswer ?? { size: 0, type: '' }
    if (PLAIN_TEXTS.includes(type) && size > 3 * MOST_TO_LOOK_THROUGH) return null
    const read = await this.inTurn(size, async () => {
      const all = await this.options.texts.read({ areaId, caseId }, id, signal, 'for work')
      // it was read by its places, so nobody has compared all of it with what the look has found
      return all !== null && found?.ofRun && !(await this.parts.isItself(areaId, found.ofRun)) ? null : all
    })
    if (read === null || !isWhole(read)) return null
    const texts = read.kind === 'text' ? read.parts.map(({ text }) => text) : []
    return texts.reduce((all, { length }) => all + length, 0) > MOST_TO_LOOK_THROUGH ? null : texts
  }

  async besidePages({ areaId, caseId }: RunScope, id: string, signal?: AbortSignal): Promise<BesidePages[]> {
    const found = await this.options.store.inArea(areaId, (tx) => fileOfCase(tx, caseId, id), 'files.to_look_through')
    return this.inTurn((found?.ofRun ?? found?.ofAnswer)?.size ?? 0, async () => (await this.options.texts.besidePages?.({ areaId, caseId }, id, signal)) ?? [])
  }

  private inTurn<T>(size: number, work: () => Promise<T>): Promise<T> {
    if (size <= LARGE) return work()
    const mine = this.turn.then(work)
    // the bytes of this one are gone from the memory before the next one is loaded
    this.turn = mine.catch(() => {}).then(() => Bun.gc(true))
    return mine
  }

  private async sent(areaId: string, { ofRun, ofAnswer }: FileFound): Promise<SentFile | null> {
    if (ofRun) {
      const { id, name, type, size, digest, told } = ofRun
      return ofRun.state !== 'ready' || digest === null ? null : { id, name, mediaType: type, size, digest, ...(told !== null && { isTold: true as const }), ...(ofRun.opened && { opened: ofRun.opened }), read: (signal) => this.parts.read(areaId, ofRun, signal) }
    }
    const { id, name, size, digest, told, type } = ofAnswer!
    const read = async function* (this: StoredFilesToSend): AsyncGenerator<Uint8Array> {
      const bytes = await loadFile(this.options.store.objects, areaId, ofAnswer!)
      if (bytes === null) throw new FileLost(`The bytes of the file ${id} are gone from the object store.`)
      yield bytes
    }.bind(this)
    if (told !== null) return { id, name, mediaType: type, size, digest, isTold: true, read }
    // of what a person gave with an answer, only the browser has said what it is
    const bytes = await loadFile(this.options.store.objects, areaId, ofAnswer!)
    const mediaType = bytes === null ? type : (await kindOfBytes(bytes, name)).type
    return isDangerous(mediaType) ? null : { id, name, mediaType, size, digest, read }
  }
}

/** Nothing of it was left out. A file that is empty by its content has nothing that anybody could hide. */
const isWhole = (read: FileOfCase): boolean =>
  (read.kind === 'text' || read.why === 'empty') && (read.recognised?.unread ?? 0) === 0 && !(read.about?.noticed ?? []).some(({ code }) => LEFT_OUT.includes(code))
