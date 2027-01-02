/** `work/<area>/cases/<id>`: how one case stands, whom it waits for, and what has happened so far, in sentences. */
import { useEffect, useMemo, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { OVER, type Followed } from '../../runs/follow.ts'
import { caseInWords } from '../../runs/name.ts'
import { CameBack, StateMark } from '../../runs/pages/StateMark.tsx'
import { Story } from '../../runs/pages/Story.tsx'
import { useRunEvents } from '../../runs/pages/useRunEvents.ts'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { useWords } from '../../runs/pages/useWords.ts'
import { Waits } from '../../runs/pages/Waits.tsx'
import { storyOf } from '../../runs/story.ts'
import type { Times } from '../../runs/times.ts'
import { toldSentence } from '../../runs/budget.ts'
import { waitSentences } from '../../runs/waits.ts'
import { workPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page, Waiting } from '../../ui/Page.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import type { WorkPageProps } from '../work-pages.ts'
import { ToCases } from './ToCases.tsx'

type Run = Answer<'runs.get'>
const EVERY_MS = 3000

export function OneCase({ area, me, id }: Pick<WorkPageProps, 'area' | 'me'> & { id: string }) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const [isOver, setOver] = useState(false)
  const known = useAnswer('runs.get', { params: { area: area.id, run: id } }, isOver ? {} : { every: EVERY_MS })
  const [followed] = useRunEvents(area.id, id)
  const run = known.data
  useEffect(() => setOver(run !== undefined && OVER.has(run.state) && run.isSettled), [run])
  const { refresh } = known
  // the events say first that it is over, or that it goes on again
  useEffect(() => {
    if (followed.state !== null) void refresh()
  }, [followed.state])
  // an answer in a conversation is no case: the conversation says more about it
  const conversation = run?.conversation ?? null
  useEffect(() => {
    if (conversation !== null) address.go(workPath(area.id, 'chat', conversation), { replace: true })
  }, [conversation])
  const times = useTimes(run?.createdAt, run?.lastEventAt ?? run?.endedAt ?? run?.createdAt)
  // it goes on by itself: a person who listens hears when somebody has to do something, and how it ended
  const forPeople = run?.waitsFor.filter(({ about }) => about === 'approval' || about === 'question') ?? []
  const heard = (): string => {
    if (run && OVER.has(run.state)) return t('work.cases.heard', { state: t(`runs.state.${run.state}`) })
    return waitSentences(texts, forPeople, times.moment).map(({ text }) => text).join(' ')
  }
  useHeard(() => (run ? heard() : null), { when: [run?.state, ...forPeople.map(({ id: one }) => one)].join(' '), isAside: true })
  return (
    <Page
      title={run && conversation === null ? visible(caseInWords(t, run, run.workflow.startsWith('chat:'))) : t('work.cases.one')}
      known={known}
      above={<ToCases area={area.id} />}
    >
      {run && conversation === null && (
        <div className="max-w-3xl space-y-4">
          <div className="space-y-1 text-label">
            <StateMark state={run.state} />
            <CameBack run={run} />
            <p className="break-words text-secondary">
              {visible(run.names.workflows[run.workflow] ?? run.workflow)} · {t('work.cases.began', { at: times.moment(run.createdAt) })}
              {run.endedAt !== null && ` · ${t('work.cases.ended', { at: times.moment(run.endedAt) })}`}
            </p>
            <Waits waitsFor={run.waitsFor} moment={times.moment} />
          </div>
          {run.budget && <Notice>{toldSentence(texts, run.budget, { does: 'waits', isTheirs: run.startedBy.kind === 'person' && run.startedBy.id === me.id, moment: times.moment })}</Notice>}
          {(run.values === 'deleted' || run.values === 'hidden') && !run.recordDeleted && <Notice>{t(`runs.head.${run.values}`)}</Notice>}
          {run.recordDeleted ? <Notice>{t('runs.head.recordDeleted', { count: run.events })}</Notice> : followed.error ? <ErrorNotice error={followed.error} /> : <Told area={area.id} run={run} followed={followed} times={times} />}
        </div>
      )}
    </Page>
  )
}

function Told({ area, run, followed, times }: { area: string; run: Run; followed: Followed; times: Times }) {
  const { t } = useTexts()
  const { events } = followed
  const words = useWords(area, run, followed, times)
  const items = useMemo(() => storyOf(events, words), [events, words])
  if (events.length === 0) return followed.isComplete ? <Notice>{t('runs.noEvents')}</Notice> : <Waiting />
  return <Story items={items} times={times} isWhole={false} />
}
