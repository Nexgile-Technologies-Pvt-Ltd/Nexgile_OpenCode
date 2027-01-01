/** The service of the files in memory, for the tests: it answers what a test says, and writes down every call. What the real one does is tested in platform-api (company-map/files/__tests__). */
import type { CompanyMapFilesCompared } from '@nexgile/platform-client'
import type { Pick as Picked } from '../../../specs/knowledge/adding/pick'
import type { FilesClient } from '../files-store'

export const SEEN = `sha256:${'a'.repeat(64)}`
export class Refused extends Error {
  constructor(readonly status: number, readonly code: string, readonly details: unknown = {}) { super(code) }
}
type Entry = CompanyMapFilesCompared['entries'][number]
type Counts = CompanyMapFilesCompared['counts']
export const entry = (id: string, becomes: Entry['becomes'], more: Partial<Entry> = {}): Entry => ({ kind: 'number', id, title: `The ${id}`, file: `shop/ontology/metrics/${id}.yaml`, becomes, beside: false, changes: [], ...more })
export const compared = (counts: Partial<Counts>, entries: Entry[], more: Partial<CompanyMapFilesCompared> = {}): CompanyMapFilesCompared => ({
  seen: SEEN, files: entries.length, counts: { new: 0, changed: 0, same: 0, waits: 0, older: 0, refused: 0, out: 0, areas: 0, missing: 0, ...counts }, entries, mistakesTotal: 0, mistakes: [], othersTotal: 0, others: [], saysState: 0, ...more,
})
/** A folder `shop` with one file of the map and one other. */
export const pickOf = (): Picked => ({ files: [{ file: new File(['title: x\n'], 'turnover.yaml'), path: ['shop', 'ontology', 'metrics'] }, { file: new File(['x'], 'README.md'), path: ['shop'] }], hidden: 0 })

interface Call { id: string; input: { params: unknown; query?: unknown }; bytes: Uint8Array | null }
export class FilesService {
  readonly calls: Call[] = []
  /** One for each `compare`; the last one stays. */
  answers: CompanyMapFilesCompared[] = [compared({ new: 1 }, [entry('margin', 'new')])]
  /** The next call is refused so, and only that one. */
  refuse: Refused | null = null
  wait: Promise<void> | null = null
  readonly client = {
    call: async (id: string, input: Call['input'], options?: { rawBody: { bytes: Uint8Array } }) => {
      this.calls.push({ id, input, bytes: options?.rawBody.bytes ?? null })
      const answer = id === 'companyMapFiles.compare' && this.answers.length > 1 ? this.answers.shift()! : this.answers[0]!
      const { refuse } = this
      this.refuse = null
      await this.wait
      if (refuse) throw refuse
      return id === 'companyMapFiles.compare' ? answer : { counts: answer.counts }
    },
    download: async (id: string, input: Call['input']) => { this.calls.push({ id, input, bytes: null }); return new Response('zip') },
  } as unknown as FilesClient
}
