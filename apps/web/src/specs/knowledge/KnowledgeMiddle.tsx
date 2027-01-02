/**
 * KNW-1: what the middle of the Knowledge page shows while no file is open: what needs somebody and what is connected, a folder with
 * what is in it, a connected source, or what a search found. The files themselves stand in the tree beside it.
 */
import { useCallback, useEffect, useMemo, useRef, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpen, Cloud, CloudAlert, Copy, FileArchive, FilePlus2, FileUp, FolderInput, FolderPlus, FolderUp, History, Lock, Pencil, TextCursorInput, Trash2, Undo2 } from 'lucide-react'
import type { KnowledgeCopies, KnowledgeFileNeed, KnowledgeFolder, KnowledgeSource, KnowledgeSourceList } from '@nexgile/platform-client'
import { KNOWLEDGE_TREE_LEVELS } from '@nexgile/spec-model/knowledge-tree'
import { SecondaryButton } from '../../pages/page-parts'
import { NotRead } from '../components/choices'
import { EmptyWays } from '../components/EmptyWays'
import type { RowWords } from '../components/ListRow'
import { PageBar, type PageBarGroup } from '../components/PageBar'
import { useKeptRoom, useSettled } from '../components/kept-room'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { RowList } from '../components/RowList'
import { SPECS_LIST } from '../components/specs-styles'
import { InFrame, useDocumentFrame } from '../editor/DocumentFrame'
import { NothingFound } from '../help/NothingFound'
import { PlaceEmpty } from '../help/PlaceEmpty'
import { PlaceTip } from '../help/PlaceTip'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { knowledgeConnectPath, knowledgeDeletedPath, knowledgePath, knowledgeSourcePath, oldSpecsPath } from '../paths'
import { ArrivingMeetings, ArrivingMeetingsEntry } from './arrivals/ArrivingMeetings'
import { ConnectedSystems } from './ConnectedSystems'
import { folderDepth, folderPath } from './folders-model'
import { HiddenPages, useItemRow, type ActionsOf } from './item-rows'
import { KnowledgeSources } from './KnowledgeSources'
import { MailAddress } from './MailAddress'
import { onlyYou } from './private/model'
import { NamedFiles, NotChecked, SearchHits, type TextHref } from './SearchHits'
import { SharedSourceRow, SharedSources } from './SharedSources'
import { SimilarFilesLine } from './SimilarFiles'
import { SOURCES_ANCHOR } from './sources-model'
import { NEEDS, sourceSaid } from './tree-look'
import type { TreeLevel, TreeSource } from './tree-model'
import type { KnowledgeTreeData } from './tree-store'
import type { KnowledgeSearch } from './use-knowledge-search'

/** Who looks, and where. */
export interface KnowledgeWhere {
  client: SpecsClient
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  canManage: boolean
  /** May say that many files are gone at their source, connect a place, and say how much a source counts. */
  canDecide: boolean
  canConnect: boolean
  /** Its system was switched off (RPL-9): no place is connected there any more. */
  isOnlyRead: boolean
  /** `rightsIn` the project: what has its own answer about them asks again when they change. */
  rights: string
  canApprove: boolean
  canAsk: boolean
  isGuest: boolean
  /** The heading of what is open gets the focus (`use-middle-heading.ts`). */
  headingRef: Ref<HTMLHeadingElement>
}

/** What a page can begin: the same things as the menu on top of the tree. */
export interface KnowledgeAdds {
  onAddFiles(): void
  /** EAS-4: a folder of the computer with everything in it; null: this browser has no window for that. */
  onAddFolder: (() => void) | null
  onNewPage(): void
  onNewFolder(): void
}

/** Whether the project's Knowledge is read and has nothing; `partFiles` is the number of files of a guest who sees a part of it. */
export function isKnowledgeEmpty({ state, levels, sources }: Pick<KnowledgeTreeData, 'state' | 'levels' | 'sources'>, isPart: boolean, partFiles: number | null): boolean {
  if (isPart) return partFiles === 0
  return state === 'ready' && levels.get('ours/')?.items.length === 0 && (sources?.sources.length ?? 0) === 0 && (sources?.shared.length ?? 0) === 0
}

function Part({ id, title, children, action }: { id: string; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id={id} tabIndex={-1} className="scroll-mt-4 rounded text-label font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

const NEEDS_ORDER: readonly KnowledgeFileNeed[] = ['secret', 'unread', 'personal_data', 'old']

export function KnowledgeHome({ where, data, isPart, partFiles, copies, hasOldSpecs, takesRecordings, onCopies, onOnly, onAsk, onAgain, onDownload, adds }: {
  where: KnowledgeWhere
  data: KnowledgeTreeData
  /** The person sees a part of the project only: the files of that part, and nothing about the rest. */
  isPart: boolean
  /** How many files such a person has: null while it is not known. */
  partFiles: number | null
  copies: KnowledgeCopies | null
  hasOldSpecs: boolean
  /** The organisation takes recordings of meetings. */
  takesRecordings: boolean
  onCopies(): void
  /** Shows the files that need somebody for this reason. */
  onOnly(need: KnowledgeFileNeed): void
  onAsk(sources: KnowledgeSourceList): void
  onAgain(): void
  /** Gets a zip of the specs with the pages that everybody here may open. */
  onDownload(): void
  adds: KnowledgeAdds
}) {
  const { t } = useTranslation()
  const { orgSlug, projectKey, canManage, canConnect } = where
  const frame = useDocumentFrame()
  const { place, sources } = data
  const needs = NEEDS_ORDER.flatMap((need) => (place && place.needs[need] > 0 ? [{ need, count: place.needs[need] }] : []))
  const needRow = useCallback(
    ({ need, count }: { need: KnowledgeFileNeed; count: number }): RowWords => {
      const { icon: Icon, counted } = NEEDS[need]
      return { id: need, name: t(counted, { count }), symbol: <Icon aria-hidden="true" className="size-4" />, onOpen: () => {
        onOnly(need)
        frame?.showTree()
      } }
    },
    [t, onOnly, frame],
  )
  const connected = useMemo((): TreeSource[] => (sources ? [...sources.sources.map((source) => ({ source, isShared: false, rests: where.isOnlyRead }) as const), ...sources.shared.map((source) => ({ source, isShared: true }) as const)] : []), [sources, where.isOnlyRead])
  const sourceRow = useCallback(
    (from: TreeSource): RowWords => {
      const { words, waits } = sourceSaid(t, from)
      const Icon = waits ? CloudAlert : Cloud
      return { id: from.source.id, name: from.source.name, second: words || t('specs.knowledge.home.sentByScript'), symbol: <Icon aria-hidden="true" className="size-4" />, href: knowledgeSourcePath(orgSlug, projectKey, from.source.id) }
    },
    [t, orgSlug, projectKey],
  )
  // the notifications and emails about a source lead to `#sources`
  const hasConnected = connected.length > 0
  const isReading = data.state === 'loading' && !isPart
  // What the agent and the mail bring stands under it, each read by itself: how many files are alike may come long after the rest, or not at all
  const parts = useRef<HTMLDivElement>(null)
  const isRead = useSettled(copies !== null, data.state !== 'loading', 5000)
  useKeptRoom(parts, isPart ? null : `knowledge:${where.projectId}`, !isRead, !isReading)
  useEffect(() => {
    if (!hasConnected || window.location.hash !== `#${SOURCES_ANCHOR}`) return
    const heading = document.getElementById(SOURCES_ANCHOR)
    heading?.scrollIntoView({ block: 'start' })
    heading?.focus({ preventScroll: true })
  }, [hasConnected])
  const isEmpty = isKnowledgeEmpty(data, isPart, partFiles)
  const menu: PageBarGroup[] = [
    { id: 'add', entries: [canManage && adds.onAddFolder !== null && { id: 'add-folder', label: t('specs.knowledge.adding.addFolder'), icon: FolderUp, onSelect: () => adds.onAddFolder?.() }] },
    {
      id: 'more',
      entries: [
        hasOldSpecs && { id: 'old-specs', label: t('specs.oldSpecs.title'), icon: History, href: oldSpecsPath(orgSlug, projectKey) },
        !isPart && data.state === 'ready' && !isEmpty && { id: 'download', label: t('specs.knowledge.pages.download'), icon: FileArchive, onSelect: onDownload },
        (canManage || (!where.isOnlyRead && !!data.area?.id)) && { id: 'deleted', label: t('specs.knowledge.pages.deleted.title'), icon: Undo2, href: knowledgeDeletedPath(orgSlug, projectKey) },
      ],
    },
  ]
  return (
    <>
      <InFrame part="bar">
        <PageBar headingRef={where.headingRef} title={t('specs.project.tabs.knowledge')} actions={[canManage && !isEmpty && { id: 'add-files', label: t('specs.knowledge.tree.add.files'), icon: FileUp, onSelect: adds.onAddFiles }]} menu={menu} />
      </InFrame>
      <div className="flex min-w-0 flex-col gap-6 font-sans text-foreground" data-knowledge-home="">
        {data.state === 'failed' && <SpecsProblemNotice problem={{ key: 'specs.knowledge.home.failed' }} onRetry={onAgain} />}
        <PlaceTip />
        {isEmpty ? (
          <PlaceEmpty
            place="knowledge"
            sentence={takesRecordings ? t('specs.help.empty.knowledge.sentenceRecordings') : undefined}
            ways={canManage ? [
              { label: t('specs.help.empty.knowledge.addFiles'), onPress: adds.onAddFiles },
              adds.onAddFolder !== null && { label: t('specs.knowledge.adding.addFolder'), onPress: adds.onAddFolder },
              canConnect && { label: t('specs.help.empty.knowledge.connect'), href: knowledgeConnectPath(orgSlug, projectKey) },
              { label: t('specs.help.empty.knowledge.note'), onPress: adds.onNewPage },
            ] : []}
          />
        ) : (
          (isPart ? partFiles !== null : data.state === 'ready') && needs.length === 0 && !hasConnected && <p className="text-label text-foreground/70">{t('specs.knowledge.home.intro')}</p>
        )}
        <div ref={parts} className="flex min-w-0 flex-col gap-6 empty:not-data-kept-room:not-data-answer-waits:hidden" data-answer-waits={!isRead ? '' : undefined}>
          {isReading && <SkeletonRows rows={4} label={t('specs.knowledge.loading')} />}
          {!isReading && (needs.length > 0 || (copies !== null && copies.total > 0)) && (
            <Part id="knowledge-needs" title={t('specs.knowledge.home.needs.title')}>
              {needs.length > 0 && <RowList items={needs} rowOf={needRow} labelledBy="knowledge-needs" />}
              <SimilarFilesLine copies={copies} onOpen={onCopies} />
            </Part>
          )}
          {hasConnected && (
            <Part id={SOURCES_ANCHOR} title={t('specs.knowledge.sources.title')}>
              <RowList items={connected} rowOf={sourceRow} labelledBy={SOURCES_ANCHOR} />
            </Part>
          )}
        </div>
        {!isPart && sources && <SharedSources orgId={where.orgId} projectId={where.projectId} shared={[]} ask={sources.ask} canAsk={where.canAsk} client={where.client} onAsk={(ask) => onAsk({ ...sources, ask })} />}
        {!isPart && !where.isGuest && <ConnectedSystems orgId={where.orgId} orgSlug={orgSlug} projectId={where.projectId} client={where.client} rights={where.rights} hideNone={canConnect} />}
        {!isPart && !where.isGuest && <ArrivingMeetingsEntry {...where} />}
        {canManage && !where.isGuest && <MailAddress orgId={where.orgId} projectId={where.projectId} client={where.client} />}
      </div>
    </>
  )
}

export function KnowledgeFolderPage({ where, folderId, isPrivate, folders, isRead, level, isWriting, onMore, adds, onWrite, onRename, onMove, onCopy, onDelete, actionsOf }: {
  where: KnowledgeWhere
  folderId: string
  /** KNW-3: only the person sees it, and may change it whatever their role. */
  isPrivate: boolean
  folders: readonly KnowledgeFolder[]
  /** The folders are read, so one that is not among them is gone. */
  isRead: boolean
  level: TreeLevel | undefined
  /** The folder is getting its page. */
  isWriting: boolean
  onMore(): void
  adds: KnowledgeAdds
  /** Makes a page of it (KNW-2). */
  onWrite(): void
  onRename(): void
  onMove(): void
  onCopy(): void
  onDelete(): void
  actionsOf: ActionsOf
}) {
  const { t } = useTranslation()
  const { orgSlug, projectKey } = where
  const folder = folders.find((f) => f.id === folderId)
  const rowOf = useItemRow(where, actionsOf, isPrivate)
  const isGone = level?.state === 'gone' || (isRead && !folder)
  if (isGone) return <GonePage title={t('specs.knowledge.folder.title')} text={t('specs.knowledge.folder.gone')} href={knowledgePath(orgSlug, projectKey)} headingRef={where.headingRef} />
  const isOurs = (where.canManage || (isPrivate && !where.isOnlyRead)) && level !== undefined && level.noPages !== 'connected'
  const above = folderPath(folders, folder?.parentId ?? null)
  // the fifth level takes pages and files, and nothing below them
  const isDeepest = folderDepth(folders, folderId) >= KNOWLEDGE_TREE_LEVELS
  const canWrite = isOurs && !(isDeepest && level.items.length > 0)
  const menu: PageBarGroup[] = [
    { id: 'add', entries: isOurs ? [adds.onAddFolder !== null && { id: 'add-folder', label: t('specs.knowledge.adding.addFolder'), icon: FolderUp, onSelect: () => adds.onAddFolder?.() }, level.noPages !== 'too_deep' && { id: 'page', label: t('specs.knowledge.tree.add.page'), icon: FilePlus2, onSelect: adds.onNewPage }, !isDeepest && { id: 'folder', label: t('specs.knowledge.tree.add.folder'), icon: FolderPlus, onSelect: adds.onNewFolder }] : [] },
    { id: 'change', entries: isOurs ? [{ id: 'rename', label: t('specs.knowledge.folders.rename'), icon: Pencil, onSelect: onRename }, { id: 'move', label: t('specs.knowledge.folders.move'), icon: FolderInput, onSelect: onMove }, { id: 'copy', label: t('specs.knowledge.pages.copy'), icon: Copy, onSelect: onCopy }] : [] },
    { id: 'remove', entries: isOurs ? [{ id: 'delete', label: t('specs.knowledge.folders.delete'), icon: Trash2, danger: true, onSelect: onDelete }] : [] },
  ]
  return (
    <>
      <InFrame part="bar">
        <PageBar headingRef={where.headingRef} title={folder?.name ?? t('specs.knowledge.folder.title')} state={isPrivate ? onlyYou(t) : null} fact={above.length > 0 ? t('specs.knowledge.folders.in', { path: above.join(' / ') }) : null} actions={[isOurs && { id: 'add-files', label: t('specs.knowledge.tree.add.files'), icon: FileUp, onSelect: adds.onAddFiles }]} menu={menu} />
      </InFrame>
      <div className="flex min-w-0 flex-col gap-3 font-sans text-foreground" data-knowledge-folder-page={folderId}>
        {!level && <SkeletonRows rows={4} label={t('specs.knowledge.loading')} />}
        {where.canManage && level?.noPages === 'connected' && <p className="text-label-sm text-muted-foreground" data-knowledge-folder-connected="">{t('specs.knowledge.pages.refused.connected')}</p>}
        {canWrite && (
          <button type="button" onClick={onWrite} disabled={isWriting} className="flex min-h-8 min-w-0 items-center gap-2 self-start rounded-md px-2 text-label text-foreground/70 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent" data-knowledge-write="">
            <TextCursorInput aria-hidden="true" className="size-4 shrink-0" />
            {t(isWriting ? 'specs.knowledge.folders.saving' : 'specs.knowledge.pages.write')}
          </button>
        )}
        {level && level.items.length === 0 && level.hidden === 0 && level.state === 'ready' && (
          <div data-knowledge-folder-empty="">
            <PlaceEmpty
              place="knowledgeFolder"
              mayMake={isOurs}
              ways={[isOurs && { label: t('specs.help.empty.knowledge.addFiles'), onPress: adds.onAddFiles }, { label: t('specs.help.empty.knowledgeFolder.all'), href: knowledgePath(orgSlug, projectKey) }]}
            />
          </div>
        )}
        {level && level.items.length > 0 && <RowList items={level.items} rowOf={rowOf} label={t('specs.knowledge.folder.list', { name: folder?.name ?? '' })} />}
        {level && <HiddenPages count={level.hidden} />}
        {level?.state === 'failed' && <SpecsProblemNotice problem={{ key: 'specs.knowledge.tree.failed' }} onRetry={onMore} />}
        {level && level.state !== 'failed' && level.nextCursor !== null && (
          <SecondaryButton className="self-start" onClick={onMore} disabled={level.state === 'more'} data-knowledge-folder-more="">{t(level.state === 'more' ? 'specs.knowledge.loading' : 'specs.knowledge.tree.more')}</SecondaryButton>
        )}
      </div>
    </>
  )
}

/**
 * Beside a page that shows no file: what the files are for, or what is known of the open folder. `canAdd`: the person adds files here,
 * and learns which; null for who only reads. `mayKeep`: they can keep something for themselves (KNW-3).
 */
export function AboutKnowledge({ folder, canAdd, mayKeep = false }: { folder: KnowledgeFolder | undefined; canAdd: { recordings: boolean } | null; mayKeep?: boolean }) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="about-knowledge" className="flex min-w-0 flex-col gap-2 text-label-sm" data-knowledge-about="">
      <h2 id="about-knowledge" className="text-label font-semibold">{t(folder ? 'specs.knowledge.folder.about' : 'specs.knowledge.home.about')}</h2>
      {folder && <p>{t('specs.knowledge.folder.counted', { files: t('specs.knowledge.folder.files', { count: folder.fileCount }), folders: t('specs.knowledge.folder.folders', { count: folder.folderCount }) })}</p>}
      <p className="text-foreground/70">{t('specs.knowledge.intro')}</p>
      {mayKeep && (
        <div className="flex min-w-0 flex-col gap-1" data-knowledge-about-private="">
          <h3 className="flex items-center gap-1.5 font-semibold"><Lock aria-hidden="true" className="size-3.5" />{t('specs.knowledge.private.name')}</h3>
          <p className="text-foreground/70">{t('specs.knowledge.private.about')}</p>
        </div>
      )}
      {canAdd && (
        <div className="flex min-w-0 flex-col gap-1" data-knowledge-types="">
          <h3 className="font-semibold">{t('specs.knowledge.add.title')}</h3>
          <p className="text-foreground/70">{t('specs.knowledge.add.types')}{canAdd.recordings && ` ${t('specs.knowledge.recordings.add')}`}</p>
        </div>
      )}
    </section>
  )
}

const sourceProps = (where: KnowledgeWhere) => ({
  scope: { orgId: where.orgId, projectId: where.projectId },
  canManage: where.canManage,
  canDecide: where.canDecide,
  canConnect: where.canConnect,
  isOnlyRead: where.isOnlyRead,
  canApprove: where.canApprove,
  orgSlug: where.orgSlug,
  client: where.client,
})

/** One connected source, with everything that can be done with it. */
export function KnowledgeSourcePage({ where, sourceId, sources, onRead, onFilesChanged }: { where: KnowledgeWhere; sourceId: string; sources: KnowledgeSourceList | null; onRead(sources: KnowledgeSourceList): void; onFilesChanged(): void }) {
  const { t, i18n } = useTranslation()
  const own = sources?.sources.find((source) => source.id === sourceId)
  const shared = sources?.shared.find((source) => source.id === sourceId)
  const only = useCallback((source: KnowledgeSource) => source.id === sourceId, [sourceId])
  if (sources && !own && !shared) return <GonePage title={t('specs.knowledge.source.title')} text={t('specs.knowledge.source.gone')} href={knowledgePath(where.orgSlug, where.projectKey)} headingRef={where.headingRef} />
  const name = own?.name ?? shared?.name ?? t('specs.knowledge.source.title')
  return (
    <>
      <InFrame part="bar"><PageBar headingRef={where.headingRef} title={name} fact={shared ? t('specs.knowledge.tree.shared') : null} /></InFrame>
      <div className="flex min-w-0 flex-col gap-4 font-sans text-foreground" data-knowledge-source-page={sourceId}>
        {!sources && <SkeletonRows rows={4} label={t('specs.knowledge.loading')} />}
        {own && <KnowledgeSources {...sourceProps(where)} only={only} onRead={onRead} onFilesChanged={onFilesChanged} />}
        {shared && <ul className={SPECS_LIST}><SharedSourceRow source={shared} orgId={where.orgId} projectId={where.projectId} client={where.client} locale={i18n.language || 'en'} /></ul>}
      </div>
    </>
  )
}

/** Where the documents are that somebody wants here, and the systems that the agent can ask. What is connected on this page stays on it until the person leaves. */
export function KnowledgeConnectPage({ where, sources, onRead, onFilesChanged }: { where: KnowledgeWhere; sources: KnowledgeSourceList | null; onRead(sources: KnowledgeSourceList): void; onFilesChanged(): void }) {
  const { t } = useTranslation()
  const before = useRef<ReadonlySet<string> | null>(null)
  if (before.current === null && sources) before.current = new Set(sources.sources.map((source) => source.id))
  const only = useCallback((source: KnowledgeSource) => before.current !== null && !before.current.has(source.id), [])
  return (
    <>
      <InFrame part="bar"><PageBar headingRef={where.headingRef} title={t('specs.knowledge.tree.add.connect')} /></InFrame>
      <div className="flex min-w-0 flex-col gap-4 font-sans text-foreground" data-knowledge-connect-page="">
        {!where.canConnect || where.isOnlyRead ? <p className="text-label">{t(where.isOnlyRead ? 'specs.closing.note.onlyRead' : 'specs.knowledge.source.cannotConnect')}</p>
          : sources ? <KnowledgeSources {...sourceProps(where)} only={only} onRead={onRead} onFilesChanged={onFilesChanged} />
          : <SkeletonRows rows={4} label={t('specs.knowledge.loading')} />}
        {where.canConnect && !where.isOnlyRead && <ConnectedSystems orgId={where.orgId} orgSlug={where.orgSlug} projectId={where.projectId} client={where.client} rights={where.rights} />}
      </div>
    </>
  )
}

/** KNW-6: the reader's own meetings. Nobody has any where they see a part of the project or are a guest. */
export function KnowledgeArrivalsPage({ where, isPart, onFilesChanged }: { where: KnowledgeWhere; isPart: boolean; onFilesChanged(): void }) {
  const { t } = useTranslation()
  return (
    <>
      <InFrame part="bar"><PageBar headingRef={where.headingRef} title={t('specs.knowledge.arrivals.title')} /></InFrame>
      {isPart || where.isGuest ? <p className="text-label" data-arrivals="none">{t('specs.knowledge.arrivals.notHere')}</p> : <ArrivingMeetings {...where} onFilesChanged={onFilesChanged} />}
    </>
  )
}

/** What the files say to the words of the search, and the files that are called so. */
export function KnowledgeSearchPage({ where, text, search, hrefOf, onAgain, onClear }: { where: KnowledgeWhere; text: string; search: KnowledgeSearch; hrefOf: TextHref; onAgain(): void; onClear(): void }) {
  const { t } = useTranslation()
  const noNames = search.state === 'done' ? search.named.problem : null
  return (
    <>
      <InFrame part="bar"><PageBar headingRef={where.headingRef} title={t('specs.knowledge.search.title')} fact={text} /></InFrame>
      <div className="flex min-w-0 flex-col gap-3 font-sans text-foreground" data-knowledge-search-page={search.state} aria-busy={search.state === 'searching'}>
        {search.state === 'searching' && <SkeletonRows rows={4} label={t('specs.knowledge.search.searching')} />}
        {search.state === 'failed' && <SpecsProblemNotice problem={search.problem} onRetry={onAgain} />}
        {search.state === 'done' && (
          <>
            {/* seen only while the names are not known: "nothing matches" would say more than the passages do */}
            <p role="status" className={noNames && search.hits.length === 0 ? 'text-label text-foreground/70' : 'sr-only'}>{t('specs.knowledge.search.results', { count: search.hits.length })}</p>
            <NamedFiles files={search.named.files} isMore={search.named.isMore} hrefOf={hrefOf} />
            <NotRead choices={{ problem: noNames, again: onAgain }} />
            {search.hits.length === 0 && search.named.files.length === 0 ? noNames === null && <NothingFound words={search.query} onClear={onClear} /> : <SearchHits hits={search.hits} query={search.query} hrefOf={hrefOf} />}
            <NotChecked sources={search.notChecked} />
          </>
        )}
      </div>
    </>
  )
}

function GonePage({ title, text, href, headingRef }: { title: string; text: string; href: string; headingRef: Ref<HTMLHeadingElement> }) {
  const { t } = useTranslation()
  return (
    <>
      <InFrame part="bar"><PageBar headingRef={headingRef} title={title} /></InFrame>
      <div data-knowledge-gone=""><EmptyWays icon={BookOpen} heading={t('specs.knowledge.page.gone.title')} sentence={text} main={{ label: t('specs.knowledge.page.gone.back'), href }} /></div>
    </>
  )
}
