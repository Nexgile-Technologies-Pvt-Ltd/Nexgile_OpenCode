/**
 * The `/btw` side-question pane (MSH-09, MSH-19), docked beside the chat.
 *
 * A side question is answered from a copy of the conversation by a tool-less model call; neither
 * the question nor the answer is added to the main transcript.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtom, useSetAtom } from 'jotai'
import { MessageCircleQuestion, Send, X } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { Markdown } from '@/components/markdown'
import { btwExchangesAtom, toggleBtwPaneAtom, type BtwExchange } from '@/atoms/editor-commands'
import { Textarea } from '@/components/ui/textarea'

export interface BtwPaneProps {
  sessionId: string
}

let exchangeSeq = 0

/** Ask a side question: shows it in the pane at once and fills in the answer (exported for the host). */
export function useAskSideQuestion(sessionId: string) {
  const setExchanges = useSetAtom(btwExchangesAtom)
  return React.useCallback(async (question: string) => {
    const text = question.trim()
    if (!text) return
    const id = `btw-${Date.now()}-${exchangeSeq++}`
    const update = (patch: Partial<BtwExchange>) => setExchanges(prev => ({
      ...prev,
      [sessionId]: (prev[sessionId] ?? []).map(e => (e.id === id ? { ...e, ...patch } : e)),
    }))
    setExchanges(prev => ({ ...prev, [sessionId]: [...(prev[sessionId] ?? []), { id, question: text, answer: '', status: 'pending' }] }))
    try {
      const result = await window.electronAPI.sessionCommand(sessionId, { type: 'editorCommand', request: { kind: 'btwAsk', question: text } })
      update({ answer: result.answer, status: 'done' })
    } catch (error) {
      update({ status: 'error', error: error instanceof Error ? error.message : String(error) })
    }
  }, [sessionId, setExchanges])
}

export function BtwPane({ sessionId }: BtwPaneProps) {
  const { t } = useTranslation()
  const [allExchanges] = useAtom(btwExchangesAtom)
  const exchanges = allExchanges[sessionId] ?? []
  const toggle = useSetAtom(toggleBtwPaneAtom)
  const ask = useAskSideQuestion(sessionId)
  const [draft, setDraft] = React.useState('')
  const inputRef = React.useRef<HTMLTextAreaElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  const close = React.useCallback(() => toggle({ sessionId, open: false }), [toggle, sessionId])

  React.useEffect(() => {
    inputRef.current?.focus()
  }, [])

  React.useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [exchanges])

  const send = () => {
    const text = draft.trim()
    if (!text) return
    setDraft('')
    void ask(text)
  }

  return (
    <div
      role="region"
      aria-label={t('btw.title')}
      className="flex h-full w-[360px] min-w-[300px] shrink-0 flex-col border-l border-border-subtle bg-background"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          close()
        }
      }}
    >
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border-subtle pl-3 pr-2">
        <MessageCircleQuestion className="size-4 shrink-0 text-secondary" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{t('btw.title')}</span>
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
                  {exchange.status === 'pending' && (
                    <div className="flex items-center gap-2 text-label-sm text-tertiary"><Spinner className="text-label-sm" />{t('btw.answering')}</div>
                  )}
                  {exchange.status === 'error' && (
                    <div role="alert" className="text-label-sm text-destructive">{exchange.error}</div>
                  )}
                  {exchange.status === 'done' && (
                    <div className="text-label" data-testid="btw-answer">
                      <Markdown>{exchange.answer}</Markdown>
                    </div>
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
