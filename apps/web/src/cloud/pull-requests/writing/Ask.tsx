/** Questions about the change, or about marked lines (PRQ-5). A model answers from the code at the commit, names its lines, and needs no workspace. */
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { SendHorizontal, X } from 'lucide-react'
import { memberAllows, PULL_REQUEST_REVIEW_LIMITS, type PullRequestPlace, type PullRequestQuestion } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDateTime } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { LoadingStatus } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../../shell/ShellLink'
import { FIELD, FOCUS, LINK } from '../../looks'
import { useAnswer } from '../../use-answer'
import { useStep } from '../../use-step'
import type { PullRequestClient } from '../differences'
import type { Places } from '../Explanation'
import { Marks } from '../Marks'
import { NotRead } from '../parts'
import { OF_THE_MODEL } from '../problems'
import type { At } from '../use-pull-requests'
import { nameOf, placeWord } from '../words'
import { rowsOf } from './DraftCard'
import { ANSWER_PROBLEM_KEYS, writingRefusal } from './words'

const WRITING_MS = 1_500
const RESTS_MS = 60_000

const nameIn = (places: Places, path: string): string => places.nameOf(path) ?? path.split('/').at(-1) ?? path

function Answer({ question, places, onAgain }: { question: PullRequestQuestion; places: Places; onAgain: ((question: PullRequestQuestion) => void) | null }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { state, answer, problem, head, read, model } = question
  /** `[1]` in the answer: the lines themselves, on this page or at the Git host. */
  const refOf = useCallback((n: number): ReactNode => {
    const place = question.places[n - 1]
    if (!place) return null
    const says = <span dir="ltr">{placeWord(nameIn(places, place.path), place)}</span>
    if (place.isInChange && places.nameOf(place.path) !== null) return <ShellLink href={places.hrefOf({ path: place.path, lines: place })} title={written(place.path)} className={`${LINK} !text-[1em] wrap-anywhere hover:underline`} data-place="">{says}</ShellLink>
    if (place.url && /^https?:\/\//i.test(place.url)) return <a href={place.url} target="_blank" rel="noopener noreferrer" title={written(place.path)} className={`${LINK} !text-[1em] wrap-anywhere hover:underline`} data-place="host">{says}</a>
    return <span title={written(place.path)} className="font-medium wrap-anywhere">{says}</span>
  }, [question.places, places])
  if (state === 'writing') return <LoadingStatus data-answer-writing="">{t('web.pullRequests.ask.writing')}</LoadingStatus>
  if (state === 'failed' || answer === null) {
    return (
      <div role="status" className="flex flex-col items-start gap-1 text-label-sm text-secondary" data-answer-problem={problem ?? 'busy'}>
        <p>
          {t(ANSWER_PROBLEM_KEYS[problem ?? 'busy'])}
          {problem && OF_THE_MODEL.has(problem) && memberAllows(org, 'org.update') && <> <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/ai`} className={LINK}>{t('web.pullRequests.explain.aiSettings')}</ShellLink></>}
        </p>
        {onAgain && problem !== 'no_model' && <button type="button" className={`${LINK} min-h-8 max-sm:min-h-11`} onClick={() => onAgain(question)} data-ask-again="">{t('web.pullRequests.ask.again')}</button>}
      </div>
    )
  }
  const commit = head.slice(0, 7)
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-answered="">
      <Marks text={answer} refOf={refOf} />
      <p className="text-label-sm text-secondary" title={[model && written(model), formatDateTime(question.askedAt)].filter(Boolean).join(' · ')} data-answered-from="">
        {read.length > 0 ? t('web.pullRequests.ask.fromFiles', { commit, count: read.length, files: read.slice(0, 3).map((path) => nameOf(path.split('/').at(-1) ?? path)).join(', ') }) : t('web.pullRequests.ask.from', { commit })}
      </p>
    </div>
  )
}

export interface AskProps {
  client: PullRequestClient
  at: At
  head: string
  places: Places
  host: string
  /** The lines that the question is about; null: the whole change. */
  about: PullRequestPlace | null
  onAbout(about: PullRequestPlace | null): void
  /** Under this name the field gets the focus. */
  fieldId: string
  titleId: string
}
export function Ask({ client, at, head, places, host, about, onAbout, fieldId, titleId }: AskProps) {
  const { t } = useTranslation()
  const hint = useId()
  const [words, setWords] = useState('')
  const read = useAnswer(`${at.repositoryId}/${at.number}`, async (signal) => (await client.call('pullRequestReview.questions', { params: at }, { signal })).questions)
  const { value: questions, again, put } = read
  const isWriting = questions?.some(({ state }) => state === 'writing') ?? false
  usePeriodicRefresh(again, isWriting ? WRITING_MS : RESTS_MS)
  const { busy, error, run } = useStep()
  const list = useRef<HTMLDivElement>(null)
  const last = questions?.at(-1)
  // the newest question and its answer are what somebody wants to see
  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight }, [last?.id, last?.state])
  /** The same press twice is one question. */
  const next = useRef<{ words: string; id: string } | null>(null)
  const ask = (question: string, place: PullRequestPlace | null, onAsked: () => void) => run(async () => {
    const said = JSON.stringify([question, place])
    if (next.current?.words !== said) next.current = { words: said, id: crypto.randomUUID() }
    const { question: asked } = await client.call('pullRequestReview.ask', { params: at, body: { id: next.current.id, head, question, place } })
    next.current = null
    put([...(questions ?? []).filter(({ id }) => id !== asked.id), asked].slice(-PULL_REQUEST_REVIEW_LIMITS.questions))
    onAsked()
  })
  const send = () => {
    const question = words.trim()
    if (question === '' || busy) return
    ask(question, about, () => { setWords((now) => (now.trim() === question ? '' : now)); onAbout(null) })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    send()
  }
  const refusal = error === null ? null : writingRefusal(error, host)
  const says = t(about ? 'web.pullRequests.ask.fieldLines' : 'web.pullRequests.ask.field')
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-3" data-ask="">
      <h2 id={titleId} className="text-label-lg font-semibold">{t('web.pullRequests.ask.title')}</h2>
      {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={again} />}
      {questions === null && read.error === null && <LoadingStatus>{t('web.pullRequests.ask.reading')}</LoadingStatus>}
      {questions?.length === 0 && <p className="text-label-sm text-secondary" data-nothing-asked="">{t('web.pullRequests.ask.first')}</p>}
      {questions && questions.length > 0 && (
        <div ref={list} tabIndex={0} role="log" aria-label={t('web.pullRequests.ask.all')} className={`flex max-h-[50dvh] min-w-0 flex-col gap-4 overflow-y-auto rounded-md ${FOCUS}`} data-questions={questions.length}>
          {questions.map((question) => (
            <div key={question.id} className="flex min-w-0 flex-col gap-2" data-question={question.id}>
              <div className="ms-8 self-end rounded-xl bg-fill-hover px-3 py-2 text-label">
                <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">{written(question.question)}</p>
                {question.place && <p className="text-label-sm">{places.nameOf(question.place.path) === null ? <span dir="ltr">{placeWord(nameIn(places, question.place.path), question.place)}</span> : <ShellLink href={places.hrefOf({ path: question.place.path, lines: question.place })} className={LINK}><span dir="ltr">{placeWord(nameIn(places, question.place.path), question.place)}</span></ShellLink>}</p>}
              </div>
              {/* the answer comes in place of "is being written": without this, a screen reader read its last line alone */}
              <div aria-atomic="true" className="min-w-0">
                <Answer question={question} places={places} onAgain={busy ? null : ({ question: words, place }) => ask(words, place, () => {})} />
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-1.5">
        {about && (
          <p className="flex min-w-0 items-center gap-1 self-start rounded-full bg-accent-tint ps-2.5 text-label-sm text-accent" data-asks-about="">
            <span className="min-w-0 truncate">{t('web.pullRequests.ask.about', { place: placeWord(nameIn(places, about.path), about) })}</span>
            <button type="button" onClick={() => onAbout(null)} aria-label={t('web.pullRequests.ask.aboutAll')} title={t('web.pullRequests.ask.aboutAll')} className={`inline-grid size-8 place-items-center rounded-full max-sm:size-11 ${FOCUS}`} data-ask-all=""><X aria-hidden="true" className="size-3.5" /></button>
          </p>
        )}
        <div className="relative min-w-0">
          <textarea
            id={fieldId} dir="auto" rows={rowsOf(words, 1)} maxLength={PULL_REQUEST_REVIEW_LIMITS.questionChars} value={words} onChange={({ target }) => setWords(target.value)} onKeyDown={onKeyDown} enterKeyHint="send" aria-label={says} aria-describedby={hint}
            placeholder={says} className={`${FIELD} block min-h-10 w-full resize-none py-2 pe-12 max-sm:min-h-11`} data-ask-field=""
          />
          <button type="button" onClick={send} disabled={busy || words.trim() === ''} aria-label={t('web.pullRequests.ask.send')} title={t('web.pullRequests.ask.send')} className={`absolute end-1 bottom-1 inline-grid size-8 place-items-center rounded-md text-accent disabled:text-tertiary max-sm:size-9 ${FOCUS}`} data-ask-send=""><SendHorizontal aria-hidden="true" className="size-4 rtl:rotate-180" /></button>
        </div>
        <p id={hint} className="sr-only">{t('web.pullRequests.ask.hint')}</p>
        {refusal && !refusal.silent && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-label-sm text-destructive" data-ask-refused="">
            <span className="min-w-0 wrap-anywhere">{t(refusal.reason === 'too_many' ? 'web.pullRequests.ask.wait' : refusal.key, refusal.values)}</span>
            {words.trim() !== '' && <SecondaryButton className="min-h-9 max-sm:min-h-11" onClick={send}>{t('cloud.common.tryAgain')}</SecondaryButton>}
          </div>
        )}
      </div>
    </section>
  )
}
