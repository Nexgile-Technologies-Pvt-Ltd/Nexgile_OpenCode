/**
 * On the page of a run: what the judges say about the work in it, and about the whole conversation that it belongs to, what people think of it, and the thumb of whoever reads it, with one
 * line why. What they say about a call stands at the call (`AtItsPlace.tsx`).
 */
import { type FormEvent, useEffect, useId, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { MakeTestButton, useMakeTest } from '../../case-tests/use-make-test.tsx'
import { testPath } from '../../case-tests/words.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import type { Times } from '../../runs/times.ts'
import { useAnswer, useConsole, useTexts, useWayOn } from '../../state/console.tsx'
import { failureOf, isHeard, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Icon } from '../../ui/Icon.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { SeverityMark } from '../../ui/SeverityMark.tsx'
import { type Wrong, WrongChoice } from '../../ui/WrongChoice.tsx'
import { isLowResult, problemText, resultText, scoreIn, worstFirst } from '../results.ts'
import { hiddenText, type JudgedRun } from '../words.ts'
import { WholeTalk } from './AtItsPlace.tsx'
import { ToPlace } from './ToPlace.tsx'

const LONGEST_WHY = 2_000

export interface RunQualityProps {
  area: AreaOfMe
  run: string
  /** What the run is called. */
  name: string
  /** It has ended. Before, nobody can say how it was. */
  isOver: boolean
  /** The personal data of its case is deleted, so nobody writes anything about it any more. */
  isDeleted: boolean
  times: Times
}

export function RunQuality({ area, run, name, isOver, isDeleted, times }: RunQualityProps) {
  const { t } = useTexts()
  const leadOn = useWayOn()
  const known = useAnswer('quality.run', { params: { area: area.id, run } })
  const { data, refresh } = known
  const making = useMakeTest({ area: area.id, at: known.at, refresh, testOf: () => data?.caseTest?.id ?? null, onMade: (test) => leadOn(testPath(area.id, test)) })
  const id = useId()
  useEffect(() => {
    if (isOver && data?.mayMark === false) void refresh()
  }, [isOver])
  const hasTest = data !== undefined && (data.caseTest !== null || data.mayMakeTest)
  if (data && data.judged.length + data.calls.length + data.talk.length === 0 && data.marks.length === 0 && !data.mayMark && !hasTest) return null
  const others = data?.marks.filter(({ isMine }) => !isMine) ?? []
  return (
    <section aria-labelledby={id} className="mt-8 max-w-3xl print:hidden">
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('quality.run.title')}
      </h2>
      <KnownPart known={known} isSecond>
        {data && (
          <div className="space-y-4">
            {data.judged.map((one) => (
              <Judged key={`${one.package}/${one.agent}`} area={area.id} one={one} isAlone={data.judged.length === 1} />
            ))}
            {data.calls.length > 0 && <p className="text-label text-secondary">{t('quality.run.calls', { count: data.calls.length })}</p>}
            {data.talk.length > 0 && <WholeTalk area={area.id} talk={data.talk} />}
            {others.length > 0 && (
              <ul className="divide-y divide-subtle rounded-lg border bg-paper text-label">
                {others.map(({ by, good, wrong, why, at }) => (
                  <li key={by.id} className="flex items-start gap-2 px-4 py-2.5">
                    <Icon name="thumb" className={`mt-0.5 ${good ? '' : 'rotate-180'}`} />
                    <span className="min-w-0">
                      <span className="font-medium">{t(good ? 'quality.mark.good.by' : 'quality.mark.bad.by', { who: by.name === null ? t('shell.somebody') : visible(by.name) })}</span> <span className="text-secondary">{times.moment(at)}</span>
                      {wrong !== null && <span className="block">{t('wrong.was', { what: t(`wrong.${wrong}`) })}</span>}
                      {why !== null && <bdi className="block wrap-anywhere">{visible(why)}</bdi>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {data.mayMark && <OwnMark area={area.id} run={run} ofTables={data.ofTables} mine={data.marks.find(({ isMine }) => isMine) ?? null} at={known.at} hasLine={!isDeleted} refresh={refresh} />}
            {hasTest && (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border bg-paper px-4 py-3 text-label">
                <p className="min-w-0 flex-1 basis-64 text-secondary">{t(data.caseTest === null ? 'caseTests.make.what' : 'caseTests.make.there')}</p>
                <MakeTestButton name={name} run={run} caseTest={data.caseTest} may={data.mayMakeTest} making={making} pathOf={(test) => testPath(area.id, test)} />
                <div role="alert" className="basis-full empty:hidden">{making.failure}</div>
              </div>
            )}
          </div>
        )}
      </KnownPart>
    </section>
  )
}

function Judged({ area, one, isAlone }: { area: string; one: JudgedRun; isAlone: boolean }) {
  const texts = useTexts()
  const { t, language } = texts
  const { agent, agentTitle, score, state, problem, judges, why } = one
  const hidden = judges.length > 0 ? hiddenText(texts, one) : null
  return (
    <div className="rounded-lg border bg-paper px-4 py-3 text-label">
      <p>
        {!isAlone && <span className="font-medium">{visible(agentTitle ?? agent)}: </span>}
        {score === null ? (
          <span>{state === 'waits' ? t('quality.runs.waits') : `${t('quality.runs.notJudged')} ${problem === null ? '' : problemText(texts, problem)}`}</span>
        ) : (
          <span className="font-semibold">{t('quality.result.score', { score: scoreIn(language, score) })}</span>
        )}
        {why !== 'sample' && <span className="text-secondary"> · {t(`quality.runs.because.${why}`)}</span>}
      </p>
      {judges.length > 0 && (
        <ul className="mt-2 divide-y divide-subtle border-t border-subtle">
          {worstFirst(judges).map((judge) => (
            <li key={judge.id} className="py-2 last:pb-0">
              <span className="wrap-anywhere">
                {visible(judge.title)}: <span className="font-medium">{resultText(texts, judge)}</span>
                {judge.severity !== null ? <> <SeverityMark severity={judge.severity} /></> : isLowResult(judge) && <span className="text-info"> · {t('quality.run.low')}</span>}
              </span>
              {judge.reason !== null && <bdi className="block text-secondary wrap-anywhere">{visible(judge.reason)}</bdi>}
              <ToPlace area={area} run={one.run} at={judge.pointsAt} />
            </li>
          ))}
        </ul>
      )}
      {hidden !== null && <p className="mt-2 text-secondary">{hidden}</p>}
    </div>
  )
}

interface Mark {
  good: boolean
  wrong: Wrong | null
  why: string | null
}
const isSame = (one: Mark | null, other: Mark | null): boolean => one?.good === other?.good && (one?.wrong ?? null) === (other?.wrong ?? null) && (one?.why ?? null) === (other?.why ?? null)

interface OwnMarkProps {
  area: string
  run: string
  /** The run has asked tables of the business map, so somebody can say what was wrong about its answer. */
  ofTables: boolean
  mine: Mark | null
  /** When the page heard last what holds. */
  at: number | null
  hasLine: boolean
  refresh(): Promise<void>
}

/** A thumb is sent at once, and the line below it when somebody presses the button beside it. */
function OwnMark({ area, run, ofTables, mine, at, hasLine, refresh }: OwnMarkProps) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  /** What stands in the line and is not saved. */
  const [text, setText] = useState<string | null>(null)
  /** What was sent, and what became of it. Null: it is done. */
  const [state, setState] = useState<{ wanted: Mark | null; said: string; failure: Lost | ApiError | null } | null>(null)
  /** What was done last, as long as nothing else begins. */
  const [isDone, setDone] = useState<string | null>(null)
  const id = useId()
  const failure = state?.failure ?? null
  const isSending = state !== null && failure === null
  const written = text ?? mine?.why ?? ''
  const line = written.trim() === '' ? null : written.trim()
  const done = (said: string): void => {
    setState(null)
    setText(null)
    setDone(said)
    voice.say(said)
  }
  // the answer got lost, and what the page knows now says that it was done after all
  const wasDone = state !== null && failure instanceof Lost && isHeard(at, failure.since) && isSame(mine, state.wanted)
  useEffect(() => {
    if (wasDone) done(state.said)
  }, [wasDone])
  const send = async (wanted: Mark | null, said: string): Promise<void> => {
    if (isSending) return
    setDone(null)
    setState({ wanted, said, failure: null })
    const params = { area, run }
    try {
      await (wanted === null ? client('quality.unmark', { params }) : client('quality.mark', { params, body: { good: wanted.good, ...(wanted.wrong !== null && { wrong: wanted.wrong }), ...(wanted.why !== null && { why: wanted.why }) } }))
      await refresh()
      done(said)
    } catch (error) {
      setState({ wanted, said, failure: failureOf(error) })
      void refresh()
    }
  }
  // the same thumb once more takes it back. What somebody has written goes with another one
  const thumb = (good: boolean): Promise<void> => (mine?.good === good ? send(null, t('quality.mark.gone')) : send({ good, wrong: null, why: line }, t(good ? 'quality.mark.good.said' : 'quality.mark.bad.said')))
  const saveLine = (event: FormEvent): void => {
    event.preventDefault()
    if (mine !== null && line !== mine.why) void send({ good: mine.good, wrong: mine.wrong, why: line }, t('quality.mark.why.said'))
  }
  const name = (wrong: Wrong | null): void => {
    if (mine !== null) void send({ good: false, wrong, why: line }, t(wrong === null ? 'wrong.gone' : 'wrong.said'))
  }
  return (
    <div className="rounded-lg border bg-paper px-4 py-3">
      <div role="group" aria-labelledby={`${id}-ask`} className="flex flex-wrap items-center gap-2">
        <p id={`${id}-ask`} className="me-2 text-label font-medium">
          {t('quality.mark.title')}
        </p>
        {([true, false] as const).map((good) => (
          <Button key={String(good)} aria-pressed={mine?.good === good} disabled={isSending} onClick={() => void thumb(good)} className={mine?.good === good ? 'border-accent! ring-1 ring-accent' : ''}>
            <Icon name="thumb" className={good ? '' : 'rotate-180'} />
            {t(good ? 'quality.mark.good' : 'quality.mark.bad')}
          </Button>
        ))}
      </div>
      {mine?.good === false && ofTables && (
        <div className="mt-3">
          <WrongChoice value={mine.wrong} onChange={name} isBusy={isSending} />
        </div>
      )}
      {mine !== null && hasLine && (
        <form onSubmit={saveLine} className="mt-3 flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 basis-64 text-label">
            <span className="mb-1 block text-secondary">{t('quality.mark.why')}</span>
            <input value={written} maxLength={LONGEST_WHY} autoComplete="off" onChange={(event) => (setText(event.target.value), setDone(null))} className={FIELD} />
          </label>
          <Button type="submit" disabled={isSending}>
            {t('quality.mark.why.save')}
          </Button>
        </form>
      )}
      <p data-press-result="" className="mt-2 text-label text-secondary">{isDone ?? t(mine === null ? 'quality.mark.more' : 'quality.mark.back')}</p>
      <div role="alert" className="mt-2 empty:hidden">
        {failure instanceof Lost && <NoAnswer text="quality.mark.unsure" at={at} lost={failure} />}
        {failure instanceof ApiError && <ErrorWords error={failure} />}
      </div>
    </div>
  )
}
