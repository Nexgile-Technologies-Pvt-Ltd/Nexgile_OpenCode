/**
 * The **Attachments** section of a work item's page (SPC-17 step 6) and of a test case's page (TST-1.2,
 * `targetType="test_case"`): the files (at most 20), each a link that downloads it with its size and who attached it;
 * **Attach file** and **Delete** for people who may change the item (`workItem.write`) or the case (`tests.write`).
 * An execution's evidence (TST-3.3, `targetType="test_execution"`) is the same list with MP4 and WebM videos too, at
 * most 10 files, whose videos play and images show in place (`preview`, TST-4.3: the test agent's recordings); its
 * **Add result** form uses `useItemAttachments` with its own drop zone and paste. A bug's files
 * (TST-5.2, `targetType="test_bug"`) are at most 20.
 *
 * Each picked file is uploaded with `uploadAttachment` (images, PDFs and text files up to 10 MB); its row says how far
 * it is, then "Checking…" while the server inspects it, and a failure keeps the row with its sentence, Retry when the
 * same file may go through (the same `Idempotency-Key`, so one attachment) and Remove.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { Paperclip } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ATTACHMENT_LIMITS, ATTACHMENT_VIDEO_TYPES, createIdempotencyKey, isAttachmentVideoType, type AttachmentSummary } from '@nexgile/platform-client'
import { formatAttachmentBytes } from '@nexgile/shared/protocol'
import { DangerButton, Notice, SecondaryButton } from '../../pages/page-parts'
import { FILE_ACCEPT } from '../comments/CommentAttachments'
import { attachmentFailure, attachmentFailureKey, uploadAttachment, type AttachmentUploadError } from '../editor/attachments/upload'
import { SPECS_HEADING, SPECS_HEADING_ICON, SPECS_SECTION } from '../components/specs-styles'
import { useAnswerOrder } from '../hooks/answer-order'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ItemFold } from './ItemFold'

/** One file being attached. */
export interface ItemUpload {
  id: string
  name: string
  state: { phase: 'uploading'; percent: number } | { phase: 'checking' } | { phase: 'failed'; reason: AttachmentUploadError['reason']; retryable: boolean }
}

export interface ItemAttachmentsViewProps {
  items: readonly AttachmentSummary[] | null
  loadFailed: boolean
  uploads: readonly ItemUpload[]
  canWrite: boolean
  busy: boolean
  /** The sentence (an i18n key) of a failed delete. */
  problem: string | null
  /** The types the file picker offers (`FILE_ACCEPT` unless given). */
  accept?: string
  /** At most this many files: **Attach file** turns off at the limit, and the list says how many of how many. */
  max?: number
  /** The section's heading (an i18n key; "Attachments" unless given). */
  headingKey?: string
  /** A panel of its own on the page; without it the list stands in a panel of the page around it. */
  panel?: boolean
  /** WRK-2: a folded section with its number, not there without a file. `inputRef` opens the file picker from elsewhere. */
  fold?: boolean
  inputRef?: RefObject<HTMLInputElement>
  /**
   * Videos play and images show in the list (an execution's evidence, TST-4.3: the test agent's recording): **Play** or
   * **Show** under the file's name opens it in place. Off unless given.
   */
  preview?: boolean
  /** The sentence (an i18n key) of a file that could not be attached; `attachmentFailureKey` unless given. */
  failureKey?: (reason: AttachmentUploadError['reason'], file: { name: string }) => string
  onPick(files: File[]): void
  onRetryUpload(id: string): void
  onRemoveUpload(id: string): void
  onDelete(attachment: AttachmentSummary): void
  onReload(): void
}

/** What `preview` opens of an attachment in place: a video, an image, or nothing. */
export function previewKind(a: Pick<AttachmentSummary, 'contentType' | 'status'>): 'video' | 'image' | null {
  if (a.status !== 'ready') return null
  if (isAttachmentVideoType(a.contentType)) return 'video'
  return /^image\/(png|jpeg|gif|webp)$/.test(a.contentType) ? 'image' : null
}

/** A video or image of the list, opened in place. */
function AttachmentPreview({ attachment, kind }: { attachment: AttachmentSummary; kind: 'video' | 'image' }) {
  const { t } = useTranslation()
  const [failed, setFailed] = useState(false)
  if (failed) return <p role="alert" className="basis-full text-label-sm text-destructive" data-item-attachment-preview-failed="">{t('specs.workItems.attachments.previewFailed')}</p>
  return kind === 'video' ? (
    <video
      className="max-h-96 w-full basis-full rounded border border-border bg-foreground/[0.06]"
      src={attachment.url}
      controls
      preload="metadata"
      playsInline
      aria-label={attachment.name}
      onError={() => setFailed(true)}
      data-item-attachment-video=""
    />
  ) : (
    <img className="max-h-96 max-w-full basis-full rounded border border-border object-contain" src={attachment.url} alt={attachment.name} onError={() => setFailed(true)} data-item-attachment-image="" />
  )
}

/** A file being attached, or one that could not be: how far it is, or why it failed with **Retry** and **Remove**. */
export function UploadRow({ upload, reason, onRetry, onRemove }: { upload: ItemUpload; reason?: (reason: AttachmentUploadError['reason'], file: { name: string }) => string; onRetry(id: string): void; onRemove(id: string): void }) {
  const { t } = useTranslation()
  const { id, name, state } = upload
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2.5 text-label-sm" data-item-upload={state.phase}>
      <span className="min-w-0 truncate font-medium" dir="auto">{name}</span>
      {state.phase === 'failed' ? (
        <>
          <span role="alert" className="text-destructive" data-item-upload-reason={state.reason}>{t((reason ?? attachmentFailureKey)(state.reason, { name }))}</span>
          {state.retryable && (
            <SecondaryButton className="h-6 px-1.5 text-label-sm" onClick={() => onRetry(id)} data-item-upload-retry="">
              {t('specs.editor.attachments.retry')}
            </SecondaryButton>
          )}
          <SecondaryButton className="h-6 px-1.5 text-label-sm" onClick={() => onRemove(id)} data-item-upload-remove="">
            {t('specs.editor.attachments.remove')}
          </SecondaryButton>
        </>
      ) : (
        <span role="status" className="text-foreground/70">
          {state.phase === 'checking' ? t('specs.workItems.attachments.checking') : t('specs.workItems.attachments.uploading', { percent: state.percent })}
        </span>
      )}
    </li>
  )
}

/** Delete, which asks in its own place: a deleted file cannot be brought back (#1865). The focus goes to **Cancel**, and back to **Delete**. */
export function DeleteFile({ name, busy, onDelete, asks = false }: { name: string; busy: boolean; onDelete(): void; asks?: boolean }) {
  const { t } = useTranslation()
  const [isAsking, setAsking] = useState(asks)
  const back = useRef(false)
  if (!isAsking)
    return (
      <SecondaryButton
        ref={(button) => {
          if (button && back.current) button.focus()
          back.current = false
        }}
        className="ml-auto h-6 px-1.5 text-label-sm"
        disabled={busy}
        onClick={() => setAsking(true)}
        aria-label={t('specs.workItems.attachments.deleteOne', { name })}
        data-item-attachment-delete=""
      >
        {t('specs.workItems.attachments.delete')}
      </SecondaryButton>
    )
  const keep = () => {
    back.current = true
    setAsking(false)
  }
  return (
    <span
      role="group"
      aria-label={t('specs.workItems.attachments.deleteAsk', { name })}
      className="ml-auto flex flex-wrap items-center justify-end gap-2"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        event.preventDefault()
        keep()
      }}
      data-item-attachment-ask=""
    >
      <span className="min-w-0 break-words">{t('specs.workItems.attachments.deleteAsk', { name })}</span>
      <SecondaryButton autoFocus className="h-6 px-1.5 text-label-sm" disabled={busy} onClick={keep} data-item-attachment-keep="">{t('specs.knowledge.cancel')}</SecondaryButton>
      <DangerButton className="h-6 px-1.5 text-label-sm" disabled={busy} onClick={onDelete} data-item-attachment-delete-confirm="">{t('specs.workItems.attachments.deleteYes')}</DangerButton>
    </span>
  )
}

export function ItemAttachmentsView(props: ItemAttachmentsViewProps) {
  const { t } = useTranslation()
  const headingId = useId()
  const own = useRef<HTMLInputElement>(null)
  const input = props.inputRef ?? own
  /** Somebody attached a file here: the list stays open once it is there. */
  const [isAdding, setAdding] = useState(false)
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const items = props.items ?? []
  const full = props.max !== undefined && items.length + props.uploads.filter((u) => u.state.phase !== 'failed').length >= props.max
  const picker = props.canWrite && (
    <input
      ref={input}
      type="file"
      multiple
      hidden
      accept={props.accept ?? FILE_ACCEPT}
      tabIndex={-1}
      aria-hidden="true"
      data-item-attach-input=""
      onChange={(event) => {
        const files = Array.from(event.target.files ?? [])
        event.target.value = ''
        if (files.length === 0) return
        setAdding(true)
        props.onPick(files)
      }}
    />
  )
  const content = (
    <>
      {props.loadFailed ? (
        <Notice>
          <span className="flex flex-col items-start gap-1.5">
            <span>{t('specs.workItems.attachments.loadFailed')}</span>
            <SecondaryButton className="!px-3 text-label-sm" onClick={props.onReload}>{t('specs.editor.attachments.retry')}</SecondaryButton>
          </span>
        </Notice>
      ) : props.items === null ? (
        <LoadingStatus>{t('specs.workItems.attachments.loading')}</LoadingStatus>
      ) : items.length === 0 && props.uploads.length === 0 ? (
        <p className="text-label-sm text-foreground/70">{t('specs.workItems.page.none')}</p>
      ) : null}
      {(items.length > 0 || props.uploads.length > 0) && (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t(props.headingKey ?? 'specs.workItems.attachments.heading')}>
          {items.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2.5 text-label-sm" data-item-attachment={a.id}>
              <a href={a.url} className="min-w-0 truncate font-medium underline-offset-2 hover:underline" aria-label={t('specs.workItems.attachments.download', { name: a.name })} data-item-attachment-link="">
                {a.name}
              </a>
              <span className="text-foreground/70">{formatAttachmentBytes(a.sizeBytes)}</span>
              {a.createdByName && <span className="text-foreground/70">{t('specs.workItems.attachments.by', { name: a.createdByName })}</span>}
              {props.preview && previewKind(a) && (
                <button
                  type="button"
                  className="text-label-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  aria-expanded={opened.has(a.id)}
                  aria-label={t(previewKind(a) === 'video' ? (opened.has(a.id) ? 'specs.workItems.attachments.hideVideoOf' : 'specs.workItems.attachments.playOf') : opened.has(a.id) ? 'specs.workItems.attachments.hideImageOf' : 'specs.workItems.attachments.showOf', { name: a.name })}
                  onClick={() =>
                    setOpened((current) => {
                      const next = new Set(current)
                      if (next.has(a.id)) next.delete(a.id)
                      else next.add(a.id)
                      return next
                    })
                  }
                  data-item-attachment-preview={previewKind(a) ?? ''}
                >
                  {t(previewKind(a) === 'video' ? (opened.has(a.id) ? 'specs.workItems.attachments.hideVideo' : 'specs.workItems.attachments.play') : opened.has(a.id) ? 'specs.workItems.attachments.hideImage' : 'specs.workItems.attachments.show')}
                </button>
              )}
              {props.canWrite && (
                <DeleteFile name={a.name} busy={props.busy} onDelete={() => props.onDelete(a)} />
              )}
              {props.preview && opened.has(a.id) && previewKind(a) && <AttachmentPreview attachment={a} kind={previewKind(a)!} />}
            </li>
          ))}
          {props.uploads.map((u) => (
            <UploadRow key={u.id} upload={u} reason={props.failureKey} onRetry={props.onRetryUpload} onRemove={props.onRemoveUpload} />
          ))}
        </ul>
      )}
      {props.max !== undefined && items.length > 0 && <p className="text-label-sm text-foreground/70" data-item-attachment-count={items.length}>{t('specs.workItems.attachments.count', { count: items.length, max: props.max })}</p>}
      {props.problem && <p role="alert" className="text-label-sm text-destructive">{t(props.problem)}</p>}
    </>
  )
  if (props.fold) {
    const isWrong = props.loadFailed || props.problem !== null
    return (
      <>
        {picker}
        {(isWrong || items.length + props.uploads.length > 0) && (
          <ItemFold name="attachments" isOpen={isWrong || props.uploads.length > 0 || isAdding} title={t(props.headingKey ?? 'specs.workItems.attachments.heading')} count={props.loadFailed ? null : items.length}>
            <div className="flex min-w-0 flex-col gap-2" data-item-attachments="">{content}</div>
          </ItemFold>
        )}
      </>
    )
  }
  return (
    <section aria-labelledby={headingId} className={props.panel ? SPECS_SECTION : 'flex flex-col gap-2'} data-item-attachments="">
      <h2 id={headingId} className={props.panel ? SPECS_HEADING : 'text-label-lg font-semibold'}>{props.panel && <Paperclip aria-hidden="true" className={SPECS_HEADING_ICON} />}{t(props.headingKey ?? 'specs.workItems.attachments.heading')}</h2>
      {content}
      {props.canWrite && (
        <div className="flex flex-wrap items-center gap-2">
          <SecondaryButton className="!px-3 text-label-sm" disabled={props.busy || full} onClick={() => input.current?.click()} data-item-attach="">
            {t('specs.workItems.attachments.attach')}
          </SecondaryButton>
          {full && <span className="text-label-sm text-foreground/70" data-item-attach-full="">{t('specs.workItems.attachments.full', { max: props.max })}</span>}
          {picker}
        </div>
      )}
    </section>
  )
}

interface Running {
  file: File
  key: string
  controller: AbortController
  attachmentId?: string
}

/** What an attachment list is of: a work item (read by its key), a test case or an execution (read by their ids). */
export type ItemAttachmentTarget = 'work_item' | 'test_case' | 'test_execution' | 'test_bug'

export interface ItemAttachmentsState {
  view: Omit<ItemAttachmentsViewProps, 'canWrite' | 'accept' | 'max' | 'headingKey'>
  /** Uploads that have not finished (uploading or being checked); failed ones do not count. */
  uploading: number
  /** Starts uploading these files (as **Attach file**). */
  pick(files: File[]): void
  /** The files uploaded since the list opened (ready ones), for a form that takes them back on Cancel. */
  added(): string[]
  /** Deletes a file uploaded here and leaves the list (best effort; Cancel of a form). */
  discard(ids: readonly string[]): Promise<void>
}

/**
 * The list and the uploads of one item. `itemId` is the work item's, the case's or the execution's id; a work item's
 * list is read by its key.
 */
export function useItemAttachments({ orgId, projectId, itemId, itemKey, client, targetType = 'work_item' }: { orgId: string; projectId: string; itemId: string; itemKey: string; client: SpecsClient; targetType?: ItemAttachmentTarget }): ItemAttachmentsState {
  const [items, setItems] = useState<AttachmentSummary[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [uploads, setUploads] = useState<ItemUpload[]>([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const running = useRef(new Map<string, Running>())
  const seq = useRef(0)
  const alive = useRef(true)
  const addedIds = useRef<string[]>([])

  const order = useAnswerOrder()
  const load = useCallback(async () => {
    const counts = order.ask()
    setLoadFailed(false)
    try {
      const list =
        targetType === 'test_case'
          ? await client.call('specs.testCases.attachments', { params: { orgId, caseId: itemId } })
          : targetType === 'test_execution'
            ? await client.call('specs.testExecutions.attachments', { params: { orgId, executionId: itemId } })
            : targetType === 'test_bug'
              ? await client.call('specs.testBugs.attachments', { params: { orgId, bugId: itemId } })
              : await client.call('specs.attachments.listForItem', { params: { orgId, key: itemKey } })
      if (alive.current && counts()) setItems(list.items)
    } catch {
      if (alive.current) setLoadFailed(true)
    }
  }, [client, itemId, itemKey, order, orgId, targetType])

  useEffect(() => {
    alive.current = true
    addedIds.current = []
    void load()
    const all = running.current
    return () => {
      alive.current = false
      for (const r of all.values()) r.controller.abort()
    }
  }, [load])

  const setUpload = (id: string, state: ItemUpload['state'] | null) =>
    setUploads((before) => (state === null ? before.filter((u) => u.id !== id) : before.map((u) => (u.id === id ? { ...u, state } : u))))

  const run = async (id: string) => {
    const r = running.current.get(id)
    if (!r) return
    try {
      const ready = await uploadAttachment({ client }, { orgId, projectId, targetType, targetId: itemId }, r.file, {
        signal: r.controller.signal,
        idempotencyKey: r.key,
        onProgress: (event) => alive.current && setUpload(id, event.phase === 'checking' ? { phase: 'checking' } : { phase: 'uploading', percent: event.percent ?? 0 }),
      })
      if (!alive.current || !running.current.has(id)) return
      running.current.delete(id)
      setUpload(id, null)
      if (!addedIds.current.includes(ready.id)) addedIds.current.push(ready.id)
      order.changed()
      setItems((before) => [...(before ?? []).filter((a) => a.id !== ready.id), ready])
    } catch (error) {
      if (!alive.current || !running.current.has(id) || r.controller.signal.aborted) return
      const failure = attachmentFailure(error)
      if (failure.detail.attachmentId) r.attachmentId = failure.detail.attachmentId
      setUpload(id, { phase: 'failed', reason: failure.reason, retryable: failure.retryable })
    }
  }

  const pick = (files: File[]) => {
    setProblem(null)
    const added = files.map((file) => {
      const id = `item-upload-${(seq.current += 1)}`
      running.current.set(id, { file, key: createIdempotencyKey(), controller: new AbortController() })
      return { id, name: file.name, state: { phase: 'uploading', percent: 0 } } satisfies ItemUpload
    })
    setUploads((before) => [...before, ...added])
    for (const { id } of added) void run(id)
  }

  return {
    uploading: uploads.filter((u) => u.state.phase !== 'failed').length,
    pick,
    added: () => [...addedIds.current],
    discard: async (ids) => {
      for (const r of running.current.values()) r.controller.abort()
      running.current.clear()
      setUploads([])
      await Promise.all(ids.map((attachmentId) => client.call('specs.attachments.delete', { params: { orgId, attachmentId } }).catch(() => undefined)))
      order.changed()
      if (alive.current) setItems((before) => (before ?? []).filter((a) => !ids.includes(a.id)))
    },
    view: {
      items,
      loadFailed,
      uploads,
      busy,
      problem,
      onReload: () => void load(),
      onPick: pick,
      onRetryUpload: (id) => {
        const r = running.current.get(id)
        if (!r) return
        r.controller = new AbortController()
        setUpload(id, { phase: 'uploading', percent: 0 })
        void run(id)
      },
      onRemoveUpload: (id) => {
        const r = running.current.get(id)
        running.current.delete(id)
        setUpload(id, null)
        r?.controller.abort()
        if (r?.attachmentId) void client.call('specs.attachments.delete', { params: { orgId, attachmentId: r.attachmentId } }).catch(() => undefined)
      },
      onDelete: (attachment) => {
        setBusy(true)
        setProblem(null)
        client.call('specs.attachments.delete', { params: { orgId, attachmentId: attachment.id } }).then(
          () => {
            if (!alive.current) return
            setBusy(false)
            addedIds.current = addedIds.current.filter((x) => x !== attachment.id)
            order.changed()
            setItems((before) => (before ?? []).filter((a) => a.id !== attachment.id))
          },
          (error: unknown) => {
            if (!alive.current) return
            setBusy(false)
            const reason = attachmentFailure(error).reason
            setProblem(reason === 'noAccess' ? 'specs.workItems.attachments.deleteNotAllowed' : reason === 'runCompleted' ? 'specs.editor.attachments.runCompleted' : 'specs.workItems.attachments.deleteFailed')
          },
        )
      },
    },
  }
}

/** The types an execution's evidence takes in the file picker: those of any attachment, and MP4 and WebM videos. */
export const EVIDENCE_ACCEPT = [FILE_ACCEPT, ...ATTACHMENT_VIDEO_TYPES, '.mp4', '.webm'].join(',')

/** The section with its list and uploads (see `useItemAttachments`). */
export function ItemAttachments({
  orgId,
  projectId,
  itemId,
  itemKey,
  canWrite,
  client,
  targetType = 'work_item',
  panel = false,
  fold = false,
  inputRef,
}: {
  orgId: string
  projectId: string
  itemId: string
  itemKey: string
  canWrite: boolean
  client: SpecsClient
  targetType?: ItemAttachmentTarget
  panel?: boolean
  fold?: boolean
  inputRef?: RefObject<HTMLInputElement>
}) {
  const state = useItemAttachments({ orgId, projectId, itemId, itemKey, client, targetType })
  const evidence = targetType === 'test_execution'
  return (
    <ItemAttachmentsView
      {...state.view}
      canWrite={canWrite}
      panel={panel}
      fold={fold}
      {...(inputRef ? { inputRef } : {})}
      {...(evidence ? { accept: EVIDENCE_ACCEPT, max: ATTACHMENT_LIMITS.perTestExecution, headingKey: 'specs.tests.execution.evidence' } : {})}
      {...(targetType === 'test_bug' ? { max: ATTACHMENT_LIMITS.perTestBug, headingKey: 'specs.tests.bugs.files' } : {})}
    />
  )
}
