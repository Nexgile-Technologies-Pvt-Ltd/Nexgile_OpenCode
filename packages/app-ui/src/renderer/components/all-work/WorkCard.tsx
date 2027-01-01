/** What stands beside the list of all work (CLI-8): one chat or thread, what it asks with the answers, and its last words. */
import { useEffect, useId, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ExternalLink, LoaderCircle } from 'lucide-react'
import { mayAnswer } from '@nexgile/shared/all-work/list'
import { WORK_LIMITS, type WorkAnswer, type WorkAnswerResult, type WorkAsk, type WorkItem } from '@nexgile/shared/all-work/types'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { WaitsForOthers } from '@/components/WaitsForOthers'
import { useMessageBox } from '@/hooks/useMessageBox'
import type { AllWorkHost, OpenWork } from './AllWork'
import { ageWords, askWords, costWords, nowWords, placeWords, plainWords, pullRequestWords, stateWords, titleOf } from './work-words'

interface Answered { askId: string; result: WorkAnswerResult }

export interface WorkCardProps {
  item: WorkItem
  host: AllWorkHost
  now: number
  isManyOrganisations: boolean
  /** What was typed and not sent, by the question it was typed for. */
  drafts: Map<string, string>
  /** Where there is no room beside the list, the card is over it. */
  onBack(): void
}

export function WorkCard({ item, host, now, isManyOrganisations, drafts, onBack }: WorkCardProps) {
  const { t, i18n } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  const [answered, setAnswered] = useState<Answered | null>(null)
  const { ask, at, pullRequest, repository, branch, result, project } = item
  const side = t(at.side === 'cloud' ? 'allWork.side.cloud' : 'allWork.side.computer')
  const age = ageWords(item.changedAt, now, i18n.language)
  const cost = costWords(item.costUsd, i18n.language)
  const isAnswerable = item.isWaiting && ask !== null
  const isOver = item.state === 'finished' || item.state === 'failed' || item.state === 'stopped'
  const lost = [...drafts].find(([key, words]) => key.startsWith(`${item.key}\n`) && key !== `${item.key}\n${ask?.id}` && words.trim() !== '')
  const facts: Array<[string, ReactNode]> = [
    [t('allWork.fact.repository'), repository],
    [t('allWork.fact.branch'), branch],
    [t('allWork.fact.pullRequest'), pullRequest && (
      <a href={pullRequest.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent underline-offset-4 hover:underline" data-testid="all-work-pull-request">
        {pullRequestWords(t, pullRequest)}<ExternalLink aria-hidden="true" className="size-3.5" />
      </a>
    )],
    [t('allWork.fact.workstream'), project?.name],
    [t('allWork.fact.cost'), cost],
  ]

  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 @3xl:p-5" aria-labelledby="all-work-card-title" data-testid="all-work-card" data-work-key={item.key}>
      <Button variant="ghost" size="sm" className="min-h-11 self-start @3xl:hidden" onClick={onBack} data-testid="all-work-back">
        <ArrowLeft aria-hidden="true" className="rtl:rotate-180" />{t('allWork.back')}
      </Button>
      <header className="flex min-w-0 flex-col gap-0.5">
        <h2 id="all-work-card-title" ref={heading} tabIndex={-1} dir="auto" className="rounded-sm text-label-lg font-semibold outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent">{titleOf(t, item)}</h2>
        <p className="text-label-sm text-secondary wrap-anywhere">
          {[side, ...placeWords(item, isManyOrganisations), stateWords(t, item)].join(' · ')}
          {age && <> · <time dateTime={item.changedAt}>{age}</time></>}
        </p>
      </header>
      {isAnswerable && (
        <Asked
          key={ask.id} item={item} ask={ask} host={host} drafts={drafts}
          onAnswered={result => {
            setAnswered({ askId: ask.id, result })
            focusSoon(() => heading.current)
          }}
        />
      )}
      <div role="status" className="empty:hidden" data-testid="all-work-answered">
        {answered && answered.askId !== (isAnswerable ? ask.id : null) && (
          <p className="text-label text-secondary">{t(answered.result === 'over' ? 'allWork.answered.over' : isOver ? 'allWork.answered.got' : 'allWork.answered.taken')}</p>
        )}
      </div>
      {lost && (
        <div className="flex flex-col gap-1 rounded-lg border border-border p-3 text-label" data-testid="all-work-lost-words">
          <p className="text-secondary">{t('allWork.answered.typed')}</p>
          <p dir="auto" className="whitespace-pre-wrap select-text wrap-anywhere">{lost[1]}</p>
        </div>
      )}
      {!isAnswerable && nowWords(t, item) && item.state !== 'finished' && <p className="text-label text-secondary wrap-anywhere" dir="auto">{nowWords(t, item)}</p>}
      {result && <p dir="auto" className="whitespace-pre-wrap text-label wrap-anywhere" data-testid="all-work-result">{plainWords(result)}</p>}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-label-sm">
        {facts.map(([name, value]) => value && <div key={name} className="contents"><dt className="text-secondary">{name}</dt><dd className="wrap-anywhere">{value}</dd></div>)}
      </dl>
      <div className="flex flex-wrap gap-2">
        <OpenButton work={host.open(item)} testId="all-work-open">{t(item.kind === 'thread' ? 'allWork.openThread' : 'allWork.openChat')}</OpenButton>
        <OpenButton work={host.changes(item)} testId="all-work-changes">{t('allWork.reviewChanges')}</OpenButton>
      </div>
    </article>
  )
}

export function OpenButton({ work, size = 'lg', children, testId }: { work: OpenWork | null; size?: 'sm' | 'lg'; children: ReactNode; testId: string }) {
  if (!work) return null
  const look = 'min-h-11 @3xl:min-h-0'
  if (!work.href) return <Button variant="secondary" size={size} className={look} onClick={work.open} data-testid={testId}>{children}</Button>
  return (
    <Button asChild variant="secondary" size={size} className={look}>
      <a href={work.href} data-testid={testId} onClick={event => { if (isPlain(event)) { event.preventDefault(); work.open() } }}>{children}</a>
    </Button>
  )
}

/** Not a press that opens another tab or window. */
export const isPlain = ({ metaKey, ctrlKey, shiftKey, altKey, button }: MouseEvent): boolean =>
  !metaKey && !ctrlKey && !shiftKey && !altKey && button === 0

/** Enter or a screen reader, and no hand. Firefox counts Enter on a link as one press, so its `detail` is not 0 there, but a key names no pointer. */
export const isByKey = ({ detail, nativeEvent }: Pick<MouseEvent, 'detail' | 'nativeEvent'>): boolean =>
  detail === 0 || (nativeEvent as Partial<PointerEvent>).pointerType === ''

function Asked({ item, ask, host, drafts, onAnswered }: { item: WorkItem; ask: WorkAsk; host: AllWorkHost; drafts: Map<string, string>; onAnswered(result: WorkAnswerResult): void }) {
  const { t } = useTranslation()
  const id = useId()
  const draftKey = `${item.key}\n${ask.id}`
  const [words, setWords] = useState(drafts.get(draftKey) ?? '')
  const [sending, setSending] = useState<WorkAnswer | null>(null)
  const [failed, setFailed] = useState<{ answer: WorkAnswer; words: string } | null>(null)
  const isSending = useRef(false)
  const { sends, typed, spellCheck } = useMessageBox()
  const isOver = useRef(false)
  useEffect(() => {
    isOver.current = false
    return () => { isOver.current = true }
  }, [])

  const type = (text: string) => {
    setWords(text)
    if (text) drafts.set(draftKey, text)
    else drafts.delete(draftKey)
  }
  const give = async (answer: WorkAnswer) => {
    // A second press comes before the first one is drawn
    if (isSending.current) return
    isSending.current = true
    setSending(answer)
    setFailed(null)
    try {
      const result = await host.answer(item, ask.id, answer)
      if (result === 'taken') drafts.delete(draftKey)
      onAnswered(result)
    } catch (error) {
      if (!isOver.current) setFailed({ answer, words: host.errorWords(error) })
    } finally {
      isSending.current = false
      if (!isOver.current) setSending(null)
    }
  }
  const send = (event?: FormEvent) => {
    event?.preventDefault()
    const text = words.trim()
    if (text) void give({ text })
  }
  const mine = mayAnswer(item)
  const isAsleep = item.at.side === 'cloud' && item.at.isAsleep
  const button = 'h-auto min-h-11 max-w-full whitespace-normal py-1.5 text-start wrap-anywhere @3xl:min-h-0'

  return (
    <section aria-labelledby={`${id}-asked`} aria-busy={sending !== null} className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-info/30 bg-info-tint p-3 text-label" data-testid="all-work-asked" data-ask-kind={ask.kind}>
      <p id={`${id}-asked`} dir="auto" className="font-semibold whitespace-pre-wrap wrap-anywhere">
        {ask.kind === 'approve' ? t(ask.does === 'run' ? 'allWork.ask.run' : 'allWork.ask.use') : askWords(t, ask)}
      </p>
      {ask.kind === 'approve' && ask.reason && <p className="text-secondary wrap-anywhere">{ask.reason}</p>}
      {ask.kind !== 'question' && ask.text && <pre id={`${id}-whole`} dir="ltr" tabIndex={0} className="max-h-60 overflow-auto whitespace-pre-wrap rounded-md bg-background px-2.5 py-2 font-mono text-label-sm inset-ring inset-ring-border wrap-anywhere">{ask.text}</pre>}
      {!mine ? <WaitsForOthers />
        : ask.kind === 'approve' ? (
          <div className="flex flex-wrap gap-2">
            <Button size="lg" variant="primary" className={button} aria-disabled={sending !== null} aria-describedby={`${id}-asked ${id}-whole`} onClick={() => void give({ isAllowed: true })} data-first-answer="" data-testid="all-work-approve">{t('allWork.ask.approve')}</Button>
            <Button size="lg" variant="secondary" className={button} aria-disabled={sending !== null} aria-describedby={`${id}-asked ${id}-whole`} onClick={() => void give({ isAllowed: false })} data-testid="all-work-deny">{t('allWork.ask.deny')}</Button>
          </div>
        ) : ask.kind === 'question' ? (
          <>
            {ask.choices.length > 0 && (
              <div role="group" aria-labelledby={`${id}-asked`} className="flex flex-wrap gap-2">
                {ask.choices.map((choice, index) => (
                  <Button key={choice} size="lg" variant={index === 0 ? 'primary' : 'secondary'} className={button} dir="auto" aria-disabled={sending !== null} onClick={() => void give({ text: choice })} {...(index === 0 ? { 'data-first-answer': '' } : {})} data-testid="all-work-choice">{choice}</Button>
                ))}
              </div>
            )}
            <form className="flex flex-col items-start gap-2" onSubmit={send}>
              <label htmlFor={`${id}-words`} className="text-label-sm text-secondary">{t('allWork.ask.yourAnswer')}</label>
              <Textarea
                id={`${id}-words`} value={words} maxLength={WORK_LIMITS.answer} rows={2} dir="auto" spellCheck={spellCheck} readOnly={sending !== null}
                className="bg-background" onChange={event => type(typed(event))} onKeyDown={event => { if (sends(event)) send(event) }}
                {...(ask.choices.length === 0 ? { 'data-first-answer': '' } : {})} data-testid="all-work-words"
              />
              <Button type="submit" size="lg" variant={ask.choices.length === 0 ? 'primary' : 'secondary'} className={button} disabled={!words.trim()} aria-disabled={sending !== null} data-testid="all-work-send">{t('allWork.ask.send')}</Button>
            </form>
          </>
        ) : <p className="text-secondary" data-testid="all-work-open-to-answer">{t(item.kind === 'thread' ? 'allWork.ask.openThread' : 'allWork.ask.openChat')}</p>}
      {mine && ask.kind !== 'open' && (
        <div role="status" className="empty:hidden">
          {sending ? <p className="flex items-center gap-2 text-label-sm text-secondary"><LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />{t(isAsleep ? 'allWork.ask.waking' : 'allWork.ask.sending')}</p>
            : isAsleep && !failed && <p className="text-label-sm text-secondary">{t('allWork.ask.asleep')}</p>}
        </div>
      )}
      {failed && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-destructive" data-testid="all-work-failed">
          <span>{failed.words}</span>
          <Button size="sm" variant="secondary" className="min-h-11 @3xl:min-h-0" onClick={() => void give(failed.answer)} data-testid="all-work-try-again">{t('allWork.tryAgain')}</Button>
        </div>
      )}
    </section>
  )
}
