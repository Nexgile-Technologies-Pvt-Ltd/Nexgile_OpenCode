/**
 * KNW-1: **Knowledge** of a project, `/o/:orgSlug/specs/:projectKey/knowledge`: its files in a tree at the left, what
 * is open in the middle, the agent and what is known of the file at the side. The page stays from file to file; the address says what is
 * open:
 *
 * - `…/knowledge/<fileId>`: a file or note (`KnowledgeFileView.tsx`), at a passage with `?version=` and `?passage=` (TRC-6);
 * - `…/knowledge/drawings`, `…/knowledge/drawings/<id>`: the clickable designs and slides, and one of them (KNW-5, `../drawings/`);
 * - `?folder=<id>`, `?source=<id>`, `?q=<words>`: a folder, a connected source, what a search found (`KnowledgeMiddle.tsx`);
 * - `?only-you=<id>`: a folder that only the person sees (KNW-3, `private/`);
 * - `?meetings=arriving`: which of the reader's meetings come here by themselves (KNW-6, `arrivals/`);
 * - `?show=adding`: the files that the person is adding, how far each one is, and which need them (EAS-4, `adding/`);
 * - nothing: what needs somebody, and what is connected. `?source=new` connects a source.
 *
 * Everyone with a role on the project reads and searches the files; its Editors, Admins and Owners add and change them. What a person keeps
 * for themselves is theirs to change whatever their role, and new files stay private while something private is open. The page never
 * decides access: the server answers every request, and its error is worded with `knowledgeProblem`.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Cloud, Copy, FileLock2, FilePlus2, FileUp, FolderInput, FolderPlus, FolderUp, Lock, MousePointerClick, Pencil, RotateCw, Trash2 } from 'lucide-react'
import type { KnowledgeDeletion, KnowledgeFile, KnowledgeFileNeed, KnowledgeFolder, KnowledgeSourceList, KnowledgeTreeItem, SpecProjectDetail } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useMoreAgain } from '../../shell/kept-place'
import { platform } from '../../shell/platform'
import { navigateShell, wayFromHere, useShellSearch } from '../../shell/router'
import type { RowAction } from '../components/ListRow'
import { ProjectFrame, ProjectNotes } from '../components/ProjectFrame'
import { useConnectionsAction } from '../connections/useConnectionsAction'
import type { TreeAdd } from '../contents/TreeHead'
import { DrawingPage } from '../drawings/DrawingPage'
import { DrawingsList } from '../drawings/DrawingsList'
import { drawingViewOf, searchOfView } from '../drawings/model'
import { useDrawings } from '../drawings/use-drawing'
import { DocumentFrame, InFrame } from '../editor/DocumentFrame'
import { TABS_WITHOUT_DOCUMENT } from '../editor/document-frame'
import { uncoverText } from '../editor/document-frame'
import { useUnsentHold } from '../editor/unsent-hold'
import { rightsIn } from '../hooks/use-own-rights'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { addingFilesPath, asksForMeeting, drawingPath, drawingsPath, knowledgeAddressOf, knowledgeConnectPath, knowledgeFilePath, knowledgeFolderPath, knowledgePath, knowledgePlaceOf, knowledgeSearchPath, meetingQuestionOf, privateFolderPath, type KnowledgeAddress, type KnowledgePlace } from '../paths'
import { projectAllows, seesLess } from '../permissions'
import { saveDownload } from '../restricted/DownloadLink'
import { unlessGone, type SpecsProblem } from '../specs-errors'
import { useAnnouncement } from './announcements'
import { AddingList } from './adding/AddingList'
import { AddingPage } from './adding/AddingPage'
import { SHORT_LIST } from './adding/line'
import { filesOfDrop } from './adding/pick'
import { canConnectPlaces } from './choose-model'
import { DeletedPages } from './DeletedPages'
import { ancestorsOf, folderPath } from './folders-model'
import { KnowledgeFileView, NoFile } from './KnowledgeFileView'
import { AboutKnowledge, KnowledgeArrivalsPage, KnowledgeConnectPage, KnowledgeFolderPage, KnowledgeHome, KnowledgeSearchPage, KnowledgeSourcePage, isKnowledgeEmpty, type KnowledgeAdds, type KnowledgeWhere } from './KnowledgeMiddle'
import type { KnowledgePreviewClient } from './KnowledgePreview'
import { KnowledgeStrip, type StripNews } from './KnowledgeStrip'
import { isFiltering, KnowledgeTree } from './KnowledgeTree'
import { KnowledgeWindows, type KnowledgeWindow } from './KnowledgeWindows'
import { canManageKnowledge, knowledgeProblem } from './model'
import { KNOWLEDGE_OWNERS_FLAG } from './owner-model'
import { PagesBelow } from './PagesBelow'
import { PlanFromFiles } from './PlanFromFiles'
import { countOf, countsWords, downloadProblem, standsIn, takesPage, treeProblem, withoutItself, wouldOpen } from './pages-model'
import { usePrivate } from './private/usePrivate'
import { canEraseKnowledge } from './removal-model'
import { useCopies } from './SimilarFiles'
import { canDecideKnowledge } from './sources-model'
import { itemOf, keepsSomething, knowsSomething, levelKey, ONLY_YOU, openAt, placeHere, placeInTree, refOf, rulesOf, type KnowledgeRow, type NewPlace } from './tree-model'
import { useArrivals } from './use-arrivals'
import { useCanAskForSources, useCanConnectPlaces } from './use-can-connect'
import { useFileActions } from './useFileActions'
import { useFoundFiles } from './use-found-files'
import { useKnowledgeSearch } from './use-knowledge-search'
import { useKnowledgeTree } from './use-knowledge-tree'
import { useKnowledgeUpload, type Unsent } from './useKnowledgeUpload'
import { useMiddleHeading } from './use-middle-heading'
import { useOpenFile } from './use-open-file'
import { usePeopleNames } from './usePeopleNames'
import { useTreeSearch } from './use-tree-search'
// what stands here while the next page of the project is read
import '../editor/DocumentLoading'

type Client = SpecsClient & KnowledgePreviewClient

interface KnowledgeScreenProps {
  /** The file that the address names. */
  fileId?: string | null
  /** The drawing that it names; null: the list of them. */
  drawingId?: string | null | undefined
}

export default function KnowledgeScreen({ projectKey, fileId = null, drawingId, client = platform }: KnowledgeScreenProps & { projectKey: string; client?: Client }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProjectFiles key={`${org.orgId}:${project.id}`} org={org} project={project} fileId={fileId} drawingId={drawingId} client={client} />} />
}

const START: KnowledgeAddress = { is: 'start' }
/** Whoever deletes what they found is back at what they found. Any other query of this page names a page of its own, such as another folder. */
const isSearch = (before: string): boolean => knowledgeAddressOf(before.split('?')[1] ?? '').is === 'search'
const NO_FOLDERS: readonly KnowledgeFolder[] = []

function ProjectFiles({ org, project, fileId, drawingId, client }: { org: CurrentOrg; project: SpecProjectDetail; fileId: string | null; drawingId: string | null | undefined; client: Client }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { orgId, slug: orgSlug } = org
  const { id: projectId, key: projectKey } = project
  const isGuest = project.guest === true
  // SGN-7: with a role on a part, its files are read; adding and changing them is for people of the whole project
  const isPart = seesLess(project)
  const canManage = canManageKnowledge({ projectRole: project.myRole }) && !isPart
  const canErase = canEraseKnowledge(org)
  const canConnect = useCanConnectPlaces(org) && !isPart
  const canAsk = useCanAskForSources(org, project.myRole)
  // the agent compares them
  const [oldSpecsOn, usesAi] = [useFlag('specs.old_specs', orgId), useFlag('cloud.ai', orgId)]
  const hasOldSpecs = oldSpecsOn && usesAi && !isPart && !isGuest
  const withOwners = useFlag(KNOWLEDGE_OWNERS_FLAG, orgId)
  const mayErase = useFlag('specs.knowledge_removals', orgId) && canErase
  const { headingRef, focusNext, focusHere } = useMiddleHeading()
  const where: KnowledgeWhere = {
    client, orgId, orgSlug, projectId, projectKey, canManage, canConnect, canAsk, isGuest, isOnlyRead: project.switchedOff !== undefined, rights: rightsIn(project),
    canDecide: canDecideKnowledge({ projectRole: project.myRole }),
    canApprove: canConnectPlaces(org) && project.switchedOff === undefined,
    headingRef,
  }

  // ── what the address names ──────────────────────────────────────────────────
  const search = useShellSearch()
  const isDrawings = drawingId !== undefined
  const address = useMemo(() => (fileId === null && !isDrawings ? knowledgeAddressOf(search) : START), [fileId, isDrawings, search])
  const place = useMemo(() => (fileId === null ? {} : knowledgePlaceOf(search)), [fileId, search])
  const isStart = fileId === null && !isDrawings && address.is === 'start'
  const isListOpen = fileId === null && !isDrawings && address.is === 'adding'
  const start = knowledgePath(orgSlug, projectKey)
  const hrefOf = useCallback((id: string, at?: KnowledgePlace) => knowledgeFilePath(orgSlug, projectKey, id, at), [orgSlug, projectKey])
  const opened = isDrawings ? `drawings:${drawingId ?? ''}` : fileId ?? `${address.is}:${'id' in address ? address.id : 'text' in address ? address.text : ''}`

  // ── the files ───────────────────────────────────────────────────────────────
  const scope = useMemo(() => ({ orgId, projectId }), [orgId, projectId])
  const { data, store } = useKnowledgeTree(client, orgId, projectId, !isPart, where.rights)
  const hold = useUnsentHold()
  const file = useOpenFile(client, orgId, projectId, fileId, hold)
  const detail = file.open?.state === 'ready' ? file.open.detail : null
  const asked = address.is === 'search' ? address.text : null
  const passages = useKnowledgeSearch(client, orgId, projectId, asked)
  const treeSearch = useTreeSearch(asked, useCallback((text: string) => knowledgeSearchPath(orgSlug, projectKey, text), [orgSlug, projectKey]), passages.again)
  const [round, setRound] = useState(0)
  const list = useFoundFiles(client, orgId, projectId, data.area?.id ?? null, treeSearch.filter, isPart || isFiltering(treeSearch.filter), round)
  const partFiles = isPart && list.found.state === 'ready' && !isFiltering(treeSearch.filter) ? list.found.files.length : null
  const names = usePeopleNames(client, scope, isGuest)
  const copies = useCopies(client, orgId, projectId, !isPart)
  const drawings = useDrawings(client, orgId, scope)
  const { state: drawn, reload: reloadDrawings } = drawings
  const drawnHere = drawn.status === 'ready' && (drawn.value.items.length > 0 || (drawn.value.enabled && drawn.value.mayEdit)) ? drawn.value : null

  // KNW-3: what the person keeps for themselves. A space that is theirs alone needs no such place in it
  const mayKeep = data.area !== null && !org.personal && !where.isOnlyRead
  const ownFolders = data.area?.folders ?? NO_FOLDERS
  const foldersOf = (isPrivate: boolean) => (isPrivate ? ownFolders : data.folders)
  const folderId = address.is === 'folder' || address.is === 'private' ? address.id : null
  // DOC-4: an address of a file from before it had a page. KNW-2: one of a folder that is a page by now
  const pageId = address.is === 'file' ? address.id : folderId === null ? undefined : foldersOf(address.is === 'private').find((f) => f.id === folderId)?.pageId
  const movedTo = pageId === undefined ? null : hrefOf(pageId)
  useEffect(() => {
    if (movedTo !== null) navigateShell(movedTo, { replace: true })
  }, [movedTo])
  const isMine = address.is === 'private' || detail?.file.private?.projectId === projectId
  /** The folder that holds what is below the open page; undefined: it has none. */
  const folderOfPage = fileId === null ? undefined : foldersOf(isMine).find((f) => f.pageId === fileId)?.id
  const levelShown = folderId ?? folderOfPage ?? null
  /** What is in the open folder, or below the open page. */
  const levelOpen = levelShown === null ? null : levelKey(isMine ? ONLY_YOU : '', levelShown)
  useEffect(() => {
    store.need('page', levelOpen === null ? [] : [levelOpen])
    return () => store.need('page', [])
  }, [store, levelOpen])
  const level = levelOpen === null ? undefined : data.levels.get(levelOpen)
  useMoreAgain('knowledge-level', level?.state === 'ready' ? level.items.length : null, level?.state === 'ready' && level.nextCursor !== null ? () => void store.more(levelOpen!) : null)
  const openRow = useMemo(
    () => openAt(data, isDrawings ? { is: drawingId === null ? 'drawings' : 'drawing', id: drawingId ?? '' } : fileId === null ? address : { is: 'file', id: fileId }, detail?.file ?? null, projectId),
    [data, address, fileId, isDrawings, drawingId, detail, projectId],
  )
  const itself = useMemo(() => (fileId === null ? null : placeInTree(data.levels, { fileId })), [data.levels, fileId])
  /** Where something new goes: the open folder, or that of the open file. */
  const here = placeHere(data, folderId === null ? null : { isPrivate: isMine, folderId }, detail?.file ?? null, projectId)
  /** Where something goes that everybody sees, or only the person: into what is open, if that is on the same side. */
  const [forAll, forMe] = [false, true].map((isPrivate): NewPlace => (here.isPrivate === isPrivate ? here : { isPrivate, folderId: null })) as [NewPlace, NewPlace]
  const mayAdd = here.isPrivate ? mayKeep : canManage

  // ── what is said ────────────────────────────────────────────────────────────
  const { announcement, setAnnouncement, announceNews } = useAnnouncement()
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [erased, setErased] = useState<string | null>(null)
  const [news, setNews] = useState<StripNews | null>(null)
  /** What is being done that takes a moment. */
  const [working, setWorking] = useState<{ words: string; id: string } | null>(null)
  const [open, setOpen] = useState<KnowledgeWindow | null>(null)

  // ── files that are being added ──────────────────────────────────────────────
  const addingPath = addingFilesPath(orgSlug, projectKey)
  const uploads = useKnowledgeUpload({
    client,
    scope,
    folderId: here.folderId,
    own: { isHere: here.isPrivate, scope: async () => ({ orgId, projectId: await store.openArea() }) },
    onSay: setAnnouncement,
    onProblem: setProblem,
    onAdded: (_all, _fresh, isNews) => isNews && refresh(),
    // many files are followed on a page of their own; whoever has a file open stays at it
    listHref: addingPath,
    onPicked: (count) => count > SHORT_LIST && fileId === null && !isDrawings && address.is !== 'adding' && navigateShell(addingPath),
  })
  const { line, now: adding, pick, choose, chooseFolder } = uploads
  const added = useMemo(() => ({
    files: adding.entries.flatMap(({ state, file: one }) => (state === 'sent' && one ? [one] : [])),
    // what stood there already is no news for the page
    news: adding.entries.flatMap(({ state, file: one, isEarlier }) => (state === 'sent' && one && !isEarlier ? [one] : [])),
    updated: new Set(adding.entries.flatMap(({ isUpdate, file: one }) => (isUpdate && one ? [one.id] : []))),
  }), [adding.entries])
  const isManyAdded = adding.entries.length > SHORT_LIST
  const followed = useMemo(() => {
    // of many files each tenth is told, and not every one
    const told = isManyAdded ? [] : added.files
    return detail && !told.some((f) => f.id === detail.file.id) ? [...told, detail.file] : told
  }, [added.files, isManyAdded, detail])
  useArrivals(followed, announceNews)
  // whoever leaves Knowledge has seen what became of a few files
  useEffect(() => () => line.forgetIfDone(true), [line])

  const { reload: reloadCopies } = copies
  /** Everything that shows is read again. */
  const refresh = useCallback(() => {
    void store.refresh()
    void reloadCopies()
    setRound((now) => now + 1)
  }, [store, reloadCopies])
  // REG-2: which files say nearly the same is told once they are read
  const followedKey = [...(detail ? [detail.file] : []), ...added.news].map((f) => `${f.id}:${f.status}:${f.currentVersion}:${f.replacedBy?.id ?? ''}`).join(' ')
  const seen = useRef(followedKey)
  useEffect(() => {
    if (seen.current === followedKey) return
    seen.current = followedKey
    void reloadCopies()
  }, [followedKey, reloadCopies])
  const takeSources = useCallback((sources: KnowledgeSourceList) => store.takeSources(sources), [store])
  // a window gives the focus back when it closes, so what it led to comes after it: another page, or a link in the text
  const after = useRef<(() => void) | null>(null)
  // the message "deleted" was made while its window was open, and its button is pressed later
  const isWindowOpen = useRef(false)
  isWindowOpen.current = open !== null
  const afterWindow = (go: () => void) => {
    if (isWindowOpen.current) after.current = go
    else go()
  }
  const goAfterWindow = (path: string, options: { isGone?: typeof isSearch } = {}) =>
    afterWindow(() => {
      focusNext()
      navigateShell(path, options)
    })
  useEffect(() => {
    if (open) return
    after.current?.()
    after.current = null
  }, [open])
  // KNW-3: a file was published or kept private. Its button is gone with the page as it was, and with it the focus
  const isTurned = useRef(false)
  useEffect(() => {
    if (open || !isTurned.current) return
    isTurned.current = false
    if (isFocusLost()) focusHere()
  }, [open, isMine, focusHere])
  const folderHref = ({ isPrivate, folderId: id }: NewPlace) => (id === null ? start : (isPrivate ? privateFolderPath : knowledgeFolderPath)(orgSlug, projectKey, id))
  const leave = (from: NewPlace) => goAfterWindow(folderHref(from), { isGone: isSearch })
  /** What stands around the open file. */
  const around = (shown: KnowledgeFile): NewPlace => ({ isPrivate: isMine, folderId: standsIn(foldersOf(isMine), shown) })
  const dropFiles = (fileIds: readonly string[]) => {
    line.drop(fileIds)
    if (fileId !== null && fileIds.includes(fileId)) leave(detail ? around(detail.file) : { isPrivate: false, folderId: null })
    refresh()
  }
  const putFile = (now: KnowledgeFile) => {
    file.put(now)
    line.put(now)
    refresh()
  }

  // ── adding ──────────────────────────────────────────────────────────────────
  const { progress, leftOut, unsent, unplaced } = uploads
  // on a phone the tree lies over the middle, where all of this is said
  const isSaying = progress !== null || problem !== null || leftOut.problems.length > 0 || unsent !== null || unplaced !== null || news !== null || working !== null
  useEffect(() => {
    // after this drawing: the frame folds the tree in one of its own
    if (isSaying) queueMicrotask(uncoverText)
  }, [isSaying])
  /** The button that was pressed is gone afterwards. */
  const thenHere = (files: Unsent | null): Unsent | null =>
    files && {
      ...files,
      again: () => {
        files.again()
        focusHere()
      },
      drop: () => {
        files.drop()
        focusHere()
      },
    }
  const addsIn = (into: NewPlace): KnowledgeAdds => ({
    onAddFiles: () => choose(into),
    onAddFolder: chooseFolder && (() => chooseFolder(into)),
    onNewPage: () => setOpen({ is: 'newPage', isPrivate: into.isPrivate, under: into.folderId === null ? null : { folderId: into.folderId }, path: folderPath(foldersOf(into.isPrivate), into.folderId) }),
    onNewFolder: () => setOpen({ is: 'newFolder', into }),
  })
  const readAgain = () => {
    refresh()
    void file.reread()
  }
  const privately = usePrivate({
    client, orgId, orgSlug, projectId, projectKey, store,
    onSay: setAnnouncement,
    onProblem: setProblem,
    onFile: (now) => {
      putFile(now)
      isTurned.current = true
    },
    onChanged: readAgain,
    onShow: ({ id }) => navigateShell(hrefOf(id)),
    onGone: ({ id }, path) => {
      line.drop([id])
      refresh()
      if (path === null) leave(here)
      else goAfterWindow(path, { isGone: isSearch })
    },
  })

  // ── what can be done to a file or folder ────────────────────────────────────
  const actions = useFileActions({
    client,
    scope,
    orgSlug,
    canManage,
    isOnlyRead: where.isOnlyRead,
    canErase,
    canApprove: where.canApprove,
    locale,
    names,
    shelf: {
      shown: () => (detail ? [detail.file] : []),
      put: putFile,
      drop: dropFiles,
      reread: () => {
        refresh()
        return file.reread()
      },
      refresh: readAgain,
    },
    copies: { data: copies.data, decide: copies.decide, reload: copies.reload },
    hrefOf,
    onSay: setAnnouncement,
    onProblem: setProblem,
    onShow: (other) => navigateShell(knowledgeFilePath(orgSlug, projectKey, other.id)),
    onPickAgain: () => choose(),
    onUnlocked: () => undefined,
    onGone: (gone, isErased) => isErased && setErased(gone.name),
    onDecided: readAgain,
  })
  /** Does something that needs all of a file, of which the tree has the name only. */
  const withFile = async (id: string, act: (file: KnowledgeFile) => void) => {
    try {
      act((await client.call('specs.knowledge.get', { params: { orgId, fileId: id } })).file)
    } catch (error) {
      setProblem(knowledgeProblem(error))
      refresh()
    }
  }
  // ── something with everything below it ──────────────────────────────────────
  const isWorking = useRef(false)
  /** One at a time: a second press while the first is on its way does nothing. */
  const work = async (now: { words: string; id: string }, act: () => Promise<void>, said: (error: unknown) => SpecsProblem = treeProblem) => {
    if (isWorking.current) return
    isWorking.current = true
    setWorking(now)
    setProblem(null)
    setNews(null)
    try {
      await act()
    } catch (error) {
      setProblem(said(error))
      refresh()
      // the button for it stood in the message that is gone
      if (isFocusLost()) focusHere()
    } finally {
      isWorking.current = false
      setWorking(null)
    }
  }
  const tell = (now: StripNews) => {
    setNews(now)
    setAnnouncement(now.words)
  }
  const pathOf = ({ fileId: id, folderId: folder }: Pick<KnowledgeTreeItem, 'fileId' | 'folderId'>, isPrivate: boolean) => (id ? hrefOf(id) : folderHref({ isPrivate, folderId: folder }))
  const treePlace = async (isPrivate: boolean) => ({ orgId, placeId: isPrivate ? await store.openArea() : projectId })
  const copy = (item: KnowledgeTreeItem, { isPrivate, folderId: from }: NewPlace) =>
    work({ words: t('specs.knowledge.pages.copying', { name: item.name }), id: item.fileId ?? item.folderId! }, async () => {
      const leadOn = wayFromHere()
      const made = await client.call('specs.knowledge.tree.copy', { params: await treePlace(isPrivate), body: { item: refOf(item), under: from === null ? null : { folderId: from }, after: refOf(item) } })
      const below = withoutItself(made.item, made.counts)
      const left = made.hidden + made.leftOut
      tell({
        words: [
          countOf(below) === 0 ? t('specs.knowledge.pages.copied', { name: made.item.name }) : t('specs.knowledge.pages.copiedWith', { name: made.item.name, what: countsWords(t, below) }),
          ...(left > 0 ? [t('specs.knowledge.pages.leftOut', { count: left })] : []),
        ].join(' '),
      })
      refresh()
      leadOn(pathOf(made.item, isPrivate))
    })
  const download = () =>
    void work(
      { words: t('specs.knowledge.pages.downloading'), id: projectId },
      () => saveDownload((tab) => tab.download('specs.archives.project', { params: { orgId, projectId }, query: { knowledge: 'true' } }), 'project.zip', client),
      downloadProblem,
    )
  const write = (folder: string, isPrivate: boolean) =>
    work({ words: t('specs.knowledge.folders.saving'), id: folder }, async () => {
      const leadOn = wayFromHere()
      const { file: page } = await client.call('specs.knowledge.tree.write', { params: { ...(await treePlace(isPrivate)), folderId: folder }, body: {} })
      focusNext()
      refresh()
      leadOn(hrefOf(page.id), { replace: true })
    })
  const bringBack = async (deletion: KnowledgeDeletion, isPrivate: boolean, openToAll: boolean) => {
    const back = await unlessGone(client.call('specs.knowledge.tree.restore', { params: { ...(await treePlace(isPrivate)), deletionId: deletion.id }, body: { openToAll } }))
    // a colleague brought it back or deleted it for good: the list shows which
    if (!back) {
      refresh()
      return tell({ words: t('specs.measurements.errors.gone') })
    }
    const { item, movedToTop, renamed } = back
    tell({ words: [t('specs.knowledge.pages.restored', { name: item.name }), ...(movedToTop ? [t('specs.knowledge.pages.restoredToTop')] : []), ...(renamed > 0 ? [t('specs.knowledge.pages.restoredNames', { count: renamed })] : [])].join(' ') })
    refresh()
    goAfterWindow(pathOf(item, isPrivate))
  }
  const restore = (deletion: KnowledgeDeletion, isPrivate: boolean) =>
    work({ words: t('specs.knowledge.pages.bringingBack', { name: deletion.name }), id: deletion.id }, async () => {
      try {
        await bringBack(deletion, isPrivate, false)
      } catch (error) {
        if (!wouldOpen(error)) throw error
        setOpen({ is: 'openToAll', name: deletion.name, isBack: true, go: () => bringBack(deletion, isPrivate, true) })
      }
    })
  /** Whether what is open goes with `item`. */
  const isOpenIn = (item: KnowledgeTreeItem): boolean => {
    const at = folderId ?? detail?.file.folderId ?? null
    return (fileId !== null && item.fileId === fileId) || (item.folderId !== null && at !== null && (at === item.folderId || ancestorsOf(foldersOf(isMine), at).includes(item.folderId)))
  }
  const onDeleted = (item: KnowledgeTreeItem, from: NewPlace, deletion: KnowledgeDeletion) => {
    const below = withoutItself(item, deletion.counts)
    tell({
      words: countOf(below) === 0 ? t('specs.knowledge.pages.deletedAlone', { name: item.name }) : t('specs.knowledge.pages.deletedWith', { name: item.name, what: countsWords(t, below) }),
      action: { label: t('specs.knowledge.pages.restore'), run: () => void restore(deletion, from.isPrivate) },
    })
    if (item.fileId) line.drop([item.fileId])
    if (isOpenIn(item)) {
      if (levelShown !== null) store.forget(levelShown)
      leave(from)
    }
    refresh()
  }
  const askDelete = (item: KnowledgeTreeItem, from: NewPlace) => {
    const { fileId: id, name } = item
    const erase = () => {
      setOpen(null)
      if (id !== null) void withFile(id, (whole) => actions.of(whole).onEraseAsk?.())
    }
    const onErase = mayErase && id !== null && item.kind === 'file' ? erase : undefined
    // what a source brought is deleted here, and changed there
    if (item.connected) setOpen({ is: 'deleteCopy', file: { id: id!, name }, onErase })
    else setOpen({ is: 'delete', item, from, onErase })
  }
  const newBelow = (item: Pick<KnowledgeTreeItem, 'fileId' | 'folderId' | 'name'>, { isPrivate, folderId: from }: NewPlace, onMade?: (page: Pick<KnowledgeFile, 'id' | 'name'>) => void) =>
    setOpen({ is: 'newPage', isPrivate, under: refOf(item), path: [...folderPath(foldersOf(isPrivate), from), item.name], ...(onMade ? { onMade } : {}) })
  const itemActions = (item: KnowledgeTreeItem, from: NewPlace): RowAction[] => {
    const { isPrivate } = from
    if (where.isOnlyRead || (!canManage && !isPrivate)) return []
    const { fileId: id, folderId: into, name } = item
    const remove: RowAction = { id: 'delete', label: t('specs.knowledge.delete'), icon: Trash2, danger: true, apart: true, run: () => askDelete(item, from) }
    if (item.connected) return id === null ? [] : [remove]
    // nothing new goes to where the person kept something before they lost the right to
    const mayMake = !isPrivate || mayKeep
    const toAdd = into === null || !mayMake ? null : addsIn({ isPrivate, folderId: into })
    const rules = rulesOf(foldersOf(isPrivate))
    const canHold = mayMake && (into !== null || item.kind === 'page') && takesPage(foldersOf(isPrivate), { own: into, folderId: from.folderId })
    return [
      ...(toAdd ? [{ id: 'add-files', label: t('specs.knowledge.tree.add.files'), icon: FileUp, run: toAdd.onAddFiles }] : []),
      ...(toAdd?.onAddFolder ? [{ id: 'add-folder-files', label: t('specs.knowledge.adding.addFolder'), icon: FolderUp, run: toAdd.onAddFolder }] : []),
      ...(canHold ? [{ id: 'add-page', label: t('specs.knowledge.tree.add.page'), icon: FilePlus2, run: () => newBelow(item, from) }] : []),
      ...(toAdd && rules.refusesNewFolder(into) === null ? [{ id: 'add-folder', label: t('specs.knowledge.tree.add.folder'), icon: FolderPlus, run: toAdd.onNewFolder }] : []),
      ...(id !== null && item.needs === 'unread' ? [{ id: 'retry', label: t('specs.knowledge.page.retry'), icon: RotateCw, run: () => withFile(id, (whole) => actions.of(whole).onRetry()) }] : []),
      { id: 'rename', label: t('specs.knowledge.folders.rename'), icon: Pencil, apart: toAdd !== null || canHold, run: () => setOpen(id === null ? { is: 'renameFolder', folder: { id: into!, name } } : { is: 'renameFile', file: { id, name, kind: item.kind === 'page' ? 'note' : 'file' } }) },
      { id: 'move', label: t('specs.knowledge.folders.move'), icon: FolderInput, run: () => setOpen({ is: 'move', item, from }) },
      ...(mayMake ? [{ id: 'copy', label: t('specs.knowledge.pages.copy'), icon: Copy, run: () => void copy(item, from) }] : []),
      remove,
    ]
  }
  /** What can be put into a place. */
  const entriesOf = (into: NewPlace): TreeAdd[] => {
    const toAdd = addsIn(into)
    return [
      { id: 'files', icon: FileUp, label: t('specs.knowledge.tree.add.files'), run: toAdd.onAddFiles },
      ...(toAdd.onAddFolder ? [{ id: 'folder-files', icon: FolderUp, label: t('specs.knowledge.adding.addFolder'), run: toAdd.onAddFolder }] : []),
      { id: 'page', icon: FilePlus2, label: t('specs.knowledge.tree.add.page'), run: toAdd.onNewPage },
      { id: 'folder', icon: FolderPlus, label: t('specs.knowledge.tree.add.folder'), run: toAdd.onNewFolder },
    ]
  }
  const rowActions = (row: KnowledgeRow, inFolder: string | null | undefined): RowAction[] => {
    if (row.node.kind === 'group' && row.node.group === 'private' && mayKeep) return entriesOf({ isPrivate: true, folderId: null }).map((entry) => ({ ...entry, id: `add-${entry.id}` }))
    if (row.node.kind !== 'item' && row.node.kind !== 'folder') return []
    const { item, of } = row.node
    const isPrivate = of === ONLY_YOU
    const listed = list.found.state === 'ready' ? list.found.files.find((f) => f.id === item.fileId) : undefined
    return itemActions(item, { isPrivate, folderId: inFolder !== undefined ? inFolder : listed ? standsIn(foldersOf(isPrivate), listed) : null })
  }

  // ── files dropped anywhere on the page ──────────────────────────────────────
  const [isDropping, setDropping] = useState(false)
  const takes = (event: DragEvent) => mayAdd && !event.defaultPrevented && event.dataTransfer.types.includes('Files') && !(event.target instanceof Element && event.target.closest('[contenteditable="true"]'))
  const dropping = {
    onDragOver(event: DragEvent) {
      const isTaken = takes(event)
      if (isTaken) {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }
      setDropping(isTaken)
    },
    onDragLeave(event: DragEvent<HTMLElement>) {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDropping(false)
    },
    onDropCapture: () => setDropping(false),
    onDrop(event: DragEvent) {
      if (!takes(event)) return
      event.preventDefault()
      pick(filesOfDrop(event.dataTransfer))
    },
  }

  // ── the middle ──────────────────────────────────────────────────────────────
  useEffect(() => {
    // another page begins at its top; a passage of a file goes to its place itself
    document.querySelector('[data-frame-scroll]')?.scrollTo({ top: 0 })
    setProblem(null)
    // nobody has to know more of files that were read
    line.forgetIfDone()
  }, [opened, line])
  const drawingName = isDrawings ? ((drawingId !== null && drawnHere?.items.find((one) => one.id === drawingId)?.title) || t('specs.drawings.title')) : null
  const openFolder = folderId === null ? undefined : foldersOf(isMine).find((f) => f.id === folderId)
  const name = drawingName ?? detail?.file.name ?? itself?.item.name ?? openFolder?.name ?? null
  // the map shows what the project knows, and it knows nothing of a page that only its person sees
  const connections = useConnectionsAction(detail && !isPart && !detail.file.private ? `knowledge:${detail.file.id}` : null)
  function middle() {
    if (isDrawings) {
      const own = { id: projectId, key: projectKey }
      if (drawingId === null) return <DrawingsList client={client} orgId={orgId} orgSlug={orgSlug} project={own} read={drawn} reload={reloadDrawings} headingRef={where.headingRef} />
      return (
        <DrawingPage
          key={drawingId}
          client={client}
          orgId={orgId}
          orgSlug={orgSlug}
          project={own}
          drawingId={drawingId}
          view={drawingViewOf(search)}
          onView={(view) => navigateShell(`${drawingPath(orgSlug, projectKey, drawingId)}${searchOfView(view, window.location.search)}`, { replace: true })}
          headingRef={where.headingRef}
          back={{ label: t('specs.drawings.gone.back'), href: drawingsPath(orgSlug, projectKey) }}
          onChanged={() => void reloadDrawings(true)}
        />
      )
    }
    if (file.open) {
      if (file.open.state !== 'ready') return <NoFile open={file.open} name={itself?.item.name ?? null} orgSlug={orgSlug} projectKey={projectKey} headingRef={where.headingRef} onRetry={() => void file.reread()} comesBack={file.reread} />
      const { file: shown } = file.open.detail
      const own = { ...actions.of(shown), busy: actions.of(shown).busy || privately.busy }
      const item = itself?.item ?? itemOf(shown)
      const from = around(shown)
      const isHere = isMine || shown.projectId === projectId
      const canHold = isHere && (isMine ? mayKeep : canManage) && takesPage(foldersOf(isMine), { own: folderOfPage ?? null, folderId: from.folderId })
      return (
        <KnowledgeFileView
          orgSlug={orgSlug}
          projectId={projectId}
          projectKey={projectKey}
          client={client}
          detail={file.open.detail}
          // one of the organisation is changed in its settings
          actions={isHere ? own : { ...own, canManage: false }}
          place={place}
          isPart={isPart}
          isMeetingAsked={asksForMeeting(search)}
          questionAsked={asksForMeeting(search) ? meetingQuestionOf(search) : null}
          mayAskAgent={projectAllows(project, 'document.suggest')}
          folders={foldersOf(isMine)}
          connections={connections}
          headingRef={where.headingRef}
          hold={hold}
          onRename={() => setOpen({ is: 'renameFile', file: shown })}
          onMove={() => setOpen({ is: 'move', item, from })}
          onCopy={() => void copy(item, from)}
          onDelete={() => askDelete(item, from)}
          onNewBelow={canHold ? (onMade) => newBelow(item, from, onMade) : null}
          onPublish={isMine && canManage ? () => setOpen({ is: 'publish', file: shown, hasBelow: folderOfPage !== undefined }) : null}
          onKeep={file.open.detail.mayKeepPrivate && canManage && !org.personal ? () => void privately.keep(shown) : null}
          onPrivateCopy={mayKeep ? () => void privately.copy(shown) : null}
          below={
            <PagesBelow
              where={where}
              isPrivate={isMine}
              level={level}
              onMore={() => void store.more(levelOpen!)}
              onNewPage={canHold ? () => newBelow(item, from) : null}
              actionsOf={(one) => itemActions(one, { isPrivate: isMine, folderId: folderOfPage ?? null })}
            />
          }
        />
      )
    }
    switch (address.is) {
      case 'private':
      case 'folder': {
        const folder = openFolder
        const inside: NewPlace = { isPrivate: isMine, folderId: address.id }
        const above: NewPlace = { isPrivate: isMine, folderId: folder?.parentId ?? null }
        const found = placeInTree(data.levels, { folderId: address.id })
        const item: KnowledgeTreeItem = found?.item ?? { kind: 'folder', fileId: folder?.pageId ?? null, folderId: address.id, documentId: null, name: folder?.name ?? '', contentType: null, status: null, below: folder ? folder.fileCount + folder.folderCount : 0, needs: null, connected: false }
        return (
          <KnowledgeFolderPage
            key={address.id}
            where={where}
            folderId={address.id}
            isPrivate={isMine}
            folders={foldersOf(isMine)}
            isRead={data.state === 'ready'}
            level={level}
            isWriting={working?.id === address.id}
            onMore={() => void store.more(levelOpen!)}
            adds={addsIn(inside)}
            onWrite={() => void write(address.id, isMine)}
            onRename={() => setOpen({ is: 'renameFolder', folder: { id: address.id, name: item.name } })}
            onMove={() => setOpen({ is: 'move', item, from: above })}
            onCopy={() => void copy(item, above)}
            onDelete={() => askDelete(item, above)}
            actionsOf={(one) => itemActions(one, inside)}
          />
        )
      }
      case 'source':
        return <KnowledgeSourcePage key={address.id} where={where} sourceId={address.id} sources={data.sources} onRead={takeSources} onFilesChanged={refresh} />
      case 'connect':
        return <KnowledgeConnectPage where={where} sources={data.sources} onRead={takeSources} onFilesChanged={refresh} />
      case 'meetings':
        return <KnowledgeArrivalsPage where={where} isPart={isPart} onFilesChanged={refresh} />
      case 'search':
        return <KnowledgeSearchPage where={where} text={address.text} search={passages.search} hrefOf={hrefOf} onAgain={passages.again} onClear={() => treeSearch.setOpen(false)} />
      case 'adding':
        return (
          <AddingPage where={where} line={line} now={adding} isElsewhere={uploads.elsewhere.sending + uploads.elsewhere.lost > 0} adds={addsIn(forAll)} canAdd={canManage} locale={locale}>
            <AddingList
              line={line}
              now={adding}
              elsewhere={uploads.elsewhere}
              onForgetLost={uploads.forgetLost}
              orgId={orgId}
              locale={locale}
              hrefOf={({ id }) => hrefOf(id)}
              folderOf={(one) => (one.folderId === null ? [] : folderPath(foldersOf(one.private !== undefined), one.folderId))}
              actionsOf={actions.of}
              onSay={setAnnouncement}
              onDecided={refresh}
              onFocusLost={focusHere}
            />
          </AddingPage>
        )
      case 'deleted':
        return <DeletedPages where={where} areaId={where.isOnlyRead ? null : data.area?.id ?? null} round={round} restoring={working?.id ?? null} onRestore={(deletion, isPrivate) => void restore(deletion, isPrivate)} onPurge={(deletion, isPrivate) => setOpen({ is: 'purge', deletion, isPrivate })} />
      default:
        return (
          <KnowledgeHome
            where={where}
            data={data}
            isPart={isPart}
            partFiles={partFiles}
            copies={copies.data}
            hasOldSpecs={hasOldSpecs}
            takesRecordings={uploads.recordingsOn}
            onCopies={actions.openCopies}
            onOnly={(only: KnowledgeFileNeed) => {
              treeSearch.setOpen(true)
              treeSearch.change({ only, text: '' })
            }}
            onAsk={takeSources}
            onAgain={() => void store.refresh()}
            onDownload={download}
            adds={addsIn(forAll)}
          />
        )
    }
  }

  const tree = (
    <KnowledgeTree
      place={{ orgSlug, projectKey, projectId, isOnlyRead: where.isOnlyRead }}
      data={data}
      store={store}
      isFlat={isPart}
      open={openRow}
      openFile={fileId}
      filter={treeSearch.filter}
      isFilterOpen={treeSearch.isOpen}
      onFilter={treeSearch.change}
      onFilterOpen={treeSearch.setOpen}
      onSearch={treeSearch.searchNow}
      passagesHref={address.is === 'search' ? knowledgeSearchPath(orgSlug, projectKey, address.text) : null}
      found={list.found}
      onMoreFound={list.more}
      onWouldOpen={(name, go) => setOpen({ is: 'openToAll', name, isBack: false, go })}
      onAgain={() => (isPart || isFiltering(treeSearch.filter) ? list.again() : void store.refresh())}
      // while there is none, "+" leads to the first one: no line for nothing
      drawings={drawnHere && (drawnHere.items.length > 0 || isDrawings) ? drawnHere.items : null}
      withOwners={withOwners}
      adds={[
        ...(canManage
          ? [
              ...entriesOf(forAll),
              ...(drawnHere?.enabled && drawnHere.mayEdit ? [{ id: 'drawing', icon: MousePointerClick, label: t('specs.drawings.title'), run: () => navigateShell(drawingsPath(orgSlug, projectKey)) }] : []),
              ...(canConnect ? [{ id: 'connect', icon: Cloud, label: t('specs.knowledge.tree.add.connect'), run: () => navigateShell(knowledgeConnectPath(orgSlug, projectKey)) }] : []),
            ]
          : []),
        ...(mayKeep
          ? [
              { id: 'private-page', icon: Lock, label: t('specs.knowledge.private.add.page'), apart: canManage, run: addsIn(forMe).onNewPage },
              { id: 'private-files', icon: FileLock2, label: t('specs.knowledge.private.add.files'), run: addsIn(forMe).onAddFiles },
            ]
          : []),
      ]}
      canManage={canManage}
      actionsOf={rowActions}
      onFiles={(files, into) => pick(filesOfDrop(files), into)}
    />
  )
  const dropInto = foldersOf(here.isPrivate).find((f) => f.id === here.folderId)?.name
  const dropWords = here.isPrivate
    ? t(here.folderId === null ? 'specs.knowledge.private.drop.top' : 'specs.knowledge.private.drop.folder', { folder: dropInto })
    : t(here.folderId === null ? 'specs.knowledge.drop.top' : 'specs.knowledge.drop.folder', { folder: dropInto })
  return (
    <>
      <ProjectFrame orgSlug={orgSlug} project={project} current="knowledge" whole word={isStart ? 'knowledge' : undefined} {...(name === null ? {} : { title: name })}>
        <div className="contents" data-knowledge-dropping={isDropping ? '' : undefined} {...dropping}>
          <DocumentFrame
            label={name ?? t('specs.project.tabs.knowledge')}
            tree={tree}
            treeOf="files"
            isTreeFirst={isStart}
            isTreeEmpty={isKnowledgeEmpty(data, isPart, partFiles) && !keepsSomething(data.levels)}
            tabsWithWords={fileId === null && !drawingId ? TABS_WITHOUT_DOCUMENT : undefined}
            isWithoutComments={fileId !== null}
            // a table, with what needs somebody beside it
            isWide={isListOpen}
          >
            {isDropping && <p className="knowledge-drop" data-knowledge-drop="">{dropWords}</p>}
            <p role="status" className="sr-only" data-knowledge-said="">{announcement}</p>
            {fileId === null && !drawingId && (
              <>
                <InFrame part="about">
                  <ProjectNotes orgSlug={orgSlug} project={project} />
                  <AboutKnowledge folder={openFolder} canAdd={mayAdd ? { recordings: uploads.recordingsOn } : null} mayKeep={mayKeep} />
                </InFrame>
                <InFrame part="comments"><p className="text-label-sm text-muted-foreground">{t('specs.frame.noText')}</p></InFrame>
                <InFrame part="history"><p className="text-label-sm text-muted-foreground">{t('specs.knowledge.page.noHistory')}</p></InFrame>
              </>
            )}
            <KnowledgeStrip
              orgSlug={orgSlug}
              uploads={{
                ...uploads,
                unsent: thenHere(unsent),
                unplaced: thenHere(unplaced),
              }}
              listHref={addingPath}
              isListOpen={isListOpen}
              problem={problem}
              added={added.files}
              updated={added.updated}
              erased={erased}
              hrefOf={({ id }) => knowledgeFilePath(orgSlug, projectKey, id)}
              onShow={({ id }) => navigateShell(knowledgeFilePath(orgSlug, projectKey, id))}
              onSeen={() => {
                line.clear()
                focusHere()
              }}
              working={working?.words ?? null}
              news={news}
              onNewsSeen={() => {
                setNews(null)
                focusHere()
              }}
            />
            {(isStart || isListOpen) && knowsSomething(data) && <PlanFromFiles org={org} project={project} client={client} />}
            {movedTo === null && middle()}
          </DocumentFrame>
          {(canManage || mayKeep) && uploads.field}
        </div>
      </ProjectFrame>
      {uploads.dialog}
      {actions.dialogs}
      {open && (
        <KnowledgeWindows
          window={open}
          where={where}
          folders={data.folders}
          ownFolders={ownFolders}
          store={store}
          onSay={setAnnouncement}
          onFile={putFile}
          onChanged={readAgain}
          onMade={(path, take) => (take ? afterWindow(take) : goAfterWindow(path))}
          onCopyGone={({ id }) => dropFiles([id])}
          onDeleted={onDeleted}
          onPublished={privately.published}
          onNext={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}
