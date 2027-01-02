/**
 * The files that a person gives to a project (docs/agents/knowledge.md): each one is read by the service, and the page shows what was read
 * before anything is saved. Nothing is kept: whoever leaves the page chooses the files again.
 */
import type { PlatformClient, StudioReadDocument } from '@nexgile/platform-client'
import { STUDIO_DOCUMENT_TYPES, STUDIO_OFFICE_TYPES } from '@nexgile/platform-client'
import { fetchCode } from '@nexgile/ui/lazy-part'
import { documentProblem, documentTypeOf, pickProblem, type DocumentTypes } from '../assistant/attached'
import { retryAfterOf, statusOf } from '../../shell/errors'
import { studioProblem, type StudioProblem } from '../studio-errors'
import type { OpenedFile } from './open-files'
import { startOf } from '../../short-text'

export interface GivenDocument {
  /** Of this page: a file can be there twice. */
  key: string
  name: string
  state: 'reading' | 'ready' | 'failed'
  read: StudioReadDocument | null
  problem: StudioProblem | null
  /** The file itself is not the reason, so another try can help. */
  canRetry: boolean
  /** As the person says it. At first the first heading, or the name of the file. */
  title: string
  /** Null until the person has chosen: then a file with a known name takes the place of the old one. */
  replaces: boolean | null
}

/** Where the flag is on, a project takes files of an office and emails too (FIL-3). */
export const EVERY_TYPE: DocumentTypes = { ...STUDIO_DOCUMENT_TYPES, ...STUDIO_OFFICE_TYPES }
/** And archives: the page opens them, and only the files in them go to the service. */
export const WITH_ARCHIVES: DocumentTypes = { ...EVERY_TYPE, zip: 'application/zip' }
const [ZIP, EMAILS] = ['application/zip', [STUDIO_OFFICE_TYPES.eml, STUDIO_OFFICE_TYPES.msg] as readonly (string | null)[]]
/** Megabytes. One document in it has the limit of every other document. */
const MOST_ARCHIVE = 100
/** `inside`: it lies in an archive, and what is attached to it stands beside it already. */
type As = 'file' | 'archive' | 'inside'

/** So many are read at the same time. */
const AT_ONCE = 3
/** Too many files in a minute: the page waits by itself. When the service says a longer time, the person hears it. */
const LONGEST_WAIT = 60

/** The sentences for the assistant say what to do in a chat. These say it for a project. */
const ofThisPage = (problem: StudioProblem, types: DocumentTypes): StudioProblem => {
  if (problem.key === 'studio.assistant.documents.errors.type' && types !== STUDIO_DOCUMENT_TYPES) return { ...problem, key: 'studio.documents.errors.typeOffice' }
  const [, what] = /^studio\.assistant\.documents\.errors\.(\w+)$/.exec(problem.key) ?? []
  // written as a template with its beginning, so that the build finds the texts (build/locale-split.ts)
  return what ? { ...problem, key: `studio.documents.errors.${what}` } : problem
}
const withoutEnding = (name: string): string => name.replace(/\.[a-z0-9]{1,8}$/i, '').replace(/[_]+/g, ' ').trim() || name

const isAttached = ({ code }: { code: string }): boolean => code === 'attachments_left_out' || code === 'files_attached'

const pause = (seconds: number, signal: AbortSignal): Promise<void> => new Promise((go, stop) => {
  const timer = setTimeout(go, seconds * 1000)
  signal.addEventListener('abort', () => { clearTimeout(timer); stop(signal.reason as Error) }, { once: true })
})

export class ReadingStore {
  private list: readonly GivenDocument[] = []
  private readonly waiting: Array<() => Promise<void>> = []
  private readonly files = new Map<string, { file: File; as: As }>()
  private readonly running = new Map<string, AbortController>()
  private readonly listeners = new Set<() => void>()
  private atWork = 0
  private count = 0

  private readonly types: DocumentTypes
  private readonly wait: typeof pause

  constructor(
    private readonly client: Pick<PlatformClient, 'call'>, private readonly params: { orgId: string; projectId: string },
    { types = STUDIO_DOCUMENT_TYPES, wait = pause }: { types?: DocumentTypes; wait?: typeof pause } = {},
  ) {
    this.types = types
    this.wait = wait
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly getSnapshot = (): readonly GivenDocument[] => this.list
  private set(list: readonly GivenDocument[]): void {
    this.list = list
    for (const listener of [...this.listeners]) listener()
  }

  add(files: readonly File[]): void {
    const added = files.map((file): GivenDocument => {
      const isArchive = documentTypeOf(file, this.types) === ZIP
      const problem = !isArchive ? pickProblem(file, this.types) : file.size > MOST_ARCHIVE * 1024 * 1024 ? { key: 'studio.documents.errors.size', values: { max: MOST_ARCHIVE } } : null
      return this.given(file.name, problem ? { problem } : { file, as: isArchive ? 'archive' : 'file' })
    })
    this.set([...this.list, ...added])
    this.start()
  }

  private given(name: string, what: { file: File; as: As } | { problem: StudioProblem }): GivenDocument {
    const key = `d${++this.count}`
    if ('file' in what) this.queue(key, what)
    return { key, name, state: 'file' in what ? 'reading' : 'failed', read: null, problem: 'file' in what ? null : ofThisPage(what.problem, this.types), canRetry: false, title: '', replaces: null }
  }

  /** One more try for a file that was not read for a reason outside of it. */
  again(key: string): void {
    const what = this.files.get(key)
    if (!what || !this.list.some((one) => one.key === key && one.state === 'failed')) return
    this.change(key, { state: 'reading', problem: null, canRetry: false })
    this.queue(key, what)
    this.start()
  }

  private queue(key: string, what: { file: File; as: As }): void {
    this.files.set(key, what)
    this.waiting.push(() => (what.as === 'archive' ? this.open(key, what.file) : this.read(key, what.file, what.as)))
  }

  private start(): void {
    while (this.atWork < AT_ONCE && this.waiting.length > 0) void this.work()
  }

  private async work(): Promise<void> {
    this.atWork++
    for (let next = this.waiting.shift(); next; next = this.waiting.shift()) await next()
    this.atWork--
  }

  private async read(key: string, file: File, as: As): Promise<void> {
    // taken out while it waited
    if (!this.list.some((one) => one.key === key)) return
    const stop = new AbortController()
    this.running.set(key, stop)
    try {
      const read = await this.ask(file, stop.signal)
      const attached = as === 'file' && EMAILS.includes(documentTypeOf(file, this.types)) ? await this.filesIn(file) : null
      if (stop.signal.aborted) return
      const { notes, ...rest } = read
      // the page opens no PDF, so its files are not there, and a line of its own says so
      const lacksFiles = documentTypeOf(file, this.types) === STUDIO_DOCUMENT_TYPES.pdf && notes?.some(isAttached) === true
      const areThere = lacksFiles || as === 'inside' || (attached !== null && 'files' in attached)
      const left = notes?.filter((note) => !(areThere && isAttached(note))) ?? []
      // two files in one archive can have the same name, in two folders
      this.change(key, { state: 'ready', name: as === 'inside' ? file.name : read.name, read: { ...rest, ...(left.length > 0 && { notes: left }) }, title: read.title ?? withoutEnding(read.name) })
      this.files.delete(key)
      if (attached && 'files' in attached) this.put(key, attached.files, true)
      // the service has named them in the text
      else if (lacksFiles || (attached && /^- Attached: /m.test(read.text))) this.put(key, [{ name: file.name, file: null, problem: { key: 'studio.documents.errors.attached' } }], true)
    } catch (error) {
      if (stop.signal.aborted) return
      const ofFile = documentProblem(error)
      this.change(key, { state: 'failed', problem: ofThisPage(ofFile ?? studioProblem(error), this.types), canRetry: !ofFile })
    } finally {
      this.running.delete(key)
    }
  }

  private async ask(file: File, signal: AbortSignal): Promise<StudioReadDocument> {
    const bytes = new Uint8Array(await file.arrayBuffer())
    for (;;) {
      try {
        return await this.client.call('studio.documents.read', { params: this.params, query: { name: startOf(file.name.split('/').at(-1)!.trim(), 200).toWellFormed() } }, { signal, rawBody: { contentType: documentTypeOf(file, this.types)!, bytes } })
      } catch (error) {
        const seconds = statusOf(error) === 429 ? retryAfterOf(error) ?? LONGEST_WAIT : Infinity
        if (seconds > LONGEST_WAIT) throw error
        await this.wait(seconds, signal)
      }
    }
  }

  /** The files in an archive take its place. */
  private async open(key: string, file: File): Promise<void> {
    if (!this.list.some((one) => one.key === key)) return
    const found = await this.filesIn(file)
    // taken out while it was opened
    if (!this.list.some((one) => one.key === key)) return
    if ('files' in found) {
      this.files.delete(key)
      this.put(key, found.files, false)
    } else this.change(key, { state: 'failed', problem: found.problem, canRetry: found.canRetry })
  }

  /** At the place of the file in which they lie. */
  private put(key: string, files: readonly OpenedFile[], isKept: boolean): void {
    const added = files.map(({ name, file, problem }) => this.given(name, file ? { file, as: 'inside' } : { problem: problem! }))
    this.set(this.list.flatMap((one) => (one.key === key ? [...(isKept ? [one] : []), ...added] : [one])))
    this.start()
  }

  private async filesIn(file: File): Promise<{ files: OpenedFile[] } | { problem: StudioProblem; canRetry: boolean }> {
    try {
      const { openFiles } = await fetchCode(() => import('./open-files'))
      const found = await openFiles(file, documentTypeOf(file, this.types)!, this.types)
      return 'files' in found ? found : { ...found, canRetry: false }
    } catch (error) {
      // the part of the page that opens it did not come
      return { problem: studioProblem(error), canRetry: true }
    }
  }

  change(key: string, next: Partial<GivenDocument>): void {
    this.set(this.list.map((one) => (one.key === key ? { ...one, ...next } : one)))
  }

  remove(key: string): void {
    this.running.get(key)?.abort()
    this.files.delete(key)
    this.set(this.list.filter((one) => one.key !== key))
  }

  /** Those that were read are documents now. What was not read stays with its reason. */
  taken(keys: ReadonlySet<string>): void {
    this.set(this.list.filter(({ key }) => !keys.has(key)))
  }

  /** The page is gone. */
  leave(): void {
    this.waiting.length = 0
    for (const stop of this.running.values()) stop.abort()
    this.running.clear()
    this.files.clear()
  }
}
