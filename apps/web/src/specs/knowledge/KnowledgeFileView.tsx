/**
 * KNW-1: a knowledge file in the middle of its project's page: its name with one line of facts, what stands in its way and what to do
 * about it, and then what it says: its text, its pages, or the recording with what was said. A note is written here. What else is known
 * of the file stands under **About this file** in the tab Connections, with everything that people say of it, and its versions in History.
 *
 * KNW-3: what only the person sees has a lock beside its name, and **Publish**; what they just added has **Keep private** until somebody opens it.
 * KNW-4: what a meeting decided stands in the tab Agent, beside the recording and the lines of what was said.
 */
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleHelp, Copy, Download, ExternalLink, FilePlus2, FolderInput, ImageIcon, ListChecks, Lock, Pencil, RotateCw, Scale, TextCursorInput, Trash2 } from 'lucide-react'
import type { KnowledgeFile, KnowledgeFileDetail, KnowledgeFolder } from '@nexgile/platform-client'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { formatNumber } from '../../format'
import { LoadingStatus } from '../../shell/LoadingState'
import { apart } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { useSession } from '../../shell/session'
import { SecondaryButton } from '../../pages/page-parts'
import { EmptyWays } from '../components/EmptyWays'
import { useCopyLinkEntry } from '../components/copy-link'
import { PageBar, type PageBarAction, type PageBarEntry, type PageBarGroup, type PageBarProps } from '../components/PageBar'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { InDocumentMenu, type DocumentMenuEntry } from '../editor/document-menu'
import { InFrame, useDocumentFrame, useFrameTabs } from '../editor/DocumentFrame'
import { useOpenAtText } from '../editor/open-at-text'
import type { UnsentHold } from '../editor/unsent-hold'
import { useRecordOpened } from '../home/recent'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useAgentContext } from '../agent/chat/drawer-state'
import { FileDecisions } from '../old-specs/FileDecisions'
import { knowledgeFilePath, knowledgePath, type KnowledgePlace } from '../paths'
import { specsProblem } from '../specs-errors'
import { AttachedFiles } from './AttachedFiles'
import { changedAt, fileFact, fileState, kindWords, readingLine } from './file-facts'
import { FileLanguage } from './FileLanguage'
import { recordingPath } from './FileRecording'
import { FileReadersLine } from './FileReaders'
import { DescriptionForm, FileSaid, FileTrouble, FileVersions, RecordingOf, type FileRowProps } from './FileRow'
import { FileSource } from './FileSource'
import { folderPath } from './folders-model'
import { FileContent, type FileTextProps } from './KnowledgeFilePage'
import { KnowledgePreview, previewOffered, type KnowledgePreviewClient } from './KnowledgePreview'
import { MeetingHint, MeetingPanel } from './meeting/MeetingPanel'
import { MeetingPlayer } from './meeting/MeetingPlayer'
import { decisionsIn, isMeeting, mayBeMeeting, todosIn } from './meeting/model'
import type { TextOfMeeting } from './meeting/SpokenLines'
import { useMeeting, type OpenMeeting } from './meeting/useMeeting'
import { canRetry, isImageFile, knowledgeDownloadPath, knowledgeProblem, originalHref, stillWorking } from './model'
import { canRename } from './name-model'
import { OpenAtSource } from './OpenAtSource'
import { standsIn } from './pages-model'
import { notPublishable, onlyYou, privateFact } from './private/model'
import { hasSpeakers } from './recordings-model'
import { KNOWLEDGE_PASSAGES_FLAG } from './text-blocks'
import type { FileActionProps } from './useFileActions'
import { useKnowledgeNote } from './use-knowledge-note'
import { usePageInText } from './use-page-in-text'
import type { OpenFile } from './use-open-file'
import { useKnowledgeText } from './use-knowledge-text'

// the editor and everything around it: most of what is here is read and not written
const NoteEditor = lazyPart(() => import('./NoteEditor'))

/** What the page asks for in a window of its own. */
export interface FileAsks {
  onRename(): void
  onMove(): void
  onCopy(): void
  onDelete(): void
  /** A new page below this one. `onMade` takes it in the place of opening it. Null where none can be. */
  onNewBelow: ((onMade?: (page: Pick<KnowledgeFile, 'id' | 'name'>) => void) => void) | null
  /** KNW-3: makes what only the person sees one of the project; null: they may not, or everybody sees it. */
  onPublish: (() => void) | null
  /** KNW-3: takes a new file back before anybody else opened it; null: too late, or never theirs. */
  onKeep: (() => void) | null
  /** KNW-3: a copy that only the person sees. */
  onPrivateCopy: (() => void) | null
}

export interface KnowledgeFileViewProps extends FileAsks {
  orgSlug: string
  projectId: string
  projectKey: string
  client: SpecsClient & KnowledgePreviewClient
  detail: KnowledgeFileDetail
  /** What can be done to it. */
  actions: FileActionProps
  /** The version and the passage that the address names. */
  place: KnowledgePlace
  /** The person sees a part of the project only. */
  isPart: boolean
  /** A link asked for what the meeting decided (KNW-4). */
  isMeetingAsked: boolean
  /** The question beside it that the link leads to (SOU-4). */
  questionAsked: string | null
  /** The person may have the agent look for what was decided; everybody else sees what was found. */
  mayAskAgent: boolean
  folders: readonly KnowledgeFolder[]
  /** The pages below it (KNW-2). */
  below: ReactNode
  connections: PageBarAction | null
  /** The heading of what is open gets the focus (`use-middle-heading.ts`). */
  headingRef: Ref<HTMLHeadingElement>
  /** A note that somebody deleted stays while its editor holds words that nobody else has. */
  hold: UnsentHold
}

/** Follows an address as a press on a link does; `isOutside`: in a new tab, which learns nothing of this page. */
function follow(href: string, isOutside = false): void {
  const link = document.createElement('a')
  link.href = href
  if (isOutside) {
    link.target = '_blank'
    link.rel = 'noopener noreferrer nofollow'
    link.referrerPolicy = 'no-referrer'
  }
  link.click()
}

interface FileBar extends Pick<PageBarProps, 'title' | 'state' | 'fact' | 'actions'> {
  menu: PageBarGroup[]
}

/** The way to the file itself, and the menu of everything that can be done with it. */
function useFileBar({ detail, orgSlug, projectKey, actions, connections, onRename, onMove, onCopy, onDelete, onNewBelow, onPublish, onKeep, onPrivateCopy, mayAskAgent }: KnowledgeFileViewProps, meeting: OpenMeeting | null): FileBar {
  const { t } = useTranslation()
  const frame = useDocumentFrame()
  const copyLink = useCopyLinkEntry()
  const { file, versions } = detail
  const { orgId, canManage, locale } = actions
  const canDownload = versions.find((v) => v.version === file.currentVersion)?.downloadable === true
  const original = originalHref(file.atSource?.url ?? null)
  const itself: (PageBarAction & PageBarEntry) | null = original
    ? { id: 'original', label: t('specs.knowledge.page.openOriginal'), icon: ExternalLink, onSelect: () => follow(original, true), data: { 'data-knowledge-at-source': '' } }
    : canDownload && file.kind === 'file'
      ? { id: 'download', label: t('specs.knowledge.versions.download'), icon: Download, onSelect: () => follow(knowledgeDownloadPath(orgId, file.id, file.currentVersion)), data: { 'data-knowledge-file-download': '' } }
      : null
  const busy = actions.busy
  const isKeptHere = file.source === null || file.source.kind === 'api'
  const why = notPublishable(file)
  // who sees it comes first: the way to the file itself stands in the menu then
  const own: PageBarAction | null = file.private
    ? onPublish && { id: 'publish', label: t('specs.knowledge.private.publish.open'), busy, onSelect: onPublish, ...(why ? { notNow: t(why) } : {}), data: { 'data-knowledge-publish': '' } }
    : onKeep && { id: 'keep-private', label: t('specs.knowledge.private.keep'), busy, onSelect: onKeep, data: { 'data-knowledge-keep-private': '' } }
  const menu: PageBarGroup[] = [
    {
      id: 'see',
      entries: [
        own && itself,
        file.pictures > 0 && actions.onPictures && { id: 'pictures', label: t('specs.knowledge.pictures.open', { count: file.pictures }), icon: ImageIcon, onSelect: () => actions.onPictures?.() },
        // beside what may come from a meeting it is offered in the panel already
        meeting && {
          id: 'meeting',
          label: t(meeting.state.meeting?.reading || !mayAskAgent ? 'specs.knowledge.meeting.show' : 'specs.knowledge.meeting.find'),
          icon: ListChecks,
          onSelect: () => {
            meeting.ask()
            frame?.reveal('agent')
          },
          data: { 'data-meeting-open': '' },
        },
        { id: 'about', label: t('specs.knowledge.page.about'), icon: CircleHelp, onSelect: () => frame?.reveal('connections') },
        copyLink(knowledgeFilePath(orgSlug, projectKey, file.id)),
        !file.private && onPrivateCopy && { id: 'private-copy', label: t('specs.knowledge.private.copy'), icon: Lock, busy, onSelect: onPrivateCopy, data: { 'data-knowledge-private-copy': '' } },
      ],
    },
    {
      id: 'change',
      entries: canManage
        ? [
            canRetry(file) && { id: 'retry', label: t('specs.knowledge.page.retry'), icon: RotateCw, busy, onSelect: actions.onRetry, data: { 'data-knowledge-retry': '' } },
            canRename(file) && { id: 'rename', label: t('specs.knowledge.rename.open'), icon: Pencil, onSelect: onRename },
            file.kind === 'note' && onNewBelow && { id: 'page-below', label: t('specs.knowledge.pages.newBelow'), icon: FilePlus2, onSelect: () => onNewBelow() },
            isKeptHere && { id: 'move', label: t('specs.knowledge.folders.move'), icon: FolderInput, onSelect: onMove },
            isKeptHere && { id: 'copy', label: t('specs.knowledge.pages.copy'), icon: Copy, onSelect: onCopy },
            isImageFile(file) && {
              id: 'describe',
              label: t(file.description ? 'specs.knowledge.describe.edit' : 'specs.knowledge.page.describe'),
              icon: TextCursorInput,
              onSelect: () => {
                frame?.reveal('connections')
                actions.onDescribe?.()
              },
            },
          ]
        : [],
    },
    {
      id: 'remove',
      entries: canManage
        ? [
            { id: 'delete', label: t('specs.knowledge.delete'), icon: Trash2, danger: true, onSelect: onDelete },
            actions.onEraseAsk && { id: 'erase', label: t('specs.knowledge.removal.legal.open'), icon: Scale, danger: true, onSelect: () => actions.onEraseAsk?.() },
          ]
        : [],
    },
  ]
  const said = file.private ? { state: onlyYou(t), fact: privateFact(t, file, locale) } : { state: fileState(t, file, locale), fact: fileFact(t, file, actions.addedBy, locale) }
  return { title: file.name, ...said, actions: [own ?? itself, connections], menu }
}

const NOTHING = () => undefined

/** What was decided in this file. A guest has no agent, and nothing of this; nor has who sees a part of the project only. */
function useMeetingOf({ client, actions, projectId, detail: { file }, isPart, isMeetingAsked, questionAsked }: KnowledgeFileViewProps): OpenMeeting | null {
  const frame = useDocumentFrame()
  const { orgId } = actions
  const isMember = useSession().session?.memberships.some((m) => m.orgId === orgId) === true
  const meeting = useMeeting(client, orgId, projectId, file, isMeetingAsked, isMember && !isPart && frame !== null)
  const reveal = frame?.reveal
  const isOpen = meeting !== null && isMeetingAsked
  // on a phone the transcript comes first; who follows a link to one question sees the question
  const by = questionAsked === null ? 'address' : 'link'
  useEffect(() => {
    if (isOpen) reveal?.('agent', by)
  }, [isOpen, reveal, by, file.id])
  const showCard = meeting?.showCard
  const isRead = isOpen && questionAsked !== null && meeting.state.meeting !== null
  useEffect(() => {
    if (isRead) showCard?.(questionAsked!)
  }, [isRead, questionAsked, showCard, file.id])
  return meeting
}

/** The panel in the tab Agent, and the way there while something else is open, which waits for the words above it (`hasHint`). */
function MeetingOf(p: KnowledgeFileViewProps & { meeting: OpenMeeting | null; hasHint?: boolean }) {
  const frame = useDocumentFrame()
  const { shown } = useFrameTabs()
  const { meeting, actions, detail: { file } } = p
  if (!meeting) return null
  const describe = () => {
    frame?.reveal('connections')
    actions.onDescribe?.()
  }
  return (
    <>
      <InFrame part="agent">
        <MeetingPanel
          key={file.id}
          open={meeting}
          at={{ orgId: actions.orgId, projectId: p.projectId, fileId: file.id }}
          address={{ orgSlug: p.orgSlug, projectKey: p.projectKey }}
          client={p.client}
          fileName={file.name}
          isMeeting={isMeeting(file)}
          hasRecording={canListen(file)}
          onDescribe={isImageFile(file) && actions.canManage ? describe : null}
        />
      </InFrame>
      {p.hasHint !== false && shown !== 'agent' && mayBeMeeting(file) && <MeetingHint open={meeting} isMeeting={isMeeting(file)} onShow={() => frame?.reveal('agent')} />}
    </>
  )
}

const canListen = (file: KnowledgeFileDetail['file']): boolean => file.recording?.isKept === true && hasSpeakers(file)

/** The editor of a page is for people of the whole project (SGN-7, SGN-10); who sees less reads its text, as that of a file. */
export function KnowledgeFileView(p: KnowledgeFileViewProps) {
  const { file } = p.detail
  return file.kind === 'note' && file.documentId !== null && !p.isPart ? <NoteView {...p} documentId={file.documentId} /> : <FileView {...p} />
}

function FileView(p: KnowledgeFileViewProps) {
  const { t } = useTranslation()
  const { detail, actions, client, place } = p
  const { file } = detail
  const meeting = useMeetingOf(p)
  const bar = useFileBar(p, meeting)
  const row: FileRowProps = { ...actions, file, expanded: true, versions: detail.versions, onToggleVersions: NOTHING }
  const { onOpen } = actions
  // what is asked beside a file is about it, as beside a page. A label that keeps it from the model is told with the answer
  useAgentContext(file.status === 'ready' ? { context: { kind: 'knowledgeFile', fileId: file.id }, label: file.name } : null)
  // KB-3: a note from before the editor gets its document when somebody opens it, and is written here from then on
  const isOldNote = file.kind === 'note' && file.status !== 'uploading' && !p.isPart
  // "Go on where you were" on the home. A note is remembered as the document that it is or becomes
  const userId = useSession().session?.user.id
  useRecordOpened(userId && !isOldNote ? { userId, orgId: actions.orgId, projectId: p.projectId } : null, { kind: 'file', id: file.id, label: file.name })
  const asked = useRef<string | null>(null)
  useEffect(() => {
    if (!isOldNote || asked.current === file.id) return
    asked.current = file.id
    onOpen?.()
  }, [isOldNote, file.id, onOpen])
  /** Whether the file is shown as it looks, too. The next file begins without: `useOpenFile` never shows one under the address of another. */
  const [isOpen, setOpen] = useState(false)
  const looking = { isOpen, toggle: () => setOpen((now) => !now) }
  return (
    <>
      <InFrame part="bar"><PageBar {...bar} headingRef={p.headingRef} /></InFrame>
      <InFrame part="about"><AboutFile {...p} row={row} /></InFrame>
      <FileTabs file={file} row={row} />
      <div className="flex min-w-0 flex-col gap-4 font-sans text-foreground" data-knowledge-file-page={file.id} data-knowledge-file-status={file.status}>
        <div className="flex min-w-0 flex-col gap-3 empty:hidden" data-knowledge-trouble=""><FileTrouble {...row} /></div>
        {!p.isPart && !file.private && <FileDecisions key={`decided:${file.id}`} orgId={actions.orgId} orgSlug={p.orgSlug} projectId={p.projectId} projectKey={p.projectKey} fileId={file.id} client={client} />}
        {stillWorking([file]) && <LoadingStatus data-knowledge-file-reading="" data-answer-waits={undefined}>{t(readingLine(file))}</LoadingStatus>}
        {canListen(file) && <MeetingPlayer key={file.id} ref={meeting?.player ?? null} src={recordingPath(actions.orgId, file.id)} name={file.name} seconds={file.recording!.seconds} />}
        <MeetingOf {...p} meeting={meeting} />
        {(file.status === 'ready' || place.version !== null) && (
          <FileBody key={`${file.id}:${file.currentVersion}:${file.language ?? ''}:${place.version ?? ''}:${place.passage ?? ''}`} detail={detail} place={place} projectKey={p.projectKey} client={client} actions={actions} looking={looking} meeting={meeting} />
        )}
      </div>
    </>
  )
}

function FileBody({ detail, place, projectKey, client, actions, looking, meeting }: Pick<KnowledgeFileViewProps, 'detail' | 'place' | 'projectKey' | 'client' | 'actions'> & Required<Pick<FileTextProps, 'looking'>> & { meeting: OpenMeeting | null }) {
  const { t } = useTranslation()
  const frame = useDocumentFrame()
  const { file } = detail
  const isOn = useFlag(KNOWLEDGE_PASSAGES_FLAG, actions.orgId)
  const read = useKnowledgeText(client, actions.orgId, file.id, place, detail)
  const { state } = read
  const { person, onCorrected, canManage } = actions
  const look = useMemo(() => ({ canManage, ...(person ? { person } : {}), ...(onCorrected ? { onCorrected } : {}) }), [canManage, person, onCorrected])
  const said = useMemo((): TextOfMeeting | undefined => {
    if (!meeting) return undefined
    const { state: found, shown, showCard, show, player } = meeting
    const points = found.meeting?.points ?? []
    return {
      points: [...decisionsIn(points), ...todosIn(points)],
      onCard: (id) => {
        frame?.reveal('agent')
        showCard(id)
      },
      onPlay: canListen(file) ? show : null,
      shown,
      onOpenedAt: (second) => player.current?.goTo(second),
    }
  }, [meeting, file, frame])
  // while the text cannot be read here, the file is shown as it looks
  if (!isOn) return previewOffered(file) ? <KnowledgePreview orgId={actions.orgId} client={client} file={file} downloadHref={knowledgeDownloadPath(actions.orgId, file.id, file.currentVersion)} locale={actions.locale} {...look} /> : <p className="text-label-sm text-foreground/70">{t('specs.knowledge.page.noText')}</p>
  if (state.status === 'loading') return <SkeletonRows rows={6} label={t('specs.knowledge.file.opening')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void read.reload()} />
  return <FileContent detail={detail} text={state.text} read={read} projectKey={projectKey} passageId={place.passage ?? null} asked={place.version ?? null} client={client} look={look} looking={looking} meeting={said} />
}

/** What can be done with a file, in the menu that the editor of a note has: before what the editor has there itself. */
const IN_DOCUMENT_MENU: Record<string, DocumentMenuEntry['group']> = { see: 'see', change: 'place', remove: 'danger' }
const noteEntries = (menu: readonly PageBarGroup[]) => menu.flatMap(({ id, entries }) => entries.map((entry) => entry && { ...entry, id: `knowledge-${entry.id}`, group: IN_DOCUMENT_MENU[id]!, order: 0 }))

/** A note in the editor of the documents, which has the bar, the comments and the history. */
function NoteView(p: KnowledgeFileViewProps & { documentId: string }) {
  const { t } = useTranslation()
  const { detail, actions, client, documentId } = p
  const { file } = detail
  const { note, load } = useKnowledgeNote(client, actions.orgId, documentId, p.hold)
  const meeting = useMeetingOf(p)
  const { menu, ...its } = useFileBar(p, meeting)
  const menuOpen = useRef(false)
  const bar = { ...its, menuOpen }
  const row: FileRowProps = { ...actions, file, expanded: true, versions: detail.versions, onToggleVersions: NOTHING }
  const page = useRef<HTMLDivElement>(null)
  useOpenAtText(page, note.status === 'ready' ? documentId : null)
  usePageInText(p)
  // the editor brings the bar with it; until it is here the file has its own
  const ownBar = <InFrame part="bar"><PageBar {...bar} menu={menu} isHeading={false} /></InFrame>
  const waits = <SkeletonRows rows={6} label={t('specs.knowledge.notePage.loading')} />
  return (
    <>
      {note.status === 'ready' ? <InDocumentMenu owner="knowledge" entries={noteEntries(menu)} /> : ownBar}
      <InFrame part="about"><AboutFile {...p} row={row} /></InFrame>
      <div ref={page} className="flex min-w-0 flex-col gap-4 font-sans text-foreground" data-knowledge-file-page={file.id} data-knowledge-note-page={documentId} data-knowledge-file-status={file.status}>
        {/* its text begins with the name as a rule, and the bar has it in any case */}
        <h1 ref={p.headingRef} tabIndex={-1} className="sr-only">{file.name}</h1>
        <div className="flex min-w-0 flex-col gap-3 empty:hidden" data-knowledge-trouble=""><FileTrouble {...row} /></div>
        {!file.private && <FileDecisions key={`decided:${file.id}`} orgId={actions.orgId} orgSlug={p.orgSlug} projectId={p.projectId} projectKey={p.projectKey} fileId={file.id} client={client} />}
        {note.status === 'loading' && waits}
        {note.status === 'error' && <SpecsProblemNotice problem={knowledgeProblem(note.error)} onRetry={() => void load(false)} comesBack={() => load(true)} />}
        {(note.status === 'notFound' || note.status === 'ended') && <p className="text-label-sm">{t('specs.knowledge.notePage.ended')}</p>}
        {note.status === 'ready' && <Suspense fallback={<>{ownBar}{waits}</>}><NoteEditor note={note.value} name={file.name} documentId={documentId} onRightsChanged={() => void load(true)} onUnsent={p.hold.onUnsent} bar={bar} openedIn={p.projectId} /></Suspense>}
        {/* whoever opens a note reads it first: what an agent can do with it stands below its words (#1865) */}
        <MeetingOf {...p} meeting={meeting} hasHint={note.status === 'ready'} />
        {p.below}
      </div>
    </>
  )
}

/** What is known of the file, and what people say of it. */
function AboutFile({ detail, actions, folders, row }: KnowledgeFileViewProps & { row: FileRowProps }) {
  const { t } = useTranslation()
  const { file } = detail
  const { locale } = actions
  const isImage = isImageFile(file)
  const path = folderPath(folders, standsIn(folders, file))
  // its line is there before the names of the folders are, so what stands below it stays where it is
  const isFolderComing = file.folderId !== null && folders.length === 0
  const fact = (id: string, name: string, what: ReactNode) => (
    <div className="flex min-w-0 flex-wrap gap-x-2" key={id} data-knowledge-fact={id}>
      <dt className="text-foreground/70">{name}</dt>
      <dd className="min-w-0 wrap-anywhere">{what}</dd>
    </div>
  )
  return (
    <section aria-labelledby="about-file" className="flex min-w-0 flex-col gap-4 text-label-sm" data-knowledge-about="">
      <h2 id="about-file" className="text-label font-semibold">{t('specs.knowledge.page.about')}</h2>
      <dl className="flex min-w-0 flex-col gap-1">
        {fact('kind', t('specs.knowledge.page.facts.kind'), kindWords(t, file, locale))}
        {file.documentId === null && fact('version', t('specs.knowledge.page.facts.version'), formatNumber(file.currentVersion, { locale }))}
        {fact('added', t('specs.knowledge.page.facts.added'), t('specs.knowledge.page.facts.addedBy', { person: actions.addedBy, when: changedAt(file, locale) }))}
        {(path.length > 0 || isFolderComing) && fact('folder', t('specs.knowledge.page.facts.folder'), isFolderComing ? '…' : path.map(apart).join(' / '))}
        {file.private && fact('sees', t('specs.knowledge.private.whoSees'), <span className="inline-flex items-center gap-1"><Lock aria-hidden="true" className="size-3.5" />{t('specs.knowledge.private.name')}</span>)}
      </dl>
      <div className="flex min-w-0 flex-col gap-2 empty:hidden">
        <FileSource name={file.name} source={file.source} withdrawn={file.withdrawn !== null} canManage={actions.canManage} locale={locale} openedElsewhere={file.atSource !== undefined} />
        <OpenAtSource file={file} className="inline-flex items-center gap-1 self-start rounded-sm underline underline-offset-2" />
        {!file.private && actions.loadReaders && <FileReadersLine key={`readers:${file.id}`} file={file} load={actions.loadReaders} />}
        {actions.loadAttached && actions.onShowFile && <AttachedFiles key={`attached:${file.id}`} file={file} load={actions.loadAttached} onShow={actions.onShowFile} />}
      </div>
      <div key={`said:${file.id}`} className="flex min-w-0 flex-col items-start gap-3 empty:hidden" data-knowledge-said="">
        <FileSaid {...row} />
        {file.status === 'ready' && <FileLanguage file={file} locale={locale} busy={actions.busy} {...(actions.canManage && actions.onLanguage ? { onChange: actions.onLanguage } : {})} />}
      </div>
      {isImage && !actions.describing && (
        <p className="whitespace-pre-line break-words" data-knowledge-description={file.description ? 'given' : 'none'}>
          {file.description ? <><span className="font-medium">{t('specs.knowledge.describe.shown')}</span> {file.description}</> : t('specs.knowledge.describe.none')}
        </p>
      )}
      {isImage && actions.describing && (
        <DescriptionForm name={file.name} initial={file.description} busy={actions.busy} error={actions.describeError ?? null} onSave={(text) => actions.onSaveDescription?.(text)} onCancel={() => actions.onCancelDescribe?.()} />
      )}
      <RecordingOf {...row} />
    </section>
  )
}

/** The tabs of a file that is no document: it has versions, and nobody comments on it (PGE-3). */
function FileTabs({ file, row }: { file: KnowledgeFileDetail['file']; row: FileRowProps }) {
  const { t } = useTranslation()
  const { reveal } = useDocumentFrame() ?? {}
  return (
    <>
      <InFrame part="comments">
        <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-knowledge-no-comments="">
          <p className="text-muted-foreground">{t('specs.knowledge.page.noComments')}</p>
          <SecondaryButton onClick={() => reveal?.('connections')}>{t('specs.knowledge.page.about')}</SecondaryButton>
        </div>
      </InFrame>
      <InFrame part="history">
        <section key={file.id} aria-labelledby="versions-of-file" className="flex min-w-0 flex-col gap-2 text-label-sm" data-knowledge-versions="">
          <h2 id="versions-of-file" className="text-label font-semibold">{t('specs.knowledge.page.versions')}</h2>
          <FileVersions {...row} />
        </section>
      </InFrame>
    </>
  )
}

/** The file of the address is being read, or it is not there for this person, or not any more. `name`: what the tree calls it. */
export function NoFile({ open, name, orgSlug, projectKey, headingRef, onRetry, comesBack }: { open: Exclude<OpenFile, { state: 'ready' }>; comesBack(): Promise<unknown>; name: string | null; orgSlug: string; projectKey: string; headingRef: Ref<HTMLHeadingElement>; onRetry(): void }) {
  const { t } = useTranslation()
  const title = (open.state === 'gone' ? open.name : name) ?? t(open.state === 'loading' ? 'specs.knowledge.file.opening' : 'specs.knowledge.file.title')
  return (
    <>
      <InFrame part="bar"><PageBar title={title} headingRef={headingRef} /></InFrame>
      {open.state === 'loading' && <SkeletonRows rows={6} label={t('specs.knowledge.file.opening')} />}
      {open.state === 'failed' && <SpecsProblemNotice problem={specsProblem(open.error)} onRetry={onRetry} comesBack={comesBack} />}
      {open.state === 'gone' && (
        <div data-knowledge-file-gone="">
          <EmptyWays icon={CircleHelp} heading={t('specs.knowledge.page.gone.title')} sentence={t('specs.knowledge.page.gone.text')} main={{ label: t('specs.knowledge.page.gone.back'), href: knowledgePath(orgSlug, projectKey) }} />
        </div>
      )}
    </>
  )
}
