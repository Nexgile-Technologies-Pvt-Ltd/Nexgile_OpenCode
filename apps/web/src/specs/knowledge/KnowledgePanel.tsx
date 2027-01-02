/**
 * The knowledge files of a project or of the organisation (SAG-02 step 10), shown by the project's Knowledge page and
 * by the organisation settings page `knowledge`:
 *
 * - the file list (name, status, size, version, who added it and when, the reason of a refused or failed file), read
 *   50 at a time by name; a file still uploading or being converted is read again every 3 seconds until it is Ready,
 *   Refused or Failed;
 * - for people who may change files (`canManageKnowledge`): the upload area (drop files on it, or "Choose files",
 *   a real button, so the keyboard reaches it), a Markdown note, Retry for a failed file, and Delete (asked once
 *   more inline: no browser dialog);
 * - an image (KB-1) shows the description its uploader typed, its searchable text with its name; people who may
 *   change files describe it, change it or take it away inline (an empty text takes it away);
 * - DRD-1: a file whose reading left something out says so under its name (ReadingNotes.tsx), and so does a search hit;
 * - SRC-1: a file a source keeps says where it comes from, with a link to its original (FileSource.tsx), and so does a
 *   search hit;
 * - DRD-11: a saved email and the files that were attached to it lead to each other (AttachedFiles.tsx);
 * - LNG-2: the language a file is searched in, found or chosen, and its correction (FileLanguage.tsx);
 * - each file's versions, newest first, with a download link per version (SAG-02's 302 to a 5-minute link);
 * - SRC-11: of a file whose text alone is kept, a link to it at its source instead of the preview and the download;
 * - KB-1.3: Preview, for a Ready PDF, image, Markdown or HTML file, shows it under its row (KnowledgePreview.tsx);
 * - KB-3: a note opens in the Specs editor (**Open**, for everyone who reads it), where people write it together; a
 *   note written before KB-3 gets its document on the first open (`specs.knowledge.document`). A note that has a
 *   document shows when it was last changed instead of a size and version, and no Preview or versions: its history is
 *   in the editor;
 * - on a project's page, the search over its and the organisation's files, with the folder path, the heading path and
 *   the snippet of each hit;
 * - KB-2: the folders beside the list (KnowledgeFolders.tsx): **All files** or one folder's files, new files and notes
 *   go in the folder shown, and people who may change files drag a file onto a folder or use its **Move…** form (the
 *   keyboard's way). On a project's page the folders and the list follow the project's event stream, so another
 *   person's change shows at once; the organisation's page reads them again every 30 seconds and on focus.
 *
 * - DRD-13: a PDF or an Office file that needs a password says so, and people who may change files enter it
 *   (FilePassword.tsx);
 * - DRD-5: while text recognition reads a file's scanned pages its notes are read again (KnowledgePreview.tsx shows the
 *   pages beside their text);
 * - DRD-14: recorded meetings, while they are on: a person says that everyone in it agreed before one is uploaded
 *   (RecordingsAgreedDialog.tsx), its row says how far it is written down and who said so (FileRecording.tsx), and people who
 *   may change files name its speakers (SpeakersDialog.tsx).
 * - DRD-8: a file with pictures that its text does not hold has a button that opens them (FilePictures.tsx).
 * - DSI-6: a file with personal data says what was found and what became of it (PersonalDataLine.tsx); people who may
 *   change files decide in a dialog (PersonalDataDialog.tsx), see how many files wait for a decision and list only those,
 *   and take away an earlier version nobody decided about. A note with personal data is saved with the values hidden or
 *   with a reason.
 * - REG-2: files whose texts say nearly the same are listed in groups, where a person says which of them counts
 *   (SimilarFiles.tsx); a file that another one replaced says so here and in the search's results.
 * - SRC-16: a file says how much it counts beside others (FileTrust.tsx).
 * - TRC-4: a file says from which and until which day it holds (FileValidity.tsx).
 * - SRC-15: a file shows its confidentiality labels and what they let happen to it (FileLabels.tsx).
 * - TRC-5: a file says who keeps it (FileOwner.tsx), and **No owner** lists the files that nobody is known to keep.
 * - TRC-3: a file that was withdrawn says since when and why, and an uploaded one is marked here (FileWithdrawn.tsx).
 *
 * Upload progress and each result are read out in a `polite` live region. Names, notes and snippets are text, never
 * HTML. The page never decides access: the server answers every request, and its error is worded with
 * `knowledgeProblem`.
 */
import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FilePlus2, Files, FolderOpen, FolderUp, NotebookPen, UploadCloud } from 'lucide-react'
import { useMoreAgain } from '../../shell/kept-place'
import { unlessGone } from '../specs-errors'
import { ListCount, ListEmpty } from '../../settings/components/SettingsList'
import { Id, KNOWLEDGE_FILES_AT_ONCE, KNOWLEDGE_FILES_PER_REQUEST, KNOWLEDGE_NOTE_MAX_BYTES, knowledgeNameProblem, type KnowledgeFile, type KnowledgeFileRef, type KnowledgeFolder, type KnowledgeHit, type KnowledgeVersion, PERSONAL_DATA_REASON_MAX_CHARS, PERSONAL_DATA_REASON_MIN_CHARS, type PersonalDataCount, type PlatformClient } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { NotRead } from '../components/choices'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useFlag } from '../../shell/flags'
import { knowledgeFileHref, orgKnowledgePath } from '../paths'
import { useShellPath } from '../../shell/router'
import { codeOf, detailString } from '../../shell/errors'
import type { SpecsProblem } from '../specs-errors'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useAnswerOrder } from '../hooks/answer-order'
import { useProjectEvents } from '../hooks/useSpecsProject'
import { useInAddress } from '../hooks/useInAddress'
import { folderPath, orderFolders } from './folders-model'
import { AddedWithoutText, isWithoutText, LeftOutFiles, UnsentFiles } from './AddedFiles'
import { useAnnouncement } from './announcements'
import { FileRow } from './FileRow'
import { askNames, type NamedAnswer, NamedFiles, NotChecked, SearchHits, type TextHref } from './SearchHits'
import { useFileActions } from './useFileActions'
import { useKnowledgeUpload } from './useKnowledgeUpload'
import { usePeopleNames } from './usePeopleNames'
import { FolderActions, FolderTree, type FolderOutcome, type FolderTreeProps } from './KnowledgeFolders'
import { hidePersonalData } from '../personal-data/finder'
import { foundOf, foundWords } from '../personal-data/model'
import { writtenMeanwhile } from '../../shell/opened'
import { SimilarFilesLine, useCopies } from './SimilarFiles'
import { REMOVED_ANCHOR } from './removal-model'
import { KNOWLEDGE_PASSAGES_FLAG } from './text-blocks'
import { hasOwner, KNOWLEDGE_OWNERS_FLAG } from './owner-model'
import { readingNoteKeys } from './ReadingNotes'
import { arrivals, isLocked, KNOWLEDGE_PAGE, KNOWLEDGE_POLL_MS, KNOWLEDGE_SCANS_POLL_MS, knowledgeProblem, onLaterPages, readAgain, reasonWords, rereadEach, statusWords, stillReading, stillWorking, type KnowledgeScope } from './model'
import { isBeingWrittenDown } from './recordings-model'
import { AddingList, Elsewhere } from './adding/AddingList'
import { isUnsent, SHORT_LIST } from './adding/line'
import { filesOfDrop } from './adding/pick'
import type { KnowledgeUploadDeps } from './upload'
import { compareNames } from '../by-name'

type KnowledgeClient = Pick<PlatformClient, 'call'>

/** DSI-6: the 422 is about the reason a person gave, not about the note. */
const reasonHasPersonalData = (error: unknown) => detailString(error, 'field') === 'reason'

/** Bytes of `text` as UTF-8. */
const bytesOf = (text: string) => new TextEncoder().encode(text).byteLength

export interface KnowledgePanelProps {
  scope: KnowledgeScope
  canManage: boolean
  client: KnowledgeClient
  /** The upload's hashing and PUT (a test passes its own). */
  uploadDeps?: Omit<KnowledgeUploadDeps, 'client'>
  /** KB-3: the organisation's slug, for the notes' pages in the editor (Open). */
  orgSlug?: string
  /** SRC-19: may delete a file for legal reasons: an Owner or Admin of the organisation. */
  canErase?: boolean
  /** SRC-16: may say that a file is approved: an Owner or Admin of the organisation. */
  canApprove?: boolean
  /** The page has the list of removed files itself: it reads it again, and shows it instead of a link to it. */
  onErased?(): void
  onShowRemoved?(): void
  /** SRC-6: goes up when other people may read the files of a source: the list is read again. */
  reread?: number
  /** SGN-7: the person has a role on a part of the project only: no folders and no groups of like files. */
  part?: boolean
  /** SGN-10: the person is a guest of the organisation, who sees the names of the project's people only. */
  guest?: boolean
}

type ListState = { status: 'loading' } | { status: 'error'; problem: SpecsProblem } | { status: 'ready'; files: KnowledgeFile[]; nextCursor: string | null; loadingMore: boolean }
type SearchState = { status: 'idle' } | { status: 'searching'; query: string } | { status: 'done'; query: string; hits: KnowledgeHit[]; named: NamedAnswer; notChecked: readonly string[] } | { status: 'error'; query: string; problem: SpecsProblem }

/** KB-2: how often the organisation's page reads its folders and files again (a project's follows its event stream). */
export const KNOWLEDGE_REFRESH_MS = 30_000

const byName = (a: KnowledgeFile, b: KnowledgeFile) => compareNames(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** `rows` with `changed` put in (new ones added in name order). */
function merged(rows: readonly KnowledgeFile[], changed: readonly KnowledgeFile[]): KnowledgeFile[] {
  const byId = new Map(rows.map((f) => [f.id, f]))
  for (const f of changed) byId.set(f.id, f)
  return [...byId.values()].sort(byName)
}

/** KB-2: the address's parameter naming the folder shown. */
const FOLDER_PARAM = 'folder'

/** The folder the address names (`?folder=<id>`), or null for All files (and for anything that is not an id). */
function folderIn(search: string): string | null {
  const id = new URLSearchParams(search).get(FOLDER_PARAM)
  return id && Id.safeParse(id).success ? id.toLowerCase() : null
}
function searchWithFolder(folderId: string | null, search: string): string {
  const params = new URLSearchParams(search)
  if (folderId === null) params.delete(FOLDER_PARAM)
  else params.set(FOLDER_PARAM, folderId)
  return params.size > 0 ? `?${params}` : ''
}

export function KnowledgePanel({ scope, canManage, client, uploadDeps, orgSlug, canErase = false, canApprove = false, onErased, onShowRemoved, reread = 0, part = false, guest = false }: KnowledgePanelProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [list, setList] = useState<ListState>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const names = usePeopleNames(client, scope, guest)
  const { announcement, setAnnouncement, announceNews } = useAnnouncement()
  const [actionProblem, setActionProblem] = useState<SpecsProblem | null>(null)
  /** The files of the last upload. */
  const [addedIds, setAddedIds] = useState<ReadonlySet<string>>(new Set())
  const [erasedName, setErasedName] = useState<string | null>(null)
  const erasedNote = useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = useState<{ fileId: string; versions: KnowledgeVersion[] | null } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)
  const [noteName, setNoteName] = useState('')
  const [noteText, setNoteText] = useState('')
  const [noteError, setNoteError] = useState<string | null>(null)
  /** A refusal of the note's name: it stands under the name, which gets the focus. */
  const [noteNameError, setNoteNameError] = useState<string | null>(null)
  const noteNameInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (noteNameError) noteNameInput.current?.focus()
  }, [noteNameError])
  const [savingNote, setSavingNote] = useState(false)
  // DSI-6: what the server found in the note, and why it stays
  const [noteFound, setNoteFound] = useState<PersonalDataCount[]>([])
  const [noteRefused, setNoteRefused] = useState(false)
  const [noteKept, setNoteKept] = useState(false)
  const [noteReason, setNoteReason] = useState('')
  // DSI-6: how many files wait for a decision, and whether only those are listed
  const [undecided, setUndecided] = useState<{ count: number; more: boolean }>({ count: 0, more: false })
  const [undecidedOnly, setUndecidedOnly] = useState(false)
  /** TRC-5: only the files that nobody is known to keep, of the folder shown. */
  const [unownedOnly, setUnownedOnly] = useState(false)
  // DOC-4: a mention of a knowledge file leads here with `?file=<id>`
  // DRD-11: from an email to a file attached to it, and back
  const [shown, setShown] = useState<{ fileId: string } | null>(() => {
    const fileId = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('file')
    return fileId ? { fileId } : null
  })
  /** The file to show when the list was read again without it: it is on a later page. */
  const bring = useRef<KnowledgeFile | null>(null)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState<SearchState>({ status: 'idle' })
  const searches = useRef(0)
  // KB-2: the place's folders (null until read, or when they could not be), the folder shown (null: All files), and a
  // file's open Move… form
  const [folders, setFolders] = useState<KnowledgeFolder[] | null>(null)
  // KB-2: the folder shown is in the address (`?folder=<id>`), so a reload, Back and a shared link show it again
  const [folderId, setFolderId] = useInAddress(folderIn, searchWithFolder)
  const [moving, setMoving] = useState<{ fileId: string; error: string | null } | null>(null)
  /** KB-2: a folder just made or moved, which the tree opens its parents to show. */
  const [reveal, setReveal] = useState<{ folderId: string } | null>(null)
  const filesList = useRef<HTMLUListElement>(null)
  const filesRef = useRef<KnowledgeFile[]>([])
  /** "Load more" was pressed, and the page is not there yet: a list that is read again meanwhile goes one page further. */
  const waitsForMore = useRef(false)
  /** What stays in the list when it is read again: the files of the last upload, and the one that somebody asked to see. */
  const keptRef = useRef<ReadonlySet<string>>(new Set())
  const { orgId, projectId } = scope

  const listQuery = useCallback(
    (cursor?: string) => {
      const query = { limit: KNOWLEDGE_PAGE, ...(cursor ? { cursor } : {}), ...(folderId ? { folderId } : {}), ...(undecidedOnly ? { personalData: 'undecided' as const } : {}), ...(unownedOnly ? { owner: 'none' as const } : {}) }
      return projectId === null
        ? client.call('specs.knowledge.org.list', { params: { orgId }, query })
        : client.call('specs.knowledge.project.list', { params: { orgId, projectId }, query })
    },
    [client, orgId, projectId, folderId, undecidedOnly, unownedOnly],
  )

  /** DSI-6: how many files of the place wait for a decision, for people who may decide. */
  const undecidedOrder = useAnswerOrder()
  const loadUndecided = useCallback(async () => {
    if (!canManage) return
    const counts = undecidedOrder.ask()
    const query = { limit: 100, personalData: 'undecided' as const }
    try {
      const page = projectId === null ? await client.call('specs.knowledge.org.list', { params: { orgId }, query }) : await client.call('specs.knowledge.project.list', { params: { orgId, projectId }, query })
      if (!counts()) return
      setUndecided({ count: page.items.length, more: page.nextCursor !== null })
      if (page.items.length === 0) setUndecidedOnly(false)
    } catch {
      // the list works without it
    }
  }, [client, orgId, projectId, canManage, undecidedOrder])

  const foldersOrder = useAnswerOrder()
  const loadFolders = useCallback(async () => {
    if (part) return null
    const counts = foldersOrder.ask()
    try {
      const answer = projectId === null ? await client.call('specs.knowledge.org.folders.list', { params: { orgId } }) : await client.call('specs.knowledge.project.folders.list', { params: { orgId, projectId } })
      // an older answer does not know a folder that was made since
      if (counts()) setFolders(orderFolders(answer.folders))
      return answer.folders
    } catch {
      // the list still works without its folders
      return null
    }
  }, [client, foldersOrder, orgId, projectId, part])

  useEffect(() => {
    void loadFolders()
    void loadUndecided()
  }, [loadFolders, loadUndecided, round])

  // the folder shown was deleted (here or by someone else), or the address named one that is not here: All files
  useEffect(() => {
    if (folderId !== null && folders !== null && !folders.some((f) => f.id === folderId)) setFolderId(null)
  }, [folders, folderId, setFolderId])

  /** The files as they are now, in the list too; one that is not there any more leaves the list, so it is not asked for again. */
  const rereadFiles = useCallback(
    async (wanted: readonly KnowledgeFile[]): Promise<KnowledgeFile[]> => {
      const { changed, gone } = await rereadEach(wanted, async (fileId) => (await client.call('specs.knowledge.get', { params: { orgId, fileId } })).file)
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, changed).filter((f) => !gone.includes(f.id)) } : l))
      return changed
    },
    [client, orgId],
  )

  /** Which reading of the list is the newest: an older answer, or one of the folder shown before, changes nothing. */
  const reads = useRef(0)
  /** KB-2: the folders and the files shown again, without the loading state (another person's change, or a refresh). */
  const refreshQuietly = useCallback(() => {
    void loadFolders()
    void loadUndecided()
    const read = ++reads.current
    readAgain(listQuery, () => filesRef.current.length + (waitsForMore.current ? 1 : 0)).then(
      (page) => {
        if (read !== reads.current) return
        // the event of an upload comes at once: what was just added stays, though its name stands on a later page
        const kept = onLaterPages(page, filesRef.current, keptRef.current)
        setList((l) => (l.status === 'ready' ? { status: 'ready', files: merged(page.items, kept), nextCursor: page.nextCursor, loadingMore: false } : l))
        if (kept.length > 0) void rereadFiles(kept)
      },
      () => {
        // the list stays as it is; "Load more" can be pressed again
        if (read === reads.current) setList((l) => (l.status === 'ready' && l.loadingMore ? { ...l, loadingMore: false } : l))
      },
    )
  }, [loadFolders, loadUndecided, listQuery, rereadFiles])
  useProjectEvents(orgId, projectId, refreshQuietly)
  usePeriodicRefresh(() => {
    if (projectId === null) refreshQuietly()
  }, KNOWLEDGE_REFRESH_MS)
  const lastReread = useRef(reread)
  useEffect(() => {
    if (lastReread.current === reread) return
    lastReread.current = reread
    refreshQuietly()
  }, [reread, refreshQuietly])

  useEffect(() => {
    let live = true
    reads.current++
    setList({ status: 'loading' })
    listQuery().then(
      (page) => {
        if (!live) return
        setList({ status: 'ready', files: bring.current ? merged(page.items, [bring.current]) : page.items, nextCursor: page.nextCursor, loadingMore: false })
        bring.current = null
      },
      (error) => live && setList({ status: 'error', problem: knowledgeProblem(error) }),
    )
    return () => {
      live = false
    }
  }, [listQuery, round])

  const files = list.status === 'ready' ? list.files : []
  filesRef.current = files
  waitsForMore.current = list.status === 'ready' && list.loadingMore
  keptRef.current = shown ? new Set([...addedIds, shown.fileId]) : addedIds
  const working = stillWorking(files)
  // DRD-14: a meeting takes long: while nothing else is on its way, the list is read again less often
  const onlyMeetings = working && files.every((f) => !stillWorking([f]) || isBeingWrittenDown(f))
  // REG-2: read again when a file came, went, was read again or stopped counting
  const { data: copies, reload: reloadCopies, decide: decideCopies } = useCopies(client, orgId, projectId, !part)
  const ownersOn = useFlag(KNOWLEDGE_OWNERS_FLAG, orgId)
  const path = useShellPath()
  const hrefOf: TextHref | null = useFlag(KNOWLEDGE_PASSAGES_FLAG, orgId) ? (fileId, place) => knowledgeFileHref(path, fileId, place) : null
  const filesKey = files.map((f) => `${f.id}:${f.status}:${f.currentVersion}:${f.replacedBy?.id ?? ''}`).join(' ')
  const filesRead = useRef<string | null>(null)
  useEffect(() => {
    if (list.status !== 'ready') return
    if (filesRead.current !== null && filesRead.current !== filesKey) void reloadCopies()
    filesRead.current = filesKey
  }, [list.status, filesKey, reloadCopies])
  const shownIsHere = shown !== null && files.some((f) => f.id === shown.fileId)
  useEffect(() => {
    if (!shown || !shownIsHere) return
    const row = [...(filesList.current?.children ?? [])].find((el) => el.getAttribute('data-knowledge-file') === shown.fileId)
    row?.scrollIntoView?.({ block: 'center' })
    if (row instanceof HTMLElement) row.focus({ preventScroll: true })
  }, [shown, shownIsHere])

  // Files on their way: each is read again until it is Ready, Refused or Failed
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => {
      void rereadFiles(filesRef.current.filter((f) => stillWorking([f])).slice(0, KNOWLEDGE_FILES_PER_REQUEST))
    }, onlyMeetings ? KNOWLEDGE_SCANS_POLL_MS : KNOWLEDGE_POLL_MS)
    return () => clearInterval(timer)
  }, [working, onlyMeetings, rereadFiles])

  // Files whose scanned pages are being read: their notes follow
  const reading = files.some(stillReading)
  useEffect(() => {
    if (!reading) return
    const timer = setInterval(() => {
      void rereadFiles(filesRef.current.filter(stillReading).slice(0, KNOWLEDGE_FILES_PER_REQUEST))
    }, KNOWLEDGE_SCANS_POLL_MS)
    return () => clearInterval(timer)
  }, [reading, rereadFiles])

  // What became of them is read out, whichever reader of the list saw it first
  const onTheirWay = useRef<{ working: ReadonlySet<string>; reading: ReadonlySet<string> }>({ working: new Set(), reading: new Set() })
  const listed = list.status === 'ready' ? list.files : null
  useEffect(() => {
    if (listed === null) return
    const done = arrivals(onTheirWay.current.working, listed, (f) => stillWorking([f]))
    const read = arrivals(onTheirWay.current.reading, listed, stillReading)
    onTheirWay.current = { working: done.waiting, reading: read.waiting }
    // DRD-1: with what reading it left out, which the row shows
    const readOut = (f: KnowledgeFile) =>
      [t('specs.knowledge.announce.status', { name: f.name, status: t(statusWords(f.status).key) }), ...(isLocked(f) ? [t(reasonWords(f)!.key)] : []), ...(f.readingReport ?? []).map((n) => t(readingNoteKeys(n.code).said, { total: n.count }))].join(' ')
    const said = [...done.arrived.map(readOut), ...read.arrived.map((f) => t('specs.knowledge.announce.scansRead', { name: f.name }))]
    if (said.length > 0) announceNews(said.join(' '))
    if ([...done.arrived, ...read.arrived].some((f) => f.personalData)) void loadUndecided()
  }, [listed, t, loadUndecided, announceNews])

  const show = (change: (files: KnowledgeFile[]) => KnowledgeFile[]) => setList((l) => (l.status === 'ready' ? { ...l, files: change(l.files) } : l))
  /** A file that a person decided about, or found an owner for, is none of those that only such a list shows. */
  const belongsHere = (file: KnowledgeFile) =>
    !(unownedOnly && file.owner !== undefined && hasOwner(file.owner)) && !(undecidedOnly && file.personalData?.state !== 'held' && file.personalData?.state !== 'listed')
  const uploads = useKnowledgeUpload({
    client,
    uploadDeps,
    scope,
    folderId,
    onSay: setAnnouncement,
    onProblem: setActionProblem,
    onAdded: (added, fresh) => {
      setAddedIds(new Set(added.map((f) => f.id)))
      // a new version of a file of another folder keeps its folder: only the files of the folder shown join the list
      show((files) => merged(files, fresh.filter((f) => folderId === null || f.folderId === folderId)))
      if (folderId !== null || fresh.some((f) => f.folderId !== null)) void loadFolders()
    },
  })
  const { progress, leftOut, recordingsOn, line, now: adding } = uploads
  // EAS-4: more than a few are followed in a list of their own
  const isManyAdded = adding.entries.length > SHORT_LIST || adding.later > 0
  useEffect(() => () => line.forgetIfDone(true), [line])
  const actions = useFileActions({
    client,
    scope,
    orgSlug,
    canManage,
    canErase,
    canApprove,
    locale,
    names,
    shelf: {
      shown: () => filesRef.current,
      put: (file) => show((files) => (belongsHere(file) ? merged(files, [file]) : files.filter((f) => f.id !== file.id))),
      drop: (fileIds) => show((files) => files.filter((f) => !fileIds.includes(f.id))),
      reread: rereadFiles,
      refresh: refreshQuietly,
    },
    copies: { data: copies, decide: decideCopies, reload: reloadCopies },
    hrefOf,
    onSay: setAnnouncement,
    onProblem: setActionProblem,
    onShow: (file) => void showFile(file),
    onPickAgain: () => uploads.choose(),
    // the form is gone: its row has the focus
    onUnlocked: (file) => setShown({ fileId: file.id }),
    onGone: (file, isErased) => {
      if (isErased) {
        setErasedName(file.name)
        onErased?.()
      }
      if (isErased || file.folderId !== null) void loadFolders()
      if (expanded?.fileId === file.id) setExpanded(null)
    },
    onDecided: (fileId) => {
      if (expanded?.fileId === fileId) setExpanded(null)
      void loadUndecided()
    },
  })
  const { busyFile, findFiles } = actions

  async function loadMore() {
    if (list.status !== 'ready' || !list.nextCursor || list.loadingMore) return
    const read = reads.current
    setList({ ...list, loadingMore: true })
    try {
      const page = await listQuery(list.nextCursor)
      // the list is read again since: that reading brings this page too, and what changed in the others
      if (read !== reads.current) return
      setList((l) => (l.status === 'ready' ? { status: 'ready', files: merged(l.files, page.items), nextCursor: page.nextCursor, loadingMore: false } : l))
    } catch (error) {
      if (read !== reads.current) return
      setList((l) => (l.status === 'ready' ? { ...l, loadingMore: false } : l))
      setActionProblem(knowledgeProblem(error))
    }
  }
  useMoreAgain('knowledge-files', list.status === 'ready' ? list.files.length : null, list.status === 'ready' && list.nextCursor && !list.loadingMore && actionProblem === null ? () => void loadMore() : null)

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    if (!canManage) return
    uploads.pick(filesOfDrop(event.dataTransfer))
  }

  async function toggleVersions(file: KnowledgeFile) {
    if (expanded?.fileId === file.id) return setExpanded(null)
    setExpanded({ fileId: file.id, versions: null })
    try {
      const detail = await client.call('specs.knowledge.get', { params: { orgId, fileId: file.id } })
      setExpanded((e) => (e?.fileId === file.id ? { fileId: file.id, versions: detail.versions } : e))
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [detail.file]) } : l))
    } catch (error) {
      setExpanded(null)
      setActionProblem(knowledgeProblem(error))
    }
  }

  /** DRD-11: goes to a file's row, from a folder's view or a filter to All files when it is not there. */
  async function showFile({ id: fileId, name }: KnowledgeFileRef) {
    setActionProblem(null)
    if (!filesRef.current.some((f) => f.id === fileId)) {
      try {
        const { file } = await client.call('specs.knowledge.get', { params: { orgId, fileId } })
        if (folderId !== null || undecidedOnly || unownedOnly) {
          bring.current = file
          setFolderId(null)
          setUndecidedOnly(false)
          setUnownedOnly(false)
        } else {
          setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [file]) } : l))
        }
      } catch (error) {
        setActionProblem(knowledgeProblem(error))
        refreshQuietly()
        return
      }
    }
    setShown({ fileId })
    setAnnouncement(t('specs.knowledge.announce.shown', { name }))
  }

  // the row with the focus is gone: the message with the way to the list has it
  useEffect(() => {
    if (erasedName !== null) erasedNote.current?.focus()
  }, [erasedName])

  function closeNote() {
    setNoteOpen(false)
    setNoteName('')
    setNoteText('')
    forgetNoteFound()
  }

  function forgetNoteFound() {
    setNoteFound([])
    setNoteKept(false)
    setNoteReason('')
  }

  async function hideInNote() {
    setNoteText(await hidePersonalData(noteText, noteFound.map((f) => f.kind)))
    setNoteError(null)
    forgetNoteFound()
  }

  async function saveNote(event: FormEvent) {
    event.preventDefault()
    const name = noteName.trim()
    setNoteError(null)
    setNoteNameError(null)
    if (knowledgeNameProblem(name)) return setNoteNameError(t('specs.knowledge.notes.nameInvalid'))
    if (!noteText.trim()) return setNoteError(t('specs.knowledge.notes.textEmpty'))
    if (bytesOf(noteText) > KNOWLEDGE_NOTE_MAX_BYTES) return setNoteError(t('specs.knowledge.notes.textTooLong'))
    const reason = noteFound.length > 0 && noteKept ? noteReason.trim() : null
    if (reason !== null && reason.length < PERSONAL_DATA_REASON_MIN_CHARS) return setNoteError(t('specs.personalData.errors.reason'))
    setSavingNote(true)
    try {
      const body = { name, markdown: noteText, ...(folderId ? { folderId } : {}), ...(reason !== null ? { keepPersonalData: reason } : {}) }
      const answer =
        projectId === null
          ? await client.call('specs.knowledge.org.createNote', { params: { orgId }, body })
          : await client.call('specs.knowledge.project.createNote', { params: { orgId, projectId }, body })
      setList((l) => (l.status === 'ready' && (folderId === null || answer.file.folderId === folderId) ? { ...l, files: merged(l.files, [answer.file]) } : l))
      if (folderId !== null) void loadFolders()
      setAnnouncement(t('specs.knowledge.announce.noteSaved', { name }))
      closeNote()
    } catch (error) {
      const problem = knowledgeProblem(error)
      const found = foundOf(error)
      if (found.length > 0 && !reasonHasPersonalData(error)) {
        setNoteFound(found)
        setNoteKept(false)
        setNoteRefused(problem.key === 'specs.personalData.errors.refused')
      }
      const words = t(problem.key, problem.values)
      if (codeOf(error) === 'name_taken') setNoteNameError(words)
      else setNoteError(words)
    } finally {
      setSavingNote(false)
    }
  }

  /** The words of a refused folder request. */
  const refused = (error: unknown): FolderOutcome => {
    const problem = knowledgeProblem(error)
    const named = writtenMeanwhile(error)?.name
    return { ok: false, message: t(problem.key, problem.values), ...(typeof named === 'string' && { now: named }) }
  }
  const folderName = (id: string | null) => (id === null ? t('specs.knowledge.folders.all') : (folders?.find((f) => f.id === id)?.name ?? ''))

  /** KB-2: files a file in a folder (null: out of every folder), by its Move… form or a drop on the tree. */
  async function fileInto(fileId: string, to: string | null): Promise<FolderOutcome> {
    const file = filesRef.current.find((f) => f.id === fileId)
    if (file?.folderId === to || busyFile) return { ok: true }
    let outcome: FolderOutcome = { ok: true }
    await actions.hold(fileId, async () => {
      try {
        const answer = await client.call('specs.knowledge.update', { params: { orgId, fileId }, body: { folderId: to } })
        // in a folder's view a file filed elsewhere leaves the list
        show((files) => (folderId === null || answer.file.folderId === folderId ? merged(files, [answer.file]) : files.filter((f) => f.id !== fileId)))
        setMoving(null)
        const path = folderPath(folders ?? [], to).join(' / ')
        setAnnouncement(to === null ? t('specs.knowledge.folders.announce.unfiled', { name: answer.file.name }) : t('specs.knowledge.folders.announce.filed', { name: answer.file.name, folder: path }))
        void loadFolders()
      } catch (error) {
        const refusal = refused(error)
        outcome = refusal
        if (moving?.fileId === fileId) setMoving({ fileId, error: refusal.ok ? null : refusal.message })
        else setActionProblem(knowledgeProblem(error))
        // the folder or the file may be gone: read them again
        refreshQuietly()
      }
    })
    return outcome
  }

  async function createFolder(name: string, parentId: string | null): Promise<FolderOutcome> {
    try {
      const body = { name, ...(parentId ? { parentId } : {}) }
      const answer =
        projectId === null
          ? await client.call('specs.knowledge.org.folders.create', { params: { orgId }, body })
          : await client.call('specs.knowledge.project.folders.create', { params: { orgId, projectId }, body })
      setAnnouncement(t('specs.knowledge.folders.announce.created', { name: answer.folder.name }))
      await loadFolders()
      setReveal({ folderId: answer.folder.id })
      return { ok: true }
    } catch (error) {
      return refused(error)
    }
  }

  async function renameFolder(id: string, name: string, was: { name: string }): Promise<FolderOutcome> {
    try {
      const answer = await client.call('specs.knowledge.folders.update', { params: { orgId, folderId: id }, body: { name, was } })
      setAnnouncement(t('specs.knowledge.folders.announce.renamed', { name: answer.folder.name }))
      await loadFolders()
      return { ok: true }
    } catch (error) {
      void loadFolders()
      return refused(error)
    }
  }

  async function moveFolder(id: string, parentId: string | null): Promise<FolderOutcome> {
    try {
      const answer = await client.call('specs.knowledge.folders.update', { params: { orgId, folderId: id }, body: { parentId } })
      const all = await loadFolders()
      setReveal({ folderId: id })
      const to = parentId === null ? t('specs.knowledge.folders.top') : folderPath(all ?? folders ?? [], parentId).join(' / ')
      setAnnouncement(t('specs.knowledge.folders.announce.moved', { name: answer.folder.name, to }))
      return { ok: true }
    } catch (error) {
      void loadFolders()
      return refused(error)
    }
  }

  async function deleteFolder(id: string): Promise<FolderOutcome> {
    const name = folderName(id)
    const parent = folders?.find((f) => f.id === id)?.parentId ?? null
    try {
      await unlessGone(client.call('specs.knowledge.folders.delete', { params: { orgId, folderId: id } }))
      setAnnouncement(t('specs.knowledge.folders.announce.deleted', { name }))
      if (folderId === id) setFolderId(parent)
      await loadFolders()
      return { ok: true }
    } catch (error) {
      void loadFolders()
      return refused(error)
    }
  }

  /** A drop on the tree: a refusal is said in the page's notice and its live region. */
  function dropFile(fileId: string, to: string | null) {
    void fileInto(fileId, to).then((outcome) => {
      if (!outcome.ok) setAnnouncement(outcome.message)
    })
  }

  function dropFolder(id: string, parentId: string | null) {
    void moveFolder(id, parentId).then((outcome) => {
      if (!outcome.ok) {
        setActionProblem({ key: 'specs.knowledge.folders.errors.moveFailed', values: { reason: outcome.message } })
        setAnnouncement(outcome.message)
      }
    })
  }

  async function runSearch(q: string) {
    if (!q || projectId === null) return
    setSearch({ status: 'searching', query: q })
    // whoever corrected the words meanwhile waits for the answer to those
    const mine = ++searches.current
    try {
      const [answer, named] = await Promise.all([
        client.call('specs.knowledge.search', { params: { orgId, projectId }, query: { q } }),
        askNames(findFiles, q),
      ])
      if (mine !== searches.current) return
      setSearch({ status: 'done', query: q, hits: answer.hits, named, notChecked: answer.notChecked ?? [] })
      setAnnouncement(t('specs.knowledge.search.results', { count: answer.hits.length }))
    } catch (error) {
      if (mine === searches.current) setSearch({ status: 'error', query: q, problem: knowledgeProblem(error) })
    }
  }

  const field = 'h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent'
  // KB-2: the folder shown, and whether the folders show at all (a reader sees them once there are some)
  const shownFolder = folderId === null ? null : (folders?.find((f) => f.id === folderId) ?? null)
  const showFolders = folders !== null && (canManage || folders.length > 0)
  const orgSettings = projectId === null
  const sectionStyle = orgSettings ? 'gap-4 rounded-lg border border-border bg-raised p-4 shadow-lift-1 sm:p-6' : 'gap-2'
  const browserSectionStyle = 'h-[clamp(16rem,42dvh,23rem)] rounded-lg border border-border bg-raised shadow-lift-1'
  const browserHeadingStyle = orgSettings ? 'shrink-0 rounded-t-lg border-b border-border bg-sunken px-4 py-3 sm:px-6' : ''
  const browserBodyStyle = orgSettings ? 'flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4 [scrollbar-gutter:stable] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:px-6 [&>*]:shrink-0' : 'contents'
  const iconStyle = 'size-10 shrink-0 rounded-lg bg-accent-tint p-2.5 text-accent'
  const emptyLabel = unownedOnly ? t('specs.knowledge.owner.onlyEmpty') : shownFolder ? t('specs.knowledge.folders.empty') : t(orgSettings && canManage ? 'specs.knowledge.files.emptyManage' : 'specs.knowledge.files.empty')
  const showFolder = (next: string | null) => {
    if (next === folderId && !undecidedOnly) return
    setFolderId(next)
    setUndecidedOnly(false)
    setMoving(null)
    actions.forgetQuestions()
    setExpanded(null)
  }
  const renderFolderTree = (renderActions?: FolderTreeProps['renderActions']) => (
    <FolderTree folders={folders ?? []} selected={folderId} onSelect={showFolder} canManage={canManage} onDropFile={dropFile} onDropFolder={dropFolder} onRefused={setAnnouncement} reveal={reveal} renderActions={renderActions} />
  )
  const renderFolderBrowser = (renderActions?: FolderTreeProps['renderActions'], newFolderButton?: ReactNode) => (
    <>
      <div className={orgSettings ? `flex flex-wrap items-center justify-between gap-2 ${browserHeadingStyle}` : 'contents'}>
        <h2 id={`${id}-folders`} className="flex items-center gap-3 text-label-lg font-semibold">
          <FolderOpen aria-hidden="true" className={orgSettings ? iconStyle : 'size-5 shrink-0 text-accent'} />
          {t('specs.knowledge.folders.title')}
        </h2>
        {newFolderButton && <div className="ms-auto shrink-0" data-knowledge-folder-actions="">{newFolderButton}</div>}
      </div>
      <div className={browserBodyStyle} {...(orgSettings ? { role: 'group', 'aria-labelledby': `${id}-folders`, tabIndex: 0 } : {})}>
        {renderFolderTree(renderActions)}
        {!orgSettings && canManage && <FolderActions folders={folders ?? []} selected={folderId} onCreate={createFolder} onRename={renameFolder} onMove={moveFolder} onDelete={deleteFolder} />}
        {canManage && (folders?.length ?? 0) > 0 && <p className="text-label-sm text-foreground/65">{t('specs.knowledge.folders.dragHint')}</p>}
      </div>
    </>
  )

  return (
    <div className={orgSettings ? 'flex min-w-0 flex-col gap-6' : 'flex flex-col gap-5'} data-knowledge-panel={orgSettings ? 'org' : 'project'}>
      <p className="sr-only" role="status" data-knowledge-announcement="">{announcement}</p>
      {projectId !== null && (
        <section aria-labelledby={`${id}-search`} className="flex flex-col gap-2">
          <h2 id={`${id}-search`} className="text-label-lg font-semibold">{t('specs.knowledge.search.title')}</h2>
          <form role="search" className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void runSearch(query.trim()) }}>
            <label htmlFor={`${id}-q`} className="sr-only">{t('specs.knowledge.search.label')}</label>
            <input
              id={`${id}-q`}
              type="search"
              className={field}
              value={query}
              maxLength={500}
              placeholder={t('specs.knowledge.search.placeholder')}
              onChange={(e) => setQuery(e.target.value)}
              data-knowledge-search=""
            />
            <PrimaryButton type="submit" data-knowledge-search-submit="">
              {t('specs.knowledge.search.submit')}
            </PrimaryButton>
          </form>
          {search.status === 'searching' && <p role="status" className="text-label-sm text-foreground/70">{t('specs.knowledge.search.searching')}</p>}
          {search.status === 'done' && <NamedFiles files={search.named.files} isMore={search.named.isMore} hrefOf={hrefOf} />}
          {search.status === 'done' && search.named.problem && <NotRead choices={{ problem: search.named.problem, again: () => void runSearch(search.query) }} />}
          {search.status === 'done' && (search.named.problem && search.hits.length === 0
            ? <p className="text-label-sm text-foreground/70">{t('specs.knowledge.search.results', { count: 0 })}</p>
            : <SearchHits hits={search.hits} query={search.query} hrefOf={hrefOf} />)}
          {search.status === 'done' && <NotChecked sources={search.notChecked} />}
          {search.status === 'error' && <SpecsProblemNotice problem={search.problem} />}
        </section>
      )}

      {canManage && (
        <section aria-labelledby={`${id}-add`} className={`flex min-w-0 flex-col ${sectionStyle}`}>
          <h2 id={`${id}-add`} className="flex items-center gap-3 text-label-lg font-semibold">
            {orgSettings && <FilePlus2 aria-hidden="true" className={iconStyle} />}
            {t('specs.knowledge.add.title')}
          </h2>
          <div
            className={`flex flex-col gap-2 rounded-md border-dashed px-4 ${orgSettings ? 'items-center border py-6 text-center' : 'items-start border-2 py-5'} ${dragging ? 'border-accent bg-accent-tint' : orgSettings ? 'border-strong bg-sunken' : 'border-border'}`}
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            data-knowledge-dropzone=""
          >
            {orgSettings && <UploadCloud aria-hidden="true" className="size-7 text-accent" strokeWidth={1.5} />}
            <p className={orgSettings ? 'text-label font-medium' : 'text-label-sm'} id={`${id}-drop-hint`}>{t('specs.knowledge.add.drop', { max: KNOWLEDGE_FILES_AT_ONCE })}</p>
            <p className={orgSettings ? 'text-balance text-label-sm leading-relaxed text-secondary' : 'text-label-sm text-foreground/70'}>{t('specs.knowledge.add.types')}{recordingsOn && ` ${t('specs.knowledge.recordings.add')}`}</p>
            {shownFolder && (
              <p className="break-words text-label-sm font-medium" data-knowledge-adding-to="">
                {t('specs.knowledge.folders.addingTo', { folder: folderPath(folders ?? [], shownFolder.id).join(' / ') })}
              </p>
            )}
            {uploads.field}
            <div className={orgSettings ? 'mt-2 flex flex-wrap justify-center gap-2 max-sm:w-full max-sm:[&>button]:w-full' : 'flex flex-wrap gap-2'}>
              <PrimaryButton onClick={() => uploads.choose()} aria-describedby={`${id}-drop-hint`} data-knowledge-choose="">
                {t('specs.knowledge.add.choose')}
              </PrimaryButton>
              {uploads.chooseFolder && (
                <SecondaryButton onClick={() => uploads.chooseFolder?.()} aria-describedby={`${id}-drop-hint`} data-knowledge-choose-folder="">
                  {orgSettings && <FolderUp className="mr-2 size-4" aria-hidden="true" />}
                  {t('specs.knowledge.adding.addFolder')}
                </SecondaryButton>
              )}
              <SecondaryButton onClick={() => setNoteOpen((o) => !o)} aria-expanded={noteOpen} aria-controls={`${id}-note`} data-knowledge-note-toggle="">
                {orgSettings && <NotebookPen className="mr-2 size-4" aria-hidden="true" />}
                {t('specs.knowledge.notes.new')}
              </SecondaryButton>
            </div>
            {progress && !isManyAdded && (
              <div className="flex w-full flex-col gap-1" data-knowledge-progress="">
                <span className="text-label-sm">{t(progress.phase === 'hashing' ? 'specs.knowledge.add.hashing' : 'specs.knowledge.add.sending', { percent: progress.percent })}</span>
                <progress className="h-2 w-full" max={100} value={progress.percent} aria-label={t('specs.knowledge.add.progress')} />
              </div>
            )}
          </div>
          {noteOpen && (
            <form id={`${id}-note`} className="flex flex-col gap-3 rounded-md border border-border p-4" onSubmit={(e) => void saveNote(e)} data-knowledge-note-form="">
              <TextField ref={noteNameInput} id={`${id}-note-name`} label={t('specs.knowledge.notes.name')} value={noteName} maxLength={255} error={noteNameError} onChange={(e) => { setNoteName(e.target.value); setNoteNameError(null) }} data-knowledge-note-name="" />
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${id}-note-text`} className="text-label-sm font-medium">{t('specs.knowledge.notes.text')}</label>
                <textarea
                  id={`${id}-note-text`}
                  className="min-h-40 rounded-md border border-border bg-background px-3 py-2 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  value={noteText}
                  onChange={(e) => {
                    setNoteText(e.target.value)
                    if (noteFound.length > 0) forgetNoteFound()
                  }}
                  aria-describedby={noteError ? `${id}-note-error` : `${id}-note-hint`}
                  aria-invalid={noteError ? true : undefined}
                  data-knowledge-note-text=""
                />
                <p id={`${id}-note-hint`} className="text-label-sm text-foreground/65">{t('specs.knowledge.notes.hint')}</p>
                {noteError && <p id={`${id}-note-error`} role="alert" className="text-label-sm text-destructive">{noteError}</p>}
              </div>
              {noteFound.length > 0 && (
                <div className="flex flex-col gap-2 rounded-md border border-info/40 bg-foreground/[0.03] p-3" data-knowledge-note-found="">
                  <p className="text-label-sm font-medium">{t('specs.personalData.note.found', { found: foundWords(t, noteFound, locale) })}</p>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <SecondaryButton onClick={() => void hideInNote()} disabled={savingNote} data-knowledge-note-hide="">
                      {t('specs.personalData.hint.hide')}
                    </SecondaryButton>
                    {!noteRefused && (
                      <label className="inline-flex min-h-6 items-center gap-2 text-label-sm">
                        <input type="checkbox" checked={noteKept} onChange={(e) => setNoteKept(e.target.checked)} data-knowledge-note-keep="" />
                        {t('specs.personalData.note.keep')}
                      </label>
                    )}
                  </div>
                  {noteKept && (
                    <TextField
                      id={`${id}-note-reason`}
                      label={t('specs.personalData.reason.label')}
                      hint={t('specs.personalData.reason.hint')}
                      value={noteReason}
                      maxLength={PERSONAL_DATA_REASON_MAX_CHARS}
                      onChange={(e) => setNoteReason(e.target.value)}
                      required
                      data-knowledge-note-reason=""
                    />
                  )}
                </div>
              )}
              <div className="flex gap-2">
                <PrimaryButton type="submit" disabled={savingNote} data-knowledge-note-save="">
                  {savingNote ? t('specs.knowledge.notes.saving') : t('specs.knowledge.notes.save')}
                </PrimaryButton>
                <SecondaryButton onClick={() => setNoteOpen(false)}>{t('specs.knowledge.cancel')}</SecondaryButton>
              </div>
            </form>
          )}
        </section>
      )}

      <SpecsProblemNotice problem={actionProblem} />
      {isManyAdded ? (
        <section aria-label={t('specs.knowledge.strip.label')} className="flex min-w-0 flex-col gap-2" data-knowledge-adding-here="">
          <div className="flex flex-wrap justify-end gap-2">
            {adding.entries.some((e) => isUnsent(e.state)) && <SecondaryButton onClick={() => line.stop()} data-knowledge-adding-stop="">{t('specs.knowledge.adding.stop')}</SecondaryButton>}
            {line.isOver() && <SecondaryButton onClick={() => line.clear()} data-knowledge-added-close="">{t('specs.knowledge.adding.closeList')}</SecondaryButton>}
          </div>
          <AddingList
            line={line}
            now={adding}
            elsewhere={uploads.elsewhere}
            onForgetLost={uploads.forgetLost}
            orgId={orgId}
            locale={locale}
            hrefOf={hrefOf && (({ id: fileId }) => hrefOf(fileId))}
            folderOf={(file) => (file.folderId === null ? [] : folderPath(folders ?? [], file.folderId))}
            actionsOf={actions.of}
            onSay={setAnnouncement}
            onDecided={refreshQuietly}
            onFocusLost={() => undefined}
          />
        </section>
      ) : (
        <>
          <Elsewhere elsewhere={uploads.elsewhere} onForgetLost={uploads.forgetLost} />
          <LeftOutFiles problems={leftOut.problems} others={leftOut.others && !actionProblem} {...(line.isOver() ? { onSeen: () => line.clear() } : {})} />
          <UnsentFiles unsent={uploads.unsent} />
        </>
      )}
      <AddedWithoutText files={isManyAdded ? [] : files.filter((f) => addedIds.has(f.id) && isWithoutText(f))} onShow={(file) => void showFile(file)} />
      {erasedName !== null && (
        <p ref={erasedNote} tabIndex={-1} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-knowledge-erased="">
          <span className="min-w-0 break-words">{t('specs.knowledge.removal.legal.done', { name: erasedName })}</span>
          {onShowRemoved ? (
            <button type="button" className="inline-flex min-h-6 items-center rounded font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={onShowRemoved} data-knowledge-erased-show="">
              {t('specs.knowledge.removal.legal.seePlaces')}
            </button>
          ) : (
            orgSlug && (
              <ShellLink href={`${orgKnowledgePath(orgSlug)}#${REMOVED_ANCHOR}`} className="font-medium underline underline-offset-2" data-knowledge-erased-show="">
                {t('specs.knowledge.removal.legal.seePlaces')}
              </ShellLink>
            )
          )}
        </p>
      )}

      <div className={orgSettings ? 'flex min-w-0 flex-col gap-6 xl:flex-row xl:flex-wrap' : 'flex min-w-0 flex-col rounded-lg border border-border bg-background md:flex-row'} data-knowledge-browser="">
        {showFolders && (
          <section aria-labelledby={`${id}-folders`} className={`flex min-w-0 flex-col ${orgSettings ? `${browserSectionStyle} xl:w-88 xl:max-w-full xl:shrink-0 [&_input]:min-w-0` : 'gap-3 rounded-t-lg border-b border-border bg-sunken p-3 md:w-56 md:shrink-0 md:rounded-e-none md:rounded-s-lg md:border-e md:border-b-0 lg:w-64'}`} data-knowledge-folders="">
            {orgSettings && canManage ? (
              <FolderActions folders={folders ?? []} selected={folderId} onCreate={createFolder} onRename={renameFolder} onMove={moveFolder} onDelete={deleteFolder} renderTree={renderFolderBrowser} />
            ) : renderFolderBrowser()}
          </section>
        )}
        <section aria-labelledby={`${id}-files`} className={`flex min-w-0 flex-col ${orgSettings ? `${browserSectionStyle} xl:flex-1 xl:basis-88` : 'flex-1 gap-3 p-3 sm:p-4'}`}>
          <h2 id={`${id}-files`} className={`flex min-w-0 items-center gap-3 text-label-lg font-semibold ${browserHeadingStyle}`}>
            {orgSettings && <Files aria-hidden="true" className={iconStyle} />}
            <span className="min-w-0 break-words">
              <span data-knowledge-files-title="">{shownFolder ? t('specs.knowledge.folders.filesOf', { folder: shownFolder.name }) : t('specs.knowledge.files.title')}</span>
              {list.status === 'ready' && <ListCount count={files.length} more={!!list.nextCursor} />}
            </span>
          </h2>
          <div className={browserBodyStyle} {...(orgSettings ? { role: 'group', 'aria-labelledby': `${id}-files`, tabIndex: 0 } : {})}>
            {canManage && undecided.count > 0 && (
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-info/40 bg-foreground/[0.03] px-3 py-2 text-label-sm" data-personal-data-undecided={undecided.count}>
                <span className="min-w-0 flex-1 basis-48 break-words">{t(undecided.more ? 'specs.personalData.undecided.many' : 'specs.personalData.undecided.some', { count: undecided.count })}</span>
                <SecondaryButton
                  aria-pressed={undecidedOnly}
                  onClick={() => {
                    if (!undecidedOnly) showFolder(null)
                    setUndecidedOnly((v) => !v)
                  }}
                  data-personal-data-undecided-only=""
                >
                  {t(undecidedOnly ? 'specs.personalData.undecided.all' : 'specs.personalData.undecided.only')}
                </SecondaryButton>
              </div>
            )}
            {canManage && ownersOn && (unownedOnly || files.length > 0) && (
              <SecondaryButton className="w-fit" aria-pressed={unownedOnly} onClick={() => setUnownedOnly((v) => !v)} data-knowledge-unowned={unownedOnly}>
                {t('specs.knowledge.owner.only')}
              </SecondaryButton>
            )}
            <SimilarFilesLine copies={copies} onOpen={actions.openCopies} />
            {list.status === 'loading' && <SkeletonRows rows={4} label={t('specs.knowledge.loading')} />}
            {list.status === 'error' && <SpecsProblemNotice problem={list.problem} onRetry={() => setRound((r) => r + 1)} />}
            {list.status === 'ready' && files.length === 0 && (
              orgSettings ? <div className="my-auto" data-knowledge-empty=""><ListEmpty icon={Files} title={emptyLabel} /></div> : (
                <div className="flex flex-col items-center gap-2.5 rounded-lg border border-border bg-sunken px-4 py-6 text-center sm:py-7" data-knowledge-empty="">
                  <Files aria-hidden="true" className="size-9 rounded-lg bg-accent-tint p-2 text-accent" />
                  <p className="text-label-sm font-medium">{emptyLabel}</p>
                  {canManage && (
                    <SecondaryButton className="min-h-9 gap-2 !px-3 text-label-sm" onClick={() => uploads.choose()} aria-describedby={`${id}-drop-hint`} data-knowledge-empty-choose="">
                      <UploadCloud aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                      {t('specs.knowledge.add.choose')}
                    </SecondaryButton>
                  )}
                </div>
              )
            )}
            {files.length > 0 && (
              <ul ref={filesList} className="flex flex-col divide-y divide-border rounded-md border border-border" data-knowledge-files="">
                {files.map((file) => (
                  <FileRow
                    key={file.id}
                    file={file}
                    {...actions.of(file)}
                    highlighted={file.id === shown?.fileId}
                    expanded={expanded?.fileId === file.id}
                    versions={expanded?.fileId === file.id ? expanded.versions : null}
                    onToggleVersions={() => void toggleVersions(file)}
                    folderPath={folderId === null && folders ? folderPath(folders, file.folderId) : null}
                    {...(folders ? { folders } : {})}
                    movingOpen={moving?.fileId === file.id}
                    moveError={moving?.fileId === file.id ? moving.error : null}
                    onAskMove={() => setMoving({ fileId: file.id, error: null })}
                    onMove={(to) => void fileInto(file.id, to)}
                    onCancelMove={() => setMoving(null)}
                  />
                ))}
              </ul>
            )}
            {list.status === 'ready' && list.nextCursor && (
              <SecondaryButton onClick={() => void loadMore()} disabled={list.loadingMore} data-knowledge-more="">
                {list.loadingMore ? t('specs.knowledge.loading') : t('specs.knowledge.files.more')}
              </SecondaryButton>
            )}
          </div>
        </section>
      </div>
      {uploads.dialog}
      {actions.dialogs}
    </div>
  )
}
