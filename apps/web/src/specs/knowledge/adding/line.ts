/**
 * EAS-4: the line of files that are being added to a place of knowledge. It stands above the pages: whoever goes to another page of the
 * app finds it as it is now, and more can join while others are on their way.
 *
 * A file goes this way: it is `looking` (its content gets a fingerprint in a worker), it `waits`, it is `sending`, it is `sent`, and what
 * the server makes of it follows (`file.status`). What cannot be taken is `refused` with its reason, what went wrong is `failed` and can
 * be tried again, what is here already with the same content is `same` and is not sent.
 *
 * - **Asking the server:** a few files at a time get an address each (`GROUP`), their bytes go to the storage four at a time, and those that
 *   arrived are finished together. It is always asked for what is new only, so everything can be asked again at any time: after a cut
 *   the server says which files it has, and nothing is there twice.
 * - **A large file** goes in parts (`parts.ts`): whatever stopped it, it goes on after the last part that arrived.
 * - **The line breaks:** what passes by itself (no network, a server that restarts, too many requests) is waited for, longer each time, and
 *   at once when the browser has a network again. Nothing is given up for it.
 * - **Questions:** more files than can be added at once, or than there is room for, are asked about once for the whole pick.
 * - **A file that replaces one** is sent to its end also when the person presses Stop: without its bytes the file that was there could not
 *   be read any more.
 */
import {
  createIdempotencyKey,
  isKnowledgeImageType,
  KNOWLEDGE_FILES_AT_ONCE,
  KNOWLEDGE_FILES_PER_REQUEST,
  KNOWLEDGE_IMAGE_MAX_BYTES,
  knowledgeNameProblem,
  OBJECT_IN_PARTS_BYTES,
  OBJECTS_COMPLETED_AT_ONCE,
  type KnowledgeAdded,
  type KnowledgeCheckResult,
  type KnowledgeExtent,
  type KnowledgeFile,
  type PlatformClient,
} from '@nexgile/platform-client'
import { activeLanguage } from '../../../format'
import { FileGone } from '../../../host/files/file-gone'
import { hashInWorker } from '../../../host/files/hash'
import { SignedPutError, xhrPut, type PutOptions, type UploadFile } from '../../../host/files/signed-request'
import { codeOf, detailNumber, isHandledBySession, reasonOf, retryAfterOf, statusOf } from '../../../shell/errors'
import type { SpecsProblem } from '../../specs-errors'
import { canRetry, KNOWLEDGE_POLL_MS, KNOWLEDGE_SCANS_POLL_MS, knowledgeContentTypeOf, knowledgeProblem, sizeWords, stillWorking } from '../model'
import { isBeingWrittenDown, recordingTypeOf, refusedFileProblem } from '../recordings-model'
import { bytesOf, PICK_KEYS, type KnowledgeUploadDeps, type PickedFile } from '../upload'
import { forEach } from './for-each'
import { sendInParts } from '../../../host/files/parts'
import { canBecomeSmaller, photoToSend, PhotoUnreadable } from '../../../host/files/photos'
import type { Picked } from './pick'

/** Files that get an address with one request, and the bytes before the last of them: an address is good for 15 minutes. */
const GROUP = 8
const BYTES_BEFORE_THE_LAST = 50 * 1024 * 1024
/** Files whose bytes are on their way at the same time. */
const AT_A_TIME = 4
/** An address that ends sooner than this is asked for anew. */
const ADDRESS_LEFT_MS = 60_000
/** How long files that arrived wait for others, to be finished with them. */
const FINISH_AFTER_MS = 250
/** A file that is larger than this is asked about before it is read. */
const LARGE_BYTES = 20 * 1024 * 1024
/** How long it waits after what passes by itself, twice as long each time, up to the most; and how often it asks what the server made of the files. */
const WAITS = { first: 2_000, most: 30_000, poll: KNOWLEDGE_POLL_MS, pollLong: KNOWLEDGE_SCANS_POLL_MS }
const PATIENT_TRIES = 8
/** So many files are told in a few lines; more of them get the page with the list. */
export const SHORT_LIST = 5
/** How often the page hears how much of a file is sent. */
const TELL_MS = 200

export type AddState = 'looking' | 'waits' | 'sending' | 'sent' | 'same' | 'refused' | 'failed' | 'stopped'

export interface AddEntry {
  readonly id: number
  readonly name: string
  /** Its folders below the one it is added to; null: it was chosen by itself. */
  readonly path: readonly string[] | null
  readonly size: number
  readonly state: AddState
  /** Of a file on its way. */
  readonly percent: number
  /** Why it was refused, or what went wrong. */
  readonly problem: SpecsProblem | null
  /** What a refused file is; `platform`: the platform refused it for something else, which `problem` says. */
  readonly refused: Refusal | null
  /** The file here: since it has an address; of one that is here already, that one. */
  readonly file: KnowledgeFile | null
  readonly sameAs: { fileId: string; name: string } | null
  /** It is the next version of a file that was there. */
  readonly isUpdate: boolean
  readonly extent: KnowledgeExtent | null
  readonly isBeingRead: boolean
  /** It was all there, unchanged since, when the page was opened: whatever the page reads itself has it. */
  readonly isEarlier?: boolean
}

export interface Refusal {
  for: RefusedFor | 'size' | 'platform'
  /** The most that a file of its type may have, of one that is too large. */
  maxBytes?: number
}

/** What one person has to say once for a whole pick. */
export type AddQuestion =
  /** More were chosen than can be added at once. */
  | { kind: 'many'; chosen: number; most: number }
  /** `fits` of the `wanted` files have room. */
  | { kind: 'room'; wanted: number; fits: number; most: number }

export interface AddLineState {
  readonly entries: readonly AddEntry[]
  readonly question: AddQuestion | null
  /** `stopped`: the person did; `away`: it goes on by itself; `signedOut`: it goes on after the sign-in. */
  readonly pause: 'stopped' | 'away' | 'signedOut' | null
  /** Why it waits, while it is `away`. */
  readonly problem: SpecsProblem | null
  /** Files of the system that were left out. */
  readonly hidden: number
  /** Files of a pick that was too large: the next hundred of them can be added. */
  readonly later: number
}

const NOTHING: AddLineState = { entries: [], question: null, pause: null, problem: null, hidden: 0, later: 0 }

export interface AddInto {
  /** The project, the person's own area in it, or null: the organisation's own files. */
  projectId: string | null
  folderId: string | null
}

/** What is known of a file that this page has in its hands. */
interface Work {
  file: PickedFile
  into: AddInto
  recordingsAgreed: boolean
  isAnyway: boolean
  sha256: string | null
  address: { objectId: string; url: string; headers: Record<string, string>; expiresAt: number } | null
  sending: AbortController | null
}

export interface AddLineDeps extends KnowledgeUploadDeps {
  now?: () => number
  /** Resolves when the person is signed in again. */
  signedIn?: () => Promise<void>
  /** Shorter in tests. */
  waits?: typeof WAITS
}

export interface AddOptions {
  recordings: boolean
  recordingsAgreed?: boolean
  hidden?: number
  /** Files that are here already with the same content are sent all the same. */
  isAnyway?: boolean
}

type Client = Pick<PlatformClient, 'call'>

/** Whoever keeps the line, beside the pages that show it. */
export interface AddLineKeeper {
  /** Since when files were added, by place: with it, what was sent is found again after the page was loaded anew. */
  since?(since: ReadonlyMap<string | null, string>): void
  changed?(): void
}
class Stopped extends Error {}

/** The browser knows that there is no network. */
const isOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false

/** What passes by itself: the network, a server that restarts or is asked too often, a storage that did not answer. */
export function isPassing(error: unknown): boolean {
  if (error instanceof SignedPutError) return error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500
  const code = codeOf(error)
  if (code === 'network' || code === 'timeout' || code === 'unavailable' || code === 'internal' || code === 'rate_limited') return true
  return (statusOf(error) ?? 0) >= 500 || knowledgeProblem(error).retryable === true
}

/** Nothing more can be added here: the right went, or the place did. */
const isShut = (error: unknown): boolean => codeOf(error) === 'forbidden' || codeOf(error) === 'not_found' || codeOf(error) === 'feature_disabled'

const isUnsent = (state: AddState): boolean => state === 'looking' || state === 'waits' || state === 'sending'

export class AddLine {
  private data = NOTHING
  private readonly listeners = new Set<() => void>()
  private readonly work = new Map<number, Work>()
  private nextId = 1
  /** The files of a pick that was too large, with how they were to be added. */
  private rest: { files: Picked[]; into: AddInto; options: AddOptions } | null = null
  /** Picks come into the list in their order, and are looked at one after another; those before go on being sent meanwhile. */
  private picks: Promise<void> = Promise.resolve()
  private looks: Promise<void> = Promise.resolve()
  private questions: Promise<unknown> = Promise.resolve()
  private looksLeft = 0
  private answer: ((isYes: boolean) => void) | null = null
  private stopping = new AbortController()
  private isAsking = false
  /** Their bytes are in the storage, and the server is to be told. */
  private readonly arrived: Array<{ id: number; objectId: string }> = []
  private finishing: ReturnType<typeof setTimeout> | true | null = null
  /** How often in a row the server gave no answer, the storage took no file, and nothing could be read of how far the files are. */
  private failures = 0
  private storeFailures = 0
  private readFailures = 0
  private awayError: unknown = null
  private waiting: Promise<void> | null = null
  private endWait: (() => void) | null = null
  /** Files that were taken off the list: an answer that was on its way meanwhile still has them. */
  private readonly offTheList = new Set<string>()
  private telling: ReturnType<typeof setTimeout> | null = null
  private following: ReturnType<typeof setTimeout> | null = null
  /** The time of the server at which the first of these files was added, by place. */
  private readonly since = new Map<string | null, string>()

  constructor(
    readonly client: Client,
    private readonly orgId: string,
    private readonly deps: Omit<AddLineDeps, 'client'> = {},
    private readonly keeper: AddLineKeeper = {},
  ) {}

  readonly subscribe = (tell: () => void): (() => void) => {
    this.listeners.add(tell)
    this.follow()
    return () => void this.listeners.delete(tell)
  }
  readonly snapshot = (): AddLineState => this.data
  /** A page shows it. */
  isWatched(): boolean {
    return this.listeners.size > 0
  }

  // ── what the person does ────────────────────────────────────────────────────

  add(files: readonly Picked[], into: AddInto, options: AddOptions): void {
    const isAnotherTime = this.isOver()
    this.next('picks', () => this.take([...files], into, options))
    // what was added before is over
    if (isAnotherTime) this.forget()
    // whoever adds more after Stop means these; those that were stopped wait for "Go on"
    this.beginAgain()
    this.set({ hidden: this.data.hidden + (options.hidden ?? 0) })
  }

  readonly answerQuestion = (isYes: boolean): void => {
    this.answer?.(isYes)
  }

  /** The next hundred of a pick that was too large. */
  addRest(): void {
    const { rest } = this
    if (!rest) return
    this.rest = null
    this.set({ later: 0 })
    this.next('picks', () => this.take(rest.files, rest.into, rest.options, true))
  }
  dropRest(): void {
    this.rest = null
    this.set({ later: 0 })
  }

  /** Nothing new begins, and what is on its way ends where it is. */
  stop(): void {
    this.stopping.abort(new Stopped())
    this.answer?.(false)
    const kept = new Set<number>()
    for (const { id, isUpdate, state } of this.data.entries) {
      if (state === 'sending' && (isUpdate || this.hasArrived(id))) kept.add(id)
      else this.work.get(id)?.sending?.abort(new Stopped())
    }
    this.patch((e) => isUnsent(e.state) && !kept.has(e.id), { state: 'stopped', percent: 0 })
    this.set({ pause: 'stopped', problem: null })
    this.endWait?.()
  }

  goOn(): void {
    this.beginAgain()
    this.again(this.data.entries.filter((e) => e.state === 'stopped').map((e) => e.id))
  }

  private beginAgain(): void {
    if (!this.stopping.signal.aborted) return
    this.stopping = new AbortController()
    this.set({ pause: null, problem: null })
  }

  /** The person does not want to wait for the next try. */
  tryNow(): void {
    this.endWait?.()
    if (this.following) this.follow(true)
  }

  /** Sends files again that did not arrive, and has those read again that could not be read. */
  async tryAgain(ids: readonly number[]): Promise<void> {
    if (this.stopping.signal.aborted) this.goOn()
    const chosen = this.data.entries.filter((e) => ids.includes(e.id))
    this.again(chosen.filter((e) => e.state === 'failed' && this.work.has(e.id)).map((e) => e.id))
    let isBehind = false
    await forEach(chosen, AT_A_TIME, async ({ id, file, state }) => {
      if (state !== 'sent' || !file || !canRetry(file)) return
      try {
        const { file: now } = await this.patient(() => this.client.call('specs.knowledge.retry', { params: { orgId: this.orgId, fileId: file.id } }))
        this.patch(id, { file: now, isBeingRead: false, problem: null })
      } catch (error) {
        // somebody else had it read again a moment before
        if (reasonOf(error) === 'not_failed') isBehind = true
        else this.patch(id, { problem: knowledgeProblem(error) })
      }
    })
    if (isBehind) await this.readNow()
    this.follow()
  }

  /** Files with the same content as one that is here are added all the same. */
  addAnyway(): void {
    const ids = this.data.entries.filter((e) => e.state === 'same').map((e) => e.id)
    for (const id of ids) if (this.work.has(id)) this.work.get(id)!.isAnyway = true
    this.patch((e) => ids.includes(e.id), { state: 'waits', sameAs: null, file: null })
    this.fill()
  }

  /**
   * Takes files off the list. One that has an address and no bytes yet, and one that is here and cannot be used as it is, is deleted; not
   * a file that was here before, of which this would be the next version.
   */
  leaveOut(ids: readonly number[]): void {
    const gone = this.data.entries.filter((e) => ids.includes(e.id))
    this.set({ entries: this.data.entries.filter((e) => !ids.includes(e.id)) })
    for (const { id, file } of gone) {
      if (file) this.offTheList.add(file.id)
      this.work.get(id)?.sending?.abort(new Stopped())
      this.work.delete(id)
    }
    if (this.unsentCount() === 0) {
      this.storeFailures = 0
      this.isBack()
    }
    const isUseless = ({ file, isUpdate, state }: AddEntry) => file !== null && !isUpdate && state !== 'same' && file.status !== 'ready' && (state !== 'sent' || !stillWorking([file]))
    void forEach(gone.filter(isUseless), AT_A_TIME, async (entry) => {
      try {
        await this.patient(() => this.client.call('specs.knowledge.delete', { params: { orgId: this.orgId, fileId: entry.file!.id } }))
      } catch (error) {
        // it is still here, and the person is to know it
        if (codeOf(error) !== 'not_found' && !isHandledBySession(error)) {
          this.offTheList.delete(entry.file!.id)
          this.set({ entries: [...this.data.entries, { ...entry, problem: knowledgeProblem(error) }] })
        }
      }
    })
    this.fill()
  }

  /** Asks again after what passes by itself, for something that does not hold up the line. */
  async patient<T>(ask: () => Promise<T>): Promise<T> {
    for (let tries = 0; ; tries++) {
      try {
        return await ask()
      } catch (error) {
        if (!isPassing(error) || tries === PATIENT_TRIES) throw error
        const wait = Math.max(codeOf(error) === 'rate_limited' ? retryAfterOf(error) * 1000 : 0, this.waitAfter(tries))
        await new Promise((resolve) => setTimeout(resolve, wait))
      }
    }
  }

  /** The person has seen what became of them. */
  clear(): void {
    this.stop()
    this.leaveOut(this.data.entries.filter((e) => e.state !== 'sent' && e.state !== 'same').map((e) => e.id))
    this.forget()
  }

  /** One of the files is this now; the page did something to it. */
  put(file: KnowledgeFile): void {
    if (!this.data.entries.some((e) => e.file?.id === file.id)) return
    this.patch((e) => e.file?.id === file.id, { file })
    this.follow()
  }
  drop(fileIds: readonly string[]): void {
    for (const id of fileIds) this.offTheList.add(id)
    if (this.data.entries.some((e) => e.file && fileIds.includes(e.file.id))) this.set({ entries: this.data.entries.filter((e) => !e.file || !fileIds.includes(e.file.id)) })
  }

  /** Whether closing the page would lose something, and how much. */
  isUnsent(): boolean {
    return this.unsentCount() > 0
  }
  unsentCount(): number {
    return this.data.entries.filter((e) => isUnsent(e.state) || (e.state === 'stopped' && this.work.has(e.id))).length
  }
  /** What it waits for to pass while it is `away`, for whoever does not want to wait for ever. */
  get waitsFor(): unknown {
    return this.data.pause === 'away' ? this.awayError : null
  }
  /** Files were given that the line has not looked at to their end yet. */
  get isLooking(): boolean {
    return this.looksLeft > 0
  }
  /** What the person gave for an entry; nothing for one that this page only knows from the server. */
  givenFor(id: number): PickedFile | undefined {
    return this.work.get(id)?.file
  }
  /** Everything has ended, one way or another, and there is nothing left to decide about sending it. */
  isOver(): boolean {
    return !this.isLooking && !this.data.question && this.data.later === 0 && this.data.entries.every((e) => (e.state === 'sent' && e.file !== null && !stillWorking([e.file])) || e.state === 'same' || e.state === 'refused')
  }

  /**
   * What is read to its end is news for a moment only. A long list, and one with a file that needs somebody, stays until the person closes
   * it. `isLeaving`: the person goes away from the files, and has seen what was not taken.
   */
  forgetIfDone(isLeaving = false): void {
    const { entries } = this.data
    const isSeen = (e: AddEntry) => e.state === 'same' || (e.state === 'sent' && e.file?.status === 'ready') || (isLeaving && e.state === 'refused')
    if (entries.length > 0 && entries.length <= SHORT_LIST && this.isOver() && entries.every(isSeen)) this.forget()
  }

  private forget(): void {
    this.work.clear()
    this.rest = null
    this.storeFailures = 0
    this.since.clear()
    this.offTheList.clear()
    this.keeper.since?.(this.since)
    if (this.stopping.signal.aborted) this.stopping = new AbortController()
    this.data = NOTHING
    this.tell()
  }

  // ── before anything is sent ─────────────────────────────────────────────────

  private next(after: 'picks' | 'looks', look: () => Promise<void>): void {
    this.looksLeft++
    this[after] = this[after].then(look).catch(() => {}).then(() => {
      this.looksLeft--
      this.tell()
    })
  }

  /** Whoever chose files sees them in the list, also while the server is away and nothing can be asked about them. */
  private async take(files: Picked[], into: AddInto, options: AddOptions, isRest = false): Promise<void> {
    // DRD-14: no recording goes without the word that everyone in it agreed
    const recordings = options.recordings && options.recordingsAgreed === true
    const taken: Picked[] = []
    const refused: AddEntry[] = []
    for (const one of files) {
      const reason = reasonAgainst(one.file, recordings)
      if (reason) refused.push(entryOf(this.nextId++, one, { state: 'refused', refused: refusalOf(reason), problem: pickProblem(reason, one.file.name, options.recordings) }))
      else taken.push(one)
    }
    if (taken.length > KNOWLEDGE_FILES_AT_ONCE) {
      const isYes = isRest || (await this.ask({ kind: 'many', chosen: taken.length, most: KNOWLEDGE_FILES_AT_ONCE }))
      const left = isYes ? taken.splice(KNOWLEDGE_FILES_AT_ONCE) : taken.splice(0)
      if (isYes) {
        this.rest = { files: left, into, options: { ...options, hidden: 0 } }
        this.set({ later: left.length })
      }
    }
    const entries = taken.map((one) => entryOf(this.nextId++, one, { state: this.stopping.signal.aborted ? 'stopped' : 'looking' }))
    entries.forEach(({ id }, i) => this.work.set(id, { file: taken[i]!.file, into, recordingsAgreed: options.recordingsAgreed === true, isAnyway: options.isAnyway === true, sha256: null, address: null, sending: null }))
    this.set({ entries: [...this.data.entries, ...entries, ...refused] })
    const ids = entries.map((e) => e.id)
    this.next('looks', async () => {
      await this.readyPhotos(ids)
      await this.refuseTooLarge(ids.filter((id) => (this.work.get(id)?.file.size ?? 0) > LARGE_BYTES))
      await this.fingerprint(ids)
    })
  }

  /** A photo goes as the server takes it, and without the place where it was taken (`host/files/photos.ts`). */
  private async readyPhotos(ids: readonly number[]): Promise<void> {
    for (const id of ids) {
      const work = this.work.get(id)
      if (!work || this.stateOf(id) !== 'looking' || !isKnowledgeImageType(this.typeOf(id))) continue
      try {
        const ready = await photoToSend(work.file, { bytes: KNOWLEDGE_IMAGE_MAX_BYTES })
        if (ready.size > KNOWLEDGE_IMAGE_MAX_BYTES) {
          this.work.delete(id)
          this.patch(id, { state: 'refused', refused: refusalOf('imageSize'), problem: pickProblem('imageSize', work.file.name, false) })
        } else if (ready !== work.file) {
          work.file = ready
          this.patch(id, { name: ready.name, size: ready.size })
        }
      } catch (error) {
        this.patch(id, { state: 'failed', problem: unreadable(error) })
      }
    }
  }

  /** A film of two gigabytes is not read to its end to be told that it is too large. When that cannot be asked, it is said later. */
  private async refuseTooLarge(ids: readonly number[]): Promise<void> {
    if (ids.length === 0) return
    try {
      const { files } = await this.askAbout(ids)
      ids.forEach((id, i) => this.takeSize(id, files[i]?.maxBytes ?? null))
    } catch {
      // whatever it is, asking about all of them says it again
    }
  }

  private takeSize(id: number, maxBytes: number | null): void {
    const file = this.work.get(id)?.file
    if (maxBytes === null || !file) return
    this.work.delete(id)
    this.patch(id, { state: 'refused', refused: { for: 'size', maxBytes }, problem: { key: recordingTypeOf(file) ? 'specs.knowledge.recordings.errors.tooLarge' : 'specs.knowledge.pick.size', values: { name: file.name, size: sizeWords(maxBytes, activeLanguage()) } } })
  }

  private askAbout(ids: readonly number[]): Promise<KnowledgeCheckResult> {
    const { into } = this.work.get(ids[0]!)!
    const body = {
      files: ids.map((id) => {
        const { file, sha256, isAnyway } = this.work.get(id)!
        // of one that goes in any case it is not asked whether its content is here
        return { name: file.name.trim(), contentType: this.typeOf(id), sizeBytes: file.size, ...(sha256 === null || isAnyway ? {} : { sha256 }), ...this.folderOf(id) }
      }),
      ...(into.folderId ? { folderId: into.folderId } : {}),
    }
    const { orgId } = this
    return this.steady(() =>
      into.projectId === null
        ? this.client.call('specs.knowledge.org.checkFiles', { params: { orgId }, body })
        : this.client.call('specs.knowledge.project.checkFiles', { params: { orgId, projectId: into.projectId }, body }),
    )
  }

  /** Works out what each file holds, and asks the server what would become of them. */
  private async fingerprint(ids: readonly number[]): Promise<void> {
    const hash = this.deps.hash ?? ((file: UploadFile) => hashInWorker(file))
    for (const id of ids) {
      const work = this.work.get(id)
      if (!work || this.stateOf(id) !== 'looking' || work.sha256 !== null) continue
      try {
        work.sha256 = await hash(work.file)
      } catch (error) {
        this.patch(id, { state: 'failed', problem: unreadable(error) })
      }
    }
    const looked = ids.filter((id) => this.stateOf(id) === 'looking')
    for (const group of this.byPlace(looked)) {
      try {
        await this.check(group)
      } catch (error) {
        if (!(error instanceof Stopped)) this.giveUp(group, error)
      }
    }
    this.fill()
  }

  private async check(ids: readonly number[]): Promise<void> {
    const { files, fits, maxFiles } = await this.askAbout(ids)
    const isSame = (i: number) => files[i]?.same != null
    ids.forEach((id, i) => {
      const { same, replaces, maxBytes } = files[i] ?? { same: null, replaces: null, maxBytes: null }
      if (this.stateOf(id) !== 'looking') return
      if (maxBytes !== null) return this.takeSize(id, maxBytes)
      if (isSame(i)) this.patch(id, { state: 'same', sameAs: { fileId: same!.fileId, name: same!.name } })
      else if (replaces) this.patch(id, { isUpdate: true })
    })
    const wanted = ids.filter((id, i) => !isSame(i) && this.stateOf(id) === 'looking')
    if (fits < wanted.length) {
      const isYes = await this.ask({ kind: 'room', wanted: wanted.length, fits, most: maxFiles })
      this.leaveOut(isYes ? wanted.slice(fits) : wanted)
    }
    this.patch((e) => ids.includes(e.id) && e.state === 'looking', { state: 'waits' })
  }

  /** One question after another. */
  private ask(question: AddQuestion): Promise<boolean> {
    const answer = this.questions.then(() => this.askNow(question))
    this.questions = answer
    return answer
  }
  private async askNow(question: AddQuestion): Promise<boolean> {
    if (this.stopping.signal.aborted) return false
    const isYes = await new Promise<boolean>((resolve) => {
      this.answer = resolve
      this.set({ question })
    })
    this.answer = null
    this.set({ question: null })
    return isYes
  }

  // ── sending ─────────────────────────────────────────────────────────────────

  /** Begins whatever can begin now. */
  private fill(): void {
    if (this.stopping.signal.aborted) return
    const sending = this.data.entries.filter((e) => e.state === 'sending')
    let busy = sending.filter((e) => this.work.get(e.id)?.sending).length
    for (const { id } of sending) {
      if (busy >= AT_A_TIME) break
      const work = this.work.get(id)
      if (!work?.address || work.sending || this.hasArrived(id)) continue
      busy++
      void this.send(id, work)
    }
    const ready = sending.filter(({ id }) => this.work.get(id)?.address && !this.work.get(id)!.sending && !this.hasArrived(id)).length
    if (!this.isAsking && ready < AT_A_TIME && this.data.entries.some((e) => e.state === 'waits')) void this.askAddresses()
  }

  /** The next files that wait, as many as one request takes: of one place, and never two of one name, of which the second is the next version of the first. */
  private nextGroup(): number[] {
    const group: number[] = []
    const onTheWay = new Set(this.data.entries.filter((e) => e.state === 'sending').map((e) => nameKey(e)))
    let [place, bytes]: [string | null, number] = [null, 0]
    for (const entry of this.data.entries) {
      if (entry.state !== 'waits') continue
      const { into, recordingsAgreed } = this.work.get(entry.id)!
      const at = JSON.stringify([into.projectId, into.folderId, recordingsAgreed])
      if (onTheWay.has(nameKey(entry)) || (place !== null && place !== at)) continue
      if (group.length === Math.min(GROUP, KNOWLEDGE_FILES_PER_REQUEST) || bytes > BYTES_BEFORE_THE_LAST) break
      place = at
      group.push(entry.id)
      onTheWay.add(nameKey(entry))
      bytes += entry.size
    }
    return group
  }

  private async askAddresses(): Promise<void> {
    let ids = this.nextGroup()
    if (ids.length === 0) return
    this.isAsking = true
    this.patch((e) => ids.includes(e.id), { state: 'sending', percent: 0 })
    try {
      while (ids.length > 0) {
        try {
          await this.addressesFor(ids)
          break
        } catch (error) {
          // one file is refused for what it is, such as its size: the others go without it
          const refused = ids[detailNumber(error, 'file') ?? -1]
          if (refused === undefined || isPassing(error)) throw error
          const maxBytes = codeOf(error) === 'payload_too_large' ? detailNumber(error, 'maxBytes') : undefined
          if (maxBytes !== undefined) this.takeSize(refused, maxBytes)
          else this.patch(refused, { state: 'refused', refused: { for: 'platform' }, problem: refusedFileProblem(error, this.work.get(refused)!.file, activeLanguage()) })
          ids = ids.filter((id) => id !== refused)
        }
      }
    } catch (error) {
      if (error instanceof Stopped) this.patch((e) => ids.includes(e.id) && e.state === 'sending', { state: 'stopped' })
      else if (codeOf(error) === 'limit_reached') void this.roomAgain(ids)
      else this.giveUp(ids, error)
    } finally {
      this.isAsking = false
    }
    this.fill()
  }

  private async addressesFor(ids: readonly number[]): Promise<void> {
    const { into } = this.work.get(ids[0]!)!
    const body = {
      files: ids.map((id) => {
        const { file, sha256, recordingsAgreed } = this.work.get(id)!
        return { name: file.name.trim(), contentType: this.typeOf(id), sizeBytes: file.size, sha256: sha256!, ...this.folderOf(id), ...(recordingsAgreed && recordingTypeOf(file) ? { recordingAgreed: true as const } : {}) }
      }),
      ...(into.folderId ? { folderId: into.folderId } : {}),
      onlyChanged: true as const,
    }
    const { orgId } = this
    const asked = (this.deps.now ?? Date.now)()
    const answer = await this.steady(() => {
      const options = { idempotencyKey: (this.deps.newKey ?? createIdempotencyKey)() }
      return into.projectId === null
        ? this.client.call('specs.knowledge.org.upload', { params: { orgId }, body }, options)
        : this.client.call('specs.knowledge.project.upload', { params: { orgId, projectId: into.projectId }, body }, options)
    })
    const addresses = new Map(answer.uploads.map((upload) => [upload.fileId, upload]))
    ids.forEach((id, i) => {
      const file = answer.files[i]
      const work = this.work.get(id)
      // it was left out while the server was asked
      if (!file || !work) return
      this.takeSince(into.projectId, file.added?.at ?? file.updatedAt)
      const address = addresses.get(file.id)
      const isUpdate = file.currentVersion > 1
      // a clock that is wrong here must not make an address old that is new
      if (address) work.address = { objectId: address.objectId, url: address.url, headers: address.headers, expiresAt: asked + 14 * 60_000 }
      this.patch(id, address ? { file, isUpdate } : { file, isUpdate, state: 'sent', percent: 100 })
    })
    this.follow()
  }

  private async send(id: number, work: Work): Promise<void> {
    const address = work.address!
    const now = this.deps.now ?? Date.now
    const isInParts = work.file.size >= OBJECT_IN_PARTS_BYTES
    if (!isInParts && address.expiresAt - now() < ADDRESS_LEFT_MS) return this.anew(id, work)
    const controller = new AbortController()
    work.sending = controller
    try {
      const { signal } = controller
      const onProgress = (sent: number, total: number) => this.patch(id, { percent: total > 0 ? Math.min(100, Math.floor((sent / total) * 100)) : 100 }, true)
      // one that replaces a file goes to its end also after Stop
      const ask = <T>(question: () => Promise<T>) => this.steady(question, this.data.entries.some((e) => e.id === id && e.isUpdate))
      if (isInParts) await sendInParts(this.client, { orgId: this.orgId, objectId: address.objectId }, work.file, { signal, ask, onProgress })
      else {
        await (this.deps.put ?? xhrPut)(address.url, address.headers, work.file, { signal, onProgress, isOnce: true })
        this.storeFailures = 0
        this.isBack()
      }
      work.sending = null
      this.patch(id, { percent: 100 }, true)
      this.arrived.push({ id, objectId: address.objectId })
      this.finishSoon()
    } catch (error) {
      work.sending = null
      // "Go on" may have come already, and it waits for its turn again
      if (controller.signal.aborted) return this.fill()
      if (isInParts) return this.partsEnded(id, work, error)
      if (isPassing(error)) {
        // the bytes may have arrived and only the answer was lost: the server knows, and is asked when the line is there again
        work.address = null
        await this.lineBack(error, 'storeFailures')
        return this.anew(id, work)
      }
      if (error instanceof SignedPutError && error.status === 403 && address.expiresAt - now() < 5 * 60_000) return this.anew(id, work)
      // the storage has the fingerprint of the file as it was chosen: it was changed or taken away since
      this.patch(id, { state: 'failed', percent: 0, problem: { key: 'specs.knowledge.adding.changed' } })
      work.address = null
      work.sha256 = null
    }
    this.fill()
  }

  /** Why a large file was not sent to its end. */
  private partsEnded(id: number, work: Work, error: unknown): void {
    // another page finished it, or it waited too long: the server says what is left to do
    if (codeOf(error) === 'not_found' || error instanceof Stopped) return this.anew(id, work)
    if (error instanceof FileGone) work.sha256 = null
    if (error instanceof FileGone) this.patch(id, { state: 'failed', percent: 0, problem: unreadable(error) })
    else if (codeOf(error) === 'checksum_mismatch' || codeOf(error) === 'conflict') this.patch(id, { state: 'failed', percent: 0, problem: { key: 'specs.knowledge.adding.notArrived' } })
    else this.giveUp([id], error)
    work.address = null
    this.fill()
  }

  /** It needs another address. */
  private anew(id: number, work: Work): void {
    work.address = null
    // the parts of a large file that have arrived are not sent again
    const percent = work.file.size >= OBJECT_IN_PARTS_BYTES ? {} : { percent: 0 }
    if (this.stateOf(id) === 'sending') this.patch(id, { state: this.stopping.signal.aborted ? 'stopped' : 'waits', ...percent })
    this.fill()
  }

  private hasArrived(id: number): boolean {
    return this.arrived.some((one) => one.id === id)
  }

  private finishSoon(): void {
    const isLast = !this.data.entries.some((e) => (e.state === 'sending' || e.state === 'waits') && !this.hasArrived(e.id))
    if (this.finishing === true) return
    if (this.finishing) clearTimeout(this.finishing)
    this.finishing = setTimeout(() => void this.finish(), isLast || this.arrived.length >= GROUP ? 0 : FINISH_AFTER_MS)
    this.fill()
  }

  /** Tells the server which files arrived, up to twenty with one request. */
  private async finish(): Promise<void> {
    this.finishing = true
    try {
      while (this.arrived.length > 0) {
        // also after Stop: the bytes are there
        const some = this.arrived.slice(0, OBJECTS_COMPLETED_AT_ONCE)
        const known = await this.finished(some.map((one) => one.objectId))
        this.arrived.splice(0, some.length)
        for (const { id, objectId } of some) {
          const state = known.get(objectId)
          if (state === 'pending') {
            // a part of it is missing after all
            const work = this.work.get(id)
            if (work) this.anew(id, work)
            continue
          }
          if (state === undefined || state === 'rejected' || state === 'deleting') this.patch(id, { state: 'failed', percent: 0, problem: { key: 'specs.knowledge.adding.notArrived' } })
          else this.patch(id, { state: 'sent', percent: 100 })
          const work = this.work.get(id)
          if (work) work.address = null
        }
      }
    } catch (error) {
      this.giveUp(this.arrived.splice(0).map((one) => one.id), error)
    } finally {
      this.finishing = null
    }
    this.follow()
    this.fill()
  }

  private async finished(objectIds: string[]): Promise<Map<string, string>> {
    try {
      const { objects } = await this.steady(() => this.client.call('objects.completeMany', { params: { orgId: this.orgId }, body: { objectIds } }, { idempotencyKey: createIdempotencyKey() }), true)
      return new Map(objects.map((o) => [o.id, o.state]))
    } catch (error) {
      // somebody deleted them all meanwhile
      if (codeOf(error) === 'not_found') return new Map()
      throw error
    }
  }

  /** There was room when the files were looked at, and there is not any more: somebody else added some. */
  private async roomAgain(ids: readonly number[]): Promise<void> {
    this.patch((e) => ids.includes(e.id) || e.state === 'waits', { state: 'looking', percent: 0 })
    const looked = this.data.entries.filter((e) => e.state === 'looking' && this.work.get(e.id)?.sha256).map((e) => e.id)
    this.next('looks', () => this.fingerprint(looked))
  }

  /** These cannot be sent for a reason that does not pass; when nothing can be added here any more, that is so for all. */
  private giveUp(ids: readonly number[], error: unknown): void {
    const problem = isShut(error) ? { key: 'specs.knowledge.adding.shut' } : knowledgeProblem(error)
    if (isShut(error)) return this.patch((e) => isUnsent(e.state) || e.state === 'stopped', { state: 'failed', percent: 0, problem })
    this.patch((e) => ids.includes(e.id), { state: 'failed', percent: 0, problem })
  }

  private again(ids: readonly number[]): void {
    const isKnown = (id: number) => this.work.get(id)?.sha256 != null
    this.patch((e) => ids.includes(e.id), { problem: null, percent: 0 })
    this.patch((e) => ids.includes(e.id) && isKnown(e.id), { state: 'waits' })
    this.patch((e) => ids.includes(e.id) && !isKnown(e.id), { state: 'looking' })
    for (const id of ids) if (this.work.has(id)) this.work.get(id)!.address = null
    const unknown = ids.filter((id) => !isKnown(id) && this.work.has(id))
    if (unknown.length > 0) this.next('looks', () => this.fingerprint(unknown))
    this.fill()
  }

  // ── the line breaks ─────────────────────────────────────────────────────────

  /** Asks until there is an answer. `isKept`: also after Stop, because what it tells has happened. */
  private async steady<T>(ask: () => Promise<T>, isKept = false): Promise<T> {
    for (;;) {
      if (!isKept && this.stopping.signal.aborted) throw new Stopped()
      try {
        const answer = await ask()
        this.failures = this.readFailures = 0
        this.isBack()
        return answer
      } catch (error) {
        // Stop, and perhaps "Go on" already: this one is over, and does not wait for the network
        if (error instanceof Stopped) throw error
        if (codeOf(error) === 'unauthenticated' || codeOf(error) === 'reauth_required') await this.signInAgain()
        else if (isPassing(error)) await this.lineBack(error)
        else throw error
      }
    }
  }

  private waitAfter(failures: number): number {
    const { first, most } = this.deps.waits ?? WAITS
    return Math.min(most, first * 2 ** failures)
  }

  private async signInAgain(): Promise<void> {
    this.set({ pause: 'signedOut', problem: null })
    await (this.deps.signedIn ?? (() => new Promise<void>(() => {})))()
    if (this.data.pause === 'signedOut') this.set({ pause: null })
  }

  private isAway(error: unknown): void {
    this.awayError = error
    if (this.data.pause === null) this.set({ pause: 'away', problem: error instanceof SignedPutError ? { key: 'specs.knowledge.adding.away' } : knowledgeProblem(error) })
  }
  /** Something got through. A storage that takes nothing is still away when the server answers. */
  private isBack(): void {
    if (this.data.pause === 'away' && this.storeFailures === 0) this.set({ pause: null, problem: null })
  }

  /** Resolves when it is worth another try; everything that waits, waits together. */
  private lineBack(error: unknown, of: 'failures' | 'storeFailures' = 'failures'): Promise<void> {
    this.waiting ??= new Promise<void>((resolve) => {
      const asked = codeOf(error) === 'rate_limited' ? retryAfterOf(error) * 1000 : 0
      const wait = Math.max(asked, this.waitAfter(this[of]))
      const isFirst = this[of]++ === 0
      // one request that got lost is no news: it is tried again first
      if (!isFirst || asked > 0 || isOffline()) this.isAway(error)
      const end = () => {
        clearTimeout(timer)
        if (typeof window !== 'undefined') window.removeEventListener('online', end)
        this.waiting = this.endWait = null
        resolve()
      }
      const timer = setTimeout(end, wait)
      if (typeof window !== 'undefined') window.addEventListener('online', end)
      this.endWait = end
    })
    return this.waiting
  }

  // ── what the server makes of them ───────────────────────────────────────────

  private takeSince(projectId: string | null, at: string): void {
    const known = this.since.get(projectId)
    if (known !== undefined && known <= at) return
    this.since.set(projectId, at)
    this.keeper.since?.(this.since)
  }

  /** Finds what was sent before the page was loaded anew, or in another tab. */
  async resume(since: ReadonlyMap<string | null, string>, isOpening = false): Promise<void> {
    for (const [projectId, at] of since) this.takeSince(projectId, at)
    await this.readNow(isOpening)
    this.follow()
  }

  private follow(isNow = false): void {
    if (this.following && isNow) {
      clearTimeout(this.following)
      this.following = null
    }
    if (this.following || this.since.size === 0) return
    const working = this.data.entries.filter((e) => e.state === 'sent' && e.file && stillWorking([e.file]))
    if (working.length === 0) return
    // DRD-14: a meeting takes long; and nobody may be looking
    const isLong = working.every((e) => isBeingWrittenDown(e.file!)) || this.listeners.size === 0
    const { poll, pollLong } = this.deps.waits ?? WAITS
    const wait = isNow ? 0 : isLong ? pollLong : poll
    this.following = setTimeout(async () => {
      await this.readNow()
      this.following = null
      this.follow()
    }, wait)
  }

  private async readNow(isOpening = false): Promise<void> {
    const { orgId } = this
    for (const [projectId, since] of [...this.since]) {
      let read: KnowledgeAdded
      try {
        read = projectId === null ? await this.client.call('specs.knowledge.org.added', { params: { orgId }, query: { since } }) : await this.client.call('specs.knowledge.project.added', { params: { orgId, projectId }, query: { since } })
      } catch (error) {
        // the page goes on asking, except where it may not any more
        if (isShut(error)) this.since.delete(projectId)
        else if (isPassing(error) && codeOf(error) !== 'rate_limited' && (this.readFailures++ > 0 || isOffline())) this.isAway(error)
        continue
      }
      this.readFailures = 0
      this.isBack()
      this.takeRead(projectId, read, isOpening)
    }
  }

  private takeRead(projectId: string | null, { files, hasMore }: KnowledgeAdded, isOpening: boolean): void {
    const byId = new Map(files.map((f) => [f.file.id, f]))
    const shown = new Set<string>()
    const entries = this.data.entries.flatMap((entry) => {
      if (!entry.file || entry.state === 'same') return [entry]
      shown.add(entry.file.id)
      const found = byId.get(entry.file.id)
      if (!found) {
        // deleted, or moved to another place: it is nothing of this list any more
        const isGone = entry.state === 'sent' && !hasMore && (entry.file.private?.projectId ?? entry.file.projectId) === projectId
        return isGone ? [] : [entry]
      }
      const isLost = found.file.status === 'failed' && found.file.failedReason === 'upload_rejected' && this.work.has(entry.id) && entry.state === 'sent'
      // its content may have changed since it was looked at
      if (isLost) this.work.get(entry.id)!.sha256 = null
      if (isLost) return [{ ...entry, file: found.file, state: 'failed' as const, problem: { key: 'specs.knowledge.adding.notArrived' } }]
      const isEarlier = entry.isEarlier === true && entry.file.updatedAt === found.file.updatedAt
      return [{ ...entry, file: found.file, extent: found.extent, isBeingRead: found.isBeingRead, isEarlier }]
    })
    const others = files.filter((f) => !shown.has(f.file.id) && !this.offTheList.has(f.file.id) && f.file.status !== 'uploading')
    // what another tab sent, or this one before it was loaded anew; the oldest first, as they were added
    for (const { file, extent, isBeingRead } of others.reverse()) {
      if (this.data.entries.length === 0 || !this.isUnsentHere(file)) entries.push({ id: this.nextId++, name: file.name, path: null, size: file.sizeBytes, state: 'sent', percent: 100, problem: null, refused: null, file, sameAs: null, isUpdate: file.currentVersion > 1, extent, isBeingRead, isEarlier: isOpening && !stillWorking([file]) })
    }
    this.set({ entries })
  }
  /** The answer that gives a file its place in the list is still on its way. */
  private isUnsentHere(file: KnowledgeFile): boolean {
    return this.isAsking && this.data.entries.some((e) => e.state === 'sending' && e.file === null && e.name.normalize('NFC') === file.name)
  }

  // ── small things ────────────────────────────────────────────────────────────

  private stateOf(id: number): AddState | undefined {
    return this.data.entries.find((e) => e.id === id)?.state
  }

  private typeOf(id: number): string {
    const { file, recordingsAgreed } = this.work.get(id)!
    return (recordingsAgreed ? recordingTypeOf(file) : null) ?? knowledgeContentTypeOf(file)!
  }

  private folderOf(id: number): { folderPath?: string[] } {
    const path = this.data.entries.find((e) => e.id === id)?.path
    return path ? { folderPath: [...path] } : {}
  }

  /** The files that go to one place, in groups of what one question takes. */
  private byPlace(ids: readonly number[]): number[][] {
    const groups = new Map<string, number[]>()
    for (const id of ids) {
      const { into } = this.work.get(id)!
      const key = JSON.stringify([into.projectId, into.folderId])
      groups.set(key, [...(groups.get(key) ?? []), id])
    }
    return [...groups.values()].flatMap((group) => Array.from({ length: Math.ceil(group.length / KNOWLEDGE_FILES_AT_ONCE) }, (_, i) => group.slice(i * KNOWLEDGE_FILES_AT_ONCE, (i + 1) * KNOWLEDGE_FILES_AT_ONCE)))
  }

  private patch(which: number | ((entry: AddEntry) => boolean), change: Partial<AddEntry>, isProgress = false): void {
    const isMeant = typeof which === 'number' ? (e: AddEntry) => e.id === which : which
    if (!this.data.entries.some(isMeant)) return
    this.data = { ...this.data, entries: this.data.entries.map((e) => (isMeant(e) ? { ...e, ...change } : e)) }
    if (!isProgress) this.tell()
    else this.telling ??= setTimeout(() => this.tell(), TELL_MS)
  }

  private set(change: Partial<AddLineState>): void {
    this.data = { ...this.data, ...change }
    this.tell()
  }

  private tell(): void {
    if (this.telling) clearTimeout(this.telling)
    this.telling = null
    this.keeper.changed?.()
    for (const tell of [...this.listeners]) tell()
  }
}

const nameKey = ({ name, path }: Pick<AddEntry, 'name' | 'path'>): string => JSON.stringify([path, name.trim().normalize('NFC')])

function entryOf(id: number, { file, path }: Picked, now: Pick<AddEntry, 'state'> & Partial<AddEntry>): AddEntry {
  return { id, name: file.name, path, size: file.size, percent: 0, problem: null, refused: null, file: null, sameAs: null, isUpdate: false, extent: null, isBeingRead: false, ...now }
}

/** It is not there any more, or may not be read: another choice helps, and trying again only when it is back. */
const unreadable = (error: unknown): SpecsProblem => ({ key: error instanceof FileGone ? 'specs.project.errors.fileGone' : error instanceof PhotoUnreadable ? 'specs.project.errors.photoUnreadable' : 'specs.knowledge.adding.unreadable' })

const refusalOf = (reason: RefusedFor): Refusal => (reason === 'imageSize' ? { for: reason, maxBytes: KNOWLEDGE_IMAGE_MAX_BYTES } : { for: reason })

export type RefusedFor = 'type' | 'empty' | 'name' | 'imageSize'

/** Why one picked file cannot be sent; null when it can. */
export function reasonAgainst(file: PickedFile, recordings: boolean): RefusedFor | null {
  const type = (recordings ? recordingTypeOf(file) : null) ?? knowledgeContentTypeOf(file)
  if (!type) return 'type'
  if (file.size === 0) return 'empty'
  if (isKnowledgeImageType(type) && file.size > KNOWLEDGE_IMAGE_MAX_BYTES && !canBecomeSmaller(file)) return 'imageSize'
  return knowledgeNameProblem(file.name.trim()) ? 'name' : null
}

export function pickProblem(reason: RefusedFor, name: string, recordings: boolean): SpecsProblem {
  const key = reason === 'type' && recordings ? 'specs.knowledge.recordings.errors.type' : PICK_KEYS[reason]
  return { key, values: { name, size: sizeWords(KNOWLEDGE_IMAGE_MAX_BYTES, activeLanguage()) } }
}

/** The part of the bytes that is sent, of all that are to be sent; null when nothing is on its way. */
export function sentPercent(entries: readonly AddEntry[]): number | null {
  if (!entries.some((e) => isUnsent(e.state))) return null
  const counted = entries.filter((e) => e.state !== 'same' && e.state !== 'refused' && e.state !== 'failed')
  const all = bytesOf(counted)
  return all === 0 ? 0 : Math.floor(counted.reduce((sum, e) => sum + (e.size * (e.state === 'sent' ? 100 : e.percent)) / 100, 0) / all * 100)
}
export { isUnsent }
export type { PutOptions, Client as AddClient }
