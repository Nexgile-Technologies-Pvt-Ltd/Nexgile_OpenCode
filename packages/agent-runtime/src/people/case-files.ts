/**
 * Reads the text of a file of a case for one of its agents: a file with which its run began (FIL-1), or one that a person gave with an answer (#1656).
 *
 * In a try and in a test it can be a made-up one, of which only the text is there (#1691). A package holds only texts, and nobody makes a PDF for it:
 * the text is what the reader would have found in it. What the reader makes of a real PDF is no matter of a package.
 */
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import type { CaseFiles, FileOfCase } from '../agent-step/index.ts'
import type { RunScope } from '../contracts/index.ts'
import { createDocumentReader, type DocumentReader, type Form, formOf } from '../documents/index.ts'
import { FileParts } from '../files/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { getFile, getQuestionFile, hasGoneOnFrom, loadFile, type Store } from '../store/index.ts'

/** What a look into the file says, and what browsers say about one whose name has no ending, or an unknown one. Of all others, no text is read. */
const BY_TYPE: Readonly<Record<string, Form>> = {
  'application/pdf': 'pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'text/html': 'html', 'text/markdown': 'markdown', 'text/csv': 'table', 'text/plain': 'text',
}

/** Those that are text already are read as such. For PDF and Word, the text is what the reader would have found: a PDF has no headings, only pages. */
const AS_TOLD: Readonly<Record<Form, Form>> = { pdf: 'text', docx: 'markdown', html: 'html', markdown: 'markdown', table: 'table', text: 'text' }
/** Where a part of it stands. The lines are those of the made-up text, and neither a PDF nor a Word file has any. */
const placeIn = (form: Form, place: string): string => (form === 'pdf' ? 'Page 1' : form === 'docx' ? place.replace(/^Line \d+$/, '') : place)

export class StoredCaseFiles implements CaseFiles {
  private readonly reader: DocumentReader
  private readonly parts: FileParts

  constructor(private readonly deps: { store: Store; keys: RuntimeKeys; reader?: DocumentReader }) {
    this.reader = deps.reader ?? createDocumentReader()
    this.parts = new FileParts({ objects: deps.store.objects, keys: deps.keys })
  }

  async read({ areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, id: string, signal?: AbortSignal): Promise<FileOfCase | null> {
    const { store } = this.deps
    const found = await store.inArea(areaId, async (tx) => {
      const [ofRun, ofAnswer] = [await getFile(tx, id), await getQuestionFile(tx, id)]
      const owner = (ofRun ?? ofAnswer)?.caseId ?? null
      // a number can come from anywhere, also from a model: a file of another case is nobody's here
      return owner === caseId || (owner !== null && (await hasGoneOnFrom(tx, caseId, owner))) ? { ofRun, ofAnswer } : null
    }, 'files.read')
    if (found === null) return null
    const { ofRun, ofAnswer } = found
    const { name, type, told } = (ofRun ?? ofAnswer)!
    if (/\.doc$/i.test(name) || type === TYPES.doc) return { name, kind: 'no_text', why: 'old_word' }
    // somebody has looked into the one, and the other is what its name says
    const form = ofRun && told === null ? BY_TYPE[type] : (formOf(name) ?? BY_TYPE[type])
    if (form === undefined) return { name, kind: 'no_text', why: 'other_kind' }
    if (told === 'nothing') return { name, kind: 'no_text', why: form === 'pdf' ? 'scan' : 'empty' }
    const bytes = ofRun ? await this.parts.whole(areaId, ofRun) : await loadFile(store.objects, areaId, ofAnswer!)
    if (bytes === null) return { name, kind: 'no_text', why: 'lost' }
    const read = await this.reader.read(told ? AS_TOLD[form] : form, bytes, signal)
    const parts = read.kind !== 'text' ? [] : told ? read.parts.map((part) => ({ ...part, place: placeIn(form, part.place) })) : read.parts
    return read.kind === 'text' ? { name, kind: 'text', parts, notes: read.notes } : { name, kind: 'no_text', why: read.why }
  }
}
