/** The files with which runs begin (FIL-1): the service that takes them in, the one that reads the pictures among them (FIL-2), and the part that deletes those that no run has begun with. */
import { pause } from '@nexgile/agent-runtime/clock'
import { createDocumentReader, createPrinter, type DocumentReader, PrintedFiles, type Printer, RemoteOffice, type UnlockRead } from '@nexgile/agent-runtime/documents'
import { AreaFiles } from '@nexgile/agent-runtime/area-files'
import type { ClassDesk } from '@nexgile/agent-runtime/classes'
import type { Connectors } from '@nexgile/agent-runtime/connectors'
import { type ContentChecksOptions, type ContentPolicy, keepsFromModels, rulesForFiles, type RulesForFiles } from '@nexgile/agent-runtime/content-checks'
import { type Clock, type ContentOf, type ContentPlace, type DurableEngine, LinkedRefused, type LinkedSystems, type RunScope } from '@nexgile/agent-runtime/contracts'
import { BroughtFiles, type FetchFile, type FileRules, Files, type FilesOptions, type LinksOfAreas, ScannerAway, USUAL_FILE_RULES, USUAL_MOST_OF_AN_AREA } from '@nexgile/agent-runtime/files'
import { MOST_PICTURES, MOST_PICTURES_OF_LARGE, type ShownToModels } from '@nexgile/agent-runtime/people'
import { AskedPages, createPageReader, createPageShower, type Languages, type LaterPages, type PagePieces, type PageReader, type PageShower, PageWaits, PapersOfFiles, PieceCorrections, ReadPages, textsOfFile, WordCorrections } from '@nexgile/agent-runtime/recognition'
import type { LockedFiles, PasswordQuestions, PasswordQuestionsDeps } from '@nexgile/agent-runtime/locked-files'
import type { ForgettingEngine, StoredRunRecord } from '@nexgile/agent-runtime/record'
import { asOpened, type FileGiver, listAreas, loadFile, settleTroubles, type Store, type WholeRoom } from '@nexgile/agent-runtime/store'
import { fileOfSheet, type SheetFile, type SheetFileKind, type SheetToFile } from '@nexgile/agent-runtime/sheets'
import type { AreaSecrets } from '@nexgile/agent-runtime/secrets'
import { createFileWriter, type Look } from '@nexgile/agent-runtime/written-files'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { rulesOf, sizesInBytes, USUAL_FILES } from './files-settings.ts'
import { errorWords, type Log } from './log.ts'
import { createLockedFiles } from './locked-files-part.ts'
import { onParts } from './new-parts/where-on.ts'
import { watchOffice } from './office-part.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

/** How often the unused ones are looked for. One goes at most so much later than the settings say. */
const EVERY_MS = 3_600_000
/** As the Console and every shop count them. */
const GB = 1_000_000_000

/** Of a file that is damaged or takes too much, nobody can say it, so it counts as one that nobody can open. */
const NEEDS_ONE: ReadonlySet<UnlockRead['is']> = new Set(['locked', 'rights', 'other_way', 'damaged', 'too_much'])
/** The service of all areas, and which of them take files. */
export const LINKS_PATH = '/api/v1/file-links'
/** What a system gets that fetches a file by itself. The name at the end says only of which kind the file is: some systems go by it, and an address is written into many logs. */
export const fileLinksAt = (addressNow: () => string) => (areaId: string, token: string, file: string): string => `${addressNow()}${LINKS_PATH}/${areaId}.${token}/${file}`

export type FileDesk = Files & {
  isOn(areaId: string): boolean
  /** All files of an area: the list, how long they stay, how much room they take, and holds for a legal case (FIL-7). */
  ofArea: AreaFiles
  /** The letter head and the slides of an area. */
  lookOf(areaId: string): Look
  /** Whoever reads files that stay in the system in which they lie (STP-7). */
  linked: LinkedSystems
  /** Makes a file of what stands beside a conversation (TLK-1), with the letter head of the area. */
  sheetFile(areaId: string, sheet: Omit<SheetToFile, 'timeZone'>, as: SheetFileKind, signal?: AbortSignal): Promise<SheetFile>
  /** For how many minutes a system may fetch a file by a link. Null: this area gives none. */
  linkMinutesOf(areaId: string): number | null
  /** Who looks for viruses in the files of an area. Null: nobody does. */
  lookedBy(areaId: string): string | null
  broughtBy(areaId: string, by: FileGiver): BroughtFiles
  /** The text of scans and photos, page by page, what people say about it, and the pages as pictures. */
  pages: ReadPages
  /** Who recognises the words on a page, and in which languages. */
  words: PageReader
  languagesOf(areaId: string): Languages
  corrections: WordCorrections
  /** What else was found on a page, and what people say about it (BLD-4). */
  pieces: PagePieces
  pieceCorrections: PieceCorrections
  /** People who say how much is read of a file, or want one page read once more. */
  asks: AskedPages
  shower: PageShower
  /** The service that opens files of old Office programs, for whoever makes a reader of files. Null: there is none. */
  office: RemoteOffice | null
  /** The photos, scans and PDFs in a file, also in an archive, or on an email or a PDF. */
  papers: PapersOfFiles
  documents: Pick<DocumentReader, 'begin' | 'lines' | 'starts'>
  /** The runs that wait until the pages of a long scan are read (STP-7). */
  waits: PageWaits
  /** How many pages that are pictures are read of one file. */
  mostPages(areaId: string): number
  /** All of a file with which a run began, or that somebody gave with an answer. Null: it is lost. */
  openedOf: ConstructorParameters<typeof LaterPages>[0]['opened']
  /** Makes PDFs of files of Office programs: for whoever writes one, and for the pages of one that somebody looks at. */
  printer: Printer
  printed: PrintedFiles
  /** Opens files that need a password. */
  locked: LockedFiles
  /** Asks somebody for the password of a file for which a run waits. */
  passwordQuestions: PasswordQuestions
  shownToModels(of: ContentOf): Promise<ShownToModels>
  /** What the rules of the area, of the package and of the company do to a file that goes to a system. */
  rulesForSystems(scope: Pick<RunScope, 'areaId' | 'caseId' | 'runId'>): Promise<RulesForFiles>
  /** What they say to one that goes to somebody outside with something in it that stands on none of its pages. */
  rulesForOutside(scope: Pick<RunScope, 'areaId' | 'caseId' | 'runId'>): Promise<ContentPolicy['filesToOutside']>
}

/** `fetchFile`: that of the connectors. `fetch`: that of the network. */
export function createFiles({ settings, areaSettings, engine, store, record, clock, log, policyOf, companyLooks, classes, pieces, fetchFile, links, fetch, room, secrets, questions, isInTests }: { secrets: Pick<AreaSecrets, 'readKey'>; questions: PasswordQuestionsDeps['questions']; /** The tests of a package. */ isInTests: boolean; classes: ClassDesk; links: LinksOfAreas; settings: Pick<Settings, 'areas' | 'encryptionKeys' | 'office'>; areaSettings: Pick<AreaSettingsNow, 'of' | 'onChange'>; engine: ForgettingEngine & Pick<DurableEngine, 'signal'>; store: Store; record: StoredRunRecord; clock: Clock; log: Log; policyOf: ContentChecksOptions['policyOf']; /** Whether a server of the company looks at the texts of this place. It gets no picture. */ companyLooks(areaId: string, place: ContentPlace): boolean; pieces: PagePieces; fetchFile: Connectors['fetchFile']; fetch: (url: string, init: RequestInit) => Promise<Response>; /** The storage of the whole Runtime, where it has a limit. */ room?: WholeRoom | undefined }): { part: Part; files: FileDesk } {
  const rules = new Map(settings.areas.map(({ id, files }) => [id, rulesOf(files)]))
  const from = new Map(settings.areas.map(({ id, files }) => [id, files.from]))
  const picturesIn = (areaId: string) => (settings.areas.find(({ id }) => id === areaId)?.files ?? USUAL_FILES).pictures
  const rulesIn = (areaId: string): FileRules => ({ ...(rules.get(areaId) ?? USUAL_FILE_RULES), sizes: sizesInBytes(areaSettings.of(areaId, 'fileSizes')) })
  const office = settings.office && new RemoteOffice({ ...settings.office, fetch })
  const documents = createDocumentReader({ office })
  const printer = createPrinter(office)
  const writer = createFileWriter()
  const spaces = new Map(settings.areas.map(({ id, files: { spaceGb } }) => [id, spaceGb === null ? null : Math.round(spaceGb * GB)]))
  const ofArea = new AreaFiles({
    store, clock, record, engine,
    // a closed area keeps the time that it had
    daysOf: (area) => (spaces.has(area) ? areaSettings.of(area, 'fileDays') || null : undefined),
    mostOf: (area) => spaces.get(area) ?? null,
    onError: (area, error) => log.error('files_not_deleted_yet', { area, ...errorWords(error) }),
  })
  const words = createPageReader()
  const languagesOf = (areaId: string): Languages => picturesIn(areaId).languages
  const pagesRead = new ReadPages({ store, clock, keys: settings.encryptionKeys, languagesOf, reader: words, pieces })
  /** One that takes too much to read, or that a reader breaks at, counts as one that nobody can read. */
  const classOf: FilesOptions['classOf'] = async (areaId, { name, type, digest, hasPassword, bytes, stated }, signal) => {
    if (!classes.isOn(areaId)) return null
    const texts = await textsOfFile({ documents, reader: words }, { name, type, bytes, hasPassword }, languagesOf(areaId), signal).catch((error: unknown) => {
      signal.throwIfAborted()
      // its system does not give it now, or not at all
      if (error instanceof LinkedRefused) throw error
      log.warn('file_class_not_read', { area: areaId, ...errorWords(error) })
      return null
    })
    return classes.classOfFile(areaId, digest, texts, stated)
  }
  const papers = new PapersOfFiles(documents)
  const openedOf: FileDesk['openedOf'] = async (area, found) => (found.kind === 'start' ? files.opened(area, asOpened(found.file)) : loadFile(store.objects, area, found.file))
  /** One that opens with a password which the area has written down is open before anybody asks for it. */
  const whenLocked: FilesOptions['whenLocked'] = async (area, id) => {
    const file = await taken.named(area, id)
    if (file) await locked.openWithOwn(area, file)
  }
  const taken = new Files({ store, clock, keys: settings.encryptionKeys, classOf, needsPassword: async (type, bytes, signal) => NEEDS_ONE.has((await documents.unlock(type, bytes, [], signal)).is), whenLocked, rulesOf: rulesIn, links, hasRoom: (area, size) => ofArea.hasRoom(area, size), room, onError: (error, { areaId, id }) => log.error('file_look_failed', { area: areaId, file: id, ...errorWords(error) }) })
  const { locked, passwordQuestions } = createLockedFiles({ store, clock, record, files: taken, secrets, questions, areaSettings, isInTests, log, keys: settings.encryptionKeys, reader: documents })
  const files = Object.assign(taken, {
    locked,
    passwordQuestions,

    isOn: (areaId: string) => hasFeature(settings, areaId, 'files'),
    ofArea,
    linked: links.systems,
    lookOf: (areaId: string): Look => settings.areas.find(({ id }) => id === areaId)?.files.look ?? {},
    sheetFile: (areaId: string, sheet: Omit<SheetToFile, 'timeZone'>, as: SheetFileKind, signal?: AbortSignal) => {
      const { files: { look }, timeZone } = settings.areas.find(({ id }) => id === areaId)!
      return fileOfSheet({ writer, printer, look }, { ...sheet, timeZone }, as, signal)
    },
    linkMinutesOf: (areaId: string) => (hasFeature(settings, areaId, 'files') ? (settings.areas.find(({ id }) => id === areaId)?.files.linkMinutes ?? null) : null),
    lookedBy: (areaId: string) => rulesIn(areaId).scanner?.name ?? null,
    broughtBy: (areaId: string, by: FileGiver) => new BroughtFiles(files, fetchForEvent, areaId, by),
    pages: pagesRead,
    words,
    languagesOf,
    corrections: new WordCorrections({ store, record, clock, keys: settings.encryptionKeys }),
    pieces,
    pieceCorrections: new PieceCorrections({ store, record, clock, keys: settings.encryptionKeys }),
    asks: new AskedPages({ store, record, clock, keys: settings.encryptionKeys, pages: pagesRead, pieces }),
    shower: createPageShower(),
    office,
    rulesForSystems: async ({ areaId, caseId, runId }: Pick<RunScope, 'areaId' | 'caseId' | 'runId'>) => (companyLooks(areaId, 'to_system') ? 'holds_back' : rulesForFiles(await policyOf(areaId, { areaId, caseId, about: { run: runId } }))),
    rulesForOutside: async ({ areaId, caseId, runId }: Pick<RunScope, 'areaId' | 'caseId' | 'runId'>) => (await policyOf(areaId, { areaId, caseId, about: { run: runId } })).filesToOutside,
    papers,
    openedOf,
    waits: new PageWaits({ store, clock, engine, pages: pagesRead, papers, opened: openedOf, onError: (area, file, error) => log.warn('pages_not_read_now', { area, file, ...errorWords(error) }) }),
    mostPages: (areaId: string) => (rulesIn(areaId).sizes.file > USUAL_MOST_OF_AN_AREA ? MOST_PICTURES_OF_LARGE : MOST_PICTURES),
    documents,
    printer,
    printed: new PrintedFiles({ printer, hasOffice: office !== null, clock }),
    shownToModels: async (of: ContentOf): Promise<ShownToModels> => {
      const { areaId } = of
      const { toModels } = picturesIn(areaId)
      // what the company hides in what comes from outside is not black in a picture, unless its server is asked about the words for the model too
      const isCovered = companyLooks(areaId, 'to_model') || !companyLooks(areaId, 'from_outside')
      return { read: toModels !== 'off' && isCovered, unread: isCovered && (toModels === 'all' || (toModels === 'checked' && !companyLooks(areaId, 'to_model') && !keepsFromModels(await policyOf(areaId, of)))) }
    },
  })
  const stopped = new AbortController()
  const fetchForEvent: FetchFile = async ({ areaId, address }, take) => {
    const result = await fetchFile({ areaId, from: from.get(areaId) ?? [], address, signal: stopped.signal }, take)
    if (result?.ok === false) log.warn('event_file_not_fetched', { area: areaId, code: result.code, may_pass: result.mayPass })
    return result
  }
  let work = Promise.resolve()
  let forget = (): void => {}

  /** An operator hears at the start, or once an area takes files, and not with the first file, that the program for viruses is not there. */
  const looked = new Set<string>()
  const lookAtScanners = async (areas: readonly string[]): Promise<void> => {
    for (const id of areas) {
      const { scanner } = rulesIn(id)
      if (!scanner || looked.has(id) || !(files.isOn(id) || hasFeature(settings, id, 'knowledge'))) continue
      looked.add(id)
      await scanner.check(stopped.signal).catch((err: unknown) => {
        if (stopped.signal.aborted) return
        log.warn('virus_scanner_away', { area: id, scanner: scanner.name, ...(err instanceof ScannerAway ? { why: err.message } : errorWords(err)) })
      })
    }
  }
  /** What goes wrong in one area holds up no other. */
  const cleanArea = async (area: string, signal: AbortSignal): Promise<void> => {
    let failed: unknown = null
    const attempt = async (work: () => Promise<void>) => work().catch((err: unknown) => void (failed ??= err))
    await attempt(async () => {
      const count = await ofArea.keep(area, signal)
      if (count > 0) log.info('old_files_deleted', { area, count })
    })
    await attempt(async () => {
      const count = await files.cleanUp(area)
      if (count > 0) log.info('unused_files_deleted', { area, count })
    })
    if (failed !== null) log.error('files_cleaning_failed', { area, ...errorWords(failed) })
    const now = failed === null ? [] : [{ about: {}, message: 'Files whose time is over could not be deleted. The log of the program says more. It is tried again every hour.' }]
    await store.inArea(area, (tx) => settleTroubles(tx, 'files.not_deleted', now, clock.now()), 'files.trouble').catch(() => {})
  }
  const clean = async (): Promise<void> => {
    const { signal } = stopped
    while (!signal.aborted) {
      try {
        // also in an area that takes no more files, and in a closed one: what is there already has an end too
        for (const { id } of await store.asAdministrator((tx) => listAreas(tx), 'files.clean')) if (!signal.aborted) await cleanArea(id, signal)
      } catch (err) {
        log.error('files_cleaning_failed', errorWords(err))
      }
      await pause(clock, EVERY_MS, signal).catch(() => {})
    }
  }
  return {
    files,
    part: {
      name: 'files',
      start: async () => {
        const areas = settings.areas.map(({ id }) => id)
        forget = onParts(areaSettings, (area) => void lookAtScanners([area]))
        work = Promise.all([lookAtScanners(areas), clean(), watchOffice({ office, store, clock, log, areas, isOn: (area) => files.isOn(area) }, stopped.signal)]).then(() => {})
      },
      stop: async () => {
        forget()
        stopped.abort()
        await Promise.all([work, files.stop()])
      },
    },
  }
}
