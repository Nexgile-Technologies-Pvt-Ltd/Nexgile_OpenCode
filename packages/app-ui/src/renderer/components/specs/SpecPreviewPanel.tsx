import * as React from 'react'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { ChevronDown, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AnnotationV1 } from '@nexgile/core'
import { asRecord, extractAnnotationSelectedText, getAnnotationNoteText, isAnnotationFollowUpSent, MarkdownFileScope } from '@nexgile/ui'
import { encodeSpecCheckpointReply, specCheckpointChoiceOf, type SpecCheckpointChoice } from '@nexgile/shared/specs/checkpoint'
import { AnnotatableMarkdownDocument } from '../../../../../../packages/ui/src/components/overlay/AnnotatableMarkdownDocument'
import { pendingUserQuestionsAtom, removePendingUserQuestionAtom } from '@/atoms/user-questions'
import { MarkdownPreviewFileActions } from '@/components/markdown-review/MarkdownReview'
import { fileErrorText } from '@/lib/file-error'
import { placed } from '@/lib/local-storage'
import { toastWithUndo, withItemBack } from '@/lib/undo-toast'
import { unlessTypedOn } from '@/hooks/useTypedOn'

export const OPEN_SPEC_PREVIEW = 'nexgile:open-spec-preview'

export function isSpecPreviewPath(path: string): boolean {
  return /(?:^|\/)\.nexgile\/specs\/[^/]+\/(requirements|bugfix|design|tasks)\.md$/i.test(path.replace(/\\/g, '/'))
}

export function sameSpecPreviewPath(a: string, b: string): boolean {
  const normalize = (path: string) => {
    const normalized = path.replace(/\\/g, '/')
    return /^[a-z]:\//i.test(normalized) ? normalized.toLowerCase() : normalized
  }
  return normalize(a) === normalize(b)
}

/**
 * The Markdown file the chat page shows beside the chat (a spec's preview), or null. A spec's
 * preview opens by itself; its card offers Open preview only while it is closed.
 */
export const OpenSpecPreviewContext = React.createContext<string | null>(null)

/** Spec reviews answer only the checkpoint for the displayed document. */
export function SpecPreviewPanel({ sessionId, filePath, onClose, onOpenFile, onOpenUrl }: {
  sessionId: string
  filePath: string
  onClose: () => void
  onOpenFile: (path: string) => void
  onOpenUrl: (url: string) => void
}) {
  const { t } = useTranslation()
  const store = useStore()
  const requests = useAtomValue(pendingUserQuestionsAtom)[sessionId]
  const request = requests?.find(item => item.kind === 'followup' && item.spec && sameSpecPreviewPath(item.spec.absolutePath, filePath))
  const checkpoint = request?.kind === 'followup' ? request : undefined
  const [displayCheckpoint, setDisplayCheckpoint] = React.useState(checkpoint)
  React.useEffect(() => { if (checkpoint) setDisplayCheckpoint(checkpoint) }, [checkpoint])
  const removeQuestion = useSetAtom(removePendingUserQuestionAtom)
  const storageKey = `nexgile:spec-review:${placed(`${sessionId}:${filePath}`)}`
  const [annotations, setAnnotations] = React.useState<AnnotationV1[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
      return Array.isArray(saved) ? saved.filter(item => item?.id && Array.isArray(item.body) && Array.isArray(item.target?.selectors)) : []
    } catch { return [] }
  })
  const [feedback, setFeedback] = React.useState(() => {
    try { return localStorage.getItem(`${storageKey}:feedback`) ?? '' } catch { return '' }
  })
  const [content, setContent] = React.useState<string | null>(null)
  const [readRequest, setReadRequest] = React.useState<string | undefined>()
  const [readError, setReadError] = React.useState('')
  const [error, setError] = React.useState('')
  const [reviewOpen, setReviewOpen] = React.useState(false)
  const reviewRoot = React.useRef<HTMLDivElement>(null)
  const [busy, setBusy] = React.useState(false)
  const sending = React.useRef(false)
  const [sentRequest, setSentRequest] = React.useState<string | null>(null)
  const [sentChoice, setSentChoice] = React.useState<SpecCheckpointChoice | null>(null)
  const title = filePath.replace(/\\/g, '/').split('/').slice(-2).join(' / ')

  React.useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(annotations)) } catch { /* Keep the in-memory draft. */ }
  }, [annotations, storageKey])
  React.useEffect(() => {
    try { localStorage.setItem(`${storageKey}:feedback`, feedback) } catch { /* Keep the in-memory draft. */ }
  }, [feedback, storageKey])
  React.useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    const read = async () => {
      try {
        const text = await window.electronAPI.readFile(filePath)
        if (!disposed) { setContent(text); setReadRequest(checkpoint?.requestId); setReadError('') }
      } catch (cause) {
        if (!disposed) setReadError(fileErrorText(t, cause, filePath))
      } finally {
        if (!disposed) timer = setTimeout(read, 1000)
      }
    }
    void read()
    return () => { disposed = true; clearTimeout(timer) }
  }, [filePath, checkpoint?.requestId])
  React.useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (reviewOpen) setReviewOpen(false)
      else onClose()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [reviewOpen, onClose])
  React.useEffect(() => {
    if (!reviewOpen) return
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !reviewRoot.current?.contains(event.target)) setReviewOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [reviewOpen])

  const comments = annotations.filter(annotation => getAnnotationNoteText(annotation) && !isAnnotationFollowUpSent(annotation))
  const sent = annotations.filter(isAnnotationFollowUpSent)
  // Files change during review: old character offsets can highlight a different passage.
  const previewAnnotations = React.useMemo(() => annotations.map(annotation => ({
    ...annotation,
    target: { ...annotation.target, selectors: annotation.target.selectors.some(selector => selector.type === 'text-quote' && selector.exact)
      ? annotation.target.selectors.filter(selector => selector.type !== 'text-position')
      : annotation.target.selectors },
  })), [annotations])
  const available = !busy && !readError && content !== null && !!checkpoint && readRequest === checkpoint.requestId && checkpoint.requestId !== sentRequest
  const choices = (checkpoint ?? displayCheckpoint)?.suggestions.flatMap(suggestion => {
    const choice = specCheckpointChoiceOf(suggestion.answer)
    return choice && choice !== 'keepRefining' ? [choice] : []
  }) ?? []
  const closedProceed = /(?:requirements|bugfix)\.md$/i.test(filePath) ? t('specPreview.proceedToDesign') : /design\.md$/i.test(filePath) ? t('specPreview.proceedToTasks') : t('specPreview.doneRunLater')

  const submit = async (choice: SpecCheckpointChoice) => {
    if (!available || sending.current) return
    if (choice === 'keepRefining' && !comments.length && !feedback.trim()) return
    // Recheck the exact request: an older preview must not answer the next phase's question.
    const live = store.get(pendingUserQuestionsAtom)[sessionId]?.find(item => item.requestId === checkpoint?.requestId)
    if (live?.kind !== 'followup' || !live.spec || !sameSpecPreviewPath(live.spec.absolutePath, filePath)) {
      setError(t('specPreview.thisDocumentIsNoLongerWaiting'))
      return
    }
    sending.current = true
    setBusy(true)
    setError('')
    setReviewOpen(false)
    try {
      const accepted = await window.electronAPI.respondToUserQuestion(sessionId, live.requestId, {
        action: 'answer',
        text: encodeSpecCheckpointReply({ choice, feedback, comments: comments.map(annotation => ({
          quote: extractAnnotationSelectedText(annotation, content ?? ''), comment: getAnnotationNoteText(annotation),
        })) }),
      })
      if (!accepted) throw new Error(t('specPreview.thisReviewHasAlreadyClosedYour'))
      setSentRequest(live.requestId)
      removeQuestion({ sessionId, requestId: live.requestId })
      setSentChoice(choice)
      const submitted = new Map(comments.map(annotation => [annotation.id, getAnnotationNoteText(annotation)]))
      setAnnotations(current => current.map(annotation => submitted.has(annotation.id) ? {
        ...annotation,
        meta: { ...annotation.meta, followUp: { ...asRecord(annotation.meta?.followUp), lastSentAt: Date.now(), lastSentText: submitted.get(annotation.id) } },
      } : annotation))
      setFeedback(unlessTypedOn(feedback, ''))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setReviewOpen(true)
    } finally { sending.current = false; setBusy(false) }
  }

  return (
    <section aria-label={t('specPreview.specPreview')} data-spec-preview-dock className="flex h-full w-1/2 min-w-[360px] shrink-0 flex-col border-l border-subtle bg-background @max-[719px]/chatpage:order-first @max-[719px]/chatpage:h-3/5 in-data-compact:h-full! @max-[719px]/chatpage:shrink @max-[719px]/chatpage:w-full @max-[719px]/chatpage:min-w-0 @max-[719px]/chatpage:border-l-0 @max-[719px]/chatpage:border-b">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-subtle px-3">
        <span className="truncate text-label font-medium" title={filePath}>{title} · {t('overlay.preview')}</span>
        <button type="button" aria-label={t('common.close')} onClick={onClose} className="rounded p-1.5 text-secondary hover:bg-fill-hover"><X aria-hidden className="size-4" /></button>
      </div>
      <div ref={reviewRoot} className="relative z-floating-menu shrink-0 border-b border-subtle bg-background">
        <div className="flex flex-wrap items-center justify-end gap-2 px-3 py-2" data-spec-preview-toolbar>
          <MarkdownPreviewFileActions filePath={filePath} content={content} onError={setError} />
          <button type="button" disabled={!available} title={!available ? t('specPreview.thisDocumentIsNotCurrentlyWaiting') : undefined} aria-expanded={reviewOpen} onClick={() => setReviewOpen(value => !value)} className="flex items-center gap-1 rounded-md bg-accent-solid px-3 py-1.5 text-label font-semibold text-on-accent disabled:opacity-50" data-spec-preview-review>
            {t('plan.exit.review')}{comments.length ? ` (${comments.length})` : ''}<ChevronDown aria-hidden className="size-3.5" />
          </button>
          {choices.length > 0 && <button type="button" disabled={!available} title={comments.length ? `${comments.length} comment${comments.length === 1 ? '' : 's'} will be sent with this choice` : undefined} onClick={() => void submit(choices[0]!)} data-spec-preview-proceed className="rounded-md bg-accent-solid px-3 py-1.5 text-label text-on-accent disabled:opacity-50">{t(`chat.specCheckpoint.choices.${choices[0]}`)}{comments.length ? ` (${comments.length})` : ''}</button>}
          {!choices.length && <button type="button" disabled title={t('specPreview.thisDocumentIsNotCurrentlyWaiting')} data-spec-preview-proceed className="rounded-md bg-accent-solid px-3 py-1.5 text-label text-on-accent opacity-50">{closedProceed}</button>}
          {choices.length > 1 && <select aria-label={t('specPreview.otherReviewActions')} value="" disabled={!available} className="max-w-36 rounded border border-[color:var(--border-control)] bg-background p-1 text-label" onChange={event => { if (event.target.value) void submit(event.target.value as SpecCheckpointChoice) }}>
            <option value="">{t('specPreview.otherActions')}</option>
            {choices.slice(1).map(choice => <option key={choice} value={choice}>{t(`chat.specCheckpoint.choices.${choice}`)}</option>)}
          </select>}
        </div>
        {reviewOpen && <div role="group" aria-label={t('specPreview.reviewThisSpecification')} data-spec-preview-review-card className="absolute right-2 top-full z-floating-menu flex max-h-[min(360px,50vh)] w-[360px] max-w-[calc(100%_-_1rem)] flex-col gap-2 overflow-hidden rounded-lg border border-subtle bg-background p-3 shadow-modal-small">
          <div className="flex shrink-0 items-center justify-between text-label font-medium">{t('specPreview.reviewThisSpecification')}<button type="button" aria-label={t('specPreview.closeReview')} onClick={() => setReviewOpen(false)}><X aria-hidden className="size-4" /></button></div>
          <div className="flex min-h-0 flex-col gap-2 overflow-y-auto text-label-sm">
            <p>{t('specPreview.selectTextOrHoverOverA')}</p>
            {sent.length > 0 && <details data-spec-preview-history><summary className="cursor-pointer">{t('specPreview.sentComments', { number: sent.length })}</summary><div className="max-h-24 space-y-2 overflow-y-auto">{sent.map(annotation => <div key={annotation.id} className="rounded bg-fill-hover p-2"><blockquote className="max-h-16 overflow-y-auto border-l pl-2">{extractAnnotationSelectedText(annotation, content ?? '')}</blockquote>{getAnnotationNoteText(annotation)}</div>)}</div><button type="button" disabled={busy} onClick={() => setAnnotations(current => current.filter(annotation => !isAnnotationFollowUpSent(annotation)))}>{t('specPreview.clearSentComments')}</button></details>}
            {comments.length > 0 && <div className="max-h-28 shrink-0 space-y-2 overflow-y-auto">{comments.map(annotation => <div key={annotation.id} className="rounded bg-fill-hover p-2" data-spec-preview-comment><blockquote className="max-h-16 overflow-y-auto border-l pl-2">{extractAnnotationSelectedText(annotation, content ?? '')}</blockquote><p className="whitespace-pre-wrap">{getAnnotationNoteText(annotation)}</p><button type="button" disabled={busy} onClick={() => setAnnotations(current => current.filter(item => item.id !== annotation.id))}>{t('common.delete')}</button></div>)}</div>}
            <textarea aria-label={t('specPreview.overallFeedback')} placeholder={t('specPreview.anythingToChangeOverallOptional')} rows={2} value={feedback} disabled={!available} onChange={event => setFeedback(event.target.value)} onKeyDown={event => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault()
                void submit('keepRefining')
              }
            }} className="min-h-16 max-h-24 w-full shrink-0 resize-y rounded border border-[color:var(--border-control)] bg-background p-2" />
            {error && <p role="alert" className="text-destructive">{error}</p>}
          </div>
          <div className="flex shrink-0 items-center justify-between gap-2 text-label-sm"><span>{t('planReview.waiting', { count: comments.length })}</span><button type="button" disabled={!available || (!comments.length && !feedback.trim())} onClick={() => void submit('keepRefining')} data-spec-preview-submit className="rounded-md bg-accent-solid px-3 py-1.5 text-on-accent disabled:opacity-50">{t('specPreview.submit')}</button></div>
        </div>}
      </div>
      {!checkpoint && <p role="status" className="shrink-0 px-4 py-2 text-label-sm text-secondary">{sentChoice === 'keepRefining' ? t('specPreview.reviewSentWaitingForTheAgent') : sentChoice ? t('specPreview.sent', { sentChoice: t(`chat.specCheckpoint.choices.${sentChoice}`) }) : t('specPreview.thisDocumentIsNotCurrentlyWaiting')}</p>}
      {readError && <p role="alert" className="px-4 py-2 text-label-sm text-destructive">{readError}</p>}
      {error && !reviewOpen && <p role="alert" className="px-4 py-2 text-label-sm text-destructive">{error}</p>}
      <div className="min-h-0 flex-1 overflow-auto p-6" data-spec-preview-document>
        {content === null ? <p>{t('specPreview.loadingDocument')}</p> : <MarkdownFileScope filePath={filePath} onFileClick={onOpenFile}><AnnotatableMarkdownDocument
          content={content} messageId={filePath} sessionId={sessionId} annotations={previewAnnotations}
          commentMode annotationPortal onOpenUrl={onOpenUrl}
          onAddAnnotation={!available ? undefined : (_id, annotation) => { setAnnotations(current => [...current, annotation]); setReviewOpen(true) }}
          onRemoveAnnotation={(_id, id) => {
            const at = annotations.findIndex(annotation => annotation.id === id)
            const gone = annotations[at]
            setAnnotations(current => current.filter(annotation => annotation.id !== id))
            if (gone) toastWithUndo(t('markdownReview.commentRemoved'), () => setAnnotations(current => withItemBack(current, gone, at)), { id: `review-comment:${id}` })
          }}
          onUpdateAnnotation={(_id, id, patch) => {
            setAnnotations(current => current.map(annotation => annotation.id === id ? {
              ...annotation, ...patch,
              // Saving an edited comment makes it a fresh review, even if the instruction is reused.
              ...(patch.body ? { meta: { ...annotation.meta, ...patch.meta, followUp: { ...asRecord(patch.meta?.followUp ?? annotation.meta?.followUp), lastSentAt: undefined, lastSentText: undefined, sentAt: undefined, sentText: undefined } } } : {}),
            } : annotation))
            setReviewOpen(true)
          }}
        /></MarkdownFileScope>}
      </div>
    </section>
  )
}
