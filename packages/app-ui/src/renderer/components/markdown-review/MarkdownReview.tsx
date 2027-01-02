import { latinOf } from '@nexgile/ui/letter-key'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue } from 'jotai'
import { ChevronDown, Copy, Download, FileCode2, Pencil, RefreshCw } from 'lucide-react'
import type { AnnotationV1 } from '@nexgile/core'
import { asRecord, extractAnnotationSelectedText, getAnnotationNoteText, MarkdownFileScope } from '@nexgile/ui'
import { AnnotatableMarkdownDocument } from '../../../../../../packages/ui/src/components/overlay/AnnotatableMarkdownDocument'
import { PlanDocumentReview } from '../../../../../../packages/ui/src/components/chat/PlanExitChoices'
import { focusedSessionIdAtom } from '@/atoms/panel-stack'
import { useAppShellContext } from '@/context/AppShellContext'
import { placed } from '@/lib/local-storage'
import { reviewCommentStore } from '@/lib/markdown-review'
import { cn } from '@/lib/utils'
import { toastWithUndo, withItemBack } from '@/lib/undo-toast'
import { openFileInWorkbench } from '@/atoms/workbench'
import { fileErrorText } from '@/lib/file-error'

export type MarkdownReviewSendTarget = 'current' | 'new'
export interface MarkdownReviewProps {
  filePath: string
  content: string
  onSendToAgent: (message: string) => Promise<void> | void
  sendTarget: MarkdownReviewSendTarget
  sessionId?: string
  onOpenUrl?: (url: string) => void
  onOpenFile?: (path: string) => void
  className?: string
}

/** File actions shared by document and Spec previews; checkpoint documents only expose copy/export. */
export function MarkdownPreviewFileActions({ filePath, content, onRefresh, onEdit, disabled = false, onError }: {
  filePath: string
  content: string | null
  onRefresh?: () => Promise<void>
  onEdit?: () => void
  disabled?: boolean
  onError: (message: string) => void
}) {
  const { t } = useTranslation()
  const [copied, setCopied] = React.useState(false)
  const run = async (action: () => Promise<unknown>) => {
    try { await action() } catch (error) { onError(fileErrorText(t, error, filePath)) }
  }
  React.useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  const buttonClass = 'rounded p-1.5 text-secondary hover:bg-fill-hover disabled:opacity-50'
  return <>
    {onRefresh && <button type="button" aria-label={t('markdownReview.refresh')} title={t('markdownReview.refresh')} disabled={disabled} className={buttonClass} onClick={() => void run(onRefresh)}><RefreshCw aria-hidden className="size-4" /></button>}
    {onEdit && <>
      <button type="button" aria-label={t('markdownReview.editFile')} title={t('markdownReview.editFile')} disabled={disabled || content === null} className={buttonClass} onClick={onEdit}><Pencil aria-hidden className="size-4" /></button>
      <button type="button" aria-label={t('markdownReview.openInEditor')} title={t('markdownReview.openInEditor')} className={buttonClass} onClick={() => openFileInWorkbench(filePath)}><FileCode2 aria-hidden className="size-4" /></button>
    </>}
    <button type="button" aria-label={copied ? t('markdownReview.copied') : t('markdownReview.copyMarkdown')} title={copied ? t('markdownReview.copied') : t('markdownReview.copyMarkdown')} disabled={content === null} className={buttonClass} onClick={() => void run(async () => { await navigator.clipboard.writeText(content!); setCopied(true) })}><Copy aria-hidden className="size-4" /></button>
    <button type="button" aria-label={t('markdownReview.downloadMarkdown')} title={t('markdownReview.downloadMarkdown')} disabled={content === null} className={buttonClass} onClick={() => void run(() => window.electronAPI.saveTextFile({ defaultFileName: filePath.split(/[\\/]/).pop()!, content: content!, title: t('markdownReview.exportMarkdown'), filters: [{ name: 'Markdown', extensions: ['md'] }] }))}><Download aria-hidden className="size-4" /></button>
  </>
}

/** Ordinary files reuse Plan's annotation and review controls without its approval actions. */
export function MarkdownReview({ filePath, content, sessionId, onOpenUrl, onOpenFile, className }: MarkdownReviewProps) {
  const focusedSessionId = useAtomValue(focusedSessionIdAtom)
  const { onCreateSession, activeWorkspaceId } = useAppShellContext()
  const [reviewSession, setReviewSession] = React.useState(sessionId ?? focusedSessionId)
  const sessionRef = React.useRef(reviewSession)
  const [text, setText] = React.useState(content)
  const textRef = React.useRef(text)
  textRef.current = text
  React.useEffect(() => { setText(content); textRef.current = content }, [content])
  const storageKey = `nexgile:document-review:${placed(filePath)}`
  const [annotations, setAnnotationState] = React.useState<AnnotationV1[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
      if (Array.isArray(saved)) return saved.filter(item => item?.id && Array.isArray(item.body) && Array.isArray(item.target?.selectors))
    } catch { /* Recover older pending comments below. */ }
    return reviewCommentStore.get(filePath).map(comment => ({
      id: comment.id, schemaVersion: 1, createdAt: comment.createdAt, intent: 'comment',
      body: [{ type: 'note', text: comment.note, format: 'plain' }],
      target: { source: { messageId: filePath }, selectors: [{ type: 'text-quote', exact: comment.quote, prefix: '', suffix: '' }] },
    }))
  })
  React.useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(annotations)) } catch { /* Keep this draft in memory. */ }
  }, [annotations, storageKey])
  const annotationsRef = React.useRef(annotations)
  annotationsRef.current = annotations
  const setAnnotations = (update: (current: AnnotationV1[]) => AnnotationV1[]) => {
    let current = annotationsRef.current
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
      if (Array.isArray(saved)) current = saved
    } catch { /* Use the in-memory draft. */ }
    const next = update(current)
    annotationsRef.current = next
    // Completion can arrive after this preview unmounts. Persist before notifying a reopened preview.
    try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* Keep this draft in memory. */ }
    setAnnotationState(next)
    window.dispatchEvent(new CustomEvent('nexgile:document-review-updated', { detail: storageKey }))
  }
  React.useEffect(() => {
    const reload = (event: Event) => {
      if ((event as CustomEvent).detail !== storageKey) return
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
        if (Array.isArray(saved)) { annotationsRef.current = saved; setAnnotationState(saved) }
      } catch { /* Keep this draft in memory. */ }
    }
    window.addEventListener('nexgile:document-review-updated', reload)
    return () => window.removeEventListener('nexgile:document-review-updated', reload)
  }, [storageKey])
  const [open, setOpen] = React.useState(false)
  const [sourceEdit, setSourceEdit] = React.useState<{ before: string; draft: string } | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [manualRevision, setManualRevision] = React.useState(0)
  const { t } = useTranslation()
  const [fileError, setFileError] = React.useState('')
  const [fileNotice, setFileNotice] = React.useState('')
  const [editBusy, setEditBusy] = React.useState(false)
  const root = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])
  const removeComment = (id: string) => {
    const at = annotationsRef.current.findIndex(annotation => annotation.id === id)
    const gone = annotationsRef.current[at]
    setAnnotations(current => current.filter(annotation => annotation.id !== id))
    if (gone) toastWithUndo(t('markdownReview.commentRemoved'), () => setAnnotations(current => withItemBack(current, gone, at)), { id: `review-comment:${id}` })
  }
  // Escape and Cancel close the editor: what was typed comes back with Undo
  const closeSource = () => {
    setSourceEdit(null)
    if (sourceEdit && sourceEdit.draft !== sourceEdit.before) toastWithUndo(t('markdownReview.editDropped'), () => setSourceEdit(sourceEdit), { id: `source-edit:${storageKey}` })
  }
  const edit: React.ComponentProps<typeof PlanDocumentReview>['onEdit'] = async (action, entry) => {
    let id = sessionRef.current
    if (!id) {
      if (action !== 'apply') return { canUndo: false, busy: false }
      if (!activeWorkspaceId) throw new Error(t('markdownReview.selectAWorkspaceBeforeEditingThis'))
      const session = await onCreateSession(activeWorkspaceId)
      id = session.id
      sessionRef.current = id
      setReviewSession(id)
    }
    if (action === 'apply') setEditBusy(true)
    const result = await window.electronAPI.sessionCommand(id, {
      type: 'planPreviewEdit', messageId: filePath, action, document: { filePath, content: textRef.current },
      quote: entry?.quote, instruction: entry?.instruction, annotationId: entry?.id,
    }).catch(error => { setEditBusy(false); throw error })
    setEditBusy(result.busy)
    if (result.content !== undefined) { textRef.current = result.content; setText(result.content) }
    if (action === 'apply' && entry?.id && result.replacementText !== undefined) {
      setAnnotations(current => current.map(annotation => annotation.id !== entry.id ? annotation : {
        ...annotation,
        target: { ...annotation.target, selectors: [{ type: 'text-quote', exact: result.replacementText!, prefix: '', suffix: '' }] },
        meta: { ...annotation.meta,
          ...(getAnnotationNoteText(annotation) === entry.instruction ? {
            planPreviewAppliedAt: Date.now(), planPreviewQuote: entry.quote,
            followUp: { text: entry.instruction, lastSentText: entry.instruction, lastSentAt: Date.now() },
          } : { planPreviewAppliedAt: undefined, planPreviewQuote: undefined, followUp: undefined }),
        },
      }))
    }
    if (result.restoredComment) {
      const restored = result.restoredComment
      setAnnotations(current => current.map(annotation => annotation.id !== restored.id ? annotation : {
        ...annotation,
        target: { ...annotation.target, selectors: [{ type: 'text-quote', exact: restored.quote, prefix: '', suffix: '' }] },
        meta: { ...annotation.meta, planPreviewAppliedAt: undefined, planPreviewQuote: undefined, followUp: undefined },
      }))
    }
    return result
  }
  const saveSource = async () => {
    if (!sourceEdit || saving) return
    setSaving(true)
    setFileError('')
    try {
      let id = sessionRef.current
      if (!id) {
        if (!activeWorkspaceId) throw new Error(t('markdownReview.selectAWorkspaceBeforeEditingThis'))
        const session = await onCreateSession(activeWorkspaceId)
        id = session.id
        sessionRef.current = id
        setReviewSession(id)
      }
      const result = await window.electronAPI.sessionCommand(id, { type: 'planPreviewEdit', messageId: filePath, action: 'save', document: { filePath, content: sourceEdit.before, replacement: sourceEdit.draft } })
      if (result.content !== undefined) { textRef.current = result.content; setText(result.content) }
      setSourceEdit(null)
      setManualRevision(value => value + 1)
      setFileNotice(t('markdownReview.savedToTheSameMarkdownFile'))
    } catch (error) { setFileError(fileErrorText(t, error, filePath)) }
    finally { setSaving(false) }
  }
  const comments = annotations.filter(annotation => getAnnotationNoteText(annotation)).map(annotation => ({
    id: annotation.id,
    quote: typeof annotation.meta?.planPreviewQuote === 'string' ? annotation.meta.planPreviewQuote : extractAnnotationSelectedText(annotation, text),
    comment: getAnnotationNoteText(annotation), applied: !!annotation.meta?.planPreviewAppliedAt,
  }))
  const pending = comments.filter(comment => !comment.applied).length
  const previewAnnotations = annotations.map(annotation => ({ ...annotation, target: { ...annotation.target,
    selectors: annotation.target.selectors.some(selector => selector.type === 'text-quote' && selector.exact)
      ? annotation.target.selectors.filter(selector => selector.type !== 'text-position') : annotation.target.selectors,
  } }))
  return <div data-testid="markdown-review" className={cn('flex h-full min-h-0 w-full flex-col', className)}>
    <div ref={root} className="relative z-floating-menu shrink-0 border-b border-subtle bg-background">
      <PlanDocumentReview key={manualRevision} storageKey={storageKey + ':feedback'} documentLabel="document" comments={comments} onEdit={edit} externalBusy={sourceEdit !== null || saving}
        onRemoveComment={removeComment}
        open={open} onClose={() => setOpen(false)} toolbar={
          <><MarkdownPreviewFileActions filePath={filePath} content={text} disabled={sourceEdit !== null || editBusy} onError={setFileError}
            onRefresh={async () => { const latest = await window.electronAPI.readFile(filePath); setText(latest); textRef.current = latest; setFileError(''); setFileNotice(t('markdownReview.previewRefreshed')) }}
            onEdit={() => { setOpen(false); setFileError(''); setFileNotice(''); setSourceEdit({ before: textRef.current, draft: textRef.current }) }} />
          <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)} className="flex items-center gap-1 rounded-md bg-accent-solid px-3 py-1.5 text-label font-semibold text-on-accent">
            {t('markdownReview.review')}{pending ? ' (' + pending + ')' : ''}<ChevronDown aria-hidden className="size-3.5" />
          </button>
          <button type="button" disabled={sourceEdit !== null || editBusy} onClick={() => setFileNotice(t('markdownReview.thisMarkdownFileHasNoPlan'))} className="rounded-md bg-accent-solid px-3 py-1.5 text-label font-semibold text-on-accent disabled:opacity-50">{t('markdownReview.proceed')}</button></>
        } />
    </div>
    {fileError && <p role="alert" className="shrink-0 px-4 py-2 text-label-sm text-destructive">{fileError}</p>}
    {fileNotice && <p role="status" className="shrink-0 px-4 py-2 text-label-sm">{fileNotice}</p>}
    {sourceEdit && <div className="flex min-h-0 flex-1 flex-col gap-2 p-4">
      <textarea aria-label={t('markdownReview.markdownSource')} autoFocus spellCheck={false} value={sourceEdit.draft} disabled={saving} className="min-h-40 flex-1 resize-none rounded border border-[color:var(--border-control)] bg-background p-3 font-mono text-sm" onChange={event => setSourceEdit(current => current && { ...current, draft: event.target.value })} onKeyDown={event => {
        if ((event.ctrlKey || event.metaKey) && !event.altKey && latinOf(event) === 's') { event.preventDefault(); void saveSource() }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!saving) closeSource() }
      }} />
      <div className="flex shrink-0 justify-end gap-2"><button type="button" disabled={saving} onClick={closeSource} className="rounded px-3 py-1.5">{t('markdownReview.cancelEdit')}</button><button type="button" disabled={saving} onClick={() => void saveSource()} className="rounded bg-accent-solid px-3 py-1.5 text-on-accent">{saving ? t('markdownReview.saving') : t('markdownReview.saveFile')}</button></div>
    </div>}
    <article aria-label={t('markdownReview.reviewOf', { name: filePath.split(/[\\/]/).pop() })} className={cn('min-h-0 flex-1 overflow-auto p-6', sourceEdit && 'hidden')} data-markdown-review-document>
      <MarkdownFileScope filePath={filePath} onFileClick={onOpenFile}><AnnotatableMarkdownDocument content={text} messageId={filePath} sessionId={reviewSession ?? undefined}
        annotations={previewAnnotations} commentMode annotationPortal onOpenUrl={onOpenUrl}
        onAddAnnotation={(_id, annotation) => { setAnnotations(current => [...current, annotation]); setOpen(true) }}
        onRemoveAnnotation={(_id, id) => removeComment(id)}
        onUpdateAnnotation={(_id, id, patch) => {
          setAnnotations(current => current.map(annotation => annotation.id !== id ? annotation : {
            ...annotation, ...patch,
            ...(patch.body ? { meta: { ...annotation.meta, ...patch.meta, planPreviewAppliedAt: undefined, planPreviewQuote: undefined,
              followUp: { ...asRecord(patch.meta?.followUp ?? annotation.meta?.followUp), lastSentAt: undefined, lastSentText: undefined, sentAt: undefined, sentText: undefined } } } : {}),
          }))
          setOpen(true)
        }} /></MarkdownFileScope>
    </article>
  </div>
}
