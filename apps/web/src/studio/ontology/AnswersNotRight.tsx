/** The answers with a number or out of a table that somebody said were not right, for whoever answers for its meaning (DAT-6). They stand here until one says that they are done. */
import { useCallback, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioAnswerNotRight, StudioMapEntry } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { codeOf } from '../../shell/errors'
import { ShellLink } from '../../shell/ShellLink'
import type { StudioClient } from '../home-store'
import { SUMMARY } from '../layout'
import { usePress } from '../meanwhile'
import { useKeptFresh } from '../tests/use-kept'
import { mapProblem } from './map-words'
import { LINK, Problem, Section } from './parts'

export interface AnswersNotRightProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  entry: Pick<StudioMapEntry, 'kind' | 'id'>
  chatHref(chatId: string): string
}

export function AnswersNotRight({ client, params, entry: { kind, id }, chatHref }: AnswersNotRightProps) {
  const { t } = useTranslation()
  const about = `${kind}/${id}`
  const read = useCallback((signal: AbortSignal) => client.call('studio.answers.notRight', { params, query: { about } }, { signal }), [client, params, about])
  const { value, error, again } = useKeptFresh(read)
  /** Those that were ended here, until they are read again. */
  const [ended, setEnded] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [refused, setRefused] = useState<unknown>(null)
  const press = usePress((words, caught) => mapProblem(words, caught))
  const questions = useId()
  const list = useRef<HTMLUListElement>(null)
  const answers = (value?.answers ?? []).filter((one) => !ended.has(one.id))
  if (error !== null && !value) return <Section title={t('studio.map.part.notRight')} name="not-right"><Problem error={error} onRetry={again} /></Section>
  if (!value || (answers.length === 0 && ended.size === 0)) return null
  const end = async (one: StudioAnswerNotRight) => {
    if (busy !== null) return
    const now = press()
    setBusy(one.id)
    setRefused(null)
    try {
      await client.call('studio.answers.done', { params: { ...params, markId: one.id } })
      setEnded((known) => new Set(known).add(one.id))
      // the button goes away with its answer
      focusSoon(() => list.current)
    } catch (caught) {
      // somebody has taken back what they said: there is nothing left to look at
      if (codeOf(caught) === 'not_found') setEnded((known) => new Set(known).add(one.id))
      else {
        setRefused(caught)
        now.failed(caught)
      }
    }
    setBusy(null)
    again()
  }
  return (
    <Section title={t('studio.map.part.notRight')} name="not-right">
      <p className="text-secondary">{t('studio.map.notRight.about')}</p>
      <Problem error={refused} />
      <ul role="list" ref={list} tabIndex={-1} aria-label={t('studio.map.part.notRight')} className="flex min-w-0 flex-col gap-3 outline-none" data-not-right={answers.length}>
        {answers.length === 0 && <li data-none-left="">{t('studio.map.notRight.none')}</li>}
        {answers.map((one, at) => (
          <li key={one.id} className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-sunken p-3" data-answer-not-right={one.id}>
            <p dir="auto" className="font-medium wrap-anywhere">{t(`studio.map.notRight.${one.what}`, { name: one.by?.name ?? t('studio.map.somebody') })}</p>
            {one.words !== '' && <blockquote dir="auto" className="border-s-2 border-border ps-2 whitespace-pre-wrap wrap-anywhere">{written(one.words)}</blockquote>}
            <p id={`${questions}-${at}`} dir="auto" className="wrap-anywhere"><span className="text-secondary">{t('studio.map.notRight.question')}</span> {written(one.question)}</p>
            <details className="min-w-0" data-asked-so="">
              <summary aria-describedby={`${questions}-${at}`} className={SUMMARY}>{t('studio.map.notRight.query')}</summary>
              <pre dir="ltr" className="mt-2 min-w-0 whitespace-pre-wrap font-mono text-label-sm wrap-anywhere">{written(one.query)}</pre>
            </details>
            <p className="text-label-sm text-secondary">{t('studio.map.notRight.when', { time: formatDateTime(one.at), version: one.version })}</p>
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              {value.mayEnd && <SecondaryButton aria-describedby={`${questions}-${at}`} onClick={() => void end(one)} aria-busy={busy === one.id || undefined} data-answer-done="">{t('studio.map.notRight.done')}</SecondaryButton>}
              {one.chatId !== null && <ShellLink href={chatHref(one.chatId)} aria-describedby={`${questions}-${at}`} className={LINK} data-open-chat="">{t('studio.map.notRight.chat')}</ShellLink>}
            </div>
          </li>
        ))}
      </ul>
      {value.total > value.answers.length && <p className="text-secondary" data-more-not-right="">{t('studio.map.notRight.more', { count: value.total - value.answers.length, number: formatNumber(value.total - value.answers.length) })}</p>}
    </Section>
  )
}
