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
import { LoadingStatus } from '../../shell/LoadingState'
import { SPECS_LINK } from '../components/specs-styles'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, FilePlus2, Files, FolderOpen, NotebookPen, UploadCloud } from 'lucide-react'
import { ListCount, ListEmpty } from '../../settings/components/SettingsList'
import { Id, isChatKind, isKnowledgeRecordingType, KNOWLEDGE_COPY_FILES_MAX, KNOWLEDGE_DESCRIPTION_MAX_CHARS, KNOWLEDGE_FILES_PER_REQUEST, KNOWLEDGE_NAME_MAX_CHARS, KNOWLEDGE_IMAGE_MAX_BYTES, KNOWLEDGE_NOTE_MAX_BYTES, knowledgeNameProblem, knowledgePasswordAsked, type KnowledgeCopiesBody, type KnowledgeCopy, type KnowledgeFile, type KnowledgeFileReaders, type KnowledgeFileRef, type KnowledgeFolder, type KnowledgeHit, type KnowledgeLabelList, type KnowledgeLanguage, type KnowledgeMarkWithdrawnBody, type KnowledgeOwnerBody, type KnowledgeValidityBody, type KnowledgeStateBody, type KnowledgeTrustLevel, type KnowledgeVersion, PERSONAL_DATA_REASON_MAX_CHARS, PERSONAL_DATA_REASON_MIN_CHARS, type PersonalDataCount, type PlatformClient } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { formatLanguageName, formatList } from '../../format'
import { formatShortDateTime } from '../../settings/format'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useFlag } from '../../shell/flags'
import { knowledgeFileHref, knowledgeNotePath, orgKnowledgePath, type KnowledgePlace } from '../paths'
import { navigateShell, useShellPath } from '../../shell/router'
import { loadOrgPeople, loadProjectPeople } from '../org-people'
import { codeOf, detailString } from '../../shell/errors'
import type { SpecsProblem } from '../specs-errors'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useProjectEvents } from '../hooks/useSpecsProject'
import { DRAG_FILE, folderPath, orderFolders } from './folders-model'
import { useAnnouncement } from './announcements'
import { AttachedFiles } from './AttachedFiles'
import { FileReadersLine } from './FileReaders'
import { FileRecording } from './FileRecording'
import { FileSource, HitSource } from './FileSource'
import { FileLanguage } from './FileLanguage'
import { FileName } from './FileName'
import { FilePassword } from './FilePassword'
import { FileState, StateBadge, type FindFiles } from './FileState'
import { FileLabels, type FileLabelsProps, type LabelGiven } from './FileLabels'
import { FileTrust, TrustBadge } from './FileTrust'
import { FileOwner, type FileOwnerProps } from './FileOwner'
import { FileValidity, ValidityBadge } from './FileValidity'
import { FileWithdrawn } from './FileWithdrawn'
import { FolderActions, FolderTree, MoveToFolder, type FolderOutcome, type FolderTreeProps } from './KnowledgeFolders'
import { hidePersonalData } from '../personal-data/finder'
import { foundOf, foundWords } from '../personal-data/model'
import { PersonalDataDialog } from '../personal-data/PersonalDataDialog'
import { PersonalDataLine } from '../personal-data/PersonalDataLine'
import { FilePicturesDialog } from './FilePictures'
import { alsoChanged, olderFirst, othersOf, questionsOf, replacedIf, type CopyQuestion } from './copies-model'
import { CompareVersionsDialog, CopyQuestionLine, ReplacedLine, SimilarFilesDialog, SimilarFilesLine, useCopies } from './SimilarFiles'
import { LegalDeletionDialog } from './LegalDeletionDialog'
import { canRename } from './name-model'
import { erasable, REMOVED_ANCHOR } from './removal-model'
import { DONE_KEYS, KNOWLEDGE_STATES_FLAG } from './state-model'
import { KNOWLEDGE_LABELS_FLAG, labelProblem, takesContents } from './label-model'
import { KNOWLEDGE_TRUST_FLAG, LEVELS } from './trust-model'
import { KNOWLEDGE_PASSAGES_FLAG } from './text-blocks'
import { hasOwner, KNOWLEDGE_OWNERS_FLAG, ownerRefused } from './owner-model'
import { KNOWLEDGE_VALIDITY_FLAG } from './validity-model'
import { KNOWLEDGE_WITHDRAWALS_FLAG } from './withdrawn-model'
import { KnowledgePreview, previewOffered } from './KnowledgePreview'
import { OpenAtSource } from './OpenAtSource'
import { ReadingNoteLine, readingNoteKeys, ReadingNotes } from './ReadingNotes'
import { addedByWords, arrivals, canRetry, isImageFile, isLocked, KNOWLEDGE_ACCEPT, KNOWLEDGE_PAGE, KNOWLEDGE_POLL_MS, KNOWLEDGE_SCANS_POLL_MS, knowledgeDownloadPath, knowledgeProblem, onLaterPages, passageWords, readAgain, readingWords, reasonWords, rereadEach, sizeWords, statusWords, stillReading, stillWorking, TONES, type KnowledgeScope, type StatusTone } from './model'
import { isBeingWrittenDown, KNOWLEDGE_RECORDINGS_FLAG, RECORDINGS_ACCEPT, recordingStatus, recordingTypeOf, recordingUploadProblem, refusedFileProblem, speakersProblem } from './recordings-model'
import { RecordingsAgreedDialog } from './RecordingsAgreedDialog'
import { SpeakersDialog } from './SpeakersDialog'
import { KnowledgePickError, sortPick, uploadKnowledgeFiles, type KnowledgePickReason, type KnowledgeUploadDeps, type KnowledgeUploadProgress, type PickedFile } from './upload'

export type KnowledgeClient = Pick<PlatformClient, 'call'>

/** The words for a pick refused before anything is sent. */
export const PICK_KEYS: Record<KnowledgePickReason, string> = {
  type: 'specs.knowledge.pick.type',
  empty: 'specs.knowledge.pick.empty',
  name: 'specs.knowledge.pick.name',
  count: 'specs.knowledge.pick.count',
  imageSize: 'specs.knowledge.pick.imageSize',
  busy: 'specs.knowledge.pick.busy',
}

/** The files of a pick that were not sent, each with its reason; the others of the pick are uploaded. */
export function LeftOutFiles({ problems, others }: { problems: readonly SpecsProblem[]; others: boolean }) {
  const { t } = useTranslation()
  if (problems.length === 0) return null
  if (problems.length === 1 && !others) return <SpecsProblemNotice problem={problems[0]!} />
  return (
    <div role="alert" className="flex min-w-0 flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm" data-knowledge-left-out="">
      <p className="font-medium">{t('specs.knowledge.pick.leftOut', { count: problems.length })}</p>
      <ul className="flex list-disc flex-col gap-1 ps-5 [overflow-wrap:anywhere]">
        {problems.map((problem, index) => (
          <li key={index}>{t(problem.key, problem.values)}</li>
        ))}
      </ul>
      {others && <p>{t('specs.knowledge.pick.othersTaken')}</p>}
    </div>
  )
}

/** The files that somebody just added and that nobody can search as they are: refused, failed, or waiting for a decision. Their rows stand by name, often far down. */
export function AddedWithoutText({ files, onShow }: { files: readonly KnowledgeFile[]; onShow(file: KnowledgeFile): void }) {
  const { t } = useTranslation()
  const id = useId()
  if (files.length === 0) return null
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" data-knowledge-added-without-text={files.length}>
      <p id={id} className="font-medium">{t('specs.knowledge.add.withoutText', { count: files.length })}</p>
      <ul className="flex flex-col gap-1">
        {files.map((file) => (
          <li key={file.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 [overflow-wrap:anywhere]">{file.name}</span>
            <StatusBadge file={file} />
            <button
              type="button"
              className="inline-flex min-h-6 items-center rounded font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              aria-label={t('specs.knowledge.add.whyOf', { name: file.name })}
              onClick={() => onShow(file)}
              data-knowledge-added-show=""
            >
              {t('specs.knowledge.add.why')}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Whether a file is stored or read to its end and still cannot be searched. */
const isWithoutText = (file: Pick<KnowledgeFile, 'status'>) => file.status === 'refused' || file.status === 'failed' || file.status === 'held'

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
  onRename?(name: string): Promise<string | null>
  /** LNG-2: saves the language the file is searched in (null: as found); answers why it failed, or null. */
  onLanguage?(language: KnowledgeLanguage | null): Promise<string | null>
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
  onWithdraw?(body: KnowledgeMarkWithdrawnBody): Promise<string | null>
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
const OPEN_LINK = 'inline-flex items-center justify-center rounded-md bg-accent-solid px-4 py-1.5 text-label font-medium text-on-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background'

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
        <p id={`${id}-error`} role="alert" className="text-label-sm text-destructive" data-knowledge-describe-error="">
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

/** One file of the list. */
export function FileRow(p: FileRowProps) {
  const { t } = useTranslation()
  const id = useId()
  const reason = reasonWords(p.file)
  const image = isImageFile(p.file)
  // when its version was added, as the list of versions says: a file that only went to another folder has no new date
  const when = formatShortDateTime(p.file.documentId === null ? (p.file.added?.at ?? p.file.updatedAt) : p.file.updatedAt, p.locale) ?? ''
  // KB-1.3: the preview opens under the row; it is read again when the file gets a new version
  const [previewing, setPreviewing] = useState(false)
  // KB-3: a note written in the editor is read there, with its history
  const inEditor = p.file.kind === 'note' && p.file.documentId !== null
  const preview = previewOffered(p.file) && !inEditor
  // DSI-6: the version about to be deleted, asked once more
  const [discarding, setDiscarding] = useState<number | null>(null)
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
        <FileWithdrawn file={p.file} busy={p.busy} {...(p.canManage && p.onWithdraw && (p.file.withdrawn || p.file.status === 'ready') ? { onSet: p.onWithdraw } : {})} />
        <FileValidity file={p.file} busy={p.busy} {...(p.canManage && p.onDays && p.file.status === 'ready' ? { onSet: p.onDays } : {})} />
        {p.owners && <FileOwner file={p.file} busy={p.busy} client={p.owners.client} orgId={p.owners.orgId} {...(p.canManage ? { onSet: p.owners.onSet } : {})} />}
        <FileState file={p.file} busy={p.busy} {...(p.canManage && p.onState && p.file.status === 'ready' ? { onSet: p.onState } : {})} {...(p.findFiles ? { findFiles: p.findFiles } : {})} />
        <FileLabels file={p.file} busy={p.busy} locale={p.locale} {...(p.canManage ? p.label : {})} />
        <FileTrust file={p.file} busy={p.busy} locale={p.locale} isAdmin={p.canApprove ?? false} {...(p.canManage && p.onTrust && p.file.status === 'ready' ? { onSet: p.onTrust } : {})} />
      </div>
      <ReplacedLine file={p.file} canManage={p.canManage} busy={p.busy} {...(p.onCountAgain ? { onCountAgain: p.onCountAgain } : {})} />
      {p.question && p.onAnswer && p.onCompareCopies && <CopyQuestionLine question={p.question} busy={p.busy} onAnswer={p.onAnswer} onCompare={p.onCompareCopies} />}
      {reason && (
        <p className="text-label-sm text-destructive" data-knowledge-reason="">
          {t(reason.key, reason.values)}
        </p>
      )}
      {p.file.recording && (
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
      )}
      {p.canManage && p.onPassword && knowledgePasswordAsked(p.file) && <FilePassword file={p.file} busy={p.busy} onSend={p.onPassword} />}
      <PersonalDataLine file={p.file} canManage={p.canManage} locale={p.locale} busy={p.busy} {...(p.onDecide ? { onDecide: p.onDecide } : {})} />
      <ReadingNotes name={p.file.name} report={p.file.readingReport} />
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
          <SecondaryButton onClick={p.onRetry} disabled={p.busy} data-knowledge-retry="">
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
            <span className="text-label-sm">{t('specs.knowledge.deleteConfirm', { name: p.file.name })}</span>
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
          {p.versions === null ? (
            <LoadingStatus>{t('specs.knowledge.loading')}</LoadingStatus>
          ) : (
            <ul className="flex flex-col gap-1 text-label-sm">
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
          )}
        </div>
      )}
    </li>
  )
}

/** TRC-6: where the text of a file is read; null while its kill switch is off. */
type TextHref = (fileId: string, place?: KnowledgePlace) => string | null

function HitName({ hit, href }: { hit: { name: string }; href: string | null }) {
  if (!href) return <span className="break-all font-medium">{hit.name}</span>
  return (
    <ShellLink href={href} className="break-all font-medium underline underline-offset-2" data-knowledge-hit-open="">
      {hit.name}
    </ShellLink>
  )
}

/** SRC-6.3: files that match and are not among the hits, because their source did not say in time who may open them. */
export function NotChecked({ sources }: { sources: readonly string[] }) {
  const { t, i18n } = useTranslation()
  if (sources.length === 0) return null
  return <p role="status" className="text-label-sm text-foreground/70 [overflow-wrap:anywhere]" data-knowledge-not-checked="">{t('specs.knowledge.search.notChecked', { sources: formatList(sources, { locale: i18n.language }) })}</p>
}

/** The search's answer: each hit's file, heading path and snippet. TRC-6: the name opens the file at the passage. */
export function SearchHits({ hits, query, hrefOf }: { hits: readonly KnowledgeHit[]; query: string; hrefOf?: TextHref | null }) {
  const { t } = useTranslation()
  if (hits.length === 0) return <p className="text-label-sm text-foreground/70" data-knowledge-no-hits="">{t('specs.knowledge.search.none', { query })}</p>
  return (
    <ol className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t('specs.knowledge.search.results', { count: hits.length })} data-knowledge-hits="">
      {hits.map((h, i) => (
        <li key={`${h.fileId}:${i}`} className="flex flex-col gap-1 px-3 py-2" data-knowledge-hit={h.fileId}>
          <span className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
            <HitName hit={h} href={hrefOf?.(h.fileId, h) ?? null} />
            {h.projectId === null && <span className="text-label-sm text-foreground/65">{t('specs.knowledge.search.orgFile')}</span>}
            {h.replacedBy && <span className="min-w-0 break-words rounded-full border border-border px-2 py-0.5 text-label-sm" data-knowledge-hit-replaced="">{t('specs.knowledge.copies.replacedBy', { name: h.replacedBy.name })}</span>}
            {h.documentState && !h.replacedBy && <StateBadge mark={h.documentState} />}
            {h.trust && h.trust !== 'working' && <TrustBadge level={h.trust} />}
            {h.validity && <ValidityBadge mark={h.validity} />}
            {h.match === 'meaning' && <span className="text-label-sm text-foreground/65" data-knowledge-hit-meaning="">{t('specs.knowledge.search.byMeaning')}</span>}
          </span>
          {h.folderPath.length > 0 && (
            <span className="break-words text-label-sm text-foreground/70" data-knowledge-hit-folder="">
              {t('specs.knowledge.folders.in', { path: h.folderPath.join(' / ') })}
            </span>
          )}
          {h.headingPath.length > 0 && (
            <span className="break-words text-label-sm text-foreground/70" data-knowledge-hit-path="">
              {h.headingPath.join(' › ')}
            </span>
          )}
          <p className="whitespace-pre-line break-words text-label-sm" data-knowledge-hit-snippet="">{passageWords(h)}</p>
          <ReadingNoteLine name={h.name} report={h.readingReport} />
          <HitSource hit={h} />
        </li>
      ))}
    </ol>
  )
}

/** A question that can stand in a file's name: `Budget 2026`, `"Tariffs 2026.xlsx"`; the empty string when it is too long for one. */
export function askedName(query: string): string {
  const name = query.trim().replace(/^["“„]+|["”“]+$/g, '').trim()
  return name.length > KNOWLEDGE_NAME_MAX_CHARS ? '' : name
}

/** The files whose name has the words of the question. The search itself reads what is in the files, not what they are called. */
export function NamedFiles({ files, hrefOf }: { files: ReadonlyArray<{ id: string; name: string }>; hrefOf?: TextHref | null }) {
  const { t } = useTranslation()
  if (files.length === 0) return null
  return (
    <section className="flex flex-col gap-1 text-label-sm" aria-label={t('specs.knowledge.search.named')} data-knowledge-named="">
      <p className="text-foreground/70">{t('specs.knowledge.search.named')}</p>
      <ul className="flex flex-col gap-1">
        {files.map((f) => (
          <li key={f.id} data-knowledge-named-file={f.id}>
            <HitName hit={f} href={hrefOf?.(f.id) ?? null} />
          </li>
        ))}
      </ul>
    </section>
  )
}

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
type SearchState = { status: 'idle' } | { status: 'searching'; query: string } | { status: 'done'; query: string; hits: KnowledgeHit[]; named: Awaited<ReturnType<FindFiles>>; notChecked: readonly string[] } | { status: 'error'; query: string; problem: SpecsProblem }

/** KB-2: how often the organisation's page reads its folders and files again (a project's follows its event stream). */
export const KNOWLEDGE_REFRESH_MS = 30_000

const byName = (a: KnowledgeFile, b: KnowledgeFile) => (a.name === b.name ? a.id.localeCompare(b.id) : a.name < b.name ? -1 : 1)

/** `rows` with `changed` put in (new ones added in name order). */
function merged(rows: readonly KnowledgeFile[], changed: readonly KnowledgeFile[]): KnowledgeFile[] {
  const byId = new Map(rows.map((f) => [f.id, f]))
  for (const f of changed) byId.set(f.id, f)
  return [...byId.values()].sort(byName)
}

/** KB-2: the address's parameter naming the folder shown. */
const FOLDER_PARAM = 'folder'

/** The folder the address names (`?folder=<id>`), or null for All files (and for anything that is not an id). */
function folderInAddress(): string | null {
  if (typeof window === 'undefined') return null
  const id = new URLSearchParams(window.location.search).get(FOLDER_PARAM)
  return id && Id.safeParse(id).success ? id.toLowerCase() : null
}

export function KnowledgePanel({ scope, canManage, client, uploadDeps, orgSlug, canErase = false, canApprove = false, onErased, onShowRemoved, reread = 0, part = false, guest = false }: KnowledgePanelProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [list, setList] = useState<ListState>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map())
  const [progress, setProgress] = useState<KnowledgeUploadProgress | null>(null)
  const { announcement, setAnnouncement, announceNews } = useAnnouncement()
  const [actionProblem, setActionProblem] = useState<SpecsProblem | null>(null)
  const [leftOut, setLeftOut] = useState<{ problems: SpecsProblem[]; others: boolean }>({ problems: [], others: false })
  /** The files of the last upload. */
  const [addedIds, setAddedIds] = useState<ReadonlySet<string>>(new Set())
  const [erasing, setErasing] = useState<KnowledgeFile | null>(null)
  const [erasedName, setErasedName] = useState<string | null>(null)
  const erasedNote = useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = useState<{ fileId: string; versions: KnowledgeVersion[] | null } | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busyFile, setBusyFile] = useState<string | null>(null)
  const [openingFile, setOpeningFile] = useState<string | null>(null)
  const [describing, setDescribing] = useState<{ fileId: string; error: string | null } | null>(null)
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
  // DSI-6: the file a person decides about, how many wait, and whether only those are listed
  const [deciding, setDeciding] = useState<KnowledgeFile | null>(null)
  // DRD-8: the file whose pictures are open
  const [looking, setLooking] = useState<KnowledgeFile | null>(null)
  // DRD-14: the picked files that wait for the word that everyone agreed, and the meeting whose speakers are named
  const [agreeing, setAgreeing] = useState<PickedFile[] | null>(null)
  const [namingSpeakers, setNamingSpeakers] = useState<KnowledgeFile | null>(null)
  // REG-2: the groups of near-copies are open, with the two files to compare when a row's question asked for that
  const [copiesOpen, setCopiesOpen] = useState<{ comparing: { from: KnowledgeCopy; to: KnowledgeCopy } | null } | null>(null)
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
  // KB-2: the place's folders (null until read, or when they could not be), the folder shown (null: All files), and a
  // file's open Move… form
  const [folders, setFolders] = useState<KnowledgeFolder[] | null>(null)
  // KB-2: the folder shown is in the address (`?folder=<id>`), so a reload, Back and a shared link show it again
  const [folderId, setFolderId] = useState<string | null>(folderInAddress)
  const [moving, setMoving] = useState<{ fileId: string; error: string | null } | null>(null)
  /** KB-2: a folder just made or moved, which the tree opens its parents to show. */
  const [reveal, setReveal] = useState<{ folderId: string } | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const filesList = useRef<HTMLUListElement>(null)
  const filesRef = useRef<KnowledgeFile[]>([])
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
  const loadUndecided = useCallback(async () => {
    if (!canManage) return
    const query = { limit: 100, personalData: 'undecided' as const }
    try {
      const page = projectId === null ? await client.call('specs.knowledge.org.list', { params: { orgId }, query }) : await client.call('specs.knowledge.project.list', { params: { orgId, projectId }, query })
      setUndecided({ count: page.items.length, more: page.nextCursor !== null })
      if (page.items.length === 0) setUndecidedOnly(false)
    } catch {
      // the list works without it
    }
  }, [client, orgId, projectId, canManage])

  const loadFolders = useCallback(async () => {
    if (part) return null
    try {
      const answer = projectId === null ? await client.call('specs.knowledge.org.folders.list', { params: { orgId } }) : await client.call('specs.knowledge.project.folders.list', { params: { orgId, projectId } })
      setFolders(orderFolders(answer.folders))
      return answer.folders
    } catch {
      // the list still works without its folders
      return null
    }
  }, [client, orgId, projectId, part])

  useEffect(() => {
    void loadFolders()
    void loadUndecided()
  }, [loadFolders, loadUndecided, round])

  // the folder shown was deleted (here or by someone else), or the address named one that is not here: All files
  useEffect(() => {
    if (folderId !== null && folders !== null && !folders.some((f) => f.id === folderId)) setFolderId(null)
  }, [folders, folderId])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (folderId === null) url.searchParams.delete(FOLDER_PARAM)
    else url.searchParams.set(FOLDER_PARAM, folderId)
    const next = `${url.pathname}${url.search}${url.hash}`
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, '', next)
  }, [folderId])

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
    readAgain(listQuery, () => filesRef.current.length).then(
      (page) => {
        if (read !== reads.current) return
        // the event of an upload comes at once: what was just added stays, though its name stands on a later page
        const kept = onLaterPages(page, filesRef.current, keptRef.current)
        setList((l) => (l.status === 'ready' && !l.loadingMore ? { status: 'ready', files: merged(page.items, kept), nextCursor: page.nextCursor, loadingMore: false } : l))
        if (kept.length > 0) void rereadFiles(kept)
      },
      () => undefined,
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

  useEffect(() => {
    let live = true
    const named = guest && projectId !== null
      ? loadProjectPeople(client, orgId, projectId).then((people) => people.map((p) => [p.userId, p.displayName ?? ''] as const))
      : loadOrgPeople(client, orgId).then(({ people }) => people.map((p) => [p.userId, p.displayName || p.email || ''] as const))
    named.then(
      (people) => live && setNames(new Map(people)),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, orgId, projectId, guest])

  const files = list.status === 'ready' ? list.files : []
  filesRef.current = files
  keptRef.current = shown ? new Set([...addedIds, shown.fileId]) : addedIds
  const working = stillWorking(files)
  // DRD-14: a meeting takes long: while nothing else is on its way, the list is read again less often
  const onlyMeetings = working && files.every((f) => !stillWorking([f]) || isBeingWrittenDown(f))
  // REG-2: read again when a file came, went, was read again or stopped counting
  const { data: copies, reload: reloadCopies, decide: decideCopies } = useCopies(client, orgId, projectId, !part)
  const statesOn = useFlag(KNOWLEDGE_STATES_FLAG, orgId)
  const labelsOn = useFlag(KNOWLEDGE_LABELS_FLAG, orgId)
  const trustOn = useFlag(KNOWLEDGE_TRUST_FLAG, orgId)
  const recordingsOn = useFlag(KNOWLEDGE_RECORDINGS_FLAG, orgId)
  const eraseOn = useFlag('specs.knowledge_removals', orgId) && canErase
  const withdrawalsOn = useFlag(KNOWLEDGE_WITHDRAWALS_FLAG, orgId)
  const validityOn = useFlag(KNOWLEDGE_VALIDITY_FLAG, orgId)
  const ownersOn = useFlag(KNOWLEDGE_OWNERS_FLAG, orgId)
  // TRC-2: an earlier version beside the one of now
  const changesOn = useFlag('specs.source_changes', orgId)
  const path = useShellPath()
  const hrefOf: TextHref | null = useFlag(KNOWLEDGE_PASSAGES_FLAG, orgId) ? (fileId, place) => knowledgeFileHref(path, fileId, place) : null
  const [comparedVersion, setComparedVersion] = useState<{ file: KnowledgeFile; version: number } | null>(null)
  const filesKey = files.map((f) => `${f.id}:${f.status}:${f.currentVersion}:${f.replacedBy?.id ?? ''}`).join(' ')
  const filesRead = useRef<string | null>(null)
  useEffect(() => {
    if (list.status !== 'ready') return
    if (filesRead.current !== null && filesRead.current !== filesKey) void reloadCopies()
    filesRead.current = filesKey
  }, [list.status, filesKey, reloadCopies])
  const questions = useMemo(() => (canManage ? questionsOf(copies) : new Map<string, CopyQuestion>()), [copies, canManage])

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

  async function loadMore() {
    if (list.status !== 'ready' || !list.nextCursor || list.loadingMore) return
    const before = list
    setList({ ...before, loadingMore: true })
    try {
      const page = await listQuery(before.nextCursor!)
      setList({ status: 'ready', files: merged(before.files, page.items), nextCursor: page.nextCursor, loadingMore: false })
    } catch (error) {
      setList({ ...before, loadingMore: false })
      setActionProblem(knowledgeProblem(error))
    }
  }

  /** The same file can be picked again. */
  function forgetPick() {
    if (picker.current) picker.current.value = ''
  }

  function pickProblem(reason: KnowledgePickReason, name: string): SpecsProblem {
    const key = reason === 'type' && recordingsOn ? 'specs.knowledge.recordings.errors.type' : PICK_KEYS[reason]
    return { key, values: { name, max: KNOWLEDGE_FILES_PER_REQUEST, size: sizeWords(KNOWLEDGE_IMAGE_MAX_BYTES, locale) } }
  }

  /** What cannot be sent is named and the rest goes on. DRD-14: a pick with a recording waits until the person said that everyone in it agreed. */
  function pick(picked: PickedFile[]) {
    if (picked.length === 0) return
    setActionProblem(null)
    // files dropped while others are on their way: what is said of those stays, and these are refused with a sentence
    if (!progress) setLeftOut({ problems: [], others: false })
    let taken: PickedFile[] = []
    try {
      const sorted = sortPick(picked, { recordings: recordingsOn, uploading: progress !== null })
      taken = sorted.taken
      setLeftOut({ problems: sorted.refused.map(({ file, reason }) => pickProblem(reason, file.name)), others: taken.length > 0 })
    } catch (error) {
      if (!(error instanceof KnowledgePickError)) throw error
      setActionProblem(pickProblem(error.reason, ''))
      if (error.reason === 'busy') {
        // the upload that runs goes on, so it did not fail: only these files were not taken
        setAnnouncement(t(PICK_KEYS.busy))
        return
      }
    }
    if (taken.length === 0) {
      setAnnouncement(t('specs.knowledge.announce.uploadFailed'))
      forgetPick()
    } else if (recordingsOn && taken.some((f) => recordingTypeOf(f))) setAgreeing(taken)
    else void upload(taken)
  }

  async function upload(picked: PickedFile[], recordingsAgreed = false) {
    if (picked.length === 0 || progress) return
    setActionProblem(null)
    setAnnouncement(t('specs.knowledge.announce.uploading', { count: picked.length }))
    try {
      const unconfirmed: KnowledgeFile[] = []
      const added = await uploadKnowledgeFiles({ client, ...uploadDeps }, scope, picked, {
        onProgress: setProgress,
        onRefused: (file, error) => setLeftOut((l) => ({ ...l, problems: [...l.problems, refusedFileProblem(error, file, locale)] })),
        onUnconfirmed: (file) => unconfirmed.push(file),
        folderId,
        recordingsAgreed,
      })
      setLeftOut((l) => ({ ...l, others: added.length > 0 }))
      const reserved = [...added, ...unconfirmed]
      setAddedIds(new Set(reserved.map((f) => f.id)))
      // a new version of a file of another folder keeps its folder: only the files of the folder shown join the list
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, reserved.filter((f) => folderId === null || f.folderId === folderId)) } : l))
      if (folderId !== null) void loadFolders()
      if (unconfirmed.length) {
        const values = { names: unconfirmed.map((f) => f.name).join(', ') }
        setActionProblem({ key: 'specs.knowledge.errors.uploadUnconfirmed', values })
        setAnnouncement(t('specs.knowledge.errors.uploadUnconfirmed', values))
      } else setAnnouncement(added.length > 0 ? t('specs.knowledge.announce.uploaded', { count: added.length }) : t('specs.knowledge.announce.uploadFailed'))
    } catch (error) {
      if (error instanceof KnowledgePickError) setActionProblem(pickProblem(error.reason, picked[error.index]?.name ?? ''))
      else setActionProblem(recordingUploadProblem(error, picked, locale))
      setAnnouncement(t('specs.knowledge.announce.uploadFailed'))
    } finally {
      setProgress(null)
      forgetPick()
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    if (!canManage) return
    pick([...event.dataTransfer.files])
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

  /** KB-3: a note written before KB-3 gets its document, then its page opens (once: a second press waits). */
  async function open(file: KnowledgeFile) {
    if (openingFile || !orgSlug) return
    setOpeningFile(file.id)
    setActionProblem(null)
    try {
      const answer = await client.call('specs.knowledge.document', { params: { orgId, fileId: file.id } })
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [answer.file]) } : l))
      navigateShell(knowledgeNotePath(orgSlug, answer.document.id))
    } catch (error) {
      setActionProblem(knowledgeProblem(error))
    } finally {
      setOpeningFile(null)
    }
  }

  async function retry(file: KnowledgeFile) {
    // Conversion retry needs stored bytes. A rejected manual upload needs a fresh file pick.
    if (file.failedReason === 'upload_rejected' && !file.source && file.kind === 'file') {
      if (!progress) picker.current?.click()
      return
    }
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      const answer = await client.call('specs.knowledge.retry', { params: { orgId, fileId: file.id } })
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [answer.file]) } : l))
      setAnnouncement(t('specs.knowledge.announce.retried', { name: file.name }))
    } catch (error) {
      setActionProblem(knowledgeProblem(error))
    } finally {
      setBusyFile(null)
    }
  }

  async function describe(file: KnowledgeFile, text: string) {
    if (busyFile) return
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      const answer = await client.call('specs.knowledge.update', { params: { orgId, fileId: file.id }, body: { description: text === '' ? null : text } })
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [answer.file]) } : l))
      setDescribing(null)
      setAnnouncement(t(text === '' ? 'specs.knowledge.announce.descriptionRemoved' : 'specs.knowledge.announce.described', { name: file.name }))
    } catch (error) {
      const problem = knowledgeProblem(error)
      if (problem.gone) {
        setDescribing(null)
        setActionProblem(problem)
      } else {
        setDescribing({ fileId: file.id, error: t(problem.key, problem.values) })
      }
    } finally {
      setBusyFile(null)
    }
  }

  /** KB-3: another name for a file or a note; a note's title in the editor follows. */
  async function rename(file: KnowledgeFile, name: string): Promise<string | null> {
    if (busyFile) return null
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      const answer = await client.call('specs.knowledge.update', { params: { orgId, fileId: file.id }, body: { name } })
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [answer.file]) } : l))
      setAnnouncement(t('specs.knowledge.announce.renamed', { before: file.name, name: answer.file.name }))
      return null
    } catch (error) {
      const problem = knowledgeProblem(error)
      if (problem.gone) {
        setActionProblem(problem)
        refreshQuietly()
      }
      return t(problem.key, problem.values)
    } finally {
      setBusyFile(null)
    }
  }

  /** LNG-2: the language the file is searched in, or null for the languages found. */
  async function chooseLanguage(file: KnowledgeFile, language: KnowledgeLanguage | null): Promise<string | null> {
    if (busyFile) return null
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      const answer = await client.call('specs.knowledge.update', { params: { orgId, fileId: file.id }, body: { language } })
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [answer.file]) } : l))
      setAnnouncement(language === null ? t('specs.knowledge.announce.languageFound', { name: file.name }) : t('specs.knowledge.announce.language', { name: file.name, language: formatLanguageName(language, { locale }) }))
      return null
    } catch (error) {
      const problem = knowledgeProblem(error)
      if (problem.gone) {
        setActionProblem(problem)
        refreshQuietly()
      }
      return t(problem.key, problem.values)
    } finally {
      setBusyFile(null)
    }
  }

  /** REG-3: what a person says the file is. */
  async function sayState(file: KnowledgeFile, body: KnowledgeStateBody): Promise<string | null> {
    if (busyFile) return null
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      const answer = await client.call('specs.knowledge.state.set', { params: { orgId, fileId: file.id }, body })
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [answer.file]) } : l))
      // the groups of near-copies say which file counts, too; and the one that counts now is not replaced any more
      if (answer.file.replacedBy?.id !== file.replacedBy?.id) void reloadCopies()
      const also = alsoChanged(filesRef.current, answer.file)
      if (also.length > 0) await rereadFiles(also)
      setAnnouncement(t(DONE_KEYS[body.state ?? 'undone'], { name: file.name }))
      return null
    } catch (error) {
      const problem = knowledgeProblem(error)
      if (problem.gone) {
        setActionProblem(problem)
        refreshQuietly()
      }
      return t(problem.key, problem.values)
    } finally {
      setBusyFile(null)
    }
  }

  /** SRC-15: the labels a person can give a file. */
  async function readLabels(): Promise<KnowledgeLabelList | { problem: string }> {
    try {
      return await client.call('specs.knowledgeLabels.list', { params: { orgId } })
    } catch (error) {
      const problem = labelProblem(error)
      return { problem: t(problem.key, problem.values) }
    }
  }

  /** SRC-15: gives a file a label, or takes away the one a person gave it. */
  async function sayLabel(file: KnowledgeFile, labelId: string | null, takesContentsOf?: number): Promise<LabelGiven> {
    if (busyFile) return 'done'
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      const { file: now } = await client.call('specs.knowledgeLabels.setOnFile', { params: { orgId, fileId: file.id }, body: { labelId, ...(takesContentsOf !== undefined ? { takesContentsOf } : {}) } })
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [now]) } : l))
      setAnnouncement(t(labelId === null ? 'specs.knowledge.labels.done.taken' : 'specs.knowledge.labels.done.given', { name: file.name }))
      // its text and the files attached to it go in a moment
      if (takesContentsOf !== undefined) setTimeout(refreshQuietly, KNOWLEDGE_POLL_MS)
      return 'done'
    } catch (error) {
      const takes = takesContents(error)
      if (takes !== null) return { takes }
      const problem = labelProblem(error)
      if (problem.gone) {
        setActionProblem(problem)
        refreshQuietly()
      }
      return { problem: t(problem.key, problem.values) }
    } finally {
      setBusyFile(null)
    }
  }

  /** SRC-16: how much a file counts; null: as its source has it. */
  async function sayTrust(file: KnowledgeFile, level: KnowledgeTrustLevel | null): Promise<string | null> {
    if (busyFile) return null
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      const answer = await client.call('specs.knowledge.trust.set', { params: { orgId, fileId: file.id }, body: { level } })
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [answer.file]) } : l))
      setAnnouncement(t('specs.knowledge.trust.done.file', { name: file.name, level: t(LEVELS[answer.file.trust?.level ?? 'working'].name) }))
      return null
    } catch (error) {
      const problem = knowledgeProblem(error)
      // the form goes when the file is gone or no longer theirs to change: the words stay above the list
      if (problem.gone || problem.key === 'specs.knowledge.trust.refused') {
        setActionProblem(problem)
        refreshQuietly()
      }
      return t(problem.key, problem.values)
    } finally {
      setBusyFile(null)
    }
  }

  /** TRC-5: who keeps a file, or that what a person said does not count any more. */
  async function sayOwner(file: KnowledgeFile, body: KnowledgeOwnerBody): Promise<string | null> {
    if (busyFile) return null
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      const { file: now } = await client.call('specs.knowledge.owner.set', { params: { orgId, fileId: file.id }, body })
      const goes = unownedOnly && now.owner !== undefined && hasOwner(now.owner)
      setList((l) => (l.status === 'ready' ? { ...l, files: goes ? l.files.filter((f) => f.id !== now.id) : merged(l.files, [now]) } : l))
      setAnnouncement(t(body.owner ? 'specs.knowledge.owner.done.saved' : 'specs.knowledge.owner.done.undone', { name: file.name }))
      return null
    } catch (error) {
      if (ownerRefused(error)) return t('specs.knowledge.owner.noRole')
      const problem = knowledgeProblem(error)
      if (problem.gone) {
        setActionProblem(problem)
        refreshQuietly()
      }
      return t(problem.key, problem.values)
    } finally {
      setBusyFile(null)
    }
  }

  /** TRC-4: from which and until which day a file holds, or that what a person said does not count any more. */
  async function sayDays(file: KnowledgeFile, body: KnowledgeValidityBody): Promise<string | null> {
    if (busyFile) return null
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      const answer = await client.call('specs.knowledge.validity.set', { params: { orgId, fileId: file.id }, body })
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [answer.file]) } : l))
      setAnnouncement(t(body.validity ? 'specs.knowledge.validity.done.saved' : 'specs.knowledge.validity.done.undone', { name: file.name }))
      return null
    } catch (error) {
      const problem = knowledgeProblem(error)
      if (problem.gone) {
        setActionProblem(problem)
        refreshQuietly()
      }
      return t(problem.key, problem.values)
    } finally {
      setBusyFile(null)
    }
  }

  /** TRC-3: what a person says of an uploaded file: it is withdrawn, or counts again. */
  async function sayWithdrawn(file: KnowledgeFile, body: KnowledgeMarkWithdrawnBody): Promise<string | null> {
    if (busyFile) return null
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      const answer = await client.call('specs.knowledge.withdrawal.set', { params: { orgId, fileId: file.id }, body })
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [answer.file]) } : l))
      setAnnouncement(t(body.withdrawn ? 'specs.knowledge.withdrawn.done.withdrawn' : 'specs.knowledge.withdrawn.done.countsAgain', { name: file.name }))
      return null
    } catch (error) {
      const problem = knowledgeProblem(error)
      if (problem.gone) {
        setActionProblem(problem)
        refreshQuietly()
      }
      return t(problem.key, problem.values)
    } finally {
      setBusyFile(null)
    }
  }

  /** The files of this page's list by a part of their name: a project's file is replaced by one of the project or of the organisation. */
  const findFiles = useCallback<FindFiles>(
    async (query) => {
      const page = { query, limit: 8 }
      const lists = await Promise.all([
        client.call('specs.knowledge.org.list', { params: { orgId }, query: projectId === null ? page : { ...page, inProject: projectId } }),
        ...(projectId === null ? [] : [client.call('specs.knowledge.project.list', { params: { orgId, projectId }, query: page })]),
      ])
      return lists.reverse().flatMap((l) => l.items.filter((f) => f.status === 'ready').map((f) => ({ id: f.id, name: f.name })))
    },
    [client, orgId, projectId],
  )

  /** DRD-13: the file is read with its password; the list is read again until it is known what became of it. */
  async function unlock(file: KnowledgeFile, password: string): Promise<string | null> {
    if (busyFile) return null
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      const answer = await client.call('specs.knowledge.unlock', { params: { orgId, fileId: file.id }, body: { version: file.currentVersion, password } })
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [answer.file]) } : l))
      setAnnouncement(t('specs.knowledge.announce.unlocking', { name: file.name }))
      // the form is gone: its row has the focus
      setShown({ fileId: file.id })
      return null
    } catch (error) {
      const problem = knowledgeProblem(error)
      if (problem.gone) setActionProblem(problem)
      if (problem.gone || codeOf(error) === 'conflict') refreshQuietly()
      return t(problem.key, problem.values)
    } finally {
      setBusyFile(null)
    }
  }

  /** DSI-6: a decision was made: the file as it is now, or gone. */
  function decided(name: string, file: KnowledgeFile | null, fileId: string, words: string) {
    setDeciding(null)
    setList((l) => {
      if (l.status !== 'ready') return l
      const waits = file?.personalData?.state === 'held' || file?.personalData?.state === 'listed'
      return { ...l, files: file && (!undecidedOnly || waits) ? merged(l.files, [file]) : l.files.filter((f) => f.id !== fileId) }
    })
    if (expanded?.fileId === fileId) setExpanded(null)
    setAnnouncement(t(words, { name }))
    void loadUndecided()
  }

  async function discardVersion(file: KnowledgeFile, version: number) {
    if (busyFile) return
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      const answer = await client.call('specs.knowledge.personalData.decide', { params: { orgId, fileId: file.id }, body: { decision: 'discard', version } })
      decided(file.name, answer.file, file.id, 'specs.personalData.announce.versionDeleted')
    } catch (error) {
      setActionProblem(knowledgeProblem(error))
    } finally {
      setBusyFile(null)
    }
  }

  /** DRD-14: the recording goes, and its text stays. */
  async function deleteRecording(file: KnowledgeFile) {
    if (busyFile) return
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      await client.call('specs.knowledge.recording.delete', { params: { orgId, fileId: file.id } })
      setAnnouncement(t('specs.knowledge.recordings.announce.deleted', { name: file.name }))
    } catch (error) {
      setActionProblem(speakersProblem(error))
    } finally {
      setBusyFile(null)
    }
    await rereadFiles([file])
  }

  async function remove(file: KnowledgeFile) {
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      await client.call('specs.knowledge.delete', { params: { orgId, fileId: file.id } })
      setList((l) => (l.status === 'ready' ? { ...l, files: l.files.filter((f) => f.id !== file.id) } : l))
      if (file.folderId !== null) void loadFolders()
      if (expanded?.fileId === file.id) setExpanded(null)
      setAnnouncement(t('specs.knowledge.announce.deleted', { name: file.name }))
      if (file.personalData) void loadUndecided()
    } catch (error) {
      setActionProblem(knowledgeProblem(error))
    } finally {
      setBusyFile(null)
      setConfirming(null)
    }
  }

  /** SRC-19: the file is gone with everything that went with it; the list of removed files says where its words still stand. */
  function erased(file: KnowledgeFile, fileIds: readonly string[]) {
    setErasing(null)
    setConfirming(null)
    setActionProblem(null)
    setList((l) => (l.status === 'ready' ? { ...l, files: l.files.filter((f) => !fileIds.includes(f.id)) } : l))
    if (expanded && fileIds.includes(expanded.fileId)) setExpanded(null)
    setErasedName(file.name)
    void loadFolders()
    void loadUndecided()
    onErased?.()
  }
  // the row with the focus is gone: the message with the way to the list has it
  useEffect(() => {
    if (erasedName !== null) erasedNote.current?.focus()
  }, [erasedName])

  /** REG-2: says which near-copy counts, and shows it on the rows of the files it is about. */
  async function decideCopy(file: Pick<KnowledgeFile, 'id'>, body: KnowledgeCopiesBody) {
    const group = copies?.groups.find((g) => g.files.some((f) => f.id === file.id))
    await decideCopies(file, body)
    const about = new Set([file.id, ...(group?.files.map((f) => f.id) ?? [])])
    const listed = filesRef.current.filter((f) => about.has(f.id)).slice(0, KNOWLEDGE_COPY_FILES_MAX)
    if (listed.length > 0) await rereadFiles(listed)
  }

  /** The same from a file's own row, which says what became of it. */
  async function decideOnRow(file: KnowledgeFile, body: KnowledgeCopiesBody, words: string) {
    if (busyFile) return
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      await decideCopy(file, body)
      setAnnouncement(t(words, { name: file.name }))
    } catch (error) {
      setActionProblem(knowledgeProblem(error))
    } finally {
      setBusyFile(null)
    }
  }

  function answerCopy(file: KnowledgeFile, { group, file: copy }: CopyQuestion, replaces: boolean) {
    void (replaces
      ? decideOnRow(file, { decision: 'only_this', others: replacedIf(group, copy) }, 'specs.knowledge.copies.done.chosen')
      : decideOnRow(file, { decision: 'this_too', others: othersOf(group, copy) }, 'specs.knowledge.copies.done.both'))
  }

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
    return { ok: false, message: t(problem.key, problem.values) }
  }
  const folderName = (id: string | null) => (id === null ? t('specs.knowledge.folders.all') : (folders?.find((f) => f.id === id)?.name ?? ''))

  /** KB-2: files a file in a folder (null: out of every folder), by its Move… form or a drop on the tree. */
  async function fileInto(fileId: string, to: string | null): Promise<FolderOutcome> {
    const file = filesRef.current.find((f) => f.id === fileId)
    if (file?.folderId === to || busyFile) return { ok: true }
    setBusyFile(fileId)
    setActionProblem(null)
    try {
      const answer = await client.call('specs.knowledge.update', { params: { orgId, fileId }, body: { folderId: to } })
      // in a folder's view a file filed elsewhere leaves the list
      setList((l) => (l.status === 'ready' ? { ...l, files: folderId === null || answer.file.folderId === folderId ? merged(l.files, [answer.file]) : l.files.filter((f) => f.id !== fileId) } : l))
      setMoving(null)
      const path = folderPath(folders ?? [], to).join(' / ')
      setAnnouncement(to === null ? t('specs.knowledge.folders.announce.unfiled', { name: answer.file.name }) : t('specs.knowledge.folders.announce.filed', { name: answer.file.name, folder: path }))
      void loadFolders()
      return { ok: true }
    } catch (error) {
      const outcome = refused(error)
      if (moving?.fileId === fileId) setMoving({ fileId, error: outcome.ok ? null : outcome.message })
      else setActionProblem(knowledgeProblem(error))
      // the folder or the file may be gone: read them again
      refreshQuietly()
      return outcome
    } finally {
      setBusyFile(null)
    }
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

  async function renameFolder(id: string, name: string): Promise<FolderOutcome> {
    try {
      const answer = await client.call('specs.knowledge.folders.update', { params: { orgId, folderId: id }, body: { name } })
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
      await client.call('specs.knowledge.folders.delete', { params: { orgId, folderId: id } })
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

  async function runSearch(event: FormEvent) {
    event.preventDefault()
    const q = query.trim()
    if (!q || projectId === null) return
    setSearch({ status: 'searching', query: q })
    try {
      const name = askedName(q)
      const [answer, named] = await Promise.all([
        client.call('specs.knowledge.search', { params: { orgId, projectId }, query: { q } }),
        // the passages are the answer: without the names it is still one
        name ? findFiles(name).catch(() => []) : [],
      ])
      setSearch({ status: 'done', query: q, hits: answer.hits, named, notChecked: answer.notChecked ?? [] })
      setAnnouncement(t('specs.knowledge.search.results', { count: answer.hits.length }))
    } catch (error) {
      setSearch({ status: 'error', query: q, problem: knowledgeProblem(error) })
    }
  }

  const openComparison = (question: CopyQuestion) => {
    const [from, to] = olderFirst(question.file, question.chosen)
    setCopiesOpen({ comparing: { from, to } })
  }
  const rowQuestion = (file: KnowledgeFile) => {
    const question = questions.get(file.id)
    if (!question) return {}
    return { question, onAnswer: (replaces: boolean) => answerCopy(file, question, replaces), onCompareCopies: () => openComparison(question) }
  }

  const addedBy = useMemo(() => (file: KnowledgeFile) => addedByWords(file, names, t), [names, t])
  const person = useCallback((userId: string | null) => (userId === null ? t('specs.knowledge.deletedUser') : names.get(userId) || t('specs.knowledge.someone')), [names, t])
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
    setConfirming(null)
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
          <form role="search" className="flex flex-wrap items-center gap-2" onSubmit={(e) => void runSearch(e)}>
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
            <PrimaryButton type="submit" disabled={search.status === 'searching'} data-knowledge-search-submit="">
              {t('specs.knowledge.search.submit')}
            </PrimaryButton>
          </form>
          {search.status === 'searching' && <p role="status" className="text-label-sm text-foreground/70">{t('specs.knowledge.search.searching')}</p>}
          {search.status === 'done' && <NamedFiles files={search.named} hrefOf={hrefOf} />}
          {search.status === 'done' && <SearchHits hits={search.hits} query={search.query} hrefOf={hrefOf} />}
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
            <p className={orgSettings ? 'text-label font-medium' : 'text-label-sm'} id={`${id}-drop-hint`}>{t('specs.knowledge.add.drop', { max: KNOWLEDGE_FILES_PER_REQUEST })}</p>
            <p className={orgSettings ? 'text-balance text-label-sm leading-relaxed text-secondary' : 'text-label-sm text-foreground/70'}>{t('specs.knowledge.add.types')}{recordingsOn && ` ${t('specs.knowledge.recordings.add')}`}</p>
            {shownFolder && (
              <p className="break-words text-label-sm font-medium" data-knowledge-adding-to="">
                {t('specs.knowledge.folders.addingTo', { folder: folderPath(folders ?? [], shownFolder.id).join(' / ') })}
              </p>
            )}
            <input
              ref={picker}
              type="file"
              multiple
              accept={recordingsOn ? `${KNOWLEDGE_ACCEPT},${RECORDINGS_ACCEPT}` : KNOWLEDGE_ACCEPT}
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => pick([...(e.target.files ?? [])])}
              data-knowledge-file-input=""
            />
            <div className={orgSettings ? 'mt-2 flex flex-wrap justify-center gap-2 max-sm:w-full max-sm:[&>button]:w-full' : 'flex flex-wrap gap-2'}>
              <PrimaryButton onClick={() => picker.current?.click()} disabled={progress !== null} aria-describedby={`${id}-drop-hint`} data-knowledge-choose="">
                {t('specs.knowledge.add.choose')}
              </PrimaryButton>
              <SecondaryButton onClick={() => setNoteOpen((o) => !o)} aria-expanded={noteOpen} aria-controls={`${id}-note`} data-knowledge-note-toggle="">
                {orgSettings && <NotebookPen className="mr-2 size-4" aria-hidden="true" />}
                {t('specs.knowledge.notes.new')}
              </SecondaryButton>
            </div>
            {progress && (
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

      <SpecsProblemNotice problem={actionProblem} {...(canManage && actionProblem?.key === 'specs.knowledge.errors.uploadUnconfirmed' ? { onRetry: () => picker.current?.click() } : {})} />
      <LeftOutFiles problems={leftOut.problems} others={leftOut.others && !actionProblem} />
      <AddedWithoutText files={files.filter((f) => addedIds.has(f.id) && isWithoutText(f))} onShow={(file) => void showFile(file)} />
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
            <SimilarFilesLine copies={copies} onOpen={() => setCopiesOpen({ comparing: null })} />
            {list.status === 'loading' && <SkeletonRows rows={4} label={t('specs.knowledge.loading')} />}
            {list.status === 'error' && <SpecsProblemNotice problem={list.problem} onRetry={() => setRound((r) => r + 1)} />}
            {list.status === 'ready' && files.length === 0 && (
              orgSettings ? <div className="my-auto" data-knowledge-empty=""><ListEmpty icon={Files} title={emptyLabel} /></div> : (
                <div className="flex flex-col items-center gap-2.5 rounded-lg border border-border bg-sunken px-4 py-6 text-center sm:py-7" data-knowledge-empty="">
                  <Files aria-hidden="true" className="size-9 rounded-lg bg-accent-tint p-2 text-accent" />
                  <p className="text-label-sm font-medium">{emptyLabel}</p>
                  {canManage && (
                    <SecondaryButton className="min-h-9 gap-2 !px-3 text-label-sm" onClick={() => picker.current?.click()} disabled={progress !== null} aria-describedby={`${id}-drop-hint`} data-knowledge-empty-choose="">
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
                    highlighted={file.id === shown?.fileId}
                    loadAttached={async () => (await client.call('specs.knowledge.get', { params: { orgId, fileId: file.id } })).attachments}
                    onShowFile={(ref) => void showFile(ref)}
                    loadReaders={async () => (await client.call('specs.knowledge.get', { params: { orgId, fileId: file.id } })).readers}
                    orgId={orgId}
                    {...(orgSlug ? { orgSlug } : {})}
                    textHref={hrefOf?.(file.id) ?? null}
                    onOpen={() => void open(file)}
                    opening={openingFile === file.id}
                    canManage={canManage}
                    locale={locale}
                    addedBy={addedBy(file)}
                    person={person}
                    onCorrected={() => void rereadFiles([file])}
                    expanded={expanded?.fileId === file.id}
                    versions={expanded?.fileId === file.id ? expanded.versions : null}
                    confirmingDelete={confirming === file.id}
                    busy={busyFile === file.id}
                    describing={describing?.fileId === file.id}
                    describeError={describing?.fileId === file.id ? describing.error : null}
                    onDescribe={() => setDescribing({ fileId: file.id, error: null })}
                    onSaveDescription={(text) => void describe(file, text)}
                    onCancelDescribe={() => setDescribing(null)}
                    onToggleVersions={() => void toggleVersions(file)}
                    {...(changesOn ? { onCompareVersion: (version: number) => setComparedVersion({ file, version }) } : {})}
                    onRetry={() => void retry(file)}
                    onAskDelete={() => setConfirming(file.id)}
                    onDelete={() => void remove(file)}
                    onCancelDelete={() => setConfirming(null)}
                    {...(eraseOn && erasable(file) ? { onEraseAsk: () => setErasing(file) } : {})}
                    folderPath={folderId === null && folders ? folderPath(folders, file.folderId) : null}
                    {...(folders ? { folders } : {})}
                    movingOpen={moving?.fileId === file.id}
                    moveError={moving?.fileId === file.id ? moving.error : null}
                    onAskMove={() => setMoving({ fileId: file.id, error: null })}
                    onMove={(to) => void fileInto(file.id, to)}
                    onCancelMove={() => setMoving(null)}
                    onRename={(name) => rename(file, name)}
                    onLanguage={(language) => chooseLanguage(file, language)}
                    {...(statesOn ? { onState: (body: KnowledgeStateBody) => sayState(file, body), findFiles } : {})}
                    canApprove={canApprove}
                    {...(labelsOn ? { label: { load: readLabels, onSet: (labelId: string | null, takesContentsOf?: number) => sayLabel(file, labelId, takesContentsOf) } } : {})}
                    {...(trustOn ? { onTrust: (level: KnowledgeTrustLevel | null) => sayTrust(file, level) } : {})}
                    {...(ownersOn ? { owners: { client, orgId, onSet: (body: KnowledgeOwnerBody) => sayOwner(file, body) } } : {})}
                    {...(validityOn ? { onDays: (body: KnowledgeValidityBody) => sayDays(file, body) } : {})}
                    {...(withdrawalsOn ? { onWithdraw: (body: KnowledgeMarkWithdrawnBody) => sayWithdrawn(file, body) } : {})}
                    onPassword={(password) => unlock(file, password)}
                    onNameSpeakers={() => setNamingSpeakers(file)}
                    onDeleteRecording={() => void deleteRecording(file)}
                    onDecide={() => setDeciding(file)}
                    {...(orgSlug ? { onPictures: () => setLooking(file) } : {})}
                    onDiscardVersion={(version) => void discardVersion(file, version)}
                    onCountAgain={() => void decideOnRow(file, { decision: 'counts' }, 'specs.knowledge.copies.done.counts')}
                    {...rowQuestion(file)}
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
      {agreeing && (
        <RecordingsAgreedDialog
          orgId={orgId}
          picked={agreeing}
          client={client}
          onAgreed={() => {
            const picked = agreeing
            setAgreeing(null)
            void upload(picked, true)
          }}
          onClose={() => {
            setAgreeing(null)
            forgetPick()
          }}
        />
      )}
      {namingSpeakers && (
        <SpeakersDialog
          orgId={orgId}
          file={namingSpeakers}
          client={client}
          people={[...new Set(names.values())]}
          onNamed={(file) => {
            setNamingSpeakers(null)
            setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [file]) } : l))
            setAnnouncement(t('specs.knowledge.recordings.announce.named', { name: file.name }))
          }}
          onClose={() => setNamingSpeakers(null)}
        />
      )}
      {looking && orgSlug && (
        <FilePicturesDialog
          orgId={orgId}
          orgSlug={orgSlug}
          file={looking}
          canManage={canManage}
          client={client}
          problemOf={knowledgeProblem}
          onClose={() => {
            setLooking(null)
            // its note counts the pictures that nobody described
            refreshQuietly()
          }}
          onGone={(problem) => {
            setLooking(null)
            setActionProblem(problem)
            refreshQuietly()
          }}
        />
      )}
      {copiesOpen && copies && (
        <SimilarFilesDialog
          client={client}
          orgId={orgId}
          projectId={projectId}
          copies={copies}
          locale={locale}
          decide={decideCopy}
          problemOf={knowledgeProblem}
          comparing={copiesOpen.comparing}
          onClose={() => setCopiesOpen(null)}
        />
      )}
      {erasing && (
        <LegalDeletionDialog
          orgId={orgId}
          file={erasing}
          client={client}
          onDeleted={(fileIds) => erased(erasing, fileIds)}
          onGone={(problem) => {
            setErasing(null)
            setConfirming(null)
            setActionProblem(problem)
            refreshQuietly()
          }}
          onClose={() => setErasing(null)}
        />
      )}
      {comparedVersion && <CompareVersionsDialog client={client} orgId={orgId} file={comparedVersion.file} version={comparedVersion.version} problemOf={knowledgeProblem} onClose={() => setComparedVersion(null)} />}
      {deciding && (
        <PersonalDataDialog
          orgId={orgId}
          file={deciding}
          client={client}
          locale={locale}
          problemOf={knowledgeProblem}
          onClose={() => setDeciding(null)}
          onDecided={(file, body) => decided(deciding.name, file, deciding.id, body.decision === 'discard' ? 'specs.personalData.announce.discarded' : body.hide.length > 0 ? 'specs.personalData.announce.hiding' : 'specs.personalData.announce.kept')}
          onGone={(problem) => {
            setDeciding(null)
            setActionProblem(problem)
            refreshQuietly()
          }}
        />
      )}
    </div>
  )
}
