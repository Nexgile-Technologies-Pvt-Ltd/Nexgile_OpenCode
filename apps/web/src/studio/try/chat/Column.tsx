/** What was said with one model, and what its last answer cost (CHT-6). Up to three of these stand side by side. */
import { useCallback, useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Paperclip } from 'lucide-react'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { TrySource } from '@nexgile/agent-spec/studio-link'
import type { StudioTryMessageFile } from '@nexgile/platform-client'
import { FOCUS, SaidHere } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { dollars } from '../../runtimes/runtime-words'
import { wordsOfTool } from '../steps'
import { AnswerView } from './AnswerView'
import { numbersOf } from './chat-words'
import type { SheetsOfColumn } from './SheetCards'
import { SourceDialog } from './SourceDialog'
import { answerIn, isOpenTry, toolOf, unnamedIn, type TurnOfModel } from './talk'

export interface ColumnProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  model: PackageModel
  title: string
  role: string | null
  turns: readonly TurnOfModel[]
  /** The message that is on its way to this model. */
  sending: { text: string; files: readonly StudioTryMessageFile[] } | null
  error: unknown
  mayEdit: boolean
  /** Sends a message once more, to this model alone. Null: not now. */
  onAgain: ((turn: TurnOfModel) => void) | null
  onAsked(tryId: string): void
  sheets: SheetsOfColumn
  /** On a narrow screen one column shows at a time. */
  isShown: boolean
}

const PILL = 'inline-flex min-h-6 shrink-0 items-center rounded-full px-2 text-label-sm font-medium'

/** So near to the end somebody reads the end. */
const NEAR = 80

/**
 * While somebody reads the end, it stays in view when more comes. Whoever scrolls up, or opens something, is left where they are, until they
 * send a message. `sent` is another one with each message.
 */
function useFollow(sent: string) {
  const box = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const isAtEnd = useRef(true)
  const toEnd = useCallback(() => {
    if (box.current && ownsScroll(box.current)) box.current.scrollTop = box.current.scrollHeight
    else content.current?.lastElementChild?.scrollIntoView({ block: 'nearest' })
  }, [])
  useEffect(() => {
    const [outer, inner] = [box.current!, content.current!]
    const place = () => (ownsScroll(outer) ? { top: outer.scrollTop, below: outer.scrollHeight - outer.scrollTop - outer.clientHeight } : { top: window.scrollY, below: inner.getBoundingClientRect().bottom - window.innerHeight })
    // on a narrow screen the whole page scrolls, and it opens at its beginning
    if (!ownsScroll(outer)) isAtEnd.current = place().below < NEAR
    let before = place().top
    const look = ({ target }: Event) => {
      if (target !== outer && target !== document) return
      const { top, below } = place()
      // more words than fit are no reason to stop: only somebody who goes up leaves the end
      if (below < NEAR) isAtEnd.current = true
      else if (top < before) isAtEnd.current = false
      before = top
    }
    const grows = new ResizeObserver(() => { if (isAtEnd.current) toEnd() })
    grows.observe(inner)
    window.addEventListener('scroll', look, { capture: true, passive: true })
    return () => {
      grows.disconnect()
      window.removeEventListener('scroll', look, { capture: true })
    }
  }, [toEnd])
  const first = useRef(sent)
  useEffect(() => {
    if (first.current === sent) return
    first.current = sent
    isAtEnd.current = true
    toEnd()
  }, [sent, toEnd])
  const stay = useCallback((event: MouseEvent) => { if ((event.target as Element).closest('summary, [data-say-no]')) isAtEnd.current = false }, [])
  return { box, content, stay }
}
const ownsScroll = (box: HTMLElement): boolean => getComputedStyle(box).overflowY === 'auto'

export function Column({ client, params, model, title, role, turns, sending, error, mayEdit, onAgain, onAsked, sheets, isShown }: ColumnProps) {
  const { t } = useTranslation()
  const id = useId()
  const [source, setSource] = useState<TrySource | null>(null)
  const [isTold, setTold] = useState(false)
  const last = turns.at(-1)?.answer ?? null
  const answer = last?.seen ? answerIn(last.seen) : null
  const isOver = last !== null && !isOpenTry(last.try)
  const unnamed = answer && isOver && last.try.state === 'done' ? unnamedIn(answer) : []
  const named = answer?.sources.length ?? 0
  const all = turns.reduce((sum, one) => sum + Number(one.answer.try.costUsd ?? 0), 0)
  const { box, content, stay } = useFollow(`${turns.length} ${sending !== null}`)
  const open = useCallback((one: TrySource) => setSource(one), [])
  const pill = unnamed.length > 0
    ? <button type="button" aria-expanded={isTold} onClick={() => setTold(!isTold)} className={`${PILL} bg-info-tint text-info hover:underline ${FOCUS}`} data-sources-missing={unnamed.length}>{t('studio.try.chat.source.missing', { count: unnamed.length })}</button>
    : named > 0 && isOver && <span className={`${PILL} bg-success-tint text-[color:var(--success-text)]`} data-sources={named}>{t('studio.try.chat.source.count', { count: named })}</span>
  return (
    <section
      aria-labelledby={id} data-chat-column={role ?? ''} data-column-shown={isShown || undefined}
      className={`min-w-0 flex-col rounded-lg border border-border bg-background min-[60rem]:flex min-[70rem]:min-h-0 ${isShown ? 'flex' : 'hidden'}`}
    >
      <header className="flex min-w-0 flex-col gap-0.5 px-4 pt-3 pb-2">
        <div className="flex min-w-0 items-start justify-between gap-2">
          <h3 id={id} dir="auto" className="min-w-0 font-semibold wrap-anywhere">{title}</h3>
          {pill}
        </div>
        {last && answer && (
          <p className="text-label-sm text-secondary" data-column-numbers="">
            {numbersOf(t, last, answer)}{turns.length > 1 && all > 0 && ` · ${t('studio.try.chat.inAll', { cost: dollars(all) })}`}
          </p>
        )}
        {isTold && unnamed.length > 0 && (
          <div className="mt-1 rounded-md bg-sunken p-2 text-label-sm" data-sources-told="">
            <p>{t('studio.try.chat.source.missingAbout')}</p>
            <ul className="list-disc ps-5">{unnamed.map((tool) => <li key={tool.key} dir="auto" className="wrap-anywhere">{wordsOfTool(model, tool).title}</li>)}</ul>
          </div>
        )}
      </header>
      {/* The keyboard reaches what scrolls */}
      <div
        ref={box} tabIndex={0} role="group" aria-labelledby={id} onClickCapture={stay} data-chat-said=""
        className={`min-w-0 flex-1 rounded-b-lg px-4 pb-4 min-[70rem]:min-h-0 min-[70rem]:overflow-y-auto ${FOCUS} focus-visible:ring-inset`}
      >
        <div ref={content} className="flex min-w-0 flex-col gap-3">
          {turns.map((turn, index) => {
            const isLast = index === turns.length - 1
            const before = turns[index - 1]?.answer.try.version
            const { version, state } = turn.answer.try
            return (
              <div key={turn.group} className="flex min-w-0 flex-col gap-3" data-chat-turn={turn.turn}>
                {before !== undefined && before !== version && <p className="flex items-center gap-2 text-label-sm text-secondary before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border" data-version-from={version}>{t('studio.try.chat.fromVersion', { version })}</p>}
                <Message text={turn.text} files={turn.files} />
                <AnswerView
                  client={client} params={params} model={model} one={turn.answer} error={error} isLast={isLast} mayEdit={mayEdit} onSource={open} onAsked={onAsked} sheets={sheets} question={turn.text} isFirst={turn.turn === 1}
                  onAgain={isLast && onAgain && !isOpenTry(turn.answer.try) && state !== 'done' ? () => onAgain(turn) : null}
                />
              </div>
            )
          })}
          {sending && <Message text={sending.text} files={sending.files} />}
          <SaidHere>{sending && <p className="text-secondary" data-chat-sending="">{t('studio.try.chat.sending')}</p>}</SaidHere>
        </div>
      </div>
      {source && <SourceDialog source={source} tool={toolOf(source, turns.flatMap(({ answer: one }) => (one.seen ? [answerIn(one.seen)] : [])))} model={model} onClose={() => setSource(null)} />}
    </section>
  )
}

function Message({ text, files }: { text: string; files: readonly StudioTryMessageFile[] }) {
  const { t } = useTranslation()
  return (
    <div className="flex max-w-[85%] min-w-0 flex-col gap-1.5 self-end rounded-xl bg-accent-tint px-3 py-2" data-chat-message="">
      <span className="sr-only">{t('studio.try.chat.you')} </span>
      {text !== '' && <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">{text}</p>}
      {files.length > 0 && (
        <ul role="list" aria-label={t('studio.try.chat.files.label')} className="flex min-w-0 flex-wrap gap-1.5">
          {files.map(({ name }, index) => <li key={index} className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border border-border bg-background px-2 text-label-sm"><Paperclip aria-hidden="true" className="size-3.5 shrink-0" /><bdi className="truncate">{name}</bdi></li>)}
        </ul>
      )}
    </div>
  )
}
