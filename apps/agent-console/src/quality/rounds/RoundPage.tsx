/**
 * `areas/<area>/quality/rounds/<round>`: what came out of a round of judging. While it works, the page follows it. `?with=<round>`: beside another one, `?judge=`, `?reason=` and
 * `?runs=all`: which runs stand below (EVA-4, docs/agents/quality.md#judge-the-runs-that-you-choose).
 */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { dollarsIn } from '../../agents/words.ts'
import { type ConsolePageProps, isHere, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useAnswer, useConsole, usePlace, useTexts, useWayOn } from '../../state/console.tsx'
import { type ActWords, useActWith } from '../../ui/act.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { failureOf, Lost } from '../../state/lost.ts'
import { Lingers } from '../../ui/Lingers.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Question } from '../../ui/Question.tsx'
import { momentIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { TestsOfRound } from '../../case-tests/sets/TestsOfRound.tsx'
import { CompareWith } from './CompareWith.tsx'
import { Marks } from './Marks.tsx'
import { RoundReasons } from './RoundReasons.tsx'
import { RoundRuns } from './RoundRuns.tsx'
import { judgePath, roundPath, roundsPath } from './address.ts'
import { CARD } from '../../ui/card.ts'
import { Fact, LeftOutList, Ways } from './parts.tsx'
import { filterOfRound, whichWords } from './which.ts'
import { leftOutOf, type Round, type RoundPage as Known } from './words.ts'

const WORKING_MS = 2_000
const OVER_MS = 30_000

export function RoundPage({ area, me, rest }: ConsolePageProps) {
  const round = rest[1]!
  const { t } = useTexts()
  const { address, voice } = useConsole()
  const leadOn = useWayOn()
  usePlace()
  /** The name of the round that this person deletes: the news that it is gone can come before the answer, or instead of it. */
  const leaving = useRef<string | null>(null)
  const asked = address.query()
  const other = asked.get('with')
  const known = useAnswer('quality_rounds.get', { params: { area: area.id, round }, query: { ...(other && { with: other }) } }, { every: (last) => (last?.round.state === 'working' ? WORKING_MS : OVER_MS) })
  const hasLeft = useRef(false)
  const onGone = (name: string): void => {
    // the page knew it before the answer came, and has said it
    if (hasLeft.current) return
    hasLeft.current = true
    voice.say(t('rounds.heard.deleted', { name: visible(name) }))
    leadOn(roundsPath(area.id), { replace: true, isByPerson: true })
  }
  const isGone = known.error?.code === 'not_found'
  useEffect(() => {
    if (isGone && leaving.current !== null) onGone(leaving.current)
  }, [isGone])
  if (known.error?.reason === 'no_other_round') {
    return (
      <Page title={t('rounds.one')} above={<Ways area={area.id} runs={null} />}>
        <Notice title={t('rounds.with.gone')}>
          <Link to={roundPath(area.id, round)} className="underline underline-offset-2">{t('rounds.with.without')}</Link>
        </Notice>
      </Page>
    )
  }
  return known.data ? <OneRound key={round} area={area} me={me} known={known} page={known.data} asked={asked} onGone={onGone} onLeave={(name) => (leaving.current = name)} /> : <Page title={t('rounds.one')} above={<Ways area={area.id} runs={null} />} known={isGone && leaving.current !== null ? undefined : known} />
}

/** Why the Runtime does not write over the name that somebody else gave it. */
const BEHIND = 'changed_meanwhile'
const WORDS: ActWords = { unsure: 'rounds.change.unsure', refused: (error) => <ErrorWords error={error} /> }

interface OneRoundProps extends Pick<ConsolePageProps, 'area' | 'me'>, Pick<DeleteProps, 'onGone' | 'onLeave'> {
  known: Shown<Known>
  page: Known
  asked: URLSearchParams
}

function OneRound({ area, known, page, asked, onGone, onLeave }: OneRoundProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { round } = page
  const zone = useAnswer('area.get', { params: { area: area.id } }).data?.timeZone ?? 'UTC'
  const choices = useAnswer('runs.choices', { params: { area: area.id }, query: {} }).data
  const act = useActWith<Known>(known, WORDS)
  const filter = filterOfRound(round)
  const kept = Object.fromEntries(['with'].flatMap((name) => (asked.get(name) ? [[name, asked.get(name)!]] : [])))
  const pathOf = (more: Record<string, string>): string => roundPath(area.id, round.id, { ...kept, ...more })
  const [doing, setDoing] = useState<'rename' | 'delete' | null>(null)
  const id = useId()
  /** Back to the button that opened it: whoever has only the keyboard goes on from there. */
  const back = (from: 'rename' | 'delete') => (): void => {
    setDoing(null)
    document.getElementById(`${id}-${from}`)?.focus()
  }
  const isOver = round.state !== 'working'
  // marks come one after the other: the reasons and the runs are asked for anew with them
  const moment = `${round.judged} ${round.noResult} ${round.state}`
  useHeard(() => (isOver ? t('rounds.heard.over', { name: visible(round.name) }) : null), { when: isOver, isAside: true })
  return (
    <Page
      title={visible(round.name)}
      above={<Ways area={area.id} runs={filter} />}
      actions={
        <div className="flex flex-wrap gap-2">
          {filter !== null && maySee({ needs: 'quality_rounds.start' }, area.roles) && (
            <LinkButton to={judgePath(area.id, { filter, agents: round.chosen.agents, judges: round.judges.map(({ id }) => id), most: round.chosen.most })}>{t('rounds.again')}</LinkButton>
          )}
          {round.mayChange && (
            <>
              <Button id={`${id}-rename`} aria-expanded={doing === 'rename'} onClick={() => setDoing(doing === 'rename' ? null : 'rename')}>{t('rounds.rename')}</Button>
              {isOver && <Button id={`${id}-delete`} aria-expanded={doing === 'delete'} onClick={() => setDoing(doing === 'delete' ? null : 'delete')}>{t('rounds.delete')}</Button>}
            </>
          )}
        </div>
      }
    >
      <div className="-mt-2 mb-6 max-w-4xl text-secondary wrap-anywhere sm:-mt-5">
        <p data-which>{whichWords(texts, { filter, searched: round.chosen.searched, found: round.chosen.named ?? round.found, able: round.found - leftOutOf(round.leftOut).reduce((sum, { count }) => sum + count, 0), runs: round.runs }, choices, zone)}</p>
        <p>{t('rounds.by', { who: round.by.name === null ? t('shell.somebody') : visible(round.by.name), at: momentIn(language, Date.parse(round.askedAt), zone) })}</p>
      </div>
      <KnownPart known={known}>
        <Lingers isShown={doing === 'rename'}><Rename area={area.id} round={round} known={known} onDone={back('rename')} /></Lingers>
        <Lingers isShown={doing === 'delete'}><Delete area={area.id} round={round} known={known} onBack={back('delete')} onGone={onGone} onLeave={onLeave} /></Lingers>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <AboutRound round={round} />
          <div className="min-w-0 space-y-6">
            <Marks
              area={area.id} page={page} timeZone={zone} act={act} pathOf={(judge) => pathOf({ judge })}
              compare={<CompareWith area={area.id} page={page} pathOf={(other) => roundPath(area.id, round.id, other === null ? {} : { with: other })} />}
            />
            <div className="@container">
              {/* as in a book: why, and what somebody makes of it, beside each other where there is room */}
              <div className="grid items-start gap-6 @4xl:grid-cols-[minmax(0,1fr)_17rem]">
                <RoundReasons area={area} page={page} moment={moment} zone={zone} asked={asked.get('reason')} pathOf={(reason) => pathOf(reason === null ? {} : { reason })} />
                {round.judged > 0 && isOver && maySee({ needs: 'case_sets.list' }, area.roles) && <TestsOfRound area={area} round={round} low={round.low} />}
              </div>
            </div>
            <RoundRuns area={area} round={round} moment={moment} zone={zone} asked={asked} pathOf={pathOf} mayMakeTests={isHere({ feature: 'quality' }, area) && maySee({ needs: 'case_tests.make' }, area.roles)} />
          </div>
        </div>
      </KnownPart>
      <AreaClock timeZone={zone} />
    </Page>
  )
}

/** What somebody has asked for, as it was then: the judges, the money, and what was left out. */
function AboutRound({ round }: { round: Round }) {
  const { t, language } = useTexts()
  const id = useId()
  const out = leftOutOf(round.leftOut).reduce((sum, { count }) => sum + count, 0)
  return (
    <section aria-labelledby={id} data-about className={CARD}>
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('rounds.judges')}
      </h2>
      <ul className="space-y-1.5 text-label">
        {round.judges.map(({ id: judge, title, costUsd }) => (
          <li key={judge} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 wrap-anywhere">{visible(title)}</span>
            <span className="shrink-0 text-secondary tabular-nums">{Number(costUsd) === 0 ? '–' : dollarsIn(language, costUsd)}</span>
          </li>
        ))}
      </ul>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-subtle pt-3 text-label">
        <Fact name={t('rounds.cost.now')}>{dollarsIn(language, round.costUsd)}</Fact>
        {round.expectedUsd !== null && <Fact name={t('rounds.cost.before')}>{dollarsIn(language, round.expectedUsd)}</Fact>}
        {round.agents.length > 1 && <Fact name={t('rounds.agents')}>{round.agents.map(({ package: name, agent, title, pieces }) => <span key={`${name}/${agent}`} className="block">{visible(title ?? agent)} <span className="text-secondary">· {t('rounds.agents.pieces', { count: pieces })}</span></span>)}</Fact>}
      </dl>
      {out > 0 && (
        <div className="mt-3 border-t border-subtle pt-3">
          <p className="mb-1 text-label font-medium">{t('rounds.leftOut', { count: out })}</p>
          <LeftOutList leftOut={round.leftOut} />
        </div>
      )}
      <p className="mt-3 text-label text-secondary">{t('rounds.apart')}</p>
    </section>
  )
}

interface ChangeProps {
  area: string
  round: Round
  known: Shown<Known>
}
const Box = ({ children }: { children: ReactNode }) => <div className="mb-6 max-w-xl rounded-lg border bg-paper px-4 py-3.5">{children}</div>

function Rename({ area, round, known, onDone }: ChangeProps & { onDone(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [name, setName] = useState(round.name)
  /** The name that somebody has before them: a newer one is not overwritten in silence. */
  const [seen, setSeen] = useState(round.name)
  const act = useActWith<Known>(known, { unsure: 'rounds.change.unsure', refused: (error) => (error.reason === BEHIND ? <Notice kind="bad">{t('rounds.rename.behind', { name: visible(known.data?.round.name ?? '') })}</Notice> : <ErrorWords error={error} />) })
  const isBehind = act.refused?.reason === BEHIND
  useEffect(() => {
    if (isBehind) setSeen(round.name)
  }, [isBehind, round.name])
  const wanted = name.trim()
  return (
    <Box>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (wanted === '') return
          if (wanted === round.name) return onDone()
          void act.run(() => client('quality_rounds.change', { params: { area, round: round.id }, body: { name: wanted, was: seen } }), { isDone: ({ round: now }) => now.name === wanted, said: t('rounds.heard.renamed'), onDone })
        }}
      >
        <label htmlFor={id} className="mb-1 block text-label font-medium">
          {t('rounds.name')}
        </label>
        <input id={id} autoFocus value={name} maxLength={200} autoComplete="off" required onChange={(event) => setName(event.target.value)} className={FIELD} />
        <div className="mt-3 flex flex-wrap gap-3">
          <Button type="submit" look="main" disabled={act.isBusy || wanted === ''}>{t('rounds.rename.now')}</Button>
          <Button disabled={act.isBusy} onClick={onDone}>{t('reason.back')}</Button>
        </div>
        <div className="mt-3 empty:hidden">{act.trouble}</div>
      </form>
    </Box>
  )
}

interface DeleteProps extends ChangeProps {
  onBack(): void
  onGone(name: string): void
  /** It is on its way out. Null: the Runtime said no. */
  onLeave(name: string | null): void
}

function Delete({ area, round, known, onBack, onGone, onLeave }: DeleteProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [state, setState] = useState<'asks' | 'sends' | ReturnType<typeof failureOf>>('asks')
  const remove = async (): Promise<void> => {
    setState('sends')
    onLeave(round.name)
    try {
      await client('quality_rounds.delete', { params: { area, round: round.id } })
      onGone(round.name)
    } catch (error) {
      const failure = failureOf(error)
      if (!(failure instanceof Lost)) onLeave(null)
      setState(failure)
      void known.refresh()
    }
  }
  return (
    <Box>
      <Question text={t('rounds.delete.sure', { name: visible(round.name) })} sure={t('rounds.delete.now')} isSending={state === 'sends'} onBack={onBack} onSure={() => void remove()} />
      {typeof state !== 'string' && <div role="alert" className="mt-3">{state instanceof Lost ? <NoAnswer text="rounds.change.unsure" at={known.at} lost={state} /> : <ErrorWords error={state} />}</div>}
    </Box>
  )
}
