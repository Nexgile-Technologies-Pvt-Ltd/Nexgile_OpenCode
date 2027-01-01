/**
 * What was asked of a database (WIS-4): the time, what it was about and what became of it. A press shows the statement, who asked and where, the tables, and how
 * much it read. The rows of an answer are never here.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import type { DataQuestion } from '@nexgile/platform-client'
import { formatDateTime, formatDollars, formatNumber, dateTimeFormat, activeLanguage } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { serverNow } from '../../server-clock'
import { platform } from '../../shell/platform'
import { FOCUS, LINK } from '../looks'
import { useAnswer } from '../use-answer'
import { NotRead, Pill } from './parts'
import { endOf, listOf, sizeOf } from './words'

const isSameDay = (one: Date, other: Date): boolean => one.toDateString() === other.toDateString()
/** "10:12" today, and with the day before. */
export function whenOf(at: string, now: number = serverNow()): string {
  const date = new Date(at)
  return isSameDay(date, new Date(now)) ? dateTimeFormat(activeLanguage(), { hour: '2-digit', minute: '2-digit' }).format(date) : formatDateTime(date)
}
/** The list has the first letters of a long statement alone. */
const isShortened = ({ statement }: DataQuestion): boolean => statement.endsWith(' …')

export function Questions({ orgId, items, isWithPeople = false, chatPath }: { orgId: string; items: readonly DataQuestion[]; isWithPeople?: boolean; /** The address of the chat in which it was asked. */ chatPath?(question: DataQuestion): string | null }) {
  return <ul className="flex min-w-0 flex-col divide-y divide-border" data-questions="">{items.map((question) => <OneQuestion key={question.id} orgId={orgId} question={question} isWithPeople={isWithPeople} chatPath={chatPath?.(question) ?? null} />)}</ul>
}

function OneQuestion({ orgId, question, isWithPeople, chatPath }: { orgId: string; question: DataQuestion; isWithPeople: boolean; chatPath: string | null }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const { title, person, at } = question
  return (
    <li className="min-w-0" data-question={question.id} data-end={question.state}>
      <button type="button" aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} onClick={() => setOpen(!isOpen)} className={`flex w-full min-w-0 items-start gap-2 rounded-sm py-2.5 text-start hover:bg-fill-hover pointer-coarse:min-h-11 ${FOCUS}`} data-open-question="">
        <ChevronRight aria-hidden="true" className={`mt-0.5 size-4 shrink-0 text-tertiary rtl:rotate-180 ${isOpen ? 'rotate-90 rtl:rotate-90' : ''}`} />
        <time dateTime={at} title={formatDateTime(at)} className="shrink-0 pt-px text-label-sm text-secondary tabular-nums">{whenOf(at)}</time>
        {/* how it ended stands below the title where both have no room beside each other */}
        <span className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-2 gap-y-1">
          <span className="flex min-w-0 flex-1 basis-32 flex-col">
            <span className="line-clamp-2 font-mono text-label-sm wrap-anywhere" dir="auto">{title}</span>
            {isWithPeople && <span className="text-caption text-secondary wrap-anywhere">{person.name ?? t('web.data.record.gone')}</span>}
          </span>
          <Pill said={endOf(question)} />
        </span>
      </button>
      {isOpen && <div id={id} className="min-w-0 pb-3 ps-6"><WholeQuestion orgId={orgId} question={question} chatPath={chatPath} /></div>}
    </li>
  )
}

/** One of them with all that is known of it. */
export function WholeQuestion({ orgId, question: short, chatPath }: { orgId: string; question: DataQuestion; chatPath: string | null }) {
  const { t } = useTranslation()
  const connectionId = short.connection.id
  const read = useAnswer(isShortened(short) && connectionId !== null ? `${short.id}|${short.state}` : null, async (signal) => (await platform.call('data.question', { params: { orgId, connectionId: connectionId!, questionId: short.id } }, { signal })).question)
  const question = read.value ?? short
  const { statement, message, person, workspace, tables, rows, calls, statedBytes, readBytes, usd, ms } = question
  const facts: Array<[string, string, ReactNode] | false> = [
    ['person', t('web.data.record.person'), person.name ?? t('web.data.record.gone')],
    ['chat', t('web.data.record.chat'), workspace === null ? t('web.data.record.noChat') : chatPath === null ? workspace.name : <ShellLink href={chatPath} className={LINK} data-to-chat="">{workspace.name}</ShellLink>],
    tables.length > 0 && ['tables', t('web.data.record.tables'), listOf(tables)],
    rows !== null && ['rows', t('web.data.record.rows'), formatNumber(rows)],
    calls !== null && ['calls', t('web.data.record.calls'), formatNumber(calls)],
    statedBytes !== null && ['stated', t('web.data.record.stated'), sizeOf(statedBytes)],
    readBytes !== null && ['read', t('web.data.record.read'), sizeOf(readBytes)],
    usd !== null && ['cost', t('web.data.record.cost'), formatDollars(usd)],
    ms !== null && ['time', t('web.data.record.time'), t('web.data.record.seconds', { seconds: numberOf(ms / 1000) })],
  ]
  return (
    <div className="flex min-w-0 flex-col gap-2" data-whole-question="">
      {message !== null && <p className="text-label-sm wrap-anywhere" data-question-message="">{message}</p>}
      <pre tabIndex={0} aria-label={t('web.data.record.statement')} dir="ltr" className={`max-h-72 min-w-0 overflow-auto rounded-md bg-sunken p-2.5 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere ${FOCUS}`} data-statement="">{statement}</pre>
      {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={read.again} />}
      <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-label-sm">
        {facts.filter((fact) => fact !== false).map(([name, label, value]) => (
          <div key={name} className="contents" data-question-fact={name}><dt className="text-secondary">{label}</dt><dd className="min-w-0 wrap-anywhere">{value}</dd></div>
        ))}
      </dl>
    </div>
  )
}
/** 0.04, 3.2 and 47: what took some time never reads as nothing. */
const numberOf = (seconds: number): string => formatNumber(seconds < 1 ? Math.max(0.01, Math.round(seconds * 100) / 100) : seconds < 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds))
