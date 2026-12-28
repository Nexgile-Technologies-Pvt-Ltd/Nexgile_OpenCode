/**
 * KNW-1: **Knowledge** of a project on the new screens, `/o/:orgSlug/specs/:projectKey/knowledge`: its files in a tree at the left, what
 * is open in the middle, the agent and what is known of the file at the side. The page stays from file to file; the address says what is
 * open:
 *
 * - `…/knowledge/<fileId>`: a file or note (`KnowledgeFileView.tsx`), at a passage with `?version=` and `?passage=` (TRC-6);
 * - `…/knowledge/drawings`, `…/knowledge/drawings/<id>`: the clickable designs and slides, and one of them (KNW-5, `../drawings/`);
 * - `?folder=<id>`, `?source=<id>`, `?q=<words>`: a folder, a connected source, what a search found (`KnowledgeMiddle.tsx`);
 * - nothing: what needs somebody, and what is connected. `?source=new` connects a source.
 *
 * Everyone with a role on the project reads and searches the files; its Editors, Admins and Owners add and change them. The page never
 * decides access: the server answers every request, and its error is worded with `knowledgeProblem`.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Cloud, FilePlus2, FileUp, FolderPlus, MousePointerClick, Pencil, RotateCw, Trash2, FolderInput } from 'lucide-react'
import { KNOWLEDGE_FOLDER_MAX_DEPTH, type KnowledgeFile, type KnowledgeFileNeed, type KnowledgeSourceList, type KnowledgeTreeItem, type SpecProjectDetail } from '@nexgile/platform-client'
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
import { asksForMeeting, drawingPath, drawingsPath, knowledgeAddressOf, knowledgeConnectPath, knowledgeFilePath, knowledgeFolderPath, knowledgePath, knowledgePlaceOf, knowledgeSearchPath, type KnowledgeAddress } from '../paths'
import { seesLess } from '../permissions'
import type { SpecsProblem } from '../specs-errors'
import { useAnnouncement } from './announcements'
import { isWithoutText } from './AddedFiles'
import { canConnectPlaces } from './choose-model'
import { folderDepth } from './folders-model'
import { KnowledgeFileView, NoFile } from './KnowledgeFileView'
import { AboutKnowledge, KnowledgeConnectPage, KnowledgeFolderPage, KnowledgeHome, KnowledgeSearchPage, KnowledgeSourcePage, type KnowledgeAdds, type KnowledgeWhere } from './KnowledgeMiddle'
import type { KnowledgePreviewClient } from './KnowledgePreview'
import { KnowledgeStrip } from './KnowledgeStrip'
import { isFiltering, KnowledgeTree } from './KnowledgeTree'
import { KnowledgeWindows, type KnowledgeWindow } from './KnowledgeWindows'
import { canManageKnowledge, knowledgeProblem, stillWorking } from './model'
import { KNOWLEDGE_OWNERS_FLAG } from './owner-model'
import { canEraseKnowledge } from './removal-model'
import type { TextHref } from './SearchHits'
import { useCopies } from './SimilarFiles'
import { canDecideKnowledge } from './sources-model'
import { folderHere, itemOf, levelKey, openAt, placeInTree, type KnowledgeRow } from './tree-model'
import { useAddedFiles, useArrivals } from './use-added-files'
import { useCanAskForSources, useCanConnectPlaces } from './use-can-connect'
import { useFileActions } from './useFileActions'
import { useFoundFiles } from './use-found-files'
import { useKnowledgeSearch } from './use-knowledge-search'
import { useKnowledgeTree } from './use-knowledge-tree'
import { useKnowledgeUpload } from './useKnowledgeUpload'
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
const NO_FILES: readonly KnowledgeFile[] = []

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
  const { headingRef, focusNext } = useMiddleHeading()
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
  const hrefOf = useCallback<TextHref>((id, at) => knowledgeFilePath(orgSlug, projectKey, id, at), [orgSlug, projectKey])
  // DOC-4: an address of a file from before it had a page
  const movedTo = address.is === 'file' ? hrefOf(address.id) : null
  useEffect(() => {
    if (movedTo !== null) navigateShell(movedTo, { replace: true })
  }, [movedTo])
  const opened = isDrawings ? `drawings:${drawingId ?? ''}` : fileId ?? `${address.is}:${'id' in address ? address.id : 'text' in address ? address.text : ''}`

  // ── the files ───────────────────────────────────────────────────────────────
  const scope = useMemo(() => ({ orgId, projectId }), [orgId, projectId])
  const { data, store } = useKnowledgeTree(client, orgId, projectId, !isPart)
  const file = useOpenFile(client, orgId, projectId, fileId)
  const detail = file.open?.state === 'ready' ? file.open.detail : null
  const asked = address.is === 'search' ? address.text : null
  const passages = useKnowledgeSearch(client, orgId, projectId, asked)
  const treeSearch = useTreeSearch(asked, useCallback((text: string) => knowledgeSearchPath(orgSlug, projectKey, text), [orgSlug, projectKey]), passages.again)
  const [round, setRound] = useState(0)
  const list = useFoundFiles(client, orgId, projectId, treeSearch.filter, isPart || isFiltering(treeSearch.filter), round)
  const names = usePeopleNames(client, scope, isGuest)
  const copies = useCopies(client, orgId, projectId, !isPart)
  const added = useAddedFiles(client, orgId)
  const drawings = useDrawings(client, orgId, scope)
  const { state: drawn, reload: reloadDrawings } = drawings
  const drawnHere = drawn.status === 'ready' && (drawn.value.items.length > 0 || (drawn.value.enabled && drawn.value.mayEdit)) ? drawn.value : null

  const folderId = address.is === 'folder' ? address.id : null
  useEffect(() => {
    store.need('page', folderId === null ? [] : [levelKey('', folderId)])
    return () => store.need('page', [])
  }, [store, folderId])
  const openRow = useMemo(
    () => openAt(data, isDrawings ? { is: drawingId === null ? 'drawings' : 'drawing', id: drawingId ?? '' } : fileId === null ? address : { is: 'file', id: fileId }, detail?.file ?? null, projectId),
    [data, address, fileId, isDrawings, drawingId, detail, projectId],
  )
  const itself = useMemo(() => (fileId === null ? null : placeInTree(data.levels, { fileId })), [data.levels, fileId])
  /** Where something new goes: the open folder, or that of the open file. */
  const here = folderHere(data, folderId, detail?.file ?? null, projectId)

  // ── what is said ────────────────────────────────────────────────────────────
  const { announcement, setAnnouncement, announceNews } = useAnnouncement()
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [erased, setErased] = useState<string | null>(null)
  const [open, setOpen] = useState<KnowledgeWindow | null>(null)
  const followed = useMemo(() => (detail && !added.files.some((f) => f.id === detail.file.id) ? [...added.files, detail.file] : added.files), [added.files, detail])
  useArrivals(followed, announceNews)

  const { reload: reloadCopies } = copies
  /** Everything that shows is read again. */
  const refresh = useCallback(() => {
    void store.refresh()
    void reloadCopies()
    setRound((now) => now + 1)
  }, [store, reloadCopies])
  // REG-2: which files say nearly the same is told once they are read
  const followedKey = followed.map((f) => `${f.id}:${f.status}:${f.currentVersion}:${f.replacedBy?.id ?? ''}`).join(' ')
  const seen = useRef(followedKey)
  useEffect(() => {
    if (seen.current === followedKey) return
    seen.current = followedKey
    void reloadCopies()
  }, [followedKey, reloadCopies])
  const takeSources = useCallback((sources: KnowledgeSourceList) => store.takeSources(sources), [store])
  // a window gives the focus back when it closes, so the page that it led to opens after it
  const after = useRef<(() => void) | null>(null)
  const goAfterWindow = (path: string, options: { replace: boolean }) => {
    const go = () => {
      focusNext()
      navigateShell(path, options)
    }
    if (open) after.current = go
    else go()
  }
  useEffect(() => {
    if (open) return
    after.current?.()
    after.current = null
  }, [open])
  const leave = (from: string | null) => goAfterWindow(from === null ? start : knowledgeFolderPath(orgSlug, projectKey, from), { replace: true })
  const dropFiles = (fileIds: readonly string[]) => {
    added.drop(fileIds)
    if (fileId !== null && fileIds.includes(fileId)) leave(here)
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
    scope,
    folderId: here,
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
  const isSaying = progress !== null || problem !== null || leftOut.problems.length > 0
  useEffect(() => {
    // after this drawing: the frame folds the tree in one of its own
    if (isSaying) queueMicrotask(uncoverText)
  }, [isSaying])
  const addsIn = (into: string | null): KnowledgeAdds => ({
    onAddFiles: () => choose(into),
    onNewNote: () => setOpen({ is: 'newNote', folderId: into }),
    onNewFolder: () => setOpen({ is: 'newFolder', parentId: into }),
  })
  const adds = addsIn(here)

  // ── what can be done to a file or folder ────────────────────────────────────
  const actions = useFileActions({
    client,
    scope,
    orgSlug,
    canManage,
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
  const askDelete = (one: { id: string; name: string; documentId: string | null }) => {
    const erase = () => {
      setOpen(null)
      void withFile(one.id, (whole) => actions.of(whole).onEraseAsk?.())
    }
    setOpen({ is: 'deleteFile', file: one, ...(mayErase && one.documentId === null ? { onErase: erase } : {}) })
  }
  const itemActions = (item: KnowledgeTreeItem, from: string | null): RowAction[] => {
    if (!canManage) return []
    const { fileId: id, folderId: into, name } = item
    const remove = (run: () => void): RowAction => ({ id: 'delete', label: t('specs.knowledge.delete'), icon: Trash2, danger: true, apart: true, run })
    // what a source brought is deleted here, and changed there
    if (item.connected) return id === null ? [] : [remove(() => askDelete({ id, name, documentId: item.documentId }))]
    const toAdd = into === null ? null : addsIn(into)
    const isDeep = into !== null && folderDepth(data.folders, into) >= KNOWLEDGE_FOLDER_MAX_DEPTH
    return [
      ...(toAdd
        ? [
            { id: 'add-files', label: t('specs.knowledge.tree.add.files'), icon: FileUp, run: toAdd.onAddFiles },
            { id: 'add-note', label: t('specs.knowledge.tree.add.note'), icon: FilePlus2, run: toAdd.onNewNote },
            ...(isDeep ? [] : [{ id: 'add-folder', label: t('specs.knowledge.tree.add.folder'), icon: FolderPlus, run: toAdd.onNewFolder }]),
          ]
        : []),
      ...(id !== null && item.needs === 'unread' ? [{ id: 'retry', label: t('specs.knowledge.page.retry'), icon: RotateCw, run: () => withFile(id, (whole) => actions.of(whole).onRetry()) }] : []),
      { id: 'rename', label: t('specs.knowledge.folders.rename'), icon: Pencil, apart: toAdd !== null, run: () => setOpen(id === null ? { is: 'renameFolder', folder: { id: into!, name } } : { is: 'renameFile', file: { id, name, kind: item.kind === 'page' ? 'note' : 'file' } }) },
      { id: 'move', label: t('specs.knowledge.folders.move'), icon: FolderInput, run: () => setOpen({ is: 'move', item, from }) },
      remove(() => (id === null ? setOpen({ is: 'deleteFolder', folder: { id: into!, name } }) : askDelete({ id, name, documentId: item.documentId }))),
    ]
  }
  const rowActions = (row: KnowledgeRow, inFolder: string | null | undefined): RowAction[] => {
    if (row.node.kind !== 'item' && row.node.kind !== 'folder') return []
    const { item } = row.node
    const listed = list.found.state === 'ready' ? list.found.files.find((f) => f.id === item.fileId) : undefined
    return itemActions(item, inFolder === undefined ? (listed?.folderId ?? null) : inFolder)
  }

  // ── files dropped anywhere on the page ──────────────────────────────────────
  const [isDropping, setDropping] = useState(false)
  const takes = (event: DragEvent) => canManage && !event.defaultPrevented && event.dataTransfer.types.includes('Files') && !(event.target instanceof Element && event.target.closest('[contenteditable="true"]'))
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
      pick([...event.dataTransfer.files], here)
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
      if (file.open.state !== 'ready') return <NoFile open={file.open} name={itself?.item.name ?? null} orgSlug={orgSlug} projectKey={projectKey} headingRef={where.headingRef} onRetry={() => void file.reread()} />
      const { file: shown } = file.open.detail
      const own = actions.of(shown)
      return (
        <KnowledgeFileView
          orgSlug={orgSlug}
          projectId={projectId}
          projectKey={projectKey}
          client={client}
          detail={file.open.detail}
          // one of the organisation is changed in its settings
          actions={shown.projectId === projectId ? own : { ...own, canManage: false }}
          place={place}
          isMeetingAsked={asksForMeeting(search)}
          folders={data.folders}
          connections={connections}
          headingRef={where.headingRef}
          onRename={() => setOpen({ is: 'renameFile', file: shown })}
          onMove={() => setOpen({ is: 'move', item: itself?.item ?? itemOf(shown), from: itself ? itself.inFolder : shown.folderId })}
          onDelete={() => askDelete(shown)}
        />
      )
    }
    switch (address.is) {
      case 'folder': {
        const folder = data.folders.find((f) => f.id === address.id)
        const found = placeInTree(data.levels, { folderId: address.id })
        const item: KnowledgeTreeItem = found?.item ?? { kind: 'folder', fileId: folder?.pageId ?? null, folderId: address.id, documentId: null, name: folder?.name ?? '', contentType: null, status: null, below: folder ? folder.fileCount + folder.folderCount : 0, needs: null, connected: false }
        return (
          <KnowledgeFolderPage
            key={address.id}
            where={where}
            folderId={address.id}
            folders={data.folders}
            isRead={data.state === 'ready'}
            level={data.levels.get(levelKey('', address.id))}
            onMore={() => void store.more(levelKey('', address.id))}
            adds={adds}
            onRename={() => setOpen({ is: 'renameFolder', folder: { id: address.id, name: item.name } })}
            onMove={() => setOpen({ is: 'move', item, from: folder?.parentId ?? null })}
            onDelete={() => setOpen({ is: 'deleteFolder', folder: { id: address.id, name: item.name } })}
            actionsOf={(one) => itemActions(one, address.id)}
          />
        )
      }
      case 'source':
        return <KnowledgeSourcePage key={address.id} where={where} sourceId={address.id} sources={data.sources} onRead={takeSources} onFilesChanged={refresh} />
      case 'connect':
        return <KnowledgeConnectPage where={where} sources={data.sources} onRead={takeSources} onFilesChanged={refresh} />
      case 'search':
        return <KnowledgeSearchPage where={where} text={address.text} search={passages.search} hrefOf={hrefOf} onAgain={passages.again} onClear={() => treeSearch.setOpen(false)} />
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
      onAgain={() => (isPart || isFiltering(treeSearch.filter) ? list.again() : void store.refresh())}
      // while there is none, "+" leads to the first one: no line for nothing
      drawings={drawnHere && (drawnHere.items.length > 0 || isDrawings) ? drawnHere.items : null}
      withOwners={withOwners}
      adds={
        canManage
          ? [
              { id: 'files', icon: FileUp, label: t('specs.knowledge.tree.add.files'), run: adds.onAddFiles },
              { id: 'note', icon: FilePlus2, label: t('specs.knowledge.tree.add.note'), run: adds.onNewNote },
              { id: 'folder', icon: FolderPlus, label: t('specs.knowledge.tree.add.folder'), run: adds.onNewFolder },
              ...(drawnHere?.enabled && drawnHere.mayEdit ? [{ id: 'drawing', icon: MousePointerClick, label: t('specs.drawings.title'), run: () => navigateShell(drawingsPath(orgSlug, projectKey)) }] : []),
              ...(canConnect ? [{ id: 'connect', icon: Cloud, label: t('specs.knowledge.tree.add.connect'), run: () => navigateShell(knowledgeConnectPath(orgSlug, projectKey)) }] : []),
            ]
          : []
      }
      canManage={canManage}
      actionsOf={rowActions}
      onFiles={pick}
    />
  )
  return (
    <>
      <ProjectFrame orgSlug={orgSlug} project={project} current="knowledge" whole word={isStart ? 'knowledge' : undefined} {...(name === null ? {} : { title: name })}>
        <div className="contents" data-knowledge-dropping={isDropping ? '' : undefined} {...dropping}>
          <DocumentFrame label={name ?? t('specs.project.tabs.knowledge')} tree={tree} treeOf="files" isTreeFirst={isStart}>
            {isDropping && <p className="knowledge-drop" data-knowledge-drop="">{t(here === null ? 'specs.knowledge.drop.top' : 'specs.knowledge.drop.folder', { folder: data.folders.find((f) => f.id === here)?.name })}</p>}
            <p role="status" className="sr-only" data-knowledge-said="">{announcement}</p>
            {fileId === null && drawingId === null && (
              <>
                <InFrame part="about">
                  <ProjectNotes orgSlug={orgSlug} project={project} />
                  <AboutKnowledge folder={folderId === null ? undefined : data.folders.find((f) => f.id === folderId)} canAdd={canManage ? { recordings: uploads.recordingsOn } : null} />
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
              onSeen={() => added.set(NO_FILES)}
            />
            {movedTo === null && middle()}
          </DocumentFrame>
          {canManage && uploads.field}
        </div>
      </ProjectFrame>
      {uploads.dialog}
      {actions.dialogs}
      {open && (
        <KnowledgeWindows
          window={open}
          where={where}
          folders={data.folders}
          store={store}
          onSay={setAnnouncement}
          onFile={putFile}
          onChanged={() => {
            refresh()
            void file.reread()
          }}
          onMade={(path) => goAfterWindow(path, { replace: false })}
          onFileGone={({ id }) => dropFiles([id])}
          onFolderGone={(id) => {
            store.forget(id)
            if (folderId === id) leave(data.folders.find((f) => f.id === id)?.parentId ?? null)
            refresh()
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}
