/**
 * One knowledge file in a list, with everything that can be said of it and done to it, and the parts it is made of. The page of a file
 * (KNW-1) has the same parts in other places. What the buttons do comes from `useFileActions.tsx`.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { SPECS_LINK } from '../components/specs-styles'
import { useId, useState, type DragEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { isChatKind, isKnowledgeRecordingType, KNOWLEDGE_DESCRIPTION_MAX_CHARS, knowledgePasswordAsked, type KnowledgeFile, type KnowledgeFileReaders, type KnowledgeFileRef, type KnowledgeFolder, type KnowledgeLanguage, type KnowledgeMarkWithdrawnBody, type KnowledgeValidityBody, type KnowledgeStateBody, type KnowledgeTrustLevel, type KnowledgeVersion } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { formatShortDateTime } from '../../settings/format'
import { ShellLink } from '../components/parts'
import { knowledgeNotePath } from '../paths'
import { DRAG_FILE } from './folders-model'
import { AttachedFiles } from './AttachedFiles'
import { FileReadersLine } from './FileReaders'
import { FileMeeting } from './arrivals/FileMeeting'
import { FileRecording } from './FileRecording'
import { FileSource } from './FileSource'
import type { Opened } from '../../shell/opened'
import { FileLanguage, type SeenLanguage } from './FileLanguage'
import { FileName } from './FileName'
import { FilePassword } from './FilePassword'
import { FileState, type FindFiles } from './FileState'
import { FileLabels, type FileLabelsProps } from './FileLabels'
import { FileTrust } from './FileTrust'
import { FileOwner, type FileOwnerProps } from './FileOwner'
import { FileValidity } from './FileValidity'
import { FileWithdrawn, type SeenWithdrawal } from './FileWithdrawn'
import { MoveToFolder } from './KnowledgeFolders'
import { foundWords } from '../personal-data/model'
import { PersonalDataLine } from '../personal-data/PersonalDataLine'
import type { CopyQuestion } from './copies-model'
import { CopyQuestionLine, ReplacedLine } from './SimilarFiles'
import { canRename } from './name-model'
import { hasOwner } from './owner-model'
import { KnowledgePreview, previewOffered } from './KnowledgePreview'
import { OpenAtSource } from './OpenAtSource'
import { ReadingNotes } from './ReadingNotes'
import { canRetry, isImageFile, knowledgeDownloadPath, readingWords, reasonWords, sizeWords, statusWords, TONES } from './model'
import { recordingStatus } from './recordings-model'

export function StatusBadge({ file }: { file: Pick<KnowledgeFile, 'status' | 'contentType'> & Partial<Pick<KnowledgeFile, 'reading' | 'recording'>> }) {
  const { t } = useTranslation()
  const words = statusWords(file.status)
  const reading = recordingStatus(file) ?? readingWords(file)
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm tabular-nums ${TONES[words.tone]}`} data-knowledge-status={file.status}>
      {reading ? t(reading.key, reading.values) : t(words.key)}
    </span>
  )
}

export interface FileRowProps {
  file: KnowledgeFile
  orgId: string
  canManage: boolean
  locale: string
  /** Who added it ("Deleted user" for null). */
  addedBy: string
  expanded: boolean
  versions: KnowledgeVersion[] | null
  confirmingDelete: boolean
  busy: boolean
  /** An image's description form is open (KB-1). */
  describing?: boolean
  /** Why the last save of the description failed, in words. */
  describeError?: string | null
  onDescribe?(): void
  /** Saves the text (empty takes the description away). */
  onSaveDescription?(text: string): void
  onCancelDescribe?(): void
  onToggleVersions(): void
  /** TRC-2: shows an earlier version beside the one of now; absent while `specs.source_changes` is off. */
  onCompareVersion?(version: number): void
  onRetry(): void
  onAskDelete(): void
  onDelete(): void
  onCancelDelete(): void
  /** SRC-19: opens the deletion for legal reasons; for the organisation's Owners and Admins only. */
  onEraseAsk?(): void
  /** DOC-4: the file a mention leads to (`?file=<id>` in the address), and DRD-11's a person went to: marked. */
  highlighted?: boolean
  /** KB-3: the organisation's slug, for a note's page in the editor; without it a note has no Open. */
  orgSlug?: string
  /** TRC-6: where its text is read; null while that is off. */
  textHref?: string | null
  /** KB-3: opens a note that has no document yet (its document is made first). */
  onOpen?(): void
  /** KB-3: that open is on its way. */
  opening?: boolean
  /** KB-2: the names of the folders it is in (shown in All files); null or empty: none shown. */
  folderPath?: string[] | null
  /** KB-2: the place's folders, for Move… and dragging the row (people who may change files). */
  folders?: readonly KnowledgeFolder[]
  /** KB-2: its Move… form is open, and why the last move failed. */
  movingOpen?: boolean
  moveError?: string | null
  onAskMove?(): void
  onMove?(folderId: string | null): void
  onCancelMove?(): void
  /** KB-3: gives the file another name; answers why it failed, or null. */
  onRename?(name: string, seen: Opened<{ name: string }>): Promise<string | null>
  /** LNG-2: saves the language the file is searched in (null: as found); answers why it failed, or null. */
  onLanguage?(language: KnowledgeLanguage | null, seen: SeenLanguage): Promise<string | null>
  /** REG-3: says what the file is; absent while that is switched off. */
  onState?(body: KnowledgeStateBody): Promise<string | null>
  findFiles?: FindFiles
  /** SRC-15: reads the labels, and gives the file one; absent while that is switched off. */
  label?: Required<Pick<FileLabelsProps, 'load' | 'onSet'>>
  /** SRC-16: says how much the file counts (null: as its source); absent while that is switched off. */
  onTrust?(level: KnowledgeTrustLevel | null): Promise<string | null>
  /** SRC-16: an Owner or Admin of the organisation, who gives Approved. */
  canApprove?: boolean
  /** TRC-3: says that an uploaded file does not count any more, or counts again; absent while that is switched off. */
  onWithdraw?(body: KnowledgeMarkWithdrawnBody, seen?: SeenWithdrawal): Promise<string | null>
  /** TRC-4: says from which and until which day the file holds; absent while that is switched off. */
  onDays?(body: KnowledgeValidityBody): Promise<string | null>
  /** TRC-5: says who keeps the file, and where the people are read whom somebody may name; absent while that is switched off. */
  owners?: Pick<FileOwnerProps, 'client' | 'orgId'> & { onSet: NonNullable<FileOwnerProps['onSet']> }
  /** DSI-6: opens the decision about the personal data in the file. */
  onDecide?(): void
  /** DRD-13: reads a locked file with its password; answers why it was not taken, or null. */
  onPassword?(password: string): Promise<string | null>
  /** DRD-14: opens the names of the speakers of a meeting that was written down, and deletes its recording. */
  onNameSpeakers?(): void
  onDeleteRecording?(): void
  /** DRD-8: opens the pictures in the file; without it a file with pictures has no button. */
  onPictures?(): void
  /** DRD-11: the files attached to it, and the way to one of them or to the email it was attached to. */
  loadAttached?(): Promise<KnowledgeFileRef[]>
  onShowFile?(file: KnowledgeFileRef): void
  /** SRC-6: who can read a file that a connection copied. */
  loadReaders?(): Promise<KnowledgeFileReaders | null>
  /** DRD-5.3: the name of who corrected a scanned page, and that a correction is in the file's text now. */
  person?(userId: string | null): string
  onCorrected?(): void
  /** DSI-6: takes away an earlier version whose personal data nobody decided about. */
  onDiscardVersion?(version: number): void
  /** REG-2: a file replaced by another counts again; without it the row only says what replaced it. */
  onCountAgain?(): void
  /** REG-2: whether it replaces the one a person chose before it came. */
  question?: CopyQuestion
  onAnswer?(replaces: boolean): void
  onCompareCopies?(): void
}

/** KB-3's Open as a link: the look of a primary button. */
const OPEN_LINK = 'inline-flex pointer-coarse:min-h-11 items-center justify-center rounded-md bg-accent-solid px-4 py-1.5 text-label font-medium text-on-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background'

/** The description of an image (KB-1): what it shows, at most 2,000 characters; empty takes it away. */
export function DescriptionForm(p: { name: string; initial: string | null; busy: boolean; error: string | null; onSave(text: string): void; onCancel(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState(p.initial ?? '')
  const over = text.length > KNOWLEDGE_DESCRIPTION_MAX_CHARS
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (!over && !p.busy) p.onSave(text.trim())
      }}
      aria-label={t('specs.knowledge.describe.formOf', { name: p.name })}
      data-knowledge-describe-form=""
    >
      <label htmlFor={`${id}-text`} className="text-label-sm font-medium">{t('specs.knowledge.describe.label')}</label>
      <textarea
        id={`${id}-text`}
        className="min-h-20 rounded-md border border-border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            p.onCancel()
          }
        }}
        aria-describedby={`${id}-hint${over || p.error ? ` ${id}-error` : ''}`}
        aria-invalid={over || p.error ? true : undefined}
        autoFocus
        data-knowledge-describe-text=""
      />
      <p id={`${id}-hint`} className="text-label-sm text-foreground/65">
        {t('specs.knowledge.describe.hint', { used: text.length, max: KNOWLEDGE_DESCRIPTION_MAX_CHARS })}
      </p>
      {(over || p.error) && (
        <p id={`${id}-error`} role="alert" className="text-label-sm text-destructive wrap-anywhere" data-knowledge-describe-error="">
          {over ? t('specs.knowledge.describe.tooLong', { max: KNOWLEDGE_DESCRIPTION_MAX_CHARS }) : p.error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton onClick={p.onCancel} disabled={p.busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
        <PrimaryButton type="submit" disabled={p.busy || over} data-knowledge-describe-save="">
          {p.busy ? t('specs.knowledge.describe.saving') : t('specs.knowledge.describe.save')}
        </PrimaryButton>
      </div>
    </form>
  )
}

/**
 * Of a thread that was saved from a chat only the newest version is kept (SRC-13). Of any other file as many as the server
 * says are left: past the deployment's limit the oldest go, so version 22 can be one of 20. An older server does not say.
 */
const keptVersions = (file: KnowledgeFile) => (file.source && isChatKind(file.source.kind) ? 1 : (file.keptVersions ?? file.currentVersion))

/** What people say of the file: whether it still holds and until when, who keeps it, what it is, its labels, and how much it counts. */
export function FileSaid(p: FileRowProps) {
  const isReady = p.file.status === 'ready'
  // KNW-3: nobody else can be asked about what only its person sees, so there is nobody to name
  const isOnlyTheirs = p.file.private !== undefined && !(p.file.owner && hasOwner(p.file.owner))
  return (
    <>
      <FileWithdrawn file={p.file} busy={p.busy} {...(p.canManage && p.onWithdraw && (p.file.withdrawn || isReady) ? { onSet: p.onWithdraw } : {})} />
      <FileValidity file={p.file} busy={p.busy} {...(p.canManage && p.onDays && isReady ? { onSet: p.onDays } : {})} />
      {p.owners && <FileOwner file={p.file} busy={p.busy} client={p.owners.client} orgId={p.owners.orgId} {...(p.canManage && !isOnlyTheirs ? { onSet: p.owners.onSet } : {})} />}
      <FileState file={p.file} busy={p.busy} {...(p.canManage && p.onState && isReady ? { onSet: p.onState } : {})} {...(p.findFiles ? { findFiles: p.findFiles } : {})} />
      <FileLabels file={p.file} busy={p.busy} locale={p.locale} {...(p.canManage ? p.label : {})} />
      <FileTrust file={p.file} busy={p.busy} locale={p.locale} isAdmin={p.canApprove ?? false} {...(p.canManage && p.onTrust && isReady ? { onSet: p.onTrust } : {})} />
    </>
  )
}

/** DRD-14: the recording behind the file: who agreed, whether it is still here, and the names of the speakers. KNW-6: or the meeting that it came of by itself. */
export function RecordingOf(p: Pick<FileRowProps, 'file' | 'orgId' | 'canManage' | 'busy' | 'locale' | 'person' | 'onNameSpeakers' | 'onDeleteRecording'>) {
  const { t } = useTranslation()
  if (p.file.meeting) return <FileMeeting file={p.file} locale={p.locale} person={p.person ?? (() => t('specs.knowledge.someone'))} />
  if (!p.file.recording) return null
  return (
    <FileRecording
      orgId={p.orgId}
      file={p.file}
      canManage={p.canManage}
      busy={p.busy}
      locale={p.locale}
      person={p.person ?? (() => t('specs.knowledge.someone'))}
      {...(p.onNameSpeakers ? { onName: p.onNameSpeakers } : {})}
      {...(p.onDeleteRecording ? { onDelete: p.onDeleteRecording } : {})}
    />
  )
}

/**
 * What stands in the way of the file, with what a person can do about it: another file counts instead, it could not be read, it wants a
 * password or a decision, or its text is not all of it. `children` stand below the reason.
 */
export function FileTrouble({ children, ...p }: FileRowProps & { children?: ReactNode }) {
  const { t } = useTranslation()
  const reason = reasonWords(p.file)
  return (
    <>
      <ReplacedLine file={p.file} canManage={p.canManage} busy={p.busy} {...(p.onCountAgain ? { onCountAgain: p.onCountAgain } : {})} />
      {p.question && p.onAnswer && p.onCompareCopies && <CopyQuestionLine question={p.question} busy={p.busy} onAnswer={p.onAnswer} onCompare={p.onCompareCopies} />}
      {reason && (
        <p className="text-label-sm text-destructive" data-knowledge-reason="">
          {t(reason.key, reason.values)}
        </p>
      )}
      {children}
      {p.canManage && p.onPassword && knowledgePasswordAsked(p.file) && <FilePassword file={p.file} busy={p.busy} onSend={p.onPassword} />}
      <PersonalDataLine file={p.file} canManage={p.canManage} locale={p.locale} busy={p.busy} {...(p.onDecide ? { onDecide: p.onDecide } : {})} />
      <ReadingNotes name={p.file.name} report={p.file.readingReport} />
    </>
  )
}

/** The versions of the file, the newest first, each with its download. */
export function FileVersions(p: Pick<FileRowProps, 'file' | 'versions' | 'orgId' | 'locale' | 'canManage' | 'busy' | 'onCompareVersion' | 'onDiscardVersion'>) {
  const { t } = useTranslation()
  // DSI-6: the version about to be deleted, asked once more
  const [discarding, setDiscarding] = useState<number | null>(null)
  if (p.versions === null) return <LoadingStatus>{t('specs.knowledge.loading')}</LoadingStatus>
  return (
    <ul className="flex flex-col gap-1.5 text-label-sm">
      {p.versions.map((v) => (
        <li key={v.version} className="flex flex-wrap items-center gap-2" data-knowledge-version={v.version}>
          <span className="font-medium tabular-nums">{t('specs.knowledge.versions.version', { version: v.version })}</span>
          <span className="text-foreground/70">{sizeWords(v.sizeBytes, p.locale)}</span>
          <span className="text-foreground/70">{formatShortDateTime(v.uploadedAt, p.locale) ?? ''}</span>
          {v.downloadable ? (
            <a
              href={knowledgeDownloadPath(p.orgId, p.file.id, v.version)}
              className="underline underline-offset-2"
              aria-label={t('specs.knowledge.versions.downloadOf', { name: p.file.name, version: v.version })}
              data-knowledge-download={v.version}
            >
              {t('specs.knowledge.versions.download')}
            </a>
          ) : (
            <span className="text-foreground/65">{t(v.personalData?.state === 'held' ? 'specs.personalData.versions.held' : p.file.atSource || v.atSource ? 'specs.knowledge.originals.file.textKept' : isKnowledgeRecordingType(v.contentType) ? 'specs.knowledge.recordings.notWritten' : 'specs.knowledge.versions.notStored')}</span>
          )}
          {p.onCompareVersion && v.comparable && v.version !== p.file.currentVersion && (
            <button
              type="button"
              className={SPECS_LINK}
              onClick={() => p.onCompareVersion?.(v.version)}
              aria-haspopup="dialog"
              aria-label={t('specs.knowledge.versions.compareOf', { name: p.file.name, version: v.version })}
              data-knowledge-version-compare={v.version}
            >
              {t('specs.knowledge.versions.compare')}
            </button>
          )}
          {v.personalData?.state === 'listed' && <span className="text-foreground/70">{t('specs.personalData.versions.listed', { found: foundWords(t, v.personalData.found, p.locale) })}</span>}
          {p.canManage && p.onDiscardVersion && v.version !== p.file.currentVersion && (v.personalData?.state === 'listed' || v.personalData?.state === 'held') &&
            (discarding === v.version ? (
              <span className="flex flex-wrap items-center gap-2" role="group" aria-label={t('specs.personalData.versions.deleteAsk', { version: v.version })}>
                <span>{t('specs.personalData.versions.deleteAsk', { version: v.version })}</span>
                <SecondaryButton onClick={() => setDiscarding(null)} disabled={p.busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
                <DangerButton onClick={() => p.onDiscardVersion?.(v.version)} disabled={p.busy} data-knowledge-version-delete-confirm={v.version}>{t('specs.knowledge.deleteYes')}</DangerButton>
              </span>
            ) : (
              <DangerButton onClick={() => setDiscarding(v.version)} disabled={p.busy} aria-label={t('specs.personalData.versions.deleteOf', { name: p.file.name, version: v.version })} data-knowledge-version-delete={v.version}>
                {t('specs.personalData.versions.delete')}
              </DangerButton>
            ))}
        </li>
      ))}
    </ul>
  )
}

/** One file of the list. */
export function FileRow(p: FileRowProps) {
  const { t } = useTranslation()
  const id = useId()
  const image = isImageFile(p.file)
  // when its version was added, as the list of versions says: a file that only went to another folder has no new date
  const when = formatShortDateTime(p.file.documentId === null ? (p.file.added?.at ?? p.file.updatedAt) : p.file.updatedAt, p.locale) ?? ''
  // KB-1.3: the preview opens under the row; it is read again when the file gets a new version
  const [previewing, setPreviewing] = useState(false)
  // KB-3: a note written in the editor is read there, with its history
  const inEditor = p.file.kind === 'note' && p.file.documentId !== null
  const preview = previewOffered(p.file) && !inEditor
  // KB-2: people who may change files file it in a folder
  const movable = p.canManage && (p.folders?.length ?? 0) > 0 && p.onMove !== undefined
  return (
    <li
      className={`flex flex-col gap-2 px-3 py-3 ${p.highlighted ? 'bg-accent/10' : ''}`}
      data-knowledge-file={p.file.id}
      data-knowledge-file-status={p.file.status}
      {...(movable
        ? {
            draggable: true,
            onDragStart: (event: DragEvent<HTMLLIElement>) => {
              // KB-2: dropped on a folder of the tree, the file goes in it
              event.dataTransfer.setData(DRAG_FILE, p.file.id)
              event.dataTransfer.effectAllowed = 'move'
            },
          }
        : {})}
      {...(p.highlighted ? { 'data-knowledge-highlighted': '', tabIndex: -1 } : {})}
    >
      <FileName file={p.file} busy={p.busy} {...(p.canManage && p.onRename && canRename(p.file) ? { onRename: p.onRename } : {})}>
        <StatusBadge file={p.file} />
        {p.file.kind === 'note' && <span className="text-label-sm text-foreground/65">{t('specs.knowledge.note')}</span>}
      </FileName>
      {p.folderPath && p.folderPath.length > 0 && (
        <p className="break-words text-label-sm text-foreground/70" data-knowledge-file-folder="">
          {t('specs.knowledge.folders.in', { path: p.folderPath.join(' / ') })}
        </p>
      )}
      <p className="text-label-sm text-foreground/70" data-knowledge-meta="">
        {inEditor ? t('specs.knowledge.noteMeta', { person: p.addedBy, when }) : t('specs.knowledge.meta', { size: sizeWords(p.file.sizeBytes, p.locale), version: p.file.currentVersion, person: p.addedBy, when })}
      </p>
      <FileSource name={p.file.name} source={p.file.source} withdrawn={p.file.withdrawn !== null} canManage={p.canManage} locale={p.locale} openedElsewhere={p.file.atSource !== undefined} />
      {p.loadReaders && <FileReadersLine file={p.file} load={p.loadReaders} />}
      {p.loadAttached && p.onShowFile && <AttachedFiles file={p.file} load={p.loadAttached} onShow={p.onShowFile} />}
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-5 gap-y-2 empty:hidden" data-knowledge-said="">
        <FileSaid {...p} />
      </div>
      <FileTrouble {...p}>
        <RecordingOf {...p} />
      </FileTrouble>
      {p.file.status === 'ready' && <FileLanguage file={p.file} locale={p.locale} busy={p.busy} {...(p.canManage && p.onLanguage ? { onChange: p.onLanguage } : {})} />}
      {image && !p.describing && p.file.description && (
        <p className="whitespace-pre-line break-words text-label-sm" data-knowledge-description="">
          <span className="font-medium">{t('specs.knowledge.describe.shown')}</span> {p.file.description}
        </p>
      )}
      {image && !p.describing && !p.file.description && p.canManage && (
        <p className="text-label-sm text-foreground/70" data-knowledge-description-none="">{t('specs.knowledge.describe.none')}</p>
      )}
      {image && p.describing && (
        <DescriptionForm
          name={p.file.name}
          initial={p.file.description}
          busy={p.busy}
          error={p.describeError ?? null}
          onSave={(text) => p.onSaveDescription?.(text)}
          onCancel={() => p.onCancelDescribe?.()}
        />
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {p.file.kind === 'note' && p.orgSlug && p.file.documentId !== null && (
          <ShellLink href={knowledgeNotePath(p.orgSlug, p.file.documentId)} className={OPEN_LINK} aria-label={t('specs.knowledge.openOf', { name: p.file.name })} data-knowledge-open="">
            {t('specs.knowledge.open')}
          </ShellLink>
        )}
        {p.file.kind === 'note' && p.orgSlug && p.file.documentId === null && p.onOpen && (
          <PrimaryButton onClick={() => p.onOpen?.()} disabled={p.busy || p.opening} aria-label={t('specs.knowledge.openOf', { name: p.file.name })} data-knowledge-open="">
            {p.opening ? t('specs.knowledge.opening') : t('specs.knowledge.open')}
          </PrimaryButton>
        )}
        {image && p.canManage && !p.describing && (
          <SecondaryButton onClick={() => p.onDescribe?.()} disabled={p.busy} aria-label={t(p.file.description ? 'specs.knowledge.describe.editOf' : 'specs.knowledge.describe.addOf', { name: p.file.name })} data-knowledge-describe="">
            {t(p.file.description ? 'specs.knowledge.describe.edit' : 'specs.knowledge.describe.add')}
          </SecondaryButton>
        )}
        {p.textHref && p.file.kind === 'file' && p.file.status === 'ready' && (
          <ShellLink href={p.textHref} className={OPEN_LINK} aria-label={t('specs.knowledge.file.readOf', { name: p.file.name })} data-knowledge-read="">
            {t('specs.knowledge.file.read')}
          </ShellLink>
        )}
        <OpenAtSource file={p.file} className={OPEN_LINK} />
        {preview && (
          <SecondaryButton
            onClick={() => setPreviewing((v) => !v)}
            aria-expanded={previewing}
            aria-controls={`${id}-preview`}
            aria-label={t(previewing ? 'specs.knowledge.preview.hideOf' : 'specs.knowledge.preview.showOf', { name: p.file.name })}
            data-knowledge-preview-toggle=""
          >
            {t(previewing ? 'specs.knowledge.preview.hide' : 'specs.knowledge.preview.show')}
          </SecondaryButton>
        )}
        {p.file.pictures > 0 && p.onPictures && (
          <SecondaryButton onClick={p.onPictures} aria-haspopup="dialog" aria-label={t('specs.knowledge.pictures.openOf', { name: p.file.name, count: p.file.pictures })} data-knowledge-pictures="">
            {t('specs.knowledge.pictures.open', { count: p.file.pictures })}
          </SecondaryButton>
        )}
        {!inEditor && (
          <SecondaryButton className="gap-1.5" onClick={p.onToggleVersions} aria-expanded={p.expanded} aria-controls={`${id}-versions`} data-knowledge-versions-toggle="">
            {t('specs.knowledge.versions.show', { count: keptVersions(p.file) })}
            <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-muted-foreground ${p.expanded ? 'rotate-180' : ''}`} />
          </SecondaryButton>
        )}
        {movable && !p.movingOpen && (
          <SecondaryButton onClick={() => p.onAskMove?.()} disabled={p.busy} aria-label={t('specs.knowledge.folders.fileMoveOf', { name: p.file.name })} data-knowledge-file-move="">
            {t('specs.knowledge.folders.move')}
          </SecondaryButton>
        )}
        {p.canManage && canRetry(p.file) && (
          <SecondaryButton onClick={p.onRetry} disabled={p.busy} aria-label={t('specs.knowledge.retryOf', { name: p.file.name })} data-knowledge-retry="">
            {t('specs.knowledge.retry')}
          </SecondaryButton>
        )}
        {p.canManage && !p.confirmingDelete && (
          <DangerButton onClick={p.onAskDelete} disabled={p.busy} aria-label={t('specs.knowledge.deleteOf', { name: p.file.name })} data-knowledge-delete="">
            {t('specs.knowledge.delete')}
          </DangerButton>
        )}
        {p.canManage && p.confirmingDelete && (
          <span className="flex flex-wrap items-center justify-end gap-2" role="group" aria-label={t('specs.knowledge.deleteConfirm', { name: p.file.name })}>
            <span className="text-label-sm">{t('specs.knowledge.deleteConfirm', { name: p.file.name })} {t('specs.knowledge.deleteNote')}</span>
            <SecondaryButton onClick={p.onCancelDelete} disabled={p.busy}>
              {t('specs.knowledge.cancel')}
            </SecondaryButton>
            <DangerButton onClick={p.onDelete} disabled={p.busy} data-knowledge-delete-confirm="">
              {t('specs.knowledge.deleteYes')}
            </DangerButton>
          </span>
        )}
      </div>
      {p.canManage && p.confirmingDelete && p.onEraseAsk && (
        <p className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-end text-label-sm" data-knowledge-erase-offer="">
          <span className="min-w-0 break-words text-foreground/70">{t('specs.knowledge.removal.legal.offer')}</span>
          <button type="button" className="inline-flex min-h-6 items-center rounded font-medium text-destructive underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={p.onEraseAsk} disabled={p.busy} aria-haspopup="dialog" aria-label={t('specs.knowledge.removal.legal.openOf', { name: p.file.name })} data-knowledge-erase="">
            {t('specs.knowledge.removal.legal.open')}
          </button>
        </p>
      )}
      {movable && p.movingOpen && (
        <MoveToFolder
          folders={p.folders ?? []}
          fileName={p.file.name}
          current={p.file.folderId}
          busy={p.busy}
          error={p.moveError ?? null}
          onMove={(folderId) => p.onMove?.(folderId)}
          onCancel={() => p.onCancelMove?.()}
        />
      )}
      {preview && previewing && (
        <div id={`${id}-preview`}>
          <KnowledgePreview
            key={p.file.currentVersion}
            orgId={p.orgId}
            file={p.file}
            downloadHref={knowledgeDownloadPath(p.orgId, p.file.id, p.file.currentVersion)}
            locale={p.locale}
            canManage={p.canManage}
            {...(p.person ? { person: p.person } : {})}
            {...(p.onCorrected ? { onCorrected: p.onCorrected } : {})}
          />
        </div>
      )}
      {p.expanded && !inEditor && (
        <div id={`${id}-versions`} data-knowledge-versions="">
          <FileVersions {...p} />
        </div>
      )}
    </li>
  )
}
