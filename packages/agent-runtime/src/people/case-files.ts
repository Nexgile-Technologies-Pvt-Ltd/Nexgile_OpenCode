/** Reads the text of a file of a case for one of its agents: a file with which its run began (FIL-1), or one that a person gave with an answer (#1656). */
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import type { CaseFiles, FileOfCase } from '../agent-step/index.ts'
import type { RunScope } from '../contracts/index.ts'
import { createDocumentReader, type DocumentReader, type Form, formOf } from '../documents/index.ts'
import { FileParts } from '../files/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { getFile, getQuestionFile, loadFile, type Store } from '../store/index.ts'

/** What a look into the file says, and what browsers say about one whose name has no ending, or an unknown one. Of all others, no text is read. */
const BY_TYPE: Readonly<Record<string, Form>> = {
  'application/pdf': 'pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'text/html': 'html', 'text/markdown': 'markdown', 'text/csv': 'table', 'text/plain': 'text',
}

export class StoredCaseFiles implements CaseFiles {
  private readonly reader: DocumentReader
  private readonly parts: FileParts

  constructor(private readonly deps: { store: Store; keys: RuntimeKeys; reader?: DocumentReader }) {
    this.reader = deps.reader ?? createDocumentReader()
    this.parts = new FileParts({ objects: deps.store.objects, keys: deps.keys })
  }

  async read({ areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, id: string, signal?: AbortSignal): Promise<FileOfCase | null> {
    const { store } = this.deps
    const { ofRun, ofAnswer } = await store.inArea(areaId, async (tx) => ({ ofRun: await getFile(tx, id), ofAnswer: await getQuestionFile(tx, id) }), 'files.read')
    const file = ofRun ?? ofAnswer
    // a number can come from anywhere, also from a model: a file of another case is nobody's here
    if (file === null || file.caseId !== caseId) return null
    const { name, type } = file
    if (/\.doc$/i.test(name) || type === TYPES.doc) return { name, kind: 'no_text', why: 'old_word' }
    // somebody has looked into the one, and the other is what its name says
    const form = ofRun ? BY_TYPE[type] : (formOf(name) ?? BY_TYPE[type])
    if (form === undefined) return { name, kind: 'no_text', why: 'other_kind' }
    const bytes = ofRun ? await this.parts.whole(areaId, ofRun) : await loadFile(store.objects, areaId, ofAnswer!)
    if (bytes === null) return { name, kind: 'no_text', why: 'lost' }
    const read = await this.reader.read(form, bytes, signal)
    return read.kind === 'text' ? { name, kind: 'text', parts: read.parts, notes: read.notes } : { name, kind: 'no_text', why: read.why }
  }
}
