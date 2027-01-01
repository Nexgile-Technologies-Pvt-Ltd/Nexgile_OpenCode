/**
 * "How it was worked out" beside a chat (ACR-3, docs/cloud/questions-over-several-sources.md): the plan of an answer over several sources, step by step, with what each source was
 * asked, how long it took and what it read. What was sent is there at a press, without the keys that went from one source to the next. The rows of an answer are in the chat alone.
 */
import { Suspense, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { DataAcross, DataAcrossNumber, DataAcrossPart } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { sessionStore } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { FIELD, FOCUS, LINK } from '../looks'
import { useAnswer } from '../use-answer'
import { useRows } from '../use-rows'
import type { DataPlace } from './DataPanel'
import { FromTheMap } from './from-the-map'
import { NotRead, Pill } from './parts'
import { aboutPart, beforeWords, costsOf, costWords, endOfPart, endOfTogether, inOneLine, puttingBy, stepsOf, timeOf, tookOf } from './plan'
import { Questions, WholeQuestion } from './Questions'
import { useReadingAlong } from './use-reading-along'
import { endOf, sizeOf, type Said, whenOf } from './words'

interface Props {
  place: DataPlace
  sessionId: string | undefined
  isWorking: boolean
  /** The answer at which somebody asked for it, and how often. */
  worked: { id: string; turn: number } | null
  /** When a source of this chat was asked last, with the company map or without it. Null: none was. */
  askedLast: string | null
}

/** The last answer over several sources of this chat, or the one that somebody chooses. Nothing where there is none. */
export function WorkedOut({ place: { client, orgId, slug, workspaceId }, sessionId, isWorking, worked, askedLast }: Props) {
  const { t } = useTranslation()
  const rows = useRows<DataAcross>(
    `${workspaceId}|${sessionId ?? ''}`, (page, signal) => client.call('data.across.ofWorkspace', { params: { orgId, workspaceId }, query: { ...page, ...(sessionId !== undefined && { sessionId }) } }, { signal }), ({ id }) => id,
  )
  /** Null: the last one. */
  const [chosen, setChosen] = useState(worked?.id ?? null)
  const heading = useRef<HTMLHeadingElement>(null)
  const turn = worked?.turn ?? 0
  const wanted = worked?.id ?? null
  useEffect(() => {
    if (turn === 0) return
    setChosen(wanted)
    heading.current?.scrollIntoView({ block: 'nearest' })
    heading.current?.focus({ preventScroll: true })
  }, [turn, wanted])
  const inList = chosen === null ? (rows.items?.[0] ?? null) : (rows.items?.find(({ id }) => id === chosen) ?? null)
  // it was asked in another chat, or long ago
  const other = useAnswer(chosen !== null && inList === null && (rows.items !== null || rows.error !== null) ? chosen : null, async (signal) => (await client.call('data.across.get', { params: { orgId, questionId: chosen! } }, { signal })).question)
  const shown = inList ?? (other.value?.id === chosen ? other.value : null)
  useReadingAlong({
    reading: rows.reading || other.reading,
    again() {
      rows.again()
      if (inList === null && chosen !== null) other.again()
    },
  }, isWorking, shown?.state === 'running')
  if (shown === null && chosen === null) return null
  // the questions to its sources lie between its beginning and its end
  const isOlder = shown !== null && shown.id === rows.items?.[0]?.id && shown.ms !== null && askedLast !== null && Date.parse(askedLast) > Date.parse(shown.at) + shown.ms
  const items = [...(rows.items ?? []), ...(inList === null && shown ? [shown] : [])]
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="worked-out" data-worked-out={shown?.id ?? ''}>
      <div className="flex min-w-0 flex-col gap-1.5 px-1">
        <h2 ref={heading} id="worked-out" tabIndex={-1} className={`rounded-sm text-label-lg font-semibold ${FOCUS}`}>{t('web.data.plan.title')}</h2>
        {items.length > 1
          ? (
              <select value={shown?.id ?? ''} aria-label={t('web.data.plan.choose')} onChange={({ target }) => setChosen(target.value)} className={`${FIELD} h-9 w-full`} data-choose-answer="">
                {shown === null && <option value="" />}
                {items.map(({ id, at, title }) => <option key={id} value={id}>{t('web.data.plan.option', { time: whenOf(at), title })}</option>)}
              </select>
            )
          : shown && <p className="text-label-sm text-secondary wrap-anywhere" dir="auto">{shown.title}</p>}
        {isOlder && <p className="text-label-sm text-secondary" data-asked-later="">{t('web.data.plan.later')}</p>}
      </div>
      {shown && <Rests key={`of ${shown.id}`} place={{ client, orgId, slug }} question={shown} />}
      {shown ? <Plan key={shown.id} orgId={orgId} slug={slug} client={client} question={shown} isBelowNumbers={hasCounted(shown)} /> : other.error !== null ? <NotRead error={other.error} reading={other.reading} onRetry={other.again} /> : <p role="status" className="px-1 text-label-sm text-secondary">{t('web.data.reading')}</p>}
    </section>
  )
}

const hasCounted = ({ map, state }: DataAcross): boolean => state === 'ok' && map.uses.length > 0
/** What of the map counted in it. A number says there too why no row of several sources counts twice. */
function Rests({ place, question }: { place: Omit<DataPlace, 'workspaceId'>; question: DataAcross }) {
  const { t } = useTranslation()
  if (!hasCounted(question)) return null
  const { map, at } = question
  return <Suspense fallback={null}><FromTheMap show="counted" place={place} entries={map.uses.map(({ kind, id, isPart, number }) => ({ kind, id, isPart, note: number ? apartWords(number, t) : null }))} at={map.version?.at ?? at} /></Suspense>
}

/** The same below an answer that stands in no chat of a workspace, such as on the page Ask. */
export default function WorkedOutBelow({ place: { client, orgId, slug }, id }: { place: Omit<DataPlace, 'workspaceId'>; id: string }) {
  const { t } = useTranslation()
  const read = useAnswer(id, async (signal) => (await client.call('data.across.get', { params: { orgId, questionId: id } }, { signal })).question)
  const place = useRef<HTMLElement>(null)
  const isRead = read.value !== null || read.error !== null
  // it opens below the button, which often stands at the lower edge of the window: nothing would seem to happen
  useEffect(() => { if (isRead) place.current?.scrollIntoView({ block: 'nearest' }) }, [isRead])
  return (
    <section ref={place} className="flex min-w-0 scroll-my-4 flex-col" aria-label={t('web.data.plan.title')} data-worked-out={id}>
      {read.value ? <Plan orgId={orgId} slug={slug} client={client} question={read.value} /> : read.error !== null ? <NotRead error={read.error} reading={read.reading} onRetry={read.again} /> : <p role="status" className="text-label-sm text-secondary">{t('web.data.reading')}</p>}
    </section>
  )
}

function Plan({ orgId, slug, client, question, isBelowNumbers = false }: { orgId: string; slug: string; client: DataPlace['client']; question: DataAcross; /** Its numbers stand above it already. */ isBelowNumbers?: boolean }) {
  const { t } = useTranslation()
  const { parts, state, reason, message, person, together, ms, rows, map } = question
  const steps = stepsOf(parts)
  const isRunning = state === 'running'
  const isMine = person.id !== null && person.id === sessionStore.snapshot().session?.user.id
  const here = endOfTogether(question)
  const by = puttingBy(parts)
  const whole = [!isMine && t('web.data.plan.askedBy', { name: person.name ?? t('web.data.record.gone') }), rows !== null && t('web.data.plan.answer', { count: rows, number: formatNumber(rows) }), ms !== null && t('web.data.plan.inAll', { time: timeOf(ms, t) })].filter((words) => words !== false)
  // what a link is called says nothing without its two ends
  const uses = map.uses.filter(({ kind }) => kind !== 'link')
  const hrefOf = ({ kind, id }: Pick<DataAcross['map']['uses'][number], 'kind' | 'id'>): string => `/o/${encodeURIComponent(slug)}/map/entries?${new URLSearchParams({ entry: `${kind}/${id}` })}`
  const numbers = isBelowNumbers ? [] : uses.flatMap(({ number, ...use }) => (number ? [{ ...number, key: use.id, title: use.title, href: hrefOf(use) }] : []))
  const costs = costsOf(parts)
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-raised px-4 py-3" data-plan={state}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 className="text-label font-semibold">{t('web.data.plan.name')}</h3>
          {state !== 'ok' && <Pill said={endOfWhole(question)} name="plan" />}
        </div>
        {message !== null && <p className="text-label-sm wrap-anywhere" data-plan-message={reason ?? ''}>{message}</p>}
        {steps.length > 0 && (
          <ol className="flex min-w-0 flex-col divide-y divide-border" data-steps="">
            {steps.map((part, at) => (
              <Step key={part.id} number={at + 1} said={endOfPart(part, isRunning)} name={part.connection?.name ?? null} about={aboutPart(part, part.waitsFor === null ? null : steps.findIndex(({ id }) => id === part.waitsFor) + 1, t)} took={isRunning && part.before !== null ? beforeWords(part.before, t) : inOneLine(tookOf(part, t))} message={part.message === message ? null : part.message}>
                {part.connection !== null && part.questions > 0 && <Sent orgId={orgId} client={client} id={question.id} part={part} source={part.connection.name} />}
              </Step>
            ))}
            {here && (
              <Step
                number={steps.length + 1} said={here} name={t('web.data.plan.here')} message={null}
                about={by.length > 0 ? t('web.data.plan.togetherBy', { by: inOneLine(by) }) : t('web.data.plan.together')}
                took={together ? inOneLine([t('web.data.plan.closed'), timeOf(together.ms, t), sizeOf(together.memoryBytes), t('web.data.plan.nothingKept')]) : state === 'ok' ? t('web.data.plan.nothingKept') : ''}
              />
            )}
          </ol>
        )}
        {whole.length > 0 && <p className="text-label-sm text-secondary" data-plan-whole="">{inOneLine(whole)}</p>}
        <More label={t('web.data.plan.question')} name="question">
          <pre tabIndex={0} aria-label={t('web.data.plan.question')} dir="ltr" className={`max-h-72 min-w-0 overflow-auto rounded-md bg-sunken p-2.5 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere ${FOCUS}`}>{question.question}</pre>
          {uses.length > 0 && (
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-label-sm text-secondary" data-plan-uses="">
              {t('web.data.plan.uses')}
              {uses.map(({ kind, id, title }) => <ShellLink key={`${kind}/${id}`} href={hrefOf({ kind, id })} className={`${LINK} wrap-anywhere`}>{title}</ShellLink>)}
            </p>
          )}
        </More>
      </div>
      {numbers.slice(0, NUMBERS_SHOWN).map(({ key, ...number }) => <NumberCard key={key} {...number} />)}
      {numbers.length > NUMBERS_SHOWN && (
        <More label={t('web.data.plan.moreNumbers', { count: numbers.length - NUMBERS_SHOWN, number: formatNumber(numbers.length - NUMBERS_SHOWN) })} name="numbers">
          {numbers.slice(NUMBERS_SHOWN).map(({ key, ...number }) => <NumberCard key={key} {...number} />)}
        </More>
      )}
      {costs.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-raised px-4 py-3" data-plan-costs="">
          <h3 className="text-label font-semibold">{t('web.data.cost.title')}</h3>
          <dl className="flex min-w-0 flex-col divide-y divide-border text-label">
            {costs.map((cost, at) => (
              <div key={at} className="flex min-w-0 flex-wrap gap-x-4 gap-y-0.5 py-2" data-cost={cost.name}>
                <dt className="min-w-28 max-w-full text-secondary wrap-anywhere" dir="auto">{cost.name}</dt>
                <dd className="min-w-0 flex-1 basis-40 wrap-anywhere">{costWords(cost, isMine, t)}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  )
}

const NUMBERS_SHOWN = 3
/** Null: all of it lies in one source. */
const apartWords = ({ apart, isSeveral }: DataAcrossNumber, t: TFunction): string | null => (apart.length > 1 ? t(isSeveral ? 'web.data.plan.apartSums' : 'web.data.plan.apartRows', { names: formatList(apart) }) : null)
/** A number of the map as it was worked out (ACR-7): its formula, and that no row counts twice though what belongs to it lies in several sources. */
export function NumberCard({ title, href, formula, where, apart, isSeveral }: DataAcrossNumber & { title: string; href: string }) {
  const { t } = useTranslation()
  const lies = apartWords({ formula, where, apart, isSeveral }, t)
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-raised px-4 py-3" data-plan-number={title}>
      <h3 className="text-label font-semibold"><ShellLink href={href} className={`${LINK} wrap-anywhere`}>{title}</ShellLink></h3>
      <pre dir="ltr" className="min-w-0 rounded-md bg-sunken px-3 py-2 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere">{[written(formula), where !== null && `where ${written(where)}`].filter((line) => line !== false).join('\n')}</pre>
      {lies !== null && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-plan-apart={apart.length}>{lies}</p>}
    </div>
  )
}

/** Of the whole: its reasons are others than those of a question to one source. */
const endOfWhole = ({ state }: DataAcross): Said => (state === 'refused' ? { key: 'web.data.record.state.refused', tone: 'bad' } : endOf({ state, reason: null }))

function Step({ number, said, name, about, took, message, children }: { number: number; said: Said; /** Null: a source that is closed for whoever looks. */ name: string | null; about: string; took: string; message: string | null; children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 items-start gap-3 py-2.5" data-step={number}>
      <span aria-hidden="true" className="grid h-6 min-w-6 shrink-0 place-items-center rounded-full bg-accent-tint px-1.5 text-label-sm font-medium text-accent tabular-nums">{formatNumber(number)}</span>
      <span className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-2 gap-y-1">
        <span className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5 text-label">
          {name === null
            ? <span className="text-secondary" data-step-closed="">{t('web.data.plan.notYours')}</span>
            : <span className="wrap-anywhere" data-step-about=""><strong className="font-semibold">{t('web.data.plan.of', { source: name })}</strong> {about}</span>}
          {took !== '' && <span className="text-label-sm text-secondary" data-step-took="">{took}</span>}
          {message !== null && <span className="text-label-sm wrap-anywhere" data-step-message="">{message}</span>}
          {children}
        </span>
        <Pill said={said} />
      </span>
    </li>
  )
}

/** What was sent to a source for its part. Read when somebody opens it: nobody else gets a statement. */
function Sent({ orgId, client, id, part, source }: { orgId: string; client: DataPlace['client']; id: string; part: DataAcrossPart; source: string }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const read = useAnswer(isOpen ? `${id}|${part.id}|${part.questions}|${part.state}` : null, async (signal) => (await client.call('data.across.sent', { params: { orgId, questionId: id, part: part.id } }, { signal })).items)
  const [only, second] = read.value ?? []
  return (
    <More label={t('web.data.plan.sent', { source })} name="sent" isOpen={isOpen} onOpen={setOpen}>
      {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={read.again} />}
      {read.value === null && read.error === null && <p role="status" className="text-label-sm text-secondary">{t('web.data.reading')}</p>}
      {read.value?.length === 0 && <p className="text-label-sm text-secondary">{t('web.data.plan.nothingSent')}</p>}
      {only && (second ? <Questions orgId={orgId} items={read.value!} /> : <WholeQuestion orgId={orgId} question={only} chatPath={null} />)}
    </More>
  )
}

/** A line that opens what stands below it. */
function More({ label, name, isOpen, onOpen, children }: { label: string; name: string; isOpen?: boolean; onOpen?(isOpen: boolean): void; children: ReactNode }) {
  const id = useId()
  const [own, setOwn] = useState(false)
  const open = isOpen ?? own
  return (
    <div className="flex min-w-0 flex-col gap-2" data-more={name}>
      <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => (onOpen ?? setOwn)(!open)} className={`${LINK} inline-flex max-w-full items-start gap-1 self-start text-start pointer-coarse:min-h-11 pointer-coarse:items-center`}>
        <ChevronRight aria-hidden="true" className={`mt-0.5 size-4 shrink-0 rtl:rotate-180 pointer-coarse:mt-0 ${open ? 'rotate-90 rtl:rotate-90' : ''}`} />
        <span className="min-w-0 wrap-anywhere">{label}</span>
      </button>
      {open && <div id={id} className="flex min-w-0 flex-col gap-2">{children}</div>}
    </div>
  )
}
