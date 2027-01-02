/**
 * **Take back** for what a program changed on work items without anybody's press (#1865, page **What happened**): the dialog says which
 * program it was, when, and for each work item what goes back and what stays and why, before anything happens. One press takes the whole
 * piece of work back, up to what the dialog showed.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PROGRAM_WORK_LIMITS, type ProgramWork, type ProgramWorkItem } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { codeOf } from '../../shell/errors'
import { SpecsProblemNotice } from '../components/parts'
import { specsProblem, unlessGone, type SpecsProblem } from '../specs-errors'
import { dayOf } from './history-model'
import { useVersionTimes } from './parts'
import { itemLines, programOf, splitWork, whenKey } from './program-work-model'
import type { VersionsClient } from './store'

interface TakeBackWorkProps {
  client: VersionsClient
  orgId: string
  projectId: string
  /** The line of the history whose piece of work it is. */
  entryId: string
  nameOf(userId: string): string | null
  onClose(): void
  /** It is taken back: what went back and what stayed. */
  onTaken(work: ProgramWork): void
  /** Somebody else took it back a moment before. */
  onGone(): void
}

const problemOf = (error: unknown): SpecsProblem =>
  codeOf(error) === 'conflict' ? { key: 'specs.workItems.programWork.tooOld', values: { days: PROGRAM_WORK_LIMITS.days } } : specsProblem(error)

export function TakeBackWork({ client, orgId, projectId, entryId, nameOf, onClose, onTaken, onGone }: TakeBackWorkProps) {
  const { t, i18n } = useTranslation()
  const { time, day } = useVersionTimes()
  const [work, setWork] = useState<ProgramWork | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const words = (key: string, values?: Record<string, string | number>) => t(key, values)
  const params = { orgId, projectId, entryId }

  const read = useCallback(async () => {
    setProblem(null)
    try {
      setWork(await client.call('specs.programWork.get', { params: { orgId, projectId, entryId } }))
    } catch (error) {
      setProblem(problemOf(error))
    }
  }, [client, entryId, orgId, projectId])
  useEffect(() => void read(), [read])

  const { back, stay } = splitWork(work?.items ?? [])

  async function take() {
    if (running.current || !work || back.length === 0) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const taken = await unlessGone(client.call('specs.programWork.takeBack', { params, body: { until: work.until } }))
      if (taken) onTaken(taken)
      else onGone()
    } catch (error) {
      setProblem(problemOf(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  const person = work && ((work.userId && nameOf(work.userId)) || work.userName)
  return (
    <SettingsDialog
      name="take-back-work"
      wide="lg"
      scrollBody
      title={t('specs.workItems.programWork.title')}
      description={work && t(whenKey(time(work.from), time(work.until), Boolean(person)), { program: programOf(work, words), person: person ?? '', day: day(dayOf(work.from)), from: time(work.from), until: time(work.until) })}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void take()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t(work && back.length === 0 ? 'specs.workItems.programWork.close' : 'cloud.common.cancel')}</SecondaryButton>
          {(!work || back.length > 0) && (
            <PrimaryButton type="submit" disabled={busy || !work} data-program-work-confirm="">{t(busy ? 'specs.workItems.programWork.taking' : 'specs.workItems.programWork.confirm')}</PrimaryButton>
          )}
        </>
      }
    >
      {!work && !problem && <p role="status" className="text-label-sm text-muted-foreground" data-answer-waits="">{t('specs.workItems.programWork.loading')}</p>}
      {work && back.length === 0 && <p className="text-label-sm" data-program-work-nothing="">{t(stay.length > 0 ? 'specs.workItems.programWork.onlyStays' : 'specs.workItems.programWork.nothing')}</p>}
      {work?.more && <Notice tone="info">{t('specs.workItems.programWork.more', { max: PROGRAM_WORK_LIMITS.items })}</Notice>}
      <Items name="back" title={t('specs.workItems.programWork.back', { count: back.length })} items={back} words={words} locale={i18n.language} />
      <Items name="stay" title={t('specs.workItems.programWork.stay', { count: stay.length })} items={stay} words={words} locale={i18n.language} />
      {problem && !problem.silent && <SpecsProblemNotice problem={problem} onRetry={work ? undefined : () => void read()} />}
    </SettingsDialog>
  )
}

function Items({ name, title, items, words, locale }: { name: string; title: string; items: readonly ProgramWorkItem[]; words: Parameters<typeof itemLines>[1]; locale: string }) {
  const id = useId()
  if (items.length === 0) return null
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1.5" data-program-work={name}>
      <h3 id={id} className="text-label-sm font-semibold">{title}</h3>
      <ul role="list" className="divide-y divide-border rounded-lg border border-border">
        {items.map((item) => (
          <li key={item.id} className="flex min-w-0 flex-col gap-0.5 px-3 py-2 text-label-sm" data-program-work-item={item.key}>
            <span className="min-w-0 wrap-anywhere"><span className="font-medium tabular-nums">{item.key}</span> {item.title}</span>
            {itemLines(item, words, (names) => formatList(names, { locale })).map((line) => <span key={line} className="min-w-0 text-muted-foreground wrap-anywhere">{line}</span>)}
          </li>
        ))}
      </ul>
    </section>
  )
}
