/**
 * The `/btw` side-question pane (MSH-09, MSH-19), docked beside the chat.
 *
 * A side question is answered from a copy of the conversation by a tool-less model call; neither
 * the question nor the answer is added to the main transcript. The answer streams in, Stop ends
 * it, and the side thread (the last 20 exchanges) is saved, so it is back when the pane reopens.
 * The pane can be resized from its left edge.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue, useSetAtom } from 'jotai'
import { MessageCircleQuestion, Square, Trash2, X } from 'lucide-react'
import { ComposerCard, ComposerTextarea } from '@/components/app-shell/input/ComposerCard'
import { SendButton } from '@/components/app-shell/input/SendButton'
import { Spinner } from '@nexgile/ui'
import { Markdown } from '@/components/markdown'
import {
  BTW_PANE_DEFAULT_WIDTH,
  BTW_PANE_MAX_WIDTH,
  BTW_PANE_MIN_WIDTH,
  btwExchangesAtom,
  loadBtwHistoryAtom,
  toggleBtwPaneAtom,
  upsertBtwExchangeAtom,
  type BtwExchange,
} from '@/atoms/editor-commands'
import { Button } from '@/components/ui/button'
import { ErrorNote } from '@/components/ui/error-note'
import { SIDE_PANE_EDGE_CLASS, SidePaneEdgeLine } from '@/components/app-shell/SidePaneEdge'
import { useMessageBox } from '@/hooks/useMessageBox'
import { useResizeGradient } from '@/hooks/useResizeGradient'
import { cn } from '@/lib/utils'
import { confirmClearSideQuestions } from '@/lib/confirm-delete'

export interface BtwPaneProps {
  sessionId: string
}

const WIDTH_STORAGE_KEY = 'nexgile.btwPane.width'

let exchangeSeq = 0

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Ask a side question: shows it in the pane at once; the answer streams in (exported for the host). */
export function useAskSideQuestion(sessionId: string) {
  const upsert = useSetAtom(upsertBtwExchangeAtom)
  return React.useCallback(async (question: string) => {
    const text = question.trim()
    if (!text) return
    const id = `btw-${Date.now()}-${exchangeSeq++}`
    const pending: BtwExchange = { id, question: text, answer: '', status: 'pending', askedAt: Date.now() }
    upsert({ sessionId, exchange: pending })
    try {
      // The server replies as soon as the question has started; the answer streams in, and ends,
      // as `btw_update` events (App.tsx). A reply that is still pending is not shown, so it never
      // replaces text that streamed in first. (A server that waits for the answer replies with
      // the finished exchange: shown.)
      const result = await window.electronAPI.sessionCommand(sessionId, { type: 'editorCommand', request: { kind: 'btwAsk', question: text, exchangeId: id } })
      if (result.status !== 'pending') upsert({ sessionId, exchange: result })
    } catch (error) {
      upsert({ sessionId, exchange: { ...pending, status: 'error', error: errorText(error), answeredAt: Date.now() } })
    }
  }, [sessionId, upsert])
}

function readStoredWidth(): number {
  try {
    const value = Number(localStorage.getItem(WIDTH_STORAGE_KEY))
    if (Number.isFinite(value) && value > 0) return Math.min(BTW_PANE_MAX_WIDTH, Math.max(BTW_PANE_MIN_WIDTH, value))
  } catch {
    // storage unavailable: use the default
  }
  return BTW_PANE_DEFAULT_WIDTH
}

function storeWidth(width: number): void {
  try {
    localStorage.setItem(WIDTH_STORAGE_KEY, String(Math.round(width)))
  } catch {
    // storage unavailable: the width lasts for this pane only
  }
}

export function BtwPane({ sessionId }: BtwPaneProps) {
  const { t } = useTranslation()
  const allExchanges = useAtomValue(btwExchangesAtom)
  const exchanges = allExchanges[sessionId] ?? []
  const toggle = useSetAtom(toggleBtwPaneAtom)
  const loadHistory = useSetAtom(loadBtwHistoryAtom)
  const ask = useAskSideQuestion(sessionId)
  const [draft, setDraft] = React.useState('')
  const { sends, typed, spellCheck } = useMessageBox()
  const [width, setWidth] = React.useState(readStoredWidth)
  // Its edge looks like the other panes' (a project panel's sash): a line that follows the mouse
  const edge = useResizeGradient()
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const inputRef = React.useRef<HTMLTextAreaElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  const close = React.useCallback(() => toggle({ sessionId, open: false }), [toggle, sessionId])

  React.useEffect(() => {
    inputRef.current?.focus()
  }, [])

  // The saved side thread (earlier exchanges, also after a restart)
  React.useEffect(() => {
    let cancelled = false
    window.electronAPI.sessionCommand(sessionId, { type: 'editorCommand', request: { kind: 'btwHistory' } })
      .then(history => { if (!cancelled) loadHistory({ sessionId, exchanges: history.exchanges }) })
      .catch(error => { if (!cancelled) setLoadError(errorText(error)) })
    return () => { cancelled = true }
  }, [sessionId, loadHistory])

  React.useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [exchanges])

  const send = () => {
    const text = draft.trim()
    if (!text) return
    setDraft('')
    void ask(text)
  }

  const stop = (exchangeId: string) => {
    void window.electronAPI.sessionCommand(sessionId, { type: 'editorCommand', request: { kind: 'btwStop', exchangeId } }).catch(() => {})
  }

  const clear = async () => {
    if (!await confirmClearSideQuestions(exchanges.filter(e => e.status !== 'pending').length)) return
    try {
      await window.electronAPI.sessionCommand(sessionId, { type: 'editorCommand', request: { kind: 'btwClear' } })
      loadHistory({ sessionId, exchanges: [] })
    } catch (error) {
      setLoadError(errorText(error))
    }
  }

  // Resize from the left edge: dragging left makes the pane wider
  const startResize = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    edge.handlers.onMouseDown()
    const startX = e.clientX
    const startWidth = width
    let latest = startWidth
    const onMove = (move: MouseEvent) => {
      latest = Math.min(BTW_PANE_MAX_WIDTH, Math.max(BTW_PANE_MIN_WIDTH, startWidth + (startX - move.clientX)))
      setWidth(latest)
    }
    const onUp = () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      storeWidth(latest)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }
  const resizeByKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 48 : 16
    const delta = e.key === 'ArrowLeft' ? step : e.key === 'ArrowRight' ? -step : 0
    if (!delta) return
    e.preventDefault()
    const next = Math.min(BTW_PANE_MAX_WIDTH, Math.max(BTW_PANE_MIN_WIDTH, width + delta))
    setWidth(next)
    storeWidth(next)
  }

  const finished = exchanges.some(e => e.status !== 'pending')

  return (
    <div
      role="region"
      aria-label={t('btw.title')}
      data-btw-width={width}
      style={{ '--btw-pane-width': `${width}px` } as React.CSSProperties}
      className={cn(
        'relative flex h-full w-[var(--btw-pane-width)] shrink-0 flex-col border-l border-subtle bg-background',
        // A narrow chat page (a phone, a thread's pane): over the transcript, which would be left a few letters wide beside it
        '@max-[719px]/chatpage:absolute @max-[719px]/chatpage:inset-0 @max-[719px]/chatpage:z-20 @max-[719px]/chatpage:w-full @max-[719px]/chatpage:border-l-0',
      )}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          close()
        }
      }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('btw.resize')}
        aria-valuemin={BTW_PANE_MIN_WIDTH}
        aria-valuemax={BTW_PANE_MAX_WIDTH}
        aria-valuenow={width}
        tabIndex={0}
        ref={edge.ref}
        title={t('btw.resize')}
        onMouseDown={startResize}
        onMouseMove={edge.handlers.onMouseMove}
        onMouseLeave={edge.handlers.onMouseLeave}
        onKeyDown={resizeByKey}
        className={cn(SIDE_PANE_EDGE_CLASS, '@max-[719px]/chatpage:hidden')}
      >
        <SidePaneEdgeLine style={edge.gradientStyle} />
      </div>
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-subtle pl-3.5 pr-2">
        <MessageCircleQuestion className="size-4 shrink-0 text-secondary" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-label font-semibold text-foreground">{t('btw.title')}</span>
        <button
          type="button"
          aria-label={t('btw.clear')}
          title={t('btw.clear')}
          disabled={!finished}
          onClick={() => void clear()}
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground disabled:text-disabled"
        >
          <Trash2 className="size-4" />
        </button>
        <button
          type="button"
          aria-label={t('btw.close')}
          title={t('btw.close')}
          onClick={close}
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-3.5 py-4" aria-live="polite">
        {loadError && <p role="alert" className="mb-3 text-label-sm text-destructive">{loadError}</p>}
        {exchanges.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
            <MessageCircleQuestion className="size-6 text-tertiary" strokeWidth={1.5} aria-hidden="true" />
            <p className="text-label-sm text-tertiary">{t('btw.empty')}</p>
          </div>
        ) : (
          <ol className="flex flex-col gap-5" aria-label={t('btw.history')}>
            {exchanges.map(exchange => (
              <li key={exchange.id} className="flex flex-col gap-2.5" data-btw-exchange={exchange.status}>
                {/* As the chat: the question in the person's bubble, the answer as plain text under it */}
                <div className="ml-auto w-fit max-w-[88%] rounded-xl bg-user-message-bubble px-3 py-1.5 text-label text-foreground">
                  <span className="sr-only">{t('btw.youSaid')}</span>
                  <div className="whitespace-pre-wrap break-words">{exchange.question}</div>
                </div>
                <div className="min-w-0">
                  <span className="sr-only">{t('btw.nexgileSaid')}</span>
                  {exchange.answer && (
                    <div className="text-label text-foreground [&_p:first-child]:mt-0 [&_p:last-child]:mb-0" data-testid="btw-answer">
                      <Markdown lineBreaks>{exchange.answer}</Markdown>
                    </div>
                  )}
                  {exchange.status === 'pending' && (
                    <div className="mt-1 flex items-center gap-2 text-label-sm text-tertiary">
                      <Spinner className="text-label-sm" />
                      <span className="flex-1">{t('btw.answering')}</span>
                      <button
                        type="button"
                        onClick={() => stop(exchange.id)}
                        className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-secondary hover:bg-fill-hover hover:text-foreground"
                      >
                        <Square className="size-3" aria-hidden="true" />
                        {t('btw.stop')}
                      </button>
                    </div>
                  )}
                  {exchange.status === 'stopped' && (
                    <div className="mt-1 text-label-sm text-tertiary" role="status">{t('btw.stopped')}</div>
                  )}
                  {exchange.truncated && (
                    <div className="mt-1 text-label-sm text-tertiary">{t('btw.truncated')}</div>
                  )}
                  {exchange.status === 'error' && (
                    <ErrorNote error={exchange.error ?? ''} title={t('btw.failed')} className="mt-1" />
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
      {/* The chat's message box (shared ComposerCard): the question and Send */}
      <div className="shrink-0 px-3 pt-1 pb-3">
        <ComposerCard
          active={false}
          trailing={
            <SendButton
              isProcessing={false}
              disabled={!draft.trim()}
              onStop={() => {}}
              onSend={send}
              sendLabel={t('btw.send')}
              sendTitle={t('btw.send')}
            />
          }
        >
          <ComposerTextarea
            ref={inputRef}
            value={draft}
            aria-label={t('btw.placeholder')}
            placeholder={t('btw.placeholder')}
            onChange={(e) => setDraft(typed(e))}
            spellCheck={spellCheck}
            onKeyDown={(e) => {
              if (sends(e)) {
                e.preventDefault()
                send()
              }
            }}
          />
        </ComposerCard>
      </div>
    </div>
  )
}
