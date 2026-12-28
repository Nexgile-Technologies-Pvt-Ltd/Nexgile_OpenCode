/**
 * KNW-1: **Knowledge** of a project on the new screens, `/o/:orgSlug/specs/:projectKey/knowledge`: its files in a tree at the left, what
 * is open in the middle, the agent and what is known of the file at the side. The page stays from file to file; the address says what is
 * open:
 *
 * - `…/knowledge/<fileId>`: a file or note (`KnowledgeFileView.tsx`), at a passage with `?version=` and `?passage=` (TRC-6);
 * - `…/knowledge/drawings`, `…/knowledge/drawings/<id>`: the clickable designs and slides, and one of them (KNW-5, `../drawings/`);
 * - `?folder=<id>`, `?source=<id>`, `?q=<words>`: a folder, a connected source, what a search found (`KnowledgeMiddle.tsx`);
 * - `?show=mine`: what this person keeps for themselves (KNW-3). It is another place for the server, whose files and folders have addresses here;
 * - nothing: what needs somebody, and what is connected. `?source=new` connects a source.
 *
 * Everyone with a role on the project reads and searches the files; its Editors, Admins and Owners add and change them. The page never
 * decides access: the server answers every request, and its error is worded with `knowledgeProblem`.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Cloud, Copy, FilePlus2, FileUp, FolderInput, FolderPlus, Lock, MousePointerClick, Pencil, RotateCw, Send, Trash2, Undo2 } from 'lucide-react'
import type { KnowledgeDeletion, KnowledgeFile, KnowledgeFileNeed, KnowledgeSourceList, KnowledgeTreeItem, PrivatePublished, SpecProjectDetail } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import type { RowAction } from '../components/ListRow'
import { ProjectFrame, ProjectNotes } from '../components/ProjectFrame'
import { useConnectionsAction } from '../connections/useConnectionsAction'
import { DrawingPage } from '../drawings/DrawingPage'
import { DrawingsList } from '../drawings/DrawingsList'
import { drawingViewOf, searchOfView } from '../drawings/model'
import { useDrawings } from '../drawings/use-drawing'
import { DocumentFrame, InFrame } from '../editor/DocumentFrame'
import { uncoverText } from '../editor/document-frame'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { asksForMeeting, drawingPath, drawingsPath, featurePath, knowledgeAddressOf, knowledgeConnectPath, knowledgeFilePath, knowledgeFolderPath, knowledgeMineDeletedPath, knowledgeMinePath, knowledgePath, knowledgePlaceOf, knowledgeSearchPath, requirementsPath, type KnowledgeAddress, type KnowledgePlace } from '../paths'
import { projectAllows, seesLess } from '../permissions'
import { saveDownload } from '../restricted/DownloadLink'
import type { SpecsProblem } from '../specs-errors'
import { useAnnouncement } from './announcements'
import { isWithoutText } from './AddedFiles'
import { canConnectPlaces } from './choose-model'
import { DeletedPages } from './DeletedPages'
import { ancestorsOf, folderPath } from './folders-model'
import { KnowledgeFileView, NoFile } from './KnowledgeFileView'
import { AboutKnowledge, KnowledgeConnectPage, KnowledgeFolderPage, KnowledgeHome, KnowledgeSearchPage, KnowledgeSourcePage, type KnowledgeAdds, type KnowledgeWhere } from './KnowledgeMiddle'
import type { KnowledgePreviewClient } from './KnowledgePreview'
import { KnowledgeStrip, type StripNews } from './KnowledgeStrip'
import { isFiltering, KnowledgeTree } from './KnowledgeTree'
import { KnowledgeWindows, type KnowledgeWindow } from './KnowledgeWindows'
import { canManageKnowledge, knowledgeProblem, stillWorking } from './model'
import { MyNotesPage } from './MyNotesPage'
import { KNOWLEDGE_OWNERS_FLAG } from './owner-model'
import { PagesBelow } from './PagesBelow'
import { countOf, countsWords, downloadProblem, standsIn, takesPage, treeProblem, withoutItself, wouldOpen } from './pages-model'
import { canCopyPrivately, privateProblem } from './private-model'
import { canEraseKnowledge } from './removal-model'
import { useCopies } from './SimilarFiles'
import { canDecideKnowledge } from './sources-model'
import { isIn, itemOf, levelKey, MINE, openAt, OURS, placeInTree, refOf, rulesOf, spotHere, type KeptBy, type KnowledgeRow, type Spot } from './tree-model'
import { useAddedFiles, useArrivals } from './use-added-files'
import type { PickedFile } from './upload'
import { useCanAskForSources, useCanConnectPlaces } from './use-can-connect'
import { useFileActions } from './useFileActions'
import { useFoundFiles } from './use-found-files'
import { useKnowledgeSearch } from './use-knowledge-search'
import { useKnowledgeTree } from './use-knowledge-tree'
import { useKnowledgeUpload } from './useKnowledgeUpload'
import { useMiddleHeading } from './use-middle-heading'
import { useOpenFile } from './use-open-file'
import { useOwnPlace } from './use-own-place'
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
const NO_FILES: readonly KnowledgeFile[] = []

/** What is being done that takes a moment. */
interface Work {
  words: string
  id: string
  /** Nothing is written in the page meanwhile. */
  isHeld?: true
}

function ProjectFiles({ org, project, fileId, drawingId, client }: { org: CurrentOrg; project: SpecProjectDetail; fileId: string | null; drawingId: string | null | undefined; client: Client }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { orgId, slug: orgSlug } = org
  const { id: projectId, key: projectKey } = project
  const isGuest = project.guest === true
  // SGN-7: with a role on a part, its files are read; adding and changing them is for people of the whole project
  const isPart = seesLess(project)
  const canManage = canManageKnowledge({ projectRole: project.myRole }) && !isPart
  const canErase = canEraseKnowledge(org.role)
  const canConnect = useCanConnectPlaces(org) && !isPart
  const canAsk = useCanAskForSources(org, project.myRole)
  const hasOldSpecs = useFlag('specs.old_specs', orgId) && !isPart && !isGuest
  const withOwners = useFlag(KNOWLEDGE_OWNERS_FLAG, orgId)
  const mayErase = useFlag('specs.knowledge_removals', orgId) && canErase
  const { headingRef, focusNext, focusHere } = useMiddleHeading()
  const where: KnowledgeWhere = {
    client, orgId, orgSlug, projectId, projectKey, canManage, canConnect, canAsk, isGuest,
    canDecide: canDecideKnowledge({ projectRole: project.myRole }),
    canApprove: canConnectPlaces(org.role),
    headingRef,
  }

  // ── what the address names ──────────────────────────────────────────────────
  const search = useShellSearch()
  const isDrawings = drawingId !== undefined
  const address = useMemo(() => (fileId === null && !isDrawings ? knowledgeAddressOf(search) : START), [fileId, isDrawings, search])
  const place = useMemo(() => (fileId === null ? {} : knowledgePlaceOf(search)), [fileId, search])
  const isStart = fileId === null && !isDrawings && address.is === 'start'
  const start = knowledgePath(orgSlug, projectKey)
  const hrefOf = useCallback((id: string, at?: KnowledgePlace) => knowledgeFilePath(orgSlug, projectKey, id, at), [orgSlug, projectKey])
  const opened = isDrawings ? `drawings:${drawingId ?? ''}` : fileId ?? `${address.is}:${'id' in address ? address.id : 'text' in address ? address.text : ''}`

  // ── the files ───────────────────────────────────────────────────────────────
  const scope = useMemo(() => ({ orgId, projectId }), [orgId, projectId])
  const own = useOwnPlace(client, orgId, projectId, !isPart && !isGuest)
  const { data, store, mine } = useKnowledgeTree(client, orgId, projectId, !isPart, own.id)
  const file = useOpenFile(client, orgId, projectId, fileId)
  const detail = file.open?.state === 'ready' ? file.open.detail : null
  const asked = address.is === 'search' ? address.text : null
  const passages = useKnowledgeSearch(client, orgId, projectId, own.id, asked)
  const treeSearch = useTreeSearch(asked, useCallback((text: string) => knowledgeSearchPath(orgSlug, projectKey, text), [orgSlug, projectKey]), passages.again)
  const [round, setRound] = useState(0)
  const isFiltered = isFiltering(treeSearch.filter)
  const list = useFoundFiles(client, orgId, projectId, treeSearch.filter, isPart || isFiltered, round)
  const ownList = useFoundFiles(client, orgId, own.id ?? '', treeSearch.filter, isFiltered && own.id !== null, round)
  const names = usePeopleNames(client, scope, isGuest)
  const copies = useCopies(client, orgId, projectId, !isPart)
  const added = useAddedFiles(client, orgId)
  const drawings = useDrawings(client, orgId, scope)
  const { state: drawn, reload: reloadDrawings } = drawings
  const drawnHere = drawn.status === 'ready' && (drawn.value.items.length > 0 || (drawn.value.enabled && drawn.value.mayEdit)) ? drawn.value : null

  const folderId = address.is === 'folder' ? address.id : null
  // DOC-4: an address of a file from before it had a page. KNW-2: one of a folder that is a page by now
  const pageId = address.is === 'file' ? address.id : folderId === null ? undefined : data.folders.find((f) => f.id === folderId)?.pageId
  const movedTo = pageId === undefined ? null : hrefOf(pageId)
  useEffect(() => {
    if (movedTo !== null) navigateShell(movedTo, { replace: true })
  }, [movedTo])
  /** The folder that holds what is below the open page; undefined: it has none. */
  const ownFolder = fileId === null ? undefined : data.folders.find((f) => f.pageId === fileId)?.id
  const levelShown = folderId ?? ownFolder ?? null
  /** The level that the middle shows. Nothing of a source is in what the person keeps, so there it is the one of the tree. */
  const shownKey = address.is === 'mine' ? levelKey(MINE, null) : levelShown === null ? null : levelKey(isIn(mine, levelShown) ? MINE : '', levelShown)
  const level = shownKey === null ? undefined : data.levels.get(shownKey)
  useEffect(() => {
    store.need('page', shownKey === null ? [] : [shownKey])
    return () => store.need('page', [])
  }, [store, shownKey])
  const openRow = useMemo(
    () => openAt(data, isDrawings ? { is: drawingId === null ? 'drawings' : 'drawing', id: drawingId ?? '' } : fileId === null ? address : { is: 'file', id: fileId }, detail?.file ?? null, projectId, mine),
    [data, address, fileId, isDrawings, drawingId, detail, projectId, mine],
  )
  const itself = useMemo(() => (fileId === null ? null : placeInTree(data.levels, { fileId })), [data.levels, fileId])
  /** Where something new goes: the open folder, or that of the open file. */
  const here = spotHere(data, { isMine: address.is === 'mine', folderId }, detail?.file ?? null, projectId, mine)
  /** What the person keeps for themselves is added to, looked through and changed where it is. */
  const scopeHere = here.of === MINE && own.id !== null ? { orgId, projectId: own.id } : scope
  /** What somebody keeps for themselves is theirs to change, whatever their role in the project is. */
  const mayChange = (of: KeptBy) => (of === MINE ? own.mayHave : canManage)
  /** Who looks, in the place that something is kept in: it is asked for with the id of that place. */
  const whereOf = (of: KeptBy): KnowledgeWhere => (of === MINE ? { ...where, projectId: own.id ?? projectId, canManage: own.mayHave } : where)
  const foldersOf = (of: KeptBy) => (of === MINE ? (mine?.folders ?? []) : data.folders.filter(({ id }) => !isIn(mine, id)))
  /** The id that a place has for the server. The person's own one is made when they first keep something there. */
  const placeOf = async (of: KeptBy): Promise<string> => (of === OURS ? projectId : (own.id ?? own.make()))

  // ── what is said ────────────────────────────────────────────────────────────
  const { announcement, setAnnouncement, announceNews } = useAnnouncement()
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [erased, setErased] = useState<string | null>(null)
  const [news, setNews] = useState<StripNews | null>(null)
  const [working, setWorking] = useState<Work | null>(null)
  const [open, setOpen] = useState<KnowledgeWindow | null>(null)
  const followed = useMemo(() => (detail && !added.files.some((f) => f.id === detail.file.id) ? [...added.files, detail.file] : added.files), [added.files, detail])
  useArrivals(followed, announceNews)

  const { reload: reloadCopies } = copies
  // what is done may have made the person's own place, which the trees of before it do not have
  const trees = useRef(store)
  trees.current = store
  /** Everything that shows is read again. */
  const refresh = useCallback(() => {
    void trees.current.refresh()
    void reloadCopies()
    setRound((now) => now + 1)
  }, [reloadCopies])
  // REG-2: which files say nearly the same is told once they are read
  const followedKey = followed.map((f) => `${f.id}:${f.status}:${f.currentVersion}:${f.replacedBy?.id ?? ''}`).join(' ')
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
  const goAfterWindow = (path: string, options: { replace: boolean }) =>
    afterWindow(() => {
      focusNext()
      navigateShell(path, options)
    })
  useEffect(() => {
    if (open) return
    after.current?.()
    after.current = null
  }, [open])
  const pathOfSpot = ({ of, folderId: into }: Spot) => (into !== null ? knowledgeFolderPath(orgSlug, projectKey, into) : of === MINE ? knowledgeMinePath(orgSlug, projectKey) : start)
  const leave = (from: Spot) => goAfterWindow(pathOfSpot(from), { replace: true })
  const spotOf = (shown: KnowledgeFile): Spot => ({ of: shown.projectId === own.id ? MINE : OURS, folderId: standsIn(data.folders, shown) })
  const dropFiles = (fileIds: readonly string[]) => {
    added.drop(fileIds)
    if (fileId !== null && fileIds.includes(fileId)) leave(detail ? spotOf(detail.file) : { of: OURS, folderId: null })
    refresh()
  }
  const putFile = (now: KnowledgeFile) => {
    file.put(now)
    added.put(now)
    refresh()
  }

  // ── adding ──────────────────────────────────────────────────────────────────
  const uploads = useKnowledgeUpload({
    client,
    scope: scopeHere,
    folderId: here.folderId,
    inGroups: true,
    locale,
    onSay: setAnnouncement,
    onProblem: setProblem,
    onAdded: (files) => {
      added.set(files)
      refresh()
    },
  })
  const { progress, leftOut, pick, choose } = uploads
  // on a phone the tree lies over the middle, where all of this is said
  const isSaying = progress !== null || problem !== null || leftOut.problems.length > 0 || news !== null || working !== null
  useEffect(() => {
    // after this drawing: the frame folds the tree in one of its own
    if (isSaying) queueMicrotask(uncoverText)
  }, [isSaying])
  const take = (files: PickedFile[], { of, folderId: into }: Spot) => void placeOf(of).then((id) => pick(files, into, { orgId, projectId: id }), (error: unknown) => setProblem(knowledgeProblem(error)))
  /** The names of what something goes below, from the top. */
  const pathOfNames = ({ of, folderId: into }: Spot) => [...(of === MINE ? [t('specs.knowledge.mine.title')] : []), ...folderPath(data.folders, into)]
  const addsIn = (into: Spot): KnowledgeAdds => ({
    onAddFiles: () => choose(into.folderId, (files) => take(files, into)),
    onNewPage: () => setOpen({ is: 'newPage', of: into.of, under: into.folderId === null ? null : { folderId: into.folderId }, path: pathOfNames(into) }),
    onNewFolder: () => setOpen({ is: 'newFolder', of: into.of, parentId: into.folderId, path: pathOfNames(into) }),
  })
  const adds = addsIn(here)

  // ── what can be done to a file or folder ────────────────────────────────────
  const actions = useFileActions({
    client,
    scope: scopeHere,
    orgSlug,
    canManage: mayChange(here.of),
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
      refresh: () => {
        refresh()
        void file.reread()
      },
    },
    copies: { data: copies.data, decide: copies.decide, reload: copies.reload },
    hrefOf,
    onSay: setAnnouncement,
    onProblem: setProblem,
    onShow: (other) => navigateShell(knowledgeFilePath(orgSlug, projectKey, other.id)),
    onPickAgain: () => progress === null && choose(),
    onUnlocked: () => undefined,
    onGone: (gone, isErased) => isErased && setErased(gone.name),
    onDecided: () => {
      refresh()
      void file.reread()
    },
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
  const work = async (now: Work, act: () => Promise<void>, said: (error: unknown) => SpecsProblem = treeProblem) => {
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
  const pathOf = (item: Pick<KnowledgeTreeItem, 'fileId' | 'folderId'>) => (item.fileId ? hrefOf(item.fileId) : knowledgeFolderPath(orgSlug, projectKey, item.folderId!))
  const treePlace = async (of: KeptBy) => ({ orgId, placeId: await placeOf(of) })
  const copy = (item: KnowledgeTreeItem, from: Spot) =>
    work({ words: t('specs.knowledge.pages.copying', { name: item.name }), id: item.fileId ?? item.folderId! }, async () => {
      const made = await client.call('specs.knowledge.tree.copy', { params: await treePlace(from.of), body: { item: refOf(item), under: from.folderId === null ? null : { folderId: from.folderId }, after: refOf(item) } })
      const below = withoutItself(made.item, made.counts)
      const left = made.hidden + made.leftOut
      tell({
        words: [
          countOf(below) === 0 ? t('specs.knowledge.pages.copied', { name: made.item.name }) : t('specs.knowledge.pages.copiedWith', { name: made.item.name, what: countsWords(t, below) }),
          ...(left > 0 ? [t('specs.knowledge.pages.leftOut', { count: left })] : []),
        ].join(' '),
      })
      refresh()
      navigateShell(pathOf(made.item))
    })
  const download = () =>
    void work(
      { words: t('specs.knowledge.pages.downloading'), id: projectId },
      () => saveDownload((tab) => tab.download('specs.archives.project', { params: { orgId, projectId }, query: { knowledge: 'true' } }), 'project.zip', client),
      downloadProblem,
    )
  const write = (of: KeptBy, folder: string) =>
    work({ words: t('specs.knowledge.folders.saving'), id: folder }, async () => {
      const { file: page } = await client.call('specs.knowledge.tree.write', { params: { ...(await treePlace(of)), folderId: folder }, body: {} })
      focusNext()
      refresh()
      navigateShell(hrefOf(page.id), { replace: true })
    })
  const bringBack = async (of: KeptBy, deletion: KnowledgeDeletion, openToAll: boolean) => {
    const { item, movedToTop, renamed } = await client.call('specs.knowledge.tree.restore', { params: { ...(await treePlace(of)), deletionId: deletion.id }, body: { openToAll } })
    tell({ words: [t('specs.knowledge.pages.restored', { name: item.name }), ...(movedToTop ? [t('specs.knowledge.pages.restoredToTop')] : []), ...(renamed > 0 ? [t('specs.knowledge.pages.restoredNames', { count: renamed })] : [])].join(' ') })
    refresh()
    goAfterWindow(pathOf(item), { replace: false })
  }
  const restore = (of: KeptBy, deletion: KnowledgeDeletion) =>
    work({ words: t('specs.knowledge.pages.bringingBack', { name: deletion.name }), id: deletion.id }, async () => {
      try {
        await bringBack(of, deletion, false)
      } catch (error) {
        if (!wouldOpen(error)) throw error
        setOpen({ is: 'openToAll', name: deletion.name, isBack: true, go: () => bringBack(of, deletion, true) })
      }
    })
  /** Whether what is open goes with `item`. */
  const isOpenIn = (item: KnowledgeTreeItem): boolean => {
    const at = folderId ?? detail?.file.folderId ?? null
    return (fileId !== null && item.fileId === fileId) || (item.folderId !== null && at !== null && (at === item.folderId || ancestorsOf(data.folders, at).includes(item.folderId)))
  }
  const onDeleted = (item: KnowledgeTreeItem, from: Spot, deletion: KnowledgeDeletion) => {
    const below = withoutItself(item, deletion.counts)
    tell({
      words: countOf(below) === 0 ? t('specs.knowledge.pages.deletedAlone', { name: item.name }) : t('specs.knowledge.pages.deletedWith', { name: item.name, what: countsWords(t, below) }),
      action: { label: t('specs.knowledge.pages.restore'), run: () => void restore(from.of, deletion) },
    })
    if (item.fileId) added.drop([item.fileId])
    if (isOpenIn(item)) {
      if (levelShown !== null) store.forget({ of: from.of, folderId: levelShown })
      leave(from)
    }
    refresh()
  }
  const askDelete = (item: KnowledgeTreeItem, from: Spot) => {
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
  // ── what only the person sees (KNW-3) ───────────────────────────────────────
  const canPublish = canManage && own.mayHave
  const askPublish = (item: Pick<KnowledgeTreeItem, 'fileId' | 'kind' | 'name' | 'below'>) =>
    setOpen({ is: 'publish', file: { id: item.fileId!, name: item.name, kind: item.kind === 'page' ? 'note' : 'file' }, hasBelow: item.below > 0 })
  const onPublished = (answer: PrivatePublished, name: string) => {
    tell({ words: t(answer.file ? 'specs.knowledge.mine.published' : 'specs.knowledge.mine.publishedRequirement', { name }) })
    const { file: now, documentId } = answer
    if (now) {
      putFile(now)
      return goAfterWindow(hrefOf(now.id), { replace: fileId === now.id })
    }
    refresh()
    afterWindow(() => void openRequirement(documentId!))
  }
  /** The page of a requirement has its name in the address, which the server chose. */
  const openRequirement = async (documentId: string) => {
    const made = await client.call('specs.features.tree', { params: { orgId, projectId } }).then(({ items }) => items.find(({ id }) => id === documentId), () => undefined)
    focusNext()
    navigateShell(made ? featurePath(orgSlug, projectKey, made.name) : requirementsPath(orgSlug, projectKey))
  }
  const keepPrivate = ({ id, name }: KnowledgeFile) =>
    work({ words: t('specs.knowledge.mine.keeping', { name }), id, isHeld: true }, async () => {
      const { file: now } = await client.call('specs.knowledge.private.keep', { params: { orgId, fileId: id } })
      own.found(now.projectId!)
      putFile(now)
      tell({ words: t('specs.knowledge.mine.kept', { name: now.name }) })
    }, privateProblem)
  const copyPrivately = ({ id, name }: KnowledgeFile) =>
    work({ words: t('specs.knowledge.pages.copying', { name }), id }, async () => {
      const { file: made } = await client.call('specs.knowledge.private.copy', { params: { orgId, projectId }, body: { fileId: id } })
      own.found(made.projectId!)
      tell({ words: t('specs.knowledge.mine.copied', { name: made.name }) })
      refresh()
      navigateShell(hrefOf(made.id))
    }, privateProblem)
  const newBelow = (item: Pick<KnowledgeTreeItem, 'fileId' | 'folderId' | 'name'>, from: Spot, onMade?: (page: Pick<KnowledgeFile, 'id' | 'name'>) => void) =>
    setOpen({ is: 'newPage', of: from.of, under: refOf(item), path: [...pathOfNames(from), item.name], ...(onMade ? { onMade } : {}) })
  const itemActions = (item: KnowledgeTreeItem, from: Spot): RowAction[] => {
    if (!mayChange(from.of)) return []
    const { fileId: id, folderId: into, name } = item
    const remove: RowAction = { id: 'delete', label: t('specs.knowledge.delete'), icon: Trash2, danger: true, apart: true, run: () => askDelete(item, from) }
    if (item.connected) return id === null ? [] : [remove]
    const toAdd = into === null ? null : addsIn({ of: from.of, folderId: into })
    const rules = rulesOf(data.folders)
    const canHold = (into !== null || item.kind === 'page') && takesPage(data.folders, { own: into, folderId: from.folderId })
    return [
      ...(id !== null && from.of === MINE && canPublish ? [{ id: 'publish', label: t('specs.knowledge.mine.publish.open'), icon: Send, run: () => askPublish(item) }] : []),
      ...(toAdd ? [{ id: 'add-files', label: t('specs.knowledge.tree.add.files'), icon: FileUp, run: toAdd.onAddFiles }] : []),
      ...(canHold ? [{ id: 'add-page', label: t('specs.knowledge.tree.add.page'), icon: FilePlus2, run: () => newBelow(item, from) }] : []),
      ...(toAdd && rules.refusesNewFolder(into) === null ? [{ id: 'add-folder', label: t('specs.knowledge.tree.add.folder'), icon: FolderPlus, run: toAdd.onNewFolder }] : []),
      ...(id !== null && item.needs === 'unread' ? [{ id: 'retry', label: t('specs.knowledge.page.retry'), icon: RotateCw, run: () => withFile(id, (whole) => actions.of(whole).onRetry()) }] : []),
      { id: 'rename', label: t('specs.knowledge.folders.rename'), icon: Pencil, apart: toAdd !== null || canHold, run: () => setOpen(id === null ? { is: 'renameFolder', folder: { id: into!, name } } : { is: 'renameFile', file: { id, name, kind: item.kind === 'page' ? 'note' : 'file' } }) },
      { id: 'move', label: t('specs.knowledge.folders.move'), icon: FolderInput, run: () => setOpen({ is: 'move', item, from }) },
      { id: 'copy', label: t('specs.knowledge.pages.copy'), icon: Copy, run: () => void copy(item, from) },
      remove,
    ]
  }
  const minePlace = (() => {
    const toAdd = addsIn({ of: MINE, folderId: null })
    const menu: RowAction[] = [
      { id: 'add-files', label: t('specs.knowledge.tree.add.files'), icon: FileUp, run: toAdd.onAddFiles },
      { id: 'add-page', label: t('specs.knowledge.tree.add.page'), icon: FilePlus2, run: toAdd.onNewPage },
      { id: 'add-folder', label: t('specs.knowledge.tree.add.folder'), icon: FolderPlus, run: toAdd.onNewFolder },
      ...(own.id === null ? [] : [{ id: 'deleted', label: t('specs.knowledge.pages.deleted.title'), icon: Undo2, apart: true, run: () => navigateShell(knowledgeMineDeletedPath(orgSlug, projectKey)) }]),
    ]
    return { adds: toAdd, menu: own.mayHave ? menu : [] }
  })()
  const rowActions = (row: KnowledgeRow, inFolder: string | null | undefined): RowAction[] => {
    if (row.node.kind === 'notes') return minePlace.menu
    if (row.node.kind !== 'item' && row.node.kind !== 'folder') return []
    const { item, of } = row.node
    if (inFolder !== undefined) return itemActions(item, { of: of === MINE ? MINE : OURS, folderId: inFolder })
    const { found } = of === MINE ? ownList : list
    const listed = found.state === 'ready' ? found.files.find((f) => f.id === item.fileId) : undefined
    return itemActions(item, listed ? spotOf(listed) : { of: OURS, folderId: null })
  }

  // ── files dropped anywhere on the page ──────────────────────────────────────
  const [isDropping, setDropping] = useState(false)
  const takes = (event: DragEvent) => mayChange(here.of) && !event.defaultPrevented && event.dataTransfer.types.includes('Files') && !(event.target instanceof Element && event.target.closest('[contenteditable="true"]'))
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
      take([...event.dataTransfer.files], here)
    },
  }

  // ── the middle ──────────────────────────────────────────────────────────────
  const { set: setAdded } = added
  const isDone = useRef(true)
  isDone.current = !added.files.some((f) => stillWorking([f]) || isWithoutText(f))
  useEffect(() => {
    // another page begins at its top; a passage of a file goes to its place itself
    document.querySelector('[data-frame-scroll]')?.scrollTo({ top: 0 })
    setProblem(null)
    // nobody has to know more of files that were read
    if (isDone.current) setAdded(NO_FILES)
  }, [opened, setAdded])
  const drawingName = isDrawings ? ((drawingId !== null && drawnHere?.items.find((one) => one.id === drawingId)?.title) || t('specs.drawings.title')) : null
  const name = drawingName ?? detail?.file.name ?? itself?.item.name ?? (folderId === null ? null : (data.folders.find((f) => f.id === folderId)?.name ?? null))
  const connections = useConnectionsAction(detail && !isPart ? `knowledge:${detail.file.id}` : null)
  function middle() {
    if (isDrawings) {
      const project = { id: projectId, key: projectKey }
      if (drawingId === null) return <DrawingsList client={client} orgId={orgId} orgSlug={orgSlug} project={project} read={drawn} reload={reloadDrawings} headingRef={where.headingRef} />
      return (
        <DrawingPage
          key={drawingId}
          client={client}
          orgId={orgId}
          orgSlug={orgSlug}
          project={project}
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
      if (file.open.state !== 'ready') return <NoFile open={file.open} name={itself?.item.name ?? null} orgSlug={orgSlug} projectKey={projectKey} headingRef={where.headingRef} onRetry={() => void file.reread()} />
      const { file: shown } = file.open.detail
      const item = itself?.item ?? itemOf(shown)
      const from = spotOf(shown)
      // one of the organisation is changed in its settings
      const canChange = shown.projectId === (from.of === MINE ? own.id : projectId) && mayChange(from.of)
      const canHold = canChange && takesPage(data.folders, { own: ownFolder ?? null, folderId: from.folderId })
      return (
        <KnowledgeFileView
          orgSlug={orgSlug}
          projectId={projectId}
          projectKey={projectKey}
          client={client}
          detail={file.open.detail}
          actions={{ ...actions.of(shown), canManage: canChange }}
          place={place}
          isPart={isPart}
          isMeetingAsked={asksForMeeting(search)}
          isHeld={working?.isHeld === true && working.id === shown.id}
          folders={data.folders}
          connections={connections}
          headingRef={where.headingRef}
          onRename={() => setOpen({ is: 'renameFile', file: shown })}
          onMove={() => setOpen({ is: 'move', item, from })}
          onCopy={() => void copy(item, from)}
          onDelete={() => askDelete(item, from)}
          onNewBelow={canHold ? (onMade) => newBelow(item, from, onMade) : null}
          onPublish={from.of === MINE && canPublish ? () => askPublish(item) : null}
          onKeepPrivate={file.open.detail.mayKeepPrivate && own.mayHave ? () => void keepPrivate(shown) : null}
          onCopyPrivately={own.mayHave && canCopyPrivately(shown) ? () => void copyPrivately(shown) : null}
          below={
            <PagesBelow
              where={where}
              level={ownFolder === undefined ? undefined : level}
              onMore={() => void store.more(shownKey!)}
              onNewPage={canHold ? () => newBelow(item, from) : null}
              actionsOf={(one) => itemActions(one, { of: from.of, folderId: ownFolder ?? null })}
            />
          }
        />
      )
    }
    switch (address.is) {
      case 'folder': {
        const folder = data.folders.find((f) => f.id === address.id)
        const found = placeInTree(data.levels, { folderId: address.id })
        const from: Spot = { of: here.of, folderId: folder?.parentId ?? null }
        const item: KnowledgeTreeItem = found?.item ?? { kind: 'folder', fileId: folder?.pageId ?? null, folderId: address.id, documentId: null, name: folder?.name ?? '', contentType: null, status: null, below: folder ? folder.fileCount + folder.folderCount : 0, needs: null, connected: false }
        return (
          <KnowledgeFolderPage
            key={address.id}
            where={whereOf(from.of)}
            folderId={address.id}
            folders={data.folders}
            isRead={data.state === 'ready'}
            level={level}
            isWriting={working?.id === address.id}
            onMore={() => void store.more(shownKey!)}
            adds={adds}
            onWrite={() => void write(from.of, address.id)}
            onRename={() => setOpen({ is: 'renameFolder', folder: { id: address.id, name: item.name } })}
            onMove={() => setOpen({ is: 'move', item, from })}
            onCopy={() => void copy(item, from)}
            onDelete={() => askDelete(item, from)}
            actionsOf={(one) => itemActions(one, { of: from.of, folderId: address.id })}
          />
        )
      }
      case 'source':
        return <KnowledgeSourcePage key={address.id} where={where} sourceId={address.id} sources={data.sources} onRead={takeSources} onFilesChanged={refresh} />
      case 'connect':
        return <KnowledgeConnectPage where={where} sources={data.sources} onRead={takeSources} onFilesChanged={refresh} />
      case 'search':
        return <KnowledgeSearchPage where={where} text={address.text} search={passages.search} hrefOf={hrefOf} onAgain={passages.again} onClear={() => treeSearch.setOpen(false)} />
      case 'deleted':
        // nothing was deleted where nothing was ever kept
        if (address.isMine && own.id === null) return <MyNotesPage where={where} mayHave={own.mayHave} canPublish={canPublish} level={undefined} isMade={false} onMore={() => undefined} adds={minePlace.adds} actionsOf={() => []} />
        return (
          <DeletedPages
            key={address.isMine ? MINE : OURS}
            where={whereOf(address.isMine ? MINE : OURS)}
            back={address.isMine ? { label: t('specs.knowledge.mine.title'), href: knowledgeMinePath(orgSlug, projectKey) } : undefined}
            round={round}
            restoring={working?.id ?? null}
            onRestore={(deletion) => void restore(address.isMine ? MINE : OURS, deletion)}
            onPurge={(deletion) => setOpen({ is: 'purge', of: address.isMine ? MINE : OURS, deletion })}
          />
        )
      case 'mine':
        return <MyNotesPage where={whereOf(MINE)} mayHave={own.mayHave} canPublish={canPublish} level={level} isMade={own.id !== null} onMore={() => void store.more(shownKey!)} adds={adds} actionsOf={(one) => itemActions(one, here)} />
      default:
        return (
          <KnowledgeHome
            where={where}
            data={data}
            isPart={isPart}
            partFiles={list.found.state === 'ready' && !isFiltering(treeSearch.filter) ? list.found.files.length : null}
            copies={copies.data}
            hasOldSpecs={hasOldSpecs}
            onCopies={actions.openCopies}
            onOnly={(only: KnowledgeFileNeed) => {
              treeSearch.setOpen(true)
              treeSearch.change({ only, text: '' })
            }}
            onAsk={takeSources}
            onAgain={() => void store.refresh()}
            onDownload={download}
            adds={adds}
          />
        )
    }
  }

  const tree = (
    <KnowledgeTree
      place={{ orgSlug, projectKey, projectId }}
      data={data}
      store={store}
      mine={own.mayHave ? { place: mine } : null}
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
      foundMine={isFiltered && own.id !== null ? ownList.found : null}
      onMoreFound={(of) => (of === MINE ? ownList : list).more()}
      onWouldOpen={(name, go) => setOpen({ is: 'openToAll', name, isBack: false, go })}
      onAgain={() => (isPart || isFiltering(treeSearch.filter) ? list.again() : void store.refresh())}
      // while there is none, "+" leads to the first one: no line for nothing
      drawings={drawnHere && (drawnHere.items.length > 0 || isDrawings) ? drawnHere.items : null}
      withOwners={withOwners}
      adds={
        mayChange(here.of)
          ? [
              { id: 'files', icon: FileUp, label: t('specs.knowledge.tree.add.files'), run: adds.onAddFiles },
              { id: 'page', icon: FilePlus2, label: t('specs.knowledge.tree.add.page'), run: adds.onNewPage },
              { id: 'folder', icon: FolderPlus, label: t('specs.knowledge.tree.add.folder'), run: adds.onNewFolder },
              ...(drawnHere?.enabled && drawnHere.mayEdit ? [{ id: 'drawing', icon: MousePointerClick, label: t('specs.drawings.title'), run: () => navigateShell(drawingsPath(orgSlug, projectKey)) }] : []),
              ...(own.mayHave && here.of === OURS ? [{ id: 'mine', icon: Lock, label: t('specs.knowledge.mine.new'), run: minePlace.adds.onNewPage }] : []),
              ...(canConnect ? [{ id: 'connect', icon: Cloud, label: t('specs.knowledge.tree.add.connect'), run: () => navigateShell(knowledgeConnectPath(orgSlug, projectKey)) }] : []),
            ]
          : own.mayHave
            ? [{ id: 'mine', icon: Lock, label: t('specs.knowledge.mine.new'), run: minePlace.adds.onNewPage }]
            : []
      }
      canManage={canManage}
      actionsOf={rowActions}
      onFiles={take}
    />
  )
  return (
    <>
      <ProjectFrame orgSlug={orgSlug} project={project} current="knowledge" whole word={isStart ? 'knowledge' : undefined} {...(name === null ? {} : { title: name })}>
        <div className="contents" data-knowledge-dropping={isDropping ? '' : undefined} {...dropping}>
          <DocumentFrame label={name ?? t('specs.project.tabs.knowledge')} tree={tree} treeOf="files" isTreeFirst={isStart}>
            {isDropping && <p className="knowledge-drop" data-knowledge-drop="">{t(here.folderId === null && here.of === OURS ? 'specs.knowledge.drop.top' : 'specs.knowledge.drop.folder', { folder: pathOfNames(here).at(-1) })}</p>}
            <p role="status" className="sr-only" data-knowledge-said="">{announcement}</p>
            {fileId === null && !drawingId && (
              <>
                <InFrame part="about">
                  <ProjectNotes orgSlug={orgSlug} project={project} />
                  <AboutKnowledge folder={folderId === null ? undefined : data.folders.find((f) => f.id === folderId)} canAdd={mayChange(here.of) ? { recordings: uploads.recordingsOn } : null} />
                </InFrame>
                <InFrame part="comments"><p className="text-label-sm text-muted-foreground">{t('specs.frame.noText')}</p></InFrame>
                <InFrame part="history"><p className="text-label-sm text-muted-foreground">{t('specs.knowledge.page.noHistory')}</p></InFrame>
              </>
            )}
            <KnowledgeStrip
              orgSlug={orgSlug}
              progress={progress}
              problem={problem}
              leftOut={leftOut}
              added={added.files}
              erased={erased}
              hrefOf={({ id }) => knowledgeFilePath(orgSlug, projectKey, id)}
              onShow={({ id }) => navigateShell(knowledgeFilePath(orgSlug, projectKey, id))}
              onSeen={() => {
                added.set(NO_FILES)
                focusHere()
              }}
              working={working?.words ?? null}
              news={news}
              onNewsSeen={() => {
                setNews(null)
                focusHere()
              }}
            />
            {movedTo === null && middle()}
          </DocumentFrame>
          {(canManage || own.mayHave) && uploads.field}
        </div>
      </ProjectFrame>
      {uploads.dialog}
      {actions.dialogs}
      {open && (
        <KnowledgeWindows
          window={open}
          where={where}
          foldersOf={foldersOf}
          placeOf={placeOf}
          store={store}
          canRequire={projectAllows(project, 'spec.create') && !isPart}
          onSay={setAnnouncement}
          onFile={putFile}
          onChanged={() => {
            refresh()
            void file.reread()
          }}
          onMade={(path, take) => (take ? afterWindow(take) : goAfterWindow(path, { replace: false }))}
          onPublished={onPublished}
          onCopyGone={({ id }) => dropFiles([id])}
          onDeleted={onDeleted}
          onNext={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}
