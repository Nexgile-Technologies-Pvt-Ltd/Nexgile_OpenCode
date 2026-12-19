/**
 * The **Attachments** section of a work item's page (SPC-17 step 6) and of a test case's page (TST-1.2,
 * `targetType="test_case"`): the files (at most 20), each a link that downloads it with its size and who attached it;
 * **Attach file** and **Delete** for people who may change the item (`workItem.write`) or the case (`tests.write`).
 * An execution's evidence (TST-3.3, `targetType="test_execution"`) is the same list with MP4 and WebM videos too, at
 * most 10 files; its **Add result** form uses `useItemAttachments` with its own drop zone and paste. A bug's files
 * (TST-5.2, `targetType="test_bug"`) are at most 20.
 *
 * Each picked file is uploaded with `uploadAttachment` (images, PDFs and text files up to 10 MB); its row says how far
 * it is, then "Checking…" while the server inspects it, and a failure keeps the row with its sentence, Retry when the
 * same file may go through (the same `Idempotency-Key`, so one attachment) and Remove.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ATTACHMENT_LIMITS, ATTACHMENT_VIDEO_TYPES, createIdempotencyKey, type AttachmentSummary } from '@nexgile/platform-client'
import { formatAttachmentBytes } from '@nexgile/shared/protocol'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { FILE_ACCEPT } from '../comments/CommentAttachments'
import { attachmentFailure, attachmentFailureKey, uploadAttachment, type AttachmentUploadError } from '../editor/attachments/upload'
import type { SpecsClient } from '../hooks/useSpecsProject'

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
  onPick(files: File[]): void
  onRetryUpload(id: string): void
  onRemoveUpload(id: string): void
  onDelete(attachment: AttachmentSummary): void
  onReload(): void
}

export function ItemAttachmentsView(props: ItemAttachmentsViewProps) {
  const { t } = useTranslation()
  const headingId = useId()
  const input = useRef<HTMLInputElement>(null)
  const items = props.items ?? []
  const full = props.max !== undefined && items.length + props.uploads.filter((u) => u.state.phase !== 'failed').length >= props.max
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2" data-item-attachments="">
      <h2 id={headingId} className="text-label-lg font-semibold">{t(props.headingKey ?? 'specs.workItems.attachments.heading')}</h2>
      {props.loadFailed ? (
        <Notice>
          <span className="flex flex-col items-start gap-1.5">
            <span>{t('specs.workItems.attachments.loadFailed')}</span>
            <SecondaryButton className="h-7 px-2 text-label-sm" onClick={props.onReload}>{t('specs.editor.attachments.retry')}</SecondaryButton>
          </span>
        </Notice>
      ) : props.items === null ? (
        <p className="text-label-sm text-foreground/70" role="status">{t('specs.workItems.attachments.loading')}</p>
      ) : items.length === 0 && props.uploads.length === 0 ? (
        <p className="text-label-sm text-foreground/70">{t('specs.workItems.page.none')}</p>
      ) : null}
      {(items.length > 0 || props.uploads.length > 0) && (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t(props.headingKey ?? 'specs.workItems.attachments.heading')}>
          {items.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5 text-label-sm" data-item-attachment={a.id}>
              <a href={a.url} className="min-w-0 truncate font-medium underline-offset-2 hover:underline" aria-label={t('specs.workItems.attachments.download', { name: a.name })} data-item-attachment-link="">
                {a.name}
              </a>
              <span className="text-foreground/70">{formatAttachmentBytes(a.sizeBytes)}</span>
              {a.createdByName && <span className="text-foreground/70">{t('specs.workItems.attachments.by', { name: a.createdByName })}</span>}
              {props.canWrite && (
                <SecondaryButton className="ml-auto h-6 px-1.5 text-label-sm" disabled={props.busy} onClick={() => props.onDelete(a)} aria-label={t('specs.workItems.attachments.deleteOne', { name: a.name })} data-item-attachment-delete="">
                  {t('specs.workItems.attachments.delete')}
                </SecondaryButton>
              )}
            </li>
          ))}
          {props.uploads.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5 text-label-sm" data-item-upload={u.state.phase}>
              <span className="min-w-0 truncate font-medium">{u.name}</span>
              {u.state.phase === 'failed' ? (
                <>
                  <span role="alert" className="text-destructive" data-item-upload-reason={u.state.reason}>{t(attachmentFailureKey(u.state.reason))}</span>
                  {u.state.retryable && (
                    <SecondaryButton className="h-6 px-1.5 text-label-sm" onClick={() => props.onRetryUpload(u.id)} data-item-upload-retry="">
                      {t('specs.editor.attachments.retry')}
                    </SecondaryButton>
                  )}
                  <SecondaryButton className="h-6 px-1.5 text-label-sm" onClick={() => props.onRemoveUpload(u.id)} data-item-upload-remove="">
                    {t('specs.editor.attachments.remove')}
                  </SecondaryButton>
                </>
              ) : (
                <span role="status" className="text-foreground/70">
                  {u.state.phase === 'checking' ? t('specs.workItems.attachments.checking') : t('specs.workItems.attachments.uploading', { percent: u.state.percent })}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {props.max !== undefined && items.length > 0 && <p className="text-label-sm text-foreground/70" data-item-attachment-count={items.length}>{t('specs.workItems.attachments.count', { count: items.length, max: props.max })}</p>}
      {props.problem && <p role="alert" className="text-label-sm text-destructive">{t(props.problem)}</p>}
      {props.canWrite && (
        <div className="flex flex-wrap items-center gap-2">
          <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy || full} onClick={() => input.current?.click()} data-item-attach="">
            {t('specs.workItems.attachments.attach')}
          </SecondaryButton>
          {full && <span className="text-label-sm text-foreground/70" data-item-attach-full="">{t('specs.workItems.attachments.full', { max: props.max })}</span>}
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
              if (files.length > 0) props.onPick(files)
            }}
          />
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

  const load = useCallback(async () => {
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
      if (alive.current) setItems(list.items)
    } catch {
      if (alive.current) setLoadFailed(true)
    }
  }, [client, itemId, itemKey, orgId, targetType])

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
}: {
  orgId: string
  projectId: string
  itemId: string
  itemKey: string
  canWrite: boolean
  client: SpecsClient
  targetType?: ItemAttachmentTarget
}) {
  const state = useItemAttachments({ orgId, projectId, itemId, itemKey, client, targetType })
  const evidence = targetType === 'test_execution'
  return (
    <ItemAttachmentsView
      {...state.view}
      canWrite={canWrite}
      {...(evidence ? { accept: EVIDENCE_ACCEPT, max: ATTACHMENT_LIMITS.perTestExecution, headingKey: 'specs.tests.execution.evidence' } : {})}
      {...(targetType === 'test_bug' ? { max: ATTACHMENT_LIMITS.perTestBug, headingKey: 'specs.tests.bugs.files' } : {})}
    />
  )
}
