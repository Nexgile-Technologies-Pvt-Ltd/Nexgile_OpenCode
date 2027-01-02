/** What came back from each call of a schedule: when, with which status, how long it took and how the answer begins. The secrets in it are hidden before anybody sees it. */
import { useState } from 'react'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useNow, useTexts } from '../../state/console.tsx'
import { EndOfTries, OpenTries, type TriesDone } from '../../tries/pages/Tries.tsx'
import { isAtWork as works, triesSoon } from '../../tries/soon.ts'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { clockAt, seconds, shortDay } from '../clock.ts'
import type { Schedule } from '../form.ts'
import { type CallHeard, endedWords, problemWords, type Start, whyWords } from '../words.ts'
import { cityOf } from '../../ui/time.ts'
import { None } from './None.tsx'
import { ScheduleButtons, type ScheduleButtonsProps } from './ScheduleButtons.tsx'
import { soon, useAfter } from './use-soon.ts'

const PAGE = 10
const HEADING = 'last-calls'
/** The run of a call that somebody has just made is over soon. */
const AT_WORK_MS = 1500

interface LastCallsProps {
  area: AreaOfMe
  /** Of the schedule, also of one that nobody has kept yet. */
  id: string
  /** Null: it is not kept yet. */
  schedule: Schedule | null
  timeZone: string
  changes: number
  /** Null: whoever looks at it does nothing with it. */
  buttons: Omit<ScheduleButtonsProps, 'area' | 'schedule' | 'only'> & { hasStart: boolean } | null
  onDone(done: TriesDone): void
}

const isAtWork = ({ run, at }: Start): boolean => works(run?.state, run?.startedAt ?? at)

export function LastCalls({ area, id, schedule, timeZone, changes, buttons, onDone }: LastCallsProps) {
  const { t } = useTexts()
  const [before, setBefore] = useState('')
  const known = useAnswer('schedules.history', { params: { area: area.id, schedule: id }, query: { limit: PAGE, ...(before && { before }) } }, { every: (last) => (last?.starts.some(isAtWork) ? AT_WORK_MS : Math.min(soon(schedule ? [schedule] : []), triesSoon(last?.open ?? []))) })
  useAfter(changes, known.refresh)
  const { starts = [], open = [], next = null, timeZone: areaZone, showsAnswers = true } = known.data ?? {}
  return (
    <section aria-labelledby={HEADING} className="min-w-0 rounded-lg border bg-paper p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <h2 id={HEADING} tabIndex={-1} className="min-w-0 text-title">
          {t('schedules.calls.title')}
        </h2>
        {schedule && buttons && <ScheduleButtons area={area.id} schedule={schedule} {...buttons} only={buttons.hasStart ? null : 'pause'} />}
      </div>
      <KnownPart known={known} isSecond>
        {starts.length === 0 ? (
          <p className="text-label">{t(before ? 'schedules.history.noMore' : 'schedules.calls.none')}</p>
        ) : (
          <Table
            label={t('schedules.calls.title')}
            look="small"
            isInCard
            columns={[
              { id: 'when', name: t('schedules.column.when'), className: 'w-[32%]' },
              { id: 'code', name: t('schedules.calls.code'), className: 'w-[17%]' },
              { id: 'took', name: t('schedules.calls.took'), className: 'w-[16%]' },
              { id: 'answer', name: t(showsAnswers ? 'schedules.calls.answer' : 'schedules.calls.what') },
            ]}
          >
            {/* the newest one first, also of those that one start has made */}
            {starts.flatMap((start) => (start.calls.length === 0 ? [<NoCall key={start.id} area={area} start={start} timeZone={timeZone} />] : start.calls.toReversed().map((call, at) => <OneCall key={`${start.id}/${call.at}`} area={area} start={start} call={call} isNewest={at === 0} showsAnswers={showsAnswers} timeZone={timeZone} />)))}
          </Table>
        )}
        {!showsAnswers && starts.length > 0 && <p className="mt-2 text-label text-secondary">{t('schedules.calls.notShown')}</p>}
        {areaZone !== undefined && areaZone !== timeZone && starts.length > 0 && <p className="mt-2 text-label text-secondary">{t('schedules.history.zone', { city: cityOf(timeZone) })}</p>}
        {open.length > 0 && (
          <div className="mt-3 space-y-3">
            {open.map((series) => (
              <OpenTries key={series.id} area={area} series={series} timeZone={timeZone} isOneOfMany={open.length > 1} at={known.at} refresh={() => void known.refresh()} onDone={onDone} heading={HEADING} />
            ))}
          </div>
        )}
        <ListPages
          label={t('schedules.history.pages')}
          back={before ? { text: t('schedules.history.newest'), go: () => setBefore('') } : null}
          on={next ? { text: t('schedules.history.older'), go: () => setBefore(next) } : null}
        />
      </KnownPart>
    </section>
  )
}

interface RowProps {
  area: AreaOfMe
  start: Start
  timeZone: string
}

/** `12 Jan, 06:30`, and the way to its run. */
function When({ area, at, run, timeZone }: { area: string; at: string; run: string | null; timeZone: string }) {
  const texts = useTexts()
  const now = useNow()
  const said = `${shortDay(texts, at, now, timeZone)}, ${clockAt(texts, at, timeZone)}`
  const time = <time dateTime={at}>{said}</time>
  return run === null ? time : (
    <Link to={areaPath(area, 'runs', run)} aria-label={texts.t('schedules.history.run.of', { at: said })} className="underline-offset-2 hover:underline pointer-coarse:inline-block pointer-coarse:py-2">
      {time}
    </Link>
  )
}

function OneCall({ area, start, call, isNewest, showsAnswers, timeZone }: RowProps & { call: CallHeard; isNewest: boolean; showsAnswers: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const { series, by, isLate } = start
  const number = series?.tries.find(({ runId }) => runId === call.run)?.number ?? 1
  const isGood = call.problem === null
  const problem = problemWords(texts, call)
  return (
    <Row data-call={call.run}>
      <RowName>
        <When area={area.id} at={call.at} run={call.run} timeZone={timeZone} />
        {number === 1 && by && <span className="block font-normal text-secondary">{t('schedules.calls.by', { who: by.name === null ? t('shell.somebody') : visible(by.name) })}</span>}
        {number === 1 && isLate && <span className="block font-normal text-secondary">{t('schedules.history.late')}</span>}
      </RowName>
      <Cell of="code">
        <Pill tone={isGood ? 'good' : 'bad'}>
          {call.status ?? <span aria-hidden>—</span>}
          <span className="sr-only">
            {' '}
            {t(isGood ? 'schedules.calls.good' : 'schedules.calls.bad')}
          </span>
        </Pill>
      </Cell>
      <Cell of="took" className="whitespace-nowrap">
        {seconds(texts, call.tookMs)}
      </Cell>
      <Cell of="answer">
        {call.begins !== null && (
          <code dir="auto" className="line-clamp-3 font-mono text-mono-ui wrap-anywhere whitespace-pre-wrap">
            {visible(call.begins)}
            {call.isCut && '…'}
          </code>
        )}
        {problem !== null && <span className="block">{problem}</span>}
        {call.begins === null && problem === null && <span className="text-secondary">{t(showsAnswers ? 'schedules.calls.empty' : isGood ? 'schedules.calls.good' : 'schedules.calls.bad')}</span>}
        {series === null && start.run?.id === call.run && start.run.error === 'action_unknown' && (
          <span className="mt-1 block">
            {t('schedules.calls.unclear')}{' '}
            {maySee({ needs: 'unknown_results.list' }, area.roles) && (
              <Link to={areaPath(area.id, 'inbox', 'unknown')} className="font-medium underline underline-offset-2">
                {t('schedules.calls.unclear.go')}
              </Link>
            )}
          </span>
        )}
        {number > 1 && <span className="block text-secondary">{t('schedules.calls.try', { count: number })}</span>}
        {isNewest && series && !['done', 'waits', 'runs'].includes(series.state) && (
          <span className="mt-1 block">
            <EndOfTries area={area} series={series} timeZone={timeZone} />
          </span>
        )}
      </Cell>
    </Row>
  )
}

/** A time at which nothing went out: it was missed or left out, a rule refused it, it waits for a person, or it is on its way. */
function NoCall({ area, start, timeZone }: RowProps) {
  const texts = useTexts()
  const { t } = texts
  const { plannedAt, run, by } = start
  const why = whyWords(texts, start)
  // of one that is on its way nobody can say that it was not called
  const nothing = <None text={isAtWork(start) && run?.state !== 'waiting' ? t('schedules.calls.atWork') : t('schedules.calls.notCalled')} />
  return (
    <Row data-call={run?.id ?? start.id}>
      <RowName>
        <When area={area.id} at={plannedAt} run={run?.id ?? null} timeZone={timeZone} />
        {by && <span className="block font-normal text-secondary">{t('schedules.calls.by', { who: by.name === null ? t('shell.somebody') : visible(by.name) })}</span>}
      </RowName>
      <Cell of="code">{nothing}</Cell>
      <Cell of="took">{nothing}</Cell>
      <Cell of="answer">
        {run?.state === 'waiting' ? t('schedules.calls.waits') : isAtWork(start) ? t('schedules.calls.atWork') : endedWords(texts, start)}
        {run?.state === 'failed' && <span className="block text-secondary">{t('schedules.calls.refused')}</span>}
        {why && <span className="block text-secondary">{why}</span>}
      </Cell>
    </Row>
  )
}
