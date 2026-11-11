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
import { MessageCircleQuestion, Send, Square, Trash2, X } from 'lucide-react'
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
import { Textarea } from '@/components/ui/textarea'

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
  const [width, setWidth] = React.useState(readStoredWidth)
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
    try {
      await window.electronAPI.sessionCommand(sessionId, { type: 'editorCommand', request: { kind: 'btwClear' } })
      loadHistory({ sessionId, exchanges: [] })
    } catch (error) {
      setLoadError(errorText(error))
    }
  }

  // Resize from the left edge: dragging left makes the pane wider
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = width
    let latest = startWidth
    const onMove = (move: PointerEvent) => {
      latest = Math.min(BTW_PANE_MAX_WIDTH, Math.max(BTW_PANE_MIN_WIDTH, startWidth + (startX - move.clientX)))
      setWidth(latest)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      storeWidth(latest)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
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
      style={{ width }}
      className="relative flex h-full shrink-0 flex-col border-l border-border-subtle bg-background"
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
        onPointerDown={startResize}
        onKeyDown={resizeByKey}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize hover:bg-accent/30 focus-visible:bg-accent/40 focus-visible:outline-none"
      />
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border-subtle pl-3 pr-2">
        <MessageCircleQuestion className="size-4 shrink-0 text-secondary" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{t('btw.title')}</span>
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
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-3" aria-live="polite">
        {loadError && <p role="alert" className="mb-2 text-label-sm text-destructive">{loadError}</p>}
        {exchanges.length === 0 ? (
          <p className="px-1 py-6 text-center text-label-sm text-tertiary">{t('btw.empty')}</p>
        ) : (
          <ol className="flex flex-col gap-4" aria-label={t('btw.history')}>
            {exchanges.map(exchange => (
              <li key={exchange.id} className="flex flex-col gap-2" data-btw-exchange={exchange.status}>
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wide text-tertiary">{t('btw.youSaid')}</div>
                  <div className="whitespace-pre-wrap break-words text-label">{exchange.question}</div>
                </div>
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wide text-tertiary">{t('btw.nexgileSaid')}</div>
                  {exchange.answer && (
                    <div className="text-label" data-testid="btw-answer">
                      <Markdown>{exchange.answer}</Markdown>
                    </div>
                  )}
                  {exchange.status === 'pending' && (
                    <div className="flex items-center gap-2 text-label-sm text-tertiary">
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
                    <div className="text-label-sm text-tertiary" role="status">{t('btw.stopped')}</div>
                  )}
                  {exchange.truncated && (
                    <div className="text-label-sm text-tertiary">{t('btw.truncated')}</div>
                  )}
                  {exchange.status === 'error' && (
                    <div role="alert" className="text-label-sm text-destructive">{exchange.error}</div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="flex shrink-0 items-end gap-1.5 border-t border-border-subtle p-2">
        <Textarea
          ref={inputRef}
          value={draft}
          rows={2}
          aria-label={t('btw.placeholder')}
          placeholder={t('btw.placeholder')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
          className="min-h-0 flex-1 resize-none"
        />
        <button
          type="button"
          aria-label={t('btw.send')}
          title={t('btw.send')}
          disabled={!draft.trim()}
          onClick={send}
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground disabled:text-disabled"
        >
          <Send className="size-4" />
        </button>
      </div>
    </div>
  )
}
