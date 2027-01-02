/**
 * A knowledge base as a file, to take it to another area or to keep it (docs/agents/knowledge-bases.md, "A base as a file"). It is a ZIP archive, which any computer opens: the files of its
 * documents as somebody gave them, the known questions, and last `knowledge-base.json` with everything else that the base knows about each of them. What is made of a file stays out, because
 * it is made again where the file arrives. Nobody takes along what they may not read, and who may read a document goes along with it.
 */
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import type { Clock } from '../contracts/index.ts'
import { type Files, isGone } from '../files/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { type BaseRow, countWhole, getVersion, listWhole, sizesOfWhole, type Store, type WholeCount, type WholeDocument, type WholeOf, type WholeRange } from '../store/index.ts'
import { baseFor, BaseRefused, editionFor, standsOutside } from './allowed.ts'
import { actorOf, madeByOf } from './of-version.ts'
import { type Asker, readerOf } from './rights.ts'
import type { RightsThere } from './there.ts'

/** What the file says that it is. Whoever takes one in asks for both. */
export const WHOLE_KIND = 'nexgile.knowledge-base'
export const WHOLE_FORMAT = 1
export const WHOLE_NAMES = { about: 'knowledge-base.json', questions: 'questions.csv', documents: 'documents/' } as const

export interface WholeLimits {
  /** Of one file. An archive of this kind ends at 4 GB and 65,535 entries, and a browser has to open it. */
  documents: number
  bytes: number
  /** Documents that are asked of the database at once. */
  page: number
}
export const WHOLE_LIMITS: WholeLimits = { documents: 10_000, bytes: 2_000_000_000, page: 200 }

/** One file of several, when the base does not fit into one. */
export interface WholePart extends WholeRange {
  documents: number
  bytes: number
}
export interface WholeLook extends WholeCount {
  base: Pick<BaseRow, 'id' | 'title'>
  version: number
  /** None: there is nothing to take along. */
  parts: WholePart[]
}
export interface WholeParts {
  store: Store
  clock: Pick<Clock, 'now'>
  files: Pick<Files, 'read'>
  there: RightsThere
  /** The documents of this base stand in an index of the company. */
  outside: { of(areaId: string, base: string): Parameters<typeof standsOutside>[0] | null }
}
/** The known questions as a table, for this one. */
type Questions = () => Promise<{ table: Uint8Array; count: number }>

/** As few files as it takes. One document that is larger than a file may be has a file of its own. */
export function partsOf(all: ReadonlyArray<{ name: string; bytes: number }>, { documents, bytes }: Pick<WholeLimits, 'documents' | 'bytes'>): WholePart[] {
  const parts: WholePart[] = []
  for (const one of all) {
    const last = parts.at(-1)
    if (last && last.documents < documents && last.bytes + one.bytes <= bytes) Object.assign(last, { to: one.name, documents: last.documents + 1, bytes: last.bytes + one.bytes })
    else parts.push({ after: last?.to ?? null, to: one.name, documents: 1, bytes: one.bytes })
  }
  return parts
}

/** A name for the file in the archive that every computer takes, and that leads nowhere else. What it is really called stands in `knowledge-base.json`. */
export function placeOf(number: number, name: string): string {
  const last = name.normalize('NFC').split(/[/\\]/).at(-1)!.replace(/[\p{Cc}\p{Cf}\p{Cs}<>:"|?*]/gu, '_').replace(/^[. ]+|[. ]+$/g, '')
  const [, head, ending] = /^(.*?)(\.[\p{L}\p{N}]{1,10})?$/su.exec(last)!
  return `${WHOLE_NAMES.documents}${String(number).padStart(5, '0')} ${[...head!].slice(0, 80).join('') || 'file'}${ending ?? ''}`
}

const aboutDocument = ({ name, title, readers, class: its, about, file }: WholeDocument, at: string) => ({
  name, title, address: about.address, changedOn: about.changedAt, madeOn: about.madeAt ?? null, fields: about.set, readers: readers ?? 'all', class: its, file: { at, name: file.name, type: file.type, bytes: file.size, digest: file.digest },
})

export class WholeBases {
  constructor(private readonly parts: WholeParts, private readonly limits: WholeLimits = WHOLE_LIMITS) {}

  /** What somebody would take along, and into how many files it goes. */
  look(areaId: string, asker: Asker, id: string): Promise<WholeLook> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base, who } = await this.open(tx, areaId, asker, id)
      const about = { base: { id: base.id, title: base.title }, version: who.edition }
      const count = await countWhole(tx, base.shelf, who)
      const isOne = count.documents <= this.limits.documents && count.bytes <= this.limits.bytes
      const parts = count.documents === 0 ? [] : isOne ? [{ after: null, to: null, documents: count.documents, bytes: count.bytes }] : partsOf(await sizesOfWhole(tx, base.shelf, who, { after: null, to: null }), this.limits)
      return { ...about, ...count, parts }
    }, 'bases.whole')
  }

  /**
   * One of these files, piece by piece, so that a large one needs no memory. That somebody takes it stands in the record of the area before the first byte leaves. `version`: the one that
   * they have looked at, so that all files of a base say the same.
   */
  async save(areaId: string, asker: Asker, id: string, { version, questions, ...range }: WholeRange & { version: number | undefined; questions: Questions }): Promise<{ base: Pick<BaseRow, 'id' | 'title'>; version: number; bytes: AsyncGenerator<Uint8Array> }> {
    const { store, clock } = this.parts
    const at = clock.now()
    const found = await store.inArea(areaId, async (tx) => {
      const { base, who } = await this.open(tx, areaId, asker, id, version)
      const all = await sizesOfWhole(tx, base.shelf, who, range)
      const bytes = all.reduce((sum, one) => sum + one.bytes, 0)
      if (all.length > 1 && (all.length > this.limits.documents || bytes > this.limits.bytes)) throw new BaseRefused('too_many', `These are ${all.length} documents with ${bytes} bytes, and that is more than one file holds. Ask for the parts first, and then for one after the other.`)
      const count = await countWhole(tx, base.shelf, who)
      const how = who.edition === 0 ? base.settings : (await getVersion(tx, base.id, who.edition))!.settings
      await addAreaEvent(tx, clock, { type: 'base.saved', v: 1, actor: actorOf(madeByOf(asker)), details: { base: base.id, version: who.edition, documents: all.length } })
      return { base, who, how, count }
    }, 'bases.whole_save')
    return { base: { id: found.base.id, title: found.base.title }, version: found.who.edition, bytes: this.archive(areaId, { ...found, range, at, questions }) }
  }

  private async open(tx: Parameters<typeof baseFor>[0], areaId: string, asker: Asker, id: string, version?: number): Promise<{ base: BaseRow; who: WholeOf }> {
    await baseFor(tx, asker, id, 'search')
    const { base, may } = await baseFor(tx, asker, id, 'change')
    const index = this.parts.outside.of(areaId, id)
    if (index) throw standsOutside(index, 'So there is nothing here that somebody could take along.')
    return { base, who: { edition: await editionFor(tx, base, may, version), reader: await this.parts.there.namesOf(tx, base, readerOf(asker)) } }
  }

  private async *archive(areaId: string, { base, who, how, count, range, at, questions }: { base: BaseRow; who: WholeOf; how: BaseRow['settings']; count: WholeCount; range: WholeRange; at: Date; questions: Questions }): AsyncGenerator<Uint8Array> {
    const { store, files } = this.parts
    let ready: Uint8Array[] = []
    const zip = new Zip((error, piece) => {
      if (error) throw error
      ready.push(piece)
    })
    const out = (): Uint8Array[] => {
      const pieces = ready
      ready = []
      return pieces
    }
    const write = (name: string, bytes: Uint8Array): void => {
      const entry = new ZipDeflate(name, { level: 6 })
      entry.mtime = at
      zip.add(entry)
      entry.push(bytes, true)
    }
    const documents: Array<ReturnType<typeof aboutDocument>> = []
    const lost: string[] = []
    for (let after: string | null = range.after, isMore = true; isMore; ) {
      const page = await store.inArea(areaId, (tx) => listWhole(tx, base.shelf, who, { after, to: range.to }, { limit: this.limits.page }), 'bases.whole_saved')
      for (const document of page.documents) {
        const pieces = files.read(areaId, document.file)[Symbol.asyncIterator]()
        try {
          let next: IteratorResult<Uint8Array>
          try {
            next = await pieces.next()
          } catch (error) {
            // the others go along, and the file says which one does not
            if (!isGone(error)) throw error
            lost.push(document.name)
            continue
          }
          const place = placeOf(documents.length + 1, document.file.name)
          // most kinds of files are packed already
          const entry = new ZipPassThrough(place)
          entry.mtime = at
          zip.add(entry)
          for (; !next.done; next = await pieces.next()) {
            entry.push(next.value)
            yield* out()
          }
          entry.push(new Uint8Array(0), true)
          yield* out()
          documents.push(aboutDocument(document, place))
        } finally {
          await pieces.return?.(undefined)
        }
      }
      isMore = page.next !== null
      after = page.next
    }
    const known = await questions()
    write(WHOLE_NAMES.questions, known.table)
    yield* out()
    const { id, title, about, labels, examples, needsApproval, keepDays, reading } = base
    // last, so that a download that broke off has none
    const said = {
      kind: WHOLE_KIND, format: WHOLE_FORMAT, savedAt: at.toISOString(), area: areaId, version: who.edition,
      base: { id, title, about, labels, examples, needsApproval, keepDays, reading, settings: how },
      part: { ...range, documents: documents.length }, whole: count, questions: known.count, lost, documents,
    }
    write(WHOLE_NAMES.about, new TextEncoder().encode(JSON.stringify(said, null, 1)))
    zip.end()
    yield* out()
  }
}
