/**
 * Markdown Review mode (#25; KR-22, CW-12).
 *
 * Shows a Markdown file rendered, with a comments column. Selecting text in the
 * document offers two actions:
 * - Comment: attach a note to the passage. Comments collect in the column and
 *   are sent to the agent together, in one message ("Send comments").
 * - Edit with agent ("Edit with Claude"): describe a change and the agent
 *   rewrites that passage in the file itself. The document reloads as the file
 *   changes on disk.
 *
 * Commented passages are highlighted with the CSS Custom Highlight API, so the
 * rendered Markdown's DOM is never modified.
 */

import * as React from 'react'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { MessageSquarePlus, Send, Sparkles, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Markdown } from '@nexgile/ui'
import { cn } from '@/lib/utils'
import {
  buildNormalizedIndex,
  findAllOccurrences,
  formatEditPassageMessage,
  formatReviewCommentsMessage,
  normalizeText,
  reviewCommentStore,
  type NormalizedIndex,
  type ReviewComment,
} from '@/lib/markdown-review'

const BLOCK_SELECTOR = 'p,li,h1,h2,h3,h4,h5,h6,pre,blockquote,td,th,tr,table,ul,ol,div,section'

interface DocumentText {
  nodes: Text[]
  index: NormalizedIndex
}

/** The document's text nodes and their whitespace-normalized text. */
function readDocumentText(root: HTMLElement): DocumentText {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  const breaks: boolean[] = []
  let previousBlock: Element | null = null
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text
    const block = text.parentElement?.closest(BLOCK_SELECTOR) ?? null
    breaks.push(nodes.length > 0 && block !== previousBlock)
    previousBlock = block
    nodes.push(text)
  }
  return { nodes, index: buildNormalizedIndex(nodes.map(n => n.data), breaks) }
}

/** DOM range of the `occurrence`-th match of `quote` (normalized), or null. */
function rangeForQuote(doc: DocumentText, quote: string, occurrence: number): Range | null {
  const needle = normalizeText(quote)
  const starts = findAllOccurrences(doc.index.text, needle)
  const start = starts[Math.min(occurrence, starts.length - 1)]
  if (start === undefined || starts.length === 0) return null
  const first = doc.index.origins[start]
  const last = doc.index.origins[start + needle.length - 1]
  if (!first || !last) return null
  const range = document.createRange()
  range.setStart(doc.nodes[first[0]]!, first[1])
  range.setEnd(doc.nodes[last[0]]!, last[1] + 1)
  return range
}

/** Which occurrence of the selected text the selection is (the first at or after its start). */
function occurrenceOfSelection(doc: DocumentText, quote: string, selection: Range): number {
  const needle = normalizeText(quote)
  const starts = findAllOccurrences(doc.index.text, needle)
  for (let i = 0; i < starts.length; i++) {
    const origin = doc.index.origins[starts[i]!]
    if (!origin) continue
    try {
      if (selection.comparePoint(doc.nodes[origin[0]]!, origin[1]) >= 0) return i
    } catch {
      // node outside the selection's document: ignore
    }
  }
  return 0
}

function useReviewComments(filePath: string): [ReviewComment[], (next: ReviewComment[]) => void] {
  const comments = useSyncExternalStore(
    reviewCommentStore.subscribe,
    () => reviewCommentStore.get(filePath),
  )
  const setComments = useCallback((next: ReviewComment[]) => reviewCommentStore.set(filePath, next), [filePath])
  return [comments, setComments]
}

interface PendingSelection {
  quote: string
  occurrence: number
  /** Popover position, relative to the scroll container's content box. */
  top: number
  left: number
}

export type MarkdownReviewSendTarget = 'current' | 'new'

export interface MarkdownReviewProps {
  filePath: string
  content: string
  /** Send a message to the agent. Rejects (or throws) when it could not be sent. */
  onSendToAgent: (message: string) => Promise<void> | void
  /** Where messages go: the chat in focus, or a new chat started for them. */
  sendTarget: MarkdownReviewSendTarget
  onOpenUrl?: (url: string) => void
  onOpenFile?: (path: string) => void
  className?: string
}

export function MarkdownReview({
  filePath,
  content,
  onSendToAgent,
  sendTarget,
  onOpenUrl,
  onOpenFile,
  className,
}: MarkdownReviewProps) {
  const { t } = useTranslation()
  const [comments, setComments] = useReviewComments(filePath)
  const scrollRef = useRef<HTMLDivElement>(null)
  const docRef = useRef<HTMLElement>(null)
  const [pending, setPending] = useState<PendingSelection | null>(null)
  const [popoverMode, setPopoverMode] = useState<'menu' | 'comment' | 'edit'>('menu')
  const [draft, setDraft] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [missing, setMissing] = useState<Set<string>>(new Set())
  const highlightName = `md-review-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  // ── Highlight commented passages (re-done when the document or comments change) ──
  useLayoutEffect(() => {
    const root = docRef.current
    // HighlightRegistry is map-like; the TS lib in use doesn't declare its Map methods.
    const highlights = (typeof CSS !== 'undefined' ? CSS.highlights : undefined) as unknown as Map<string, Highlight> | undefined
    if (!root) return
    const doc = readDocumentText(root)
    const ranges: Range[] = []
    const notFound = new Set<string>()
    for (const comment of comments) {
      const range = rangeForQuote(doc, comment.quote, comment.occurrence)
      if (range) ranges.push(range)
      else notFound.add(comment.id)
    }
    setMissing(prev => (prev.size === notFound.size && [...notFound].every(id => prev.has(id)) ? prev : notFound))
    if (highlights && typeof Highlight !== 'undefined') {
      if (ranges.length > 0) highlights.set(highlightName, new Highlight(...ranges))
      else highlights.delete(highlightName)
    }
    return () => { highlights?.delete(highlightName) }
  }, [comments, content, highlightName])

  // ── Selection → popover ──
  const captureSelection = useCallback(() => {
    const root = docRef.current
    const scroller = scrollRef.current
    const selection = window.getSelection()
    if (!root || !scroller || !selection || selection.rangeCount === 0 || selection.isCollapsed) return
    const range = selection.getRangeAt(0)
    if (!root.contains(range.commonAncestorContainer)) return
    const quote = normalizeText(selection.toString())
    if (!quote) return
    const doc = readDocumentText(root)
    const occurrence = occurrenceOfSelection(doc, quote, range)
    const rect = range.getBoundingClientRect()
    const box = scroller.getBoundingClientRect()
    setPending({
      quote,
      occurrence,
      top: rect.bottom - box.top + scroller.scrollTop + 6,
      left: Math.max(8, Math.min(rect.left - box.left + scroller.scrollLeft, box.width - 340)),
    })
    setPopoverMode('menu')
    setDraft('')
  }, [])

  const closePopover = useCallback(() => {
    setPending(null)
    setDraft('')
    setPopoverMode('menu')
  }, [])

  // Dismiss on a click outside the popover and the document's selection.
  useEffect(() => {
    if (!pending) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (target instanceof Element && target.closest('[data-md-review-popover]')) return
      closePopover()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [pending, closePopover])

  const send = useCallback(async (message: string, done: string) => {
    setSending(true)
    setStatus(null)
    try {
      await onSendToAgent(message)
      setStatus(done)
      return true
    } catch (error) {
      setStatus(t('markdownReview.sendFailed', { error: error instanceof Error ? error.message : String(error) }))
      return false
    } finally {
      setSending(false)
    }
  }, [onSendToAgent, t])

  const submitDraft = useCallback(async () => {
    if (!pending || !draft.trim()) return
    if (popoverMode === 'comment') {
      setComments([...comments, {
        id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        quote: pending.quote,
        occurrence: pending.occurrence,
        note: draft.trim(),
        createdAt: Date.now(),
      }])
      window.getSelection()?.removeAllRanges()
      closePopover()
      return
    }
    if (popoverMode === 'edit') {
      const ok = await send(
        formatEditPassageMessage(filePath, pending.quote, draft),
        sendTarget === 'new' ? t('markdownReview.editAskedNew') : t('markdownReview.editAskedCurrent'),
      )
      if (ok) {
        window.getSelection()?.removeAllRanges()
        closePopover()
      }
    }
  }, [pending, draft, popoverMode, comments, setComments, closePopover, send, filePath, sendTarget, t])

  const sendComments = useCallback(async () => {
    if (comments.length === 0) return
    const count = comments.length
    const ok = await send(
      formatReviewCommentsMessage(filePath, comments),
      sendTarget === 'new' ? t('markdownReview.sentNew', { count }) : t('markdownReview.sentCurrent', { count }),
    )
    if (ok) setComments([])
  }, [comments, send, filePath, sendTarget, setComments, t])

  const fileName = useMemo(() => filePath.split(/[\\/]/).pop() ?? filePath, [filePath])

  return (
    <div className={cn('flex h-full min-h-0 w-full', className)} data-testid="markdown-review">
      <style>{`::highlight(${highlightName}) { background-color: color-mix(in oklab, var(--accent, #f5c400) 28%, transparent); }`}</style>
      <div ref={scrollRef} className="relative flex-1 min-w-0 overflow-auto">
        <article
          ref={docRef}
          aria-label={t('markdownReview.documentLabel', { name: fileName })}
          className="px-10 py-8 max-w-[860px] mx-auto text-sm select-text"
          onMouseUp={() => setTimeout(captureSelection, 0)}
          onKeyUp={(event) => { if (event.shiftKey) captureSelection() }}
        >
          <Markdown mode="minimal" onUrlClick={onOpenUrl} onFileClick={onOpenFile} hideFirstMermaidExpand={false}>
            {content}
          </Markdown>
        </article>

        {pending && (
          <div
            data-md-review-popover
            role="dialog"
            aria-label={t('markdownReview.selectedPassage')}
            className="absolute z-10 w-[330px] rounded-[10px] bg-background shadow-strong p-1.5"
            style={{ top: pending.top, left: pending.left }}
          >
            {popoverMode === 'menu' ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 h-7 px-2 rounded-[6px] text-[13px] hover:bg-foreground/5"
                  onClick={() => setPopoverMode('comment')}
                >
                  <MessageSquarePlus className="w-3.5 h-3.5" /> {t('markdownReview.comment')}
                </button>
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 h-7 px-2 rounded-[6px] text-[13px] hover:bg-foreground/5"
                  onClick={() => setPopoverMode('edit')}
                >
                  <Sparkles className="w-3.5 h-3.5" /> {t('markdownReview.editWithAgent')}
                </button>
              </div>
            ) : (
              <form
                className="flex flex-col gap-1.5"
                onSubmit={(event) => { event.preventDefault(); void submitDraft() }}
              >
                <textarea
                  autoFocus
                  rows={3}
                  value={draft}
                  aria-label={popoverMode === 'comment' ? t('markdownReview.commentLabel') : t('markdownReview.editLabel')}
                  placeholder={popoverMode === 'comment' ? t('markdownReview.commentPlaceholder') : t('markdownReview.editPlaceholder')}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      void submitDraft()
                    } else if (event.key === 'Escape') {
                      event.stopPropagation()
                      closePopover()
                    }
                  }}
                  className="w-full resize-none rounded-[6px] bg-foreground/[0.03] px-2 py-1.5 text-[13px] outline-none placeholder:text-foreground/40"
                />
                <div className="flex items-center justify-end gap-1">
                  <button type="button" className="h-7 px-2 rounded-[6px] text-[13px] text-foreground/60 hover:bg-foreground/5" onClick={closePopover}>
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={!draft.trim() || sending}
                    className="h-7 px-2.5 rounded-[6px] text-[13px] font-medium bg-foreground text-background disabled:opacity-40"
                  >
                    {popoverMode === 'comment' ? t('markdownReview.addComment') : t('markdownReview.askAgentToEdit')}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>

      <aside aria-label={t('markdownReview.commentsRegion')} className="w-[300px] shrink-0 border-l border-foreground/5 flex flex-col min-h-0 bg-foreground/[0.015]">
        <div className="flex items-center gap-2 px-4 h-11 shrink-0 border-b border-foreground/5">
          <span className="text-[13px] font-medium">{t('markdownReview.commentsHeading')}</span>
          <span className="text-xs text-foreground/50">{comments.length}</span>
          <span className="flex-1" />
          <button
            type="button"
            disabled={comments.length === 0 || sending}
            onClick={() => { void sendComments() }}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[6px] text-[13px] font-medium bg-foreground text-background disabled:opacity-40"
          >
            <Send className="w-3.5 h-3.5" />
            {comments.length > 0 ? t('markdownReview.sendCountToAgent', { count: comments.length }) : t('markdownReview.sendToAgent')}
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-auto px-3 py-3 flex flex-col gap-2">
          {comments.length === 0 && (
            <p className="text-xs text-foreground/50 px-1 leading-relaxed">
              {sendTarget === 'new' ? t('markdownReview.emptyHintNew') : t('markdownReview.emptyHintCurrent')}
            </p>
          )}
          {comments.map((comment, index) => (
            <div key={comment.id} role="article" aria-label={t('markdownReview.commentN', { n: index + 1 })} className="rounded-[8px] bg-background shadow-minimal px-3 py-2">
              <div className="flex items-start gap-2">
                <blockquote className="flex-1 min-w-0 border-l-2 border-accent/60 pl-2 text-xs text-foreground/60 line-clamp-3">
                  {comment.quote}
                </blockquote>
                <button
                  type="button"
                  aria-label={t('markdownReview.deleteCommentN', { n: index + 1 })}
                  className="p-1 rounded hover:bg-foreground/5 text-foreground/40 hover:text-foreground"
                  onClick={() => setComments(comments.filter(c => c.id !== comment.id))}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
              <p className="mt-1.5 text-[13px] whitespace-pre-wrap break-words">{comment.note}</p>
              {missing.has(comment.id) && (
                <p className="mt-1 text-[11px] text-foreground/40">{t('markdownReview.passageMissing')}</p>
              )}
            </div>
          ))}
        </div>
        {status && (
          <p role="status" className="px-4 py-2.5 text-xs text-foreground/60 border-t border-foreground/5">{status}</p>
        )}
      </aside>
    </div>
  )
}
