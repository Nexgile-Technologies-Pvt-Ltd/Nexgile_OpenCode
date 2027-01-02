/**
 * THR-09: the project's `/btw` side pane, at the right of the project chat. A side question is
 * answered from what the coordinator knows of the project (its settings, instructions, memory,
 * threads and recent chat) by one model call with no tools: it changes nothing and reaches
 * neither the coordinator nor a thread. Earlier side questions come back when the pane opens.
 */

import * as React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MessageCircleQuestion, Send, Square, Trash2, X } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { Markdown } from '@/components/markdown'
import { Textarea } from '@/components/ui/textarea'
import { useMessageBox } from '@/hooks/useMessageBox'
import { confirmClearSideQuestions } from '@/lib/confirm-delete'
import type { BtwExchange } from '@nexgile/shared/slash-commands/btw'

let exchangeSeq = 0

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The pane's side questions, and asking one (the question shows at once; the answer follows). */
export function useProjectSideQuestions(workspaceId: string, projectSlug: string) {
  const [exchanges, setExchanges] = useState<BtwExchange[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const upsert = useCallback((exchange: BtwExchange) => {
    setExchanges(current => {
      const at = current.findIndex(e => e.id === exchange.id)
      if (at < 0) return [...current, exchange]
      const next = [...current]
      next[at] = exchange
      return next
    })
  }, [])
  const load = useCallback(async () => {
    try {
      const history = await window.electronAPI.threads.getSideQuestions(workspaceId, projectSlug)
      // Keep a question still being answered here.
      setExchanges(current => [...history.filter(h => !current.some(c => c.id === h.id && c.status === 'pending')), ...current.filter(c => c.status === 'pending')])
      setLoadError(null)
    } catch (error) {
      setLoadError(errorText(error))
    }
  }, [workspaceId, projectSlug])
  const ask = useCallback(async (question: string) => {
    const text = question.trim()
    if (!text) return
    const id = `btw-${Date.now()}-${exchangeSeq++}`
    const pending: BtwExchange = { id, question: text, answer: '', status: 'pending', askedAt: Date.now() }
    upsert(pending)
    try {
      upsert(await window.electronAPI.threads.askSideQuestion(workspaceId, projectSlug, text, id))
    } catch (error) {
      upsert({ ...pending, status: 'error', error: errorText(error), answeredAt: Date.now() })
    }
  }, [workspaceId, projectSlug, upsert])
  const stop = useCallback((exchangeId: string) => {
    void window.electronAPI.threads.stopSideQuestion(workspaceId, projectSlug, exchangeId).catch(() => {})
  }, [workspaceId, projectSlug])
  const clear = useCallback(async () => {
    if (!await confirmClearSideQuestions(exchanges.filter(e => e.status !== 'pending').length)) return
    try {
      await window.electronAPI.threads.clearSideQuestions(workspaceId, projectSlug)
      setExchanges(current => current.filter(e => e.status === 'pending'))
    } catch (error) {
      setLoadError(errorText(error))
    }
  }, [workspaceId, projectSlug, exchanges])
  return { exchanges, loadError, load, ask, stop, clear }
}

export function ProjectSidePane({ side, onClose }: {
  side: ReturnType<typeof useProjectSideQuestions>
  onClose: () => void
}) {
  const { t } = useTranslation()
  const { exchanges, loadError, load, ask, stop, clear } = side
  const [draft, setDraft] = useState('')
  const { sends, typed, spellCheck } = useMessageBox()
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void load()
    inputRef.current?.focus()
  }, [load])
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [exchanges])

  const pending = exchanges.some(e => e.status === 'pending')
  const send = () => {
    const text = draft.trim()
    if (!text || pending) return
    setDraft('')
    void ask(text)
  }

  return (
    <aside
      role="region"
      aria-label={t('btw.history')}
      className="flex h-full min-h-0 w-full flex-col bg-background"
      data-testid="project-side-pane"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="flex h-12 shrink-0 items-center gap-1.5 border-b border-separator pr-2 pl-4">
        <MessageCircleQuestion className="size-4 shrink-0 text-secondary" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-[0.875rem] font-medium">{t('btw.history')}</span>
        <button
          type="button"
          aria-label={t('btw.clear')}
          title={t('btw.clear')}
          disabled={!exchanges.some(e => e.status !== 'pending')}
          onClick={() => void clear()}
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground disabled:text-disabled"
          data-testid="project-side-clear"
        >
          <Trash2 className="size-4" />
        </button>
        <button
          type="button"
          aria-label={t('btw.close')}
          title={t('btw.close')}
          onClick={onClose}
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground"
          data-testid="project-side-close"
        >
          <X className="size-4" />
        </button>
      </div>
      <div ref={listRef} className="relative min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3 text-label" data-testid="project-side-exchanges">
        {exchanges.length === 0 && <div className="pane-empty only:min-h-full text-tertiary">{t('threads.side.empty')}</div>}
        {loadError && <div className="text-destructive" role="alert">{loadError}</div>}
        {exchanges.map(exchange => (
          <div key={exchange.id} className="space-y-1" data-side-exchange={exchange.id} data-status={exchange.status}>
            <div role="group" className="rounded-md bg-fill-hover px-2.5 py-1.5 whitespace-pre-wrap break-words" aria-label={t('btw.youSaid')}>{exchange.question}</div>
            {exchange.status === 'pending' ? (
              <div className="flex items-center gap-2 px-1 text-tertiary" role="status">
                <Spinner className="text-label-sm" />
                <span className="flex-1">{t('btw.answering')}</span>
                <button type="button" onClick={() => stop(exchange.id)} aria-label={t('btw.stop')} title={t('btw.stop')} className="flex size-6 items-center justify-center rounded-md hover:bg-fill-hover" data-testid="project-side-stop">
                  <Square className="size-3" />
                </button>
              </div>
            ) : exchange.status === 'error' ? (
              <div className="px-1 text-destructive" role="alert">{exchange.error}</div>
            ) : exchange.status === 'stopped' ? (
              <div className="px-1 text-tertiary">{t('btw.stopped')}</div>
            ) : (
              <div className="px-1" data-testid="project-side-answer">
                <Markdown lineBreaks>{exchange.answer}</Markdown>
                {exchange.truncated && <div className="text-label-sm text-tertiary">{t('btw.truncated')}</div>}
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="shrink-0 space-y-1 border-t border-subtle px-3 py-2">
        <div className="flex items-end gap-2">
          <Textarea
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(typed(event))}
            spellCheck={spellCheck}
            onKeyDown={(event) => {
              if (sends(event)) {
                event.preventDefault()
                send()
              }
            }}
            placeholder={t('btw.placeholder')}
            aria-label={t('btw.placeholder')}
            rows={2}
            className="min-h-11 flex-1 resize-none"
            data-testid="project-side-input"
          />
          <button
            type="button"
            onClick={send}
            disabled={!draft.trim() || pending}
            aria-label={t('btw.send')}
            title={t('btw.send')}
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground disabled:text-disabled"
          >
            <Send className="size-4" />
          </button>
        </div>
        <div className="text-label-sm text-tertiary">{t('threads.side.note')}</div>
      </div>
    </aside>
  )
}
