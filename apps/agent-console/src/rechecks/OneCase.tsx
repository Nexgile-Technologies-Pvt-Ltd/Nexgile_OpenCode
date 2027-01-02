/**
 * One case of a recheck, for whoever looks at it again: what the run began with, what came out, everything that was done in it with the way to take an action back, and
 * below that the buttons that say what came of it. As long as somebody has it open, nobody else gets it as their next one (docs/agents/rechecks.md).
 */
import { useEffect, useId, useRef, useState } from 'react'
import { withLateTexts } from '../i18n/index.ts'
import type { AreaOfMe } from '../pages/index.ts'
import { mayRepeat } from '../runs/may-repeat.ts'
import { caseInWords } from '../runs/name.ts'
import { timesIn } from '../runs/times.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { CARD } from '../ui/card.ts'
import { Link } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { KnownPart } from '../ui/Page.tsx'
import { Pill } from '../ui/Pill.tsx'
import { useFocusAfterDrawing } from '../ui/use-focus.ts'
import { SayOne } from './SayOne.tsx'
import type { DoneProps } from './WhatWasDone.tsx'
import { isOutcome, nameIn, type Outcome, type RecheckPageOf, type RunInRecheck, WAY } from './words.ts'

/** What was done needs the words of every event: the case stands there before they have come. */
const DONE = { path: 'runs/recheck/done', load: async () => (await withLateTexts(import('./WhatWasDone.tsx'), 'files', 'inside', 'otherwise.how', 'outside.why', 'quality.problem', 'quality.result', 'rechecks', 'runs.asker', 'runs.code', 'runs.column', 'runs.content', 'runs.fact', 'runs.fit', 'runs.job', 'runs.leaves', 'runs.leftOut', 'runs.memory', 'runs.panel', 'runs.problem', 'runs.proposed', 'runs.protect', 'runs.scored', 'runs.sentences', 'runs.sentences.source', 'runs.source', 'runs.story', 'runs.used', 'runs.value', 'runs.values', 'severity')).WhatWasDone }

/** While others look at the cases beside. */
const EVERY_MS = 10_000

export interface OneCaseProps {
  area: AreaOfMe
  me: { id: string }
  of: RecheckPageOf
  run: string
  /** Without this case. */
  closePath: string
  /** Something of the recheck was changed here. */
  refresh(): Promise<void>
  /** What came of it is said. `wasOpen`: it was the first time, so the next one comes. */
  onSaid(row: RunInRecheck, outcome: Outcome | null, wasOpen: boolean): void
  /** The next one, and this one later. */
  onLater(): void
  isGoingOn: boolean
}

export function OneCase({ area, me, of: { recheck, timeZone }, run, closePath, refresh, onSaid, onLater, isGoingOn }: OneCaseProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client, address } = useConsole()
  const id = useId()
  const params = { area: area.id, recheck: recheck.id }
  const known = useAnswer('rechecks.runs', { params, query: { run } }, { every: EVERY_MS })
  const row = known.data?.runs[0]
  const mayLook = recheck.may.includes('look')
  const heading = useRef<HTMLHeadingElement>(null)
  const toHeading = useFocusAfterDrawing()
  useEffect(() => {
    // after "back" the person is where they were
    if (address.cameBackFrom === null) toHeading(() => heading.current)
  }, [run])
  // whoever opens it in the list, or by a link, has it before them too. Somebody who takes longer than the Runtime keeps it for them keeps it as long as the page is open
  const asked = useRef<number | null>(null)
  const isFree = mayLook && row?.state === 'open' && row.held === null
  useEffect(() => {
    if (!isFree || known.at === null || known.at === asked.current) return
    asked.current = known.at
    const take = async (): Promise<void> => {
      if ((await client('rechecks.next', { params, body: { run } })).run !== null) await known.refresh()
    }
    // without it somebody else may get the same one, and hears that when they say what came of it
    take().catch(() => undefined)
  }, [isFree, known.at])
  const times = timesIn(language, timeZone, row?.startedAt ?? recheck.at, row?.endedAt ?? row?.startedAt ?? recheck.at)
  const isOther = row?.held != null && row.held.id !== me.id
  return (
    <section aria-labelledby={id} data-one-case={run} className={`${CARD} space-y-4`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 ref={heading} id={id} tabIndex={-1} className="min-w-0 scroll-mt-4 text-label-lg font-semibold wrap-anywhere">
          {row ? t('rechecks.case.of', { at: row.place, all: recheck.runs }) : t('rechecks.case')}{row && <>: <bdi>{visible(caseInWords(t, row, false))}</bdi></>}
        </h2>
        <Link to={closePath} className={`${WAY} text-label`}>{t('rechecks.case.close')}</Link>
      </div>
      <KnownPart known={known} isSecond>
        {known.data && !row && <Notice>{t('rechecks.case.gone')}</Notice>}
        {row && (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label">
              {isOutcome(row.state) && <Pill tone={row.state === 'stays' ? 'bad' : 'good'}>{t(`rechecks.state.${row.state}`)}</Pill>}
              <Link to={areaPath(area.id, 'runs', run)} className={WAY}>{t('rechecks.case.open')}</Link>
              <span className="text-secondary">{t('rechecks.case.what', { workflow: visible(row.workflowTitle ?? row.workflow), version: visible(row.version), at: times.moment(row.startedAt) })}</span>
            </div>
            {isOther && <Notice>{t('rechecks.case.other', { who: nameIn(texts, row.held!) })}</Notice>}
            {row.decided && isOutcome(row.state) && (
              <div data-said className="space-y-1 text-label">
                <p>{t('rechecks.said', { who: nameIn(texts, row.decided.by), at: times.moment(row.decided.at), outcome: t(`rechecks.state.${row.state}`) })}</p>
                {row.note !== null && <bdi className="block border-s-2 border-subtle ps-3 whitespace-pre-wrap wrap-anywhere">{visible(row.note)}</bdi>}
              </div>
            )}
            {row.repeat && (
              <p className="text-label">
                {t('rechecks.repeat')} <Link to={areaPath(area.id, 'runs', row.repeat.run)} className="underline underline-offset-2">{t(`runs.state.${row.repeat.state}` as 'runs.state.done')}</Link>
              </p>
            )}
            <OpenPage<DoneProps> page={DONE} area={area} run={run} times={times} />
            {row.state === 'working' ? <Notice>{t('rechecks.case.working')}</Notice> : mayLook && <SayOne key={run} area={area.id} recheck={recheck.id} row={row} known={known} refresh={refresh} onSaid={onSaid} onLater={onLater} isGoingOn={isGoingOn} mayRepeat={mayRepeat(area) && row.repeat === null} />}
          </>
        )}
      </KnownPart>
    </section>
  )
}
