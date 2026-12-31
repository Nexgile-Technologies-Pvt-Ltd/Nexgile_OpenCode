/**
 * Files that programs of agents write become files of their case (SBX-3), after the same look as a file that a person hands in: what it is by its
 * content, and whether a virus is in it.
 */
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import type { BoxFile, Clock, RunScope, OpenedMark } from '../contracts/index.ts'
import { fileName, type Files, FileParts, MOST_OF_A_MADE_FILE } from '../files/index.ts'
import { newFileKey, PART_BYTES } from '../files/parts.ts'
import { ScannerAway } from '../files/viruses/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { addMadeFile, countMadeFiles, type FileFound, type FilePart, getFile, replacedBy, sha256, type Store } from '../store/index.ts'
import { idFrom } from './ids.ts'

/** What a person can look at or go on with. Everything else is for the next programs of the step. */
const FOR_PEOPLE: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', TYPES.csv, TYPES.xlsx, TYPES.pdf, TYPES.docx])
/** Of one step. */
export const MOST_MADE = 20

export interface MadeBy {
  scope: RunScope
  agentId: string
  /** The step without the number of its attempt: a file with the same name takes the place of the one before. */
  step: string
  /** The program that wrote it. */
  requestKey: string
  /** What a step has opened stood in the program, so it can stand in the file. */
  opened?: OpenedMark
}

/** What became of a file of a program. `why`: a sentence for the model, and for whoever reads the run. */
export type Made = { kind: 'made'; id: string; name: string; type: string; size: number; digest: string; lookedBy: string | null; replaces: string | null } | { kind: 'not_for_people' } | { kind: 'not_made'; why: string }

export class MadeFiles {
  private readonly parts: FileParts

  constructor(private readonly deps: { store: Store; keys: RuntimeKeys; clock: Pick<Clock, 'now'>; files: Pick<Files, 'lookAt'> }) {
    this.parts = new FileParts({ objects: deps.store.objects, keys: deps.keys })
  }

  /** The same file of the same program is made once, however often it comes. `isAsked`: the agent itself says that people get it, so it may be of any kind. */
  async add({ scope, agentId, step, requestKey, opened }: MadeBy, { name: path, bytes }: BoxFile, { isAsked = false, most = MOST_MADE }: { isAsked?: boolean; most?: number } = {}): Promise<Made> {
    const { store, keys, clock, files } = this.deps
    const { areaId, runId, caseId } = scope
    const name = fileName(path.replaceAll('/', ' - '))
    if (bytes.length === 0 || name === null) return { kind: 'not_for_people' }
    const digest = sha256(bytes)
    const id = idFrom('file', [areaId, runId, requestKey, name, digest])
    const by = { kind: 'agent' as const, id: agentId }
    const known = await store.inArea(areaId, (tx) => getFile(tx, id), 'files.made')
    const made = async (is: Pick<Extract<Made, { kind: 'made' }>, 'type' | 'lookedBy'>): Promise<Made> =>
      ({ kind: 'made', id, name, type: is.type, size: bytes.length, digest, lookedBy: is.lookedBy, replaces: await store.inArea(areaId, (tx) => replacedBy(tx, { id, runId }), 'files.made') })
    if (known) return made(known)
    if (bytes.length > MOST_OF_A_MADE_FILE) return { kind: 'not_made', why: `is larger than ${MOST_OF_A_MADE_FILE / 1024 / 1024} MB` }
    let found: FileFound
    try {
      found = await files.lookAt(areaId, { id, name, bytes, by })
    } catch (error) {
      // the program itself has run: it does not wait for this, and nobody gets a file into which nobody has looked
      if (error instanceof ScannerAway) return { kind: 'not_made', why: 'could not be looked at, because the program that looks for viruses gives no answer now' }
      throw error
    }
    if (found.state === 'refused') return { kind: 'not_made', why: found.why === 'virus' ? 'holds a virus' : 'was refused by the look into it' }
    if (found.type === TYPES.svg) return { kind: 'not_made', why: 'is an SVG, which can hold a program. Save the picture as PNG' }
    if (!isAsked && !FOR_PEOPLE.has(found.type)) return { kind: 'not_for_people' }
    if ((await store.inArea(areaId, (tx) => countMadeFiles(tx, { runId, step }), 'files.made')) >= most) return { kind: 'not_made', why: `is one too many: a step gives ${most} files to people at most` }
    const row = { id, dataKey: newFileKey(keys, areaId, id) }
    const parts: FilePart[] = []
    for (let at = 0; at < bytes.length; at += PART_BYTES) parts.push(await this.parts.write(areaId, row, at, bytes.subarray(at, at + PART_BYTES)))
    await store.inArea(areaId, (tx) => addMadeFile(tx, {
      ...row, name, type: found.type, size: bytes.length, digest, hasPassword: found.hasPassword, parts, lookedBy: found.lookedBy, givenBy: by, addedAt: clock.now(), runId, caseId, step, requestKey, ...(opened && { opened }),
    }), 'files.made')
    return made(found)
  }
}
