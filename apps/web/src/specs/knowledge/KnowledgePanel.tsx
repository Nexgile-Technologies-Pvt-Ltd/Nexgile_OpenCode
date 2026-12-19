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
 * - each file's versions, newest first, with a download link per version (SAG-02's 302 to a 5-minute link);
 * - KB-1.3: Preview, for a Ready PDF, image, Markdown or HTML file, shows it under its row (KnowledgePreview.tsx);
 * - KB-3: a note opens in the Specs editor (**Open**, for everyone who reads it), where people write it together; a
 *   note written before KB-3 gets its document on the first open (`specs.knowledge.document`). A note that has a
 *   document shows when it was last changed instead of a size and version, and no Preview or versions: its history is
 *   in the editor;
 * - on a project's page, the search over its and the organisation's files, with the heading path and the snippet of
 *   each hit.
 *
 * Upload progress and each result are read out in a `polite` live region. Names, notes and snippets are text, never
 * HTML. The page never decides access: the server answers every request, and its error is worded with
 * `knowledgeProblem`.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_DESCRIPTION_MAX_CHARS, KNOWLEDGE_FILES_PER_REQUEST, KNOWLEDGE_IMAGE_MAX_BYTES, KNOWLEDGE_NOTE_MAX_BYTES, knowledgeNameProblem, type KnowledgeFile, type KnowledgeHit, type KnowledgeVersion, type PlatformClient } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { formatShortDateTime } from '../../settings/format'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { knowledgeNotePath } from '../paths'
import { navigateShell } from '../../shell/router'
import { loadOrgPeople } from '../org-people'
import type { SpecsProblem } from '../specs-errors'
import { KnowledgePreview, previewOffered } from './KnowledgePreview'
import { isImageFile, KNOWLEDGE_ACCEPT, KNOWLEDGE_PAGE, KNOWLEDGE_POLL_MS, knowledgeProblem, reasonWords, sizeWords, statusWords, stillWorking, type KnowledgeScope, type StatusTone } from './model'
import { KnowledgePickError, uploadKnowledgeFiles, type KnowledgePickReason, type KnowledgeUploadDeps, type KnowledgeUploadProgress, type PickedFile } from './upload'

export type KnowledgeClient = Pick<PlatformClient, 'call'>

/** The version's file through the person's session (`specs.knowledge.download`, a 302 to the stored copy). */
export function knowledgeDownloadPath(orgId: string, fileId: string, version: number): string {
  return `/api/v1/orgs/${encodeURIComponent(orgId)}/knowledge/${encodeURIComponent(fileId)}/versions/${version}/download`
}

/** The words for a pick refused before anything is sent. */
export const PICK_KEYS: Record<KnowledgePickReason, string> = {
  type: 'specs.knowledge.pick.type',
  empty: 'specs.knowledge.pick.empty',
  name: 'specs.knowledge.pick.name',
  count: 'specs.knowledge.pick.count',
  imageSize: 'specs.knowledge.pick.imageSize',
}

const TONES: Record<StatusTone, string> = {
  neutral: 'border-border text-foreground/70',
  busy: 'border-accent/40 text-foreground',
  good: 'border-success/40 text-success',
  bad: 'border-destructive/40 text-destructive',
}

export function StatusBadge({ status }: { status: KnowledgeFile['status'] }) {
  const { t } = useTranslation()
  const words = statusWords(status)
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-label-xs ${TONES[words.tone]}`} data-knowledge-status={status}>
      {t(words.key)}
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
  onRetry(): void
  onAskDelete(): void
  onDelete(): void
  onCancelDelete(): void
  /** DOC-4: the file a mention leads to (`?file=<id>` in the address), marked and scrolled into view. */
  highlighted?: boolean
  /** KB-3: the organisation's slug, for a note's page in the editor; without it a note has no Open. */
  orgSlug?: string
  /** KB-3: opens a note that has no document yet (its document is made first). */
  onOpen?(): void
  /** KB-3: that open is on its way. */
  opening?: boolean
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
      <p id={`${id}-hint`} className="text-label-sm text-foreground/60">
        {t('specs.knowledge.describe.hint', { used: text.length, max: KNOWLEDGE_DESCRIPTION_MAX_CHARS })}
      </p>
      {(over || p.error) && (
        <p id={`${id}-error`} role="alert" className="text-label-sm text-destructive" data-knowledge-describe-error="">
          {over ? t('specs.knowledge.describe.tooLong', { max: KNOWLEDGE_DESCRIPTION_MAX_CHARS }) : p.error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={p.busy || over} data-knowledge-describe-save="">
          {p.busy ? t('specs.knowledge.describe.saving') : t('specs.knowledge.describe.save')}
        </PrimaryButton>
        <SecondaryButton onClick={p.onCancel} disabled={p.busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

/** One file of the list. */
export function FileRow(p: FileRowProps) {
  const { t } = useTranslation()
  const id = useId()
  const reason = reasonWords(p.file)
  const image = isImageFile(p.file)
  const when = formatShortDateTime(p.file.updatedAt, p.locale) ?? ''
  // KB-1.3: the preview opens under the row; it is read again when the file gets a new version
  const [previewing, setPreviewing] = useState(false)
  // KB-3: a note written in the editor is read there, with its history
  const inEditor = p.file.kind === 'note' && p.file.documentId !== null
  const preview = previewOffered(p.file) && !inEditor
  return (
    <li
      className={`flex flex-col gap-2 px-3 py-3 ${p.highlighted ? 'bg-accent/10' : ''}`}
      data-knowledge-file={p.file.id}
      data-knowledge-file-status={p.file.status}
      {...(p.highlighted ? { 'data-knowledge-highlighted': '', tabIndex: -1, ref: (el: HTMLLIElement | null) => el?.scrollIntoView?.({ block: 'center' }) } : {})}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="min-w-0 break-all font-medium" data-knowledge-name="">{p.file.name}</span>
        <StatusBadge status={p.file.status} />
        {p.file.kind === 'note' && <span className="text-label-xs text-foreground/60">{t('specs.knowledge.note')}</span>}
      </div>
      <p className="text-label-sm text-foreground/70" data-knowledge-meta="">
        {inEditor ? t('specs.knowledge.noteMeta', { person: p.addedBy, when }) : t('specs.knowledge.meta', { size: sizeWords(p.file.sizeBytes, p.locale), version: p.file.currentVersion, person: p.addedBy, when })}
      </p>
      {reason && (
        <p className="text-label-sm text-destructive" data-knowledge-reason="">
          {t(reason.key, reason.values)}
        </p>
      )}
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
      <div className="flex flex-wrap items-center gap-2">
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
        {!inEditor && (
          <SecondaryButton onClick={p.onToggleVersions} aria-expanded={p.expanded} aria-controls={`${id}-versions`} data-knowledge-versions-toggle="">
            {t('specs.knowledge.versions.show', { count: p.file.currentVersion })}
          </SecondaryButton>
        )}
        {p.canManage && p.file.status === 'failed' && (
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
          <span className="flex flex-wrap items-center gap-2" role="group" aria-label={t('specs.knowledge.deleteConfirm', { name: p.file.name })}>
            <span className="text-label-sm">{t('specs.knowledge.deleteConfirm', { name: p.file.name })}</span>
            <DangerButton onClick={p.onDelete} disabled={p.busy} data-knowledge-delete-confirm="">
              {t('specs.knowledge.deleteYes')}
            </DangerButton>
            <SecondaryButton onClick={p.onCancelDelete} disabled={p.busy}>
              {t('specs.knowledge.cancel')}
            </SecondaryButton>
          </span>
        )}
      </div>
      {preview && previewing && (
        <div id={`${id}-preview`}>
          <KnowledgePreview
            key={p.file.currentVersion}
            orgId={p.orgId}
            file={p.file}
            downloadHref={knowledgeDownloadPath(p.orgId, p.file.id, p.file.currentVersion)}
            locale={p.locale}
          />
        </div>
      )}
      {p.expanded && !inEditor && (
        <div id={`${id}-versions`} data-knowledge-versions="">
          {p.versions === null ? (
            <p className="text-label-sm text-foreground/70">{t('specs.knowledge.loading')}</p>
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
                    <span className="text-foreground/60">{t('specs.knowledge.versions.notStored')}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  )
}

/** The search's answer: each hit's file, heading path and snippet. */
export function SearchHits({ hits, query }: { hits: readonly KnowledgeHit[]; query: string }) {
  const { t } = useTranslation()
  if (hits.length === 0) return <p className="text-label-sm text-foreground/70" data-knowledge-no-hits="">{t('specs.knowledge.search.none', { query })}</p>
  return (
    <ol className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t('specs.knowledge.search.results', { count: hits.length })} data-knowledge-hits="">
      {hits.map((h, i) => (
        <li key={`${h.fileId}:${i}`} className="flex flex-col gap-1 px-3 py-2" data-knowledge-hit={h.fileId}>
          <span className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
            <span className="break-all font-medium">{h.name}</span>
            {h.projectId === null && <span className="text-label-xs text-foreground/60">{t('specs.knowledge.search.orgFile')}</span>}
          </span>
          {h.headingPath.length > 0 && (
            <span className="break-words text-label-sm text-foreground/70" data-knowledge-hit-path="">
              {h.headingPath.join(' › ')}
            </span>
          )}
          <p className="whitespace-pre-line break-words text-label-sm" data-knowledge-hit-snippet="">{h.snippet}</p>
        </li>
      ))}
    </ol>
  )
}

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
}

type ListState = { status: 'loading' } | { status: 'error'; problem: SpecsProblem } | { status: 'ready'; files: KnowledgeFile[]; nextCursor: string | null; loadingMore: boolean }
type SearchState = { status: 'idle' } | { status: 'searching'; query: string } | { status: 'done'; query: string; hits: KnowledgeHit[] } | { status: 'error'; query: string; problem: SpecsProblem }

const byName = (a: KnowledgeFile, b: KnowledgeFile) => (a.name === b.name ? a.id.localeCompare(b.id) : a.name < b.name ? -1 : 1)

/** `rows` with `changed` put in (new ones added in name order). */
function merged(rows: readonly KnowledgeFile[], changed: readonly KnowledgeFile[]): KnowledgeFile[] {
  const byId = new Map(rows.map((f) => [f.id, f]))
  for (const f of changed) byId.set(f.id, f)
  return [...byId.values()].sort(byName)
}

export function KnowledgePanel({ scope, canManage, client, uploadDeps, orgSlug }: KnowledgePanelProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [list, setList] = useState<ListState>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map())
  const [progress, setProgress] = useState<KnowledgeUploadProgress | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [actionProblem, setActionProblem] = useState<SpecsProblem | null>(null)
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
  const [savingNote, setSavingNote] = useState(false)
  // DOC-4: a mention of a knowledge file leads here with `?file=<id>`
  const [mentionedFile] = useState(() => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('file')))
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState<SearchState>({ status: 'idle' })
  const picker = useRef<HTMLInputElement>(null)
  const filesRef = useRef<KnowledgeFile[]>([])
  const { orgId, projectId } = scope

  const listQuery = useCallback(
    (cursor?: string) => {
      const query = { limit: KNOWLEDGE_PAGE, ...(cursor ? { cursor } : {}) }
      return projectId === null
        ? client.call('specs.knowledge.org.list', { params: { orgId }, query })
        : client.call('specs.knowledge.project.list', { params: { orgId, projectId }, query })
    },
    [client, orgId, projectId],
  )

  useEffect(() => {
    let live = true
    setList({ status: 'loading' })
    listQuery().then(
      (page) => live && setList({ status: 'ready', files: page.items, nextCursor: page.nextCursor, loadingMore: false }),
      (error) => live && setList({ status: 'error', problem: knowledgeProblem(error) }),
    )
    return () => {
      live = false
    }
  }, [listQuery, round])

  useEffect(() => {
    let live = true
    loadOrgPeople(client, orgId).then(
      ({ people }) => live && setNames(new Map(people.map((p) => [p.userId, p.displayName || p.email || '']))),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, orgId])

  const files = list.status === 'ready' ? list.files : []
  filesRef.current = files
  const working = stillWorking(files)

  // Files on their way: each is read again until it is Ready, Refused or Failed, and the change is read out.
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => {
      const pending = filesRef.current.filter((f) => f.status === 'uploading' || f.status === 'processing').slice(0, KNOWLEDGE_FILES_PER_REQUEST)
      void Promise.all(
        pending.map((f) =>
          client.call('specs.knowledge.get', { params: { orgId, fileId: f.id } }).then(
            (detail) => detail.file,
            () => null,
          ),
        ),
      ).then((answers) => {
        const changed = answers.filter((f): f is KnowledgeFile => f !== null)
        const done = changed.filter((f) => f.status !== 'uploading' && f.status !== 'processing')
        setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, changed) } : l))
        if (done.length > 0) setAnnouncement(done.map((f) => t('specs.knowledge.announce.status', { name: f.name, status: t(statusWords(f.status).key) })).join(' '))
      })
    }, KNOWLEDGE_POLL_MS)
    return () => clearInterval(timer)
  }, [working, client, orgId, t])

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

  async function upload(picked: PickedFile[]) {
    if (picked.length === 0 || progress) return
    setActionProblem(null)
    setAnnouncement(t('specs.knowledge.announce.uploading', { count: picked.length }))
    try {
      const added = await uploadKnowledgeFiles({ client, ...uploadDeps }, scope, picked, { onProgress: setProgress })
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, added) } : l))
      setAnnouncement(t('specs.knowledge.announce.uploaded', { count: added.length }))
    } catch (error) {
      if (error instanceof KnowledgePickError) {
        const name = picked[error.index]?.name ?? ''
        setActionProblem({ key: PICK_KEYS[error.reason], values: { name, max: KNOWLEDGE_FILES_PER_REQUEST, size: sizeWords(KNOWLEDGE_IMAGE_MAX_BYTES, locale) } })
      } else {
        setActionProblem(knowledgeProblem(error))
      }
      setAnnouncement(t('specs.knowledge.announce.uploadFailed'))
    } finally {
      setProgress(null)
      if (picked.length > 0 && picker.current) picker.current.value = ''
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    if (!canManage) return
    void upload([...event.dataTransfer.files])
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

  async function remove(file: KnowledgeFile) {
    setBusyFile(file.id)
    setActionProblem(null)
    try {
      await client.call('specs.knowledge.delete', { params: { orgId, fileId: file.id } })
      setList((l) => (l.status === 'ready' ? { ...l, files: l.files.filter((f) => f.id !== file.id) } : l))
      if (expanded?.fileId === file.id) setExpanded(null)
      setAnnouncement(t('specs.knowledge.announce.deleted', { name: file.name }))
    } catch (error) {
      setActionProblem(knowledgeProblem(error))
    } finally {
      setBusyFile(null)
      setConfirming(null)
    }
  }

  async function saveNote(event: FormEvent) {
    event.preventDefault()
    const name = noteName.trim()
    if (knowledgeNameProblem(name)) return setNoteError(t('specs.knowledge.notes.nameInvalid'))
    if (!noteText.trim()) return setNoteError(t('specs.knowledge.notes.textEmpty'))
    if (bytesOf(noteText) > KNOWLEDGE_NOTE_MAX_BYTES) return setNoteError(t('specs.knowledge.notes.textTooLong'))
    setNoteError(null)
    setSavingNote(true)
    try {
      const body = { name, markdown: noteText }
      const answer =
        projectId === null
          ? await client.call('specs.knowledge.org.createNote', { params: { orgId }, body })
          : await client.call('specs.knowledge.project.createNote', { params: { orgId, projectId }, body })
      setList((l) => (l.status === 'ready' ? { ...l, files: merged(l.files, [answer.file]) } : l))
      setAnnouncement(t('specs.knowledge.announce.noteSaved', { name }))
      setNoteOpen(false)
      setNoteName('')
      setNoteText('')
    } catch (error) {
      const problem = knowledgeProblem(error)
      setNoteError(t(problem.key, problem.values))
    } finally {
      setSavingNote(false)
    }
  }

  async function runSearch(event: FormEvent) {
    event.preventDefault()
    const q = query.trim()
    if (!q || projectId === null) return
    setSearch({ status: 'searching', query: q })
    try {
      const answer = await client.call('specs.knowledge.search', { params: { orgId, projectId }, query: { q } })
      setSearch({ status: 'done', query: q, hits: answer.hits })
      setAnnouncement(t('specs.knowledge.search.results', { count: answer.hits.length }))
    } catch (error) {
      setSearch({ status: 'error', query: q, problem: knowledgeProblem(error) })
    }
  }

  const addedBy = useMemo(() => (file: KnowledgeFile) => (file.createdBy === null ? t('specs.knowledge.deletedUser') : names.get(file.createdBy) || t('specs.knowledge.someone')), [names, t])
  const field = 'h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent'

  return (
    <div className="flex flex-col gap-5" data-knowledge-panel={projectId === null ? 'org' : 'project'}>
      <p className="sr-only" aria-live="polite" data-knowledge-announcement="">{announcement}</p>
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
          {search.status === 'done' && <SearchHits hits={search.hits} query={search.query} />}
          {search.status === 'error' && <SpecsProblemNotice problem={search.problem} />}
        </section>
      )}

      {canManage && (
        <section aria-labelledby={`${id}-add`} className="flex flex-col gap-2">
          <h2 id={`${id}-add`} className="text-label-lg font-semibold">{t('specs.knowledge.add.title')}</h2>
          <div
            className={`flex flex-col items-start gap-2 rounded-md border-2 border-dashed px-4 py-5 ${dragging ? 'border-accent bg-accent/5' : 'border-border'}`}
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            data-knowledge-dropzone=""
          >
            <p className="text-label-sm" id={`${id}-drop-hint`}>{t('specs.knowledge.add.drop', { max: KNOWLEDGE_FILES_PER_REQUEST })}</p>
            <p className="text-label-sm text-foreground/70">{t('specs.knowledge.add.types')}</p>
            <input
              ref={picker}
              type="file"
              multiple
              accept={KNOWLEDGE_ACCEPT}
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => void upload([...(e.target.files ?? [])])}
              data-knowledge-file-input=""
            />
            <div className="flex flex-wrap gap-2">
              <PrimaryButton onClick={() => picker.current?.click()} disabled={progress !== null} aria-describedby={`${id}-drop-hint`} data-knowledge-choose="">
                {t('specs.knowledge.add.choose')}
              </PrimaryButton>
              <SecondaryButton onClick={() => setNoteOpen((o) => !o)} aria-expanded={noteOpen} aria-controls={`${id}-note`} data-knowledge-note-toggle="">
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
              <TextField id={`${id}-note-name`} label={t('specs.knowledge.notes.name')} value={noteName} maxLength={255} onChange={(e) => setNoteName(e.target.value)} data-knowledge-note-name="" />
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${id}-note-text`} className="text-label-sm font-medium">{t('specs.knowledge.notes.text')}</label>
                <textarea
                  id={`${id}-note-text`}
                  className="min-h-40 rounded-md border border-border bg-background px-3 py-2 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  aria-describedby={noteError ? `${id}-note-error` : `${id}-note-hint`}
                  aria-invalid={noteError ? true : undefined}
                  data-knowledge-note-text=""
                />
                <p id={`${id}-note-hint`} className="text-label-sm text-foreground/60">{t('specs.knowledge.notes.hint')}</p>
                {noteError && <p id={`${id}-note-error`} role="alert" className="text-label-sm text-destructive">{noteError}</p>}
              </div>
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

      <section aria-labelledby={`${id}-files`} className="flex flex-col gap-2">
        <h2 id={`${id}-files`} className="text-label-lg font-semibold">{t('specs.knowledge.files.title')}</h2>
        {list.status === 'loading' && <SkeletonRows rows={4} label={t('specs.knowledge.loading')} />}
        {list.status === 'error' && <SpecsProblemNotice problem={list.problem} onRetry={() => setRound((r) => r + 1)} />}
        {list.status === 'ready' && files.length === 0 && (
          <p className="text-label-sm text-foreground/70" data-knowledge-empty="">
            {t(canManage ? 'specs.knowledge.files.emptyManage' : 'specs.knowledge.files.empty')}
          </p>
        )}
        {files.length > 0 && (
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border" data-knowledge-files="">
            {files.map((file) => (
              <FileRow
                key={file.id}
                file={file}
                highlighted={file.id === mentionedFile}
                orgId={orgId}
                {...(orgSlug ? { orgSlug } : {})}
                onOpen={() => void open(file)}
                opening={openingFile === file.id}
                canManage={canManage}
                locale={locale}
                addedBy={addedBy(file)}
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
                onRetry={() => void retry(file)}
                onAskDelete={() => setConfirming(file.id)}
                onDelete={() => void remove(file)}
                onCancelDelete={() => setConfirming(null)}
              />
            ))}
          </ul>
        )}
        {list.status === 'ready' && list.nextCursor && (
          <SecondaryButton onClick={() => void loadMore()} disabled={list.loadingMore} data-knowledge-more="">
            {list.loadingMore ? t('specs.knowledge.loading') : t('specs.knowledge.files.more')}
          </SecondaryButton>
        )}
      </section>
    </div>
  )
}
