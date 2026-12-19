/**
 * The **Attachments** section of a work item's page (SPC-17 step 6) and of a test case's page (TST-1.2,
 * `targetType="test_case"`): the files (at most 20), each a link that downloads it with its size and who attached it;
 * **Attach file** and **Delete** for people who may change the item (`workItem.write`) or the case (`tests.write`).
 *
 * Each picked file is uploaded with `uploadAttachment` (images, PDFs and text files up to 10 MB); its row says how far
 * it is, then "Checking…" while the server inspects it, and a failure keeps the row with its sentence, Retry when the
 * same file may go through (the same `Idempotency-Key`, so one attachment) and Remove.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type AttachmentSummary } from '@nexgile/platform-client'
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
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2" data-item-attachments="">
      <h2 id={headingId} className="text-label-lg font-semibold">{t('specs.workItems.attachments.heading')}</h2>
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
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t('specs.workItems.attachments.heading')}>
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
      {props.problem && <p role="alert" className="text-label-sm text-destructive">{t(props.problem)}</p>}
      {props.canWrite && (
        <div>
          <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy} onClick={() => input.current?.click()} data-item-attach="">
            {t('specs.workItems.attachments.attach')}
          </SecondaryButton>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept={FILE_ACCEPT}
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

/**
 * The section with its list and uploads. `itemId` is the work item's or the test case's id; a work item's list is read by
 * its key, a test case's by its id.
 */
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
  targetType?: 'work_item' | 'test_case'
}) {
  const [items, setItems] = useState<AttachmentSummary[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [uploads, setUploads] = useState<ItemUpload[]>([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const running = useRef(new Map<string, Running>())
  const seq = useRef(0)
  const alive = useRef(true)

  const load = useCallback(async () => {
    setLoadFailed(false)
    try {
      const list =
        targetType === 'test_case'
          ? await client.call('specs.testCases.attachments', { params: { orgId, caseId: itemId } })
          : await client.call('specs.attachments.listForItem', { params: { orgId, key: itemKey } })
      if (alive.current) setItems(list.items)
    } catch {
      if (alive.current) setLoadFailed(true)
    }
  }, [client, itemId, itemKey, orgId, targetType])

  useEffect(() => {
    alive.current = true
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
      setItems((before) => [...(before ?? []).filter((a) => a.id !== ready.id), ready])
    } catch (error) {
      if (!alive.current || !running.current.has(id) || r.controller.signal.aborted) return
      const failure = attachmentFailure(error)
      if (failure.detail.attachmentId) r.attachmentId = failure.detail.attachmentId
      setUpload(id, { phase: 'failed', reason: failure.reason, retryable: failure.retryable })
    }
  }

  return (
    <ItemAttachmentsView
      items={items}
      loadFailed={loadFailed}
      uploads={uploads}
      canWrite={canWrite}
      busy={busy}
      problem={problem}
      onReload={() => void load()}
      onPick={(files) => {
        setProblem(null)
        const added = files.map((file) => {
          const id = `item-upload-${(seq.current += 1)}`
          running.current.set(id, { file, key: createIdempotencyKey(), controller: new AbortController() })
          return { id, name: file.name, state: { phase: 'uploading', percent: 0 } } satisfies ItemUpload
        })
        setUploads((before) => [...before, ...added])
        for (const { id } of added) void run(id)
      }}
      onRetryUpload={(id) => {
        const r = running.current.get(id)
        if (!r) return
        r.controller = new AbortController()
        setUpload(id, { phase: 'uploading', percent: 0 })
        void run(id)
      }}
      onRemoveUpload={(id) => {
        const r = running.current.get(id)
        running.current.delete(id)
        setUpload(id, null)
        r?.controller.abort()
        if (r?.attachmentId) void client.call('specs.attachments.delete', { params: { orgId, attachmentId: r.attachmentId } }).catch(() => undefined)
      }}
      onDelete={(attachment) => {
        setBusy(true)
        setProblem(null)
        client.call('specs.attachments.delete', { params: { orgId, attachmentId: attachment.id } }).then(
          () => {
            if (!alive.current) return
            setBusy(false)
            setItems((before) => (before ?? []).filter((a) => a.id !== attachment.id))
          },
          (error: unknown) => {
            if (!alive.current) return
            setBusy(false)
            setProblem(attachmentFailure(error).reason === 'noAccess' ? 'specs.workItems.attachments.deleteNotAllowed' : 'specs.workItems.attachments.deleteFailed')
          },
        )
      }}
    />
  )
}
