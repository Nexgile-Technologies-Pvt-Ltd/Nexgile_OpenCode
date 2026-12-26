/** Reads the text of a file that a person gave with an answer, for an agent of the same case (#1656). */
import type { CaseFiles, FileOfCase } from '../agent-step/index.ts'
import type { RunScope } from '../contracts/index.ts'
import { createDocumentReader, type DocumentReader, type Form, formOf } from '../documents/index.ts'
import { getQuestionFile, loadFile, type Store } from '../store/index.ts'

/** What browsers say about a file whose name has no ending, or an unknown one. Of all others, no text is read. */
const BY_TYPE: Readonly<Record<string, Form>> = {
  'application/pdf': 'pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'text/html': 'html', 'text/markdown': 'markdown', 'text/csv': 'table', 'text/plain': 'text',
}

export class StoredCaseFiles implements CaseFiles {
  private readonly reader: DocumentReader

  constructor(private readonly deps: { store: Store; reader?: DocumentReader }) {
    this.reader = deps.reader ?? createDocumentReader()
  }

  async read({ areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, id: string, signal?: AbortSignal): Promise<FileOfCase | null> {
    const { store } = this.deps
    const file = await store.inArea(areaId, (tx) => getQuestionFile(tx, id), 'files.read')
    // a number can come from anywhere, also from a model: a file of another case is nobody's here
    if (file === null || file.caseId !== caseId) return null
    const { name, type } = file
    if (/\.doc$/i.test(name)) return { name, kind: 'no_text', why: 'old_word' }
    const form = formOf(name) ?? BY_TYPE[type]
    if (form === undefined) return { name, kind: 'no_text', why: 'other_kind' }
    const bytes = await loadFile(store.objects, areaId, file)
    if (bytes === null) return { name, kind: 'no_text', why: 'lost' }
    const read = await this.reader.read(form, bytes, signal)
    return read.kind === 'text' ? { name, kind: 'text', parts: read.parts, notes: read.notes } : { name, kind: 'no_text', why: read.why }
  }
}
