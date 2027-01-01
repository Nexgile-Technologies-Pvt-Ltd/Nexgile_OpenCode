/**
 * `areas/<area>/quality/judge-runs?…`: the runs of a filter, or ticked ones, and the judges that look at them now. What it costs and how long it takes stands there before
 * anybody pays for it (EVA-4, docs/agents/quality.md#judge-the-runs-that-you-choose).
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { dollarsIn } from '../../agents/words.ts'
import { ApiError } from '../../api/client.ts'
import { newUuid } from '../../api/names-of-requests.ts'
import type { TextKey } from '../../i18n/index.ts'
import { type ConsolePageProps, maySee } from '../../pages/index.ts'
import { addressOf, type Filter } from '../../runs/filter.ts'
import { tagOf } from '../../runs/lengths.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts, useWayOn } from '../../state/console.tsx'
import { failureOf, isHeard, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { momentIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { MOST_JUDGES } from '../form.ts'
import { MoneyOfRounds } from './MoneyOfRounds.tsx'
import { CARD } from '../../ui/card.ts'
import { Fact, LeftOutList, Ways } from './parts.tsx'
import { type AgentAsked, askedOf, judgePath, MOST_RUNS, roundPath, roundsPath } from './address.ts'
import { whichWords } from './which.ts'
import { aboutText, enoughFor, expectedOf, groupOf, type GroupOfJudges, isOnAtFirst, type JudgeToChoose, leftOutOf, type Look } from './words.ts'

/** The runs do not become others while somebody looks at them, and what they cost is worked out from their length. */
const EVERY_MS = 10 * 60_000
/** A filter can find a hundred thousand runs. */
const LONGEST_MS = 60_000
/** Whoever writes a number is not at its end with the first figure. */
const WRITES_MS = 400
const GROUPS = ['sample', 'own', 'fitting', 'others'] as const satisfies readonly GroupOfJudges[]

export function JudgeRuns({ area, me }: ConsolePageProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const query = address.query().toString()
  if (!maySee({ needs: 'quality_rounds.start' }, area.roles)) {
    return (
      <Page title={t('rounds.judge')} above={<Ways area={area.id} runs={null} />}>
        <Notice>{t('rounds.notYou')}</Notice>
      </Page>
    )
  }
  // other runs, or judges that are chosen at first, are another form
  const { runs, filter, judges } = askedOf(new URLSearchParams(query))
  return <Choosing key={JSON.stringify([runs, filter, judges])} area={area} me={me} query={query} />
}

type Which = { runs: string[] } | { filter: Record<string, string> }

function Choosing({ area, me, query }: Pick<ConsolePageProps, 'area' | 'me'> & { query: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const asked = askedOf(new URLSearchParams(query))
  const { runs, filter, agents, most } = asked
  const params = { area: area.id }
  /** The times of the filter as they were when the page opened: "since yesterday" does not begin to mean other runs while somebody chooses. */
  const [fixed, setFixed] = useState<{ from: string; filter: Record<string, string> } | null>(null)
  const question = JSON.stringify([agents, most])
  const which: Which = runs ? { runs: [...runs] } : { filter: fixed && fixed.from !== question ? fixed.filter : ({ ...filter } as Record<string, string>) }
  const known = useAnswer('quality_rounds.look', { params, body: { ...which, ...(agents && { agents: [...agents] }), most } }, { every: EVERY_MS, timeoutMs: LONGEST_MS })
  const found = known.data?.filter
  useEffect(() => {
    if (found && fixed === null) setFixed({ from: question, filter: found })
  }, [found])
  // with every agent, so that one that was left out can be taken again
  const whole = useAnswer('quality_rounds.look', { params, body: { ...which, most: MOST_RUNS } }, { every: EVERY_MS, timeoutMs: LONGEST_MS, waits: agents === null || known.data === undefined }).data
  // while the numbers for something else are on their way, those of before stay there
  const before = useRef<Look>(undefined)
  useEffect(() => {
    if (known.data) before.current = known.data
  })
  const isOld = known.data === undefined && known.error === null && before.current !== undefined
  const look = known.data ?? (isOld ? before.current : undefined)
  const choices = useAnswer('runs.choices', { params, query: {} }).data
  const zone = useAnswer('area.get', { params }).data?.timeZone ?? 'UTC'
  useHeard(() => (known.data ? t('rounds.heard.look', { count: known.data.runs }) : null), { when: question })
  const go = (next: { agents?: readonly AgentAsked[] | null; most?: number }): void => address.go(judgePath(area.id, { ...asked, ...next }), { replace: true, isByPerson: false })
  const shown = isOld ? { ...known, data: look, at: null } : known
  return (
    <Page title={look && look.runs > 0 ? t('rounds.judge.title', { count: look.runs }) : t('rounds.judge')} above={<Ways area={area.id} runs={runs ? null : filter} />}>
      {look && <p className="-mt-2 mb-6 max-w-4xl text-secondary wrap-anywhere sm:-mt-5" data-which>{whichWords(texts, { ...look, filter: runs ? null : filter, searched: false }, choices, zone)}</p>}
      <KnownPart known={shown}>
        {look && look.able === 0 && look.agents.length === 0 && agents === null ? (
          <Nothing look={look} runs={runs ? null : filter} area={area.id} />
        ) : (
          look && (
            <div aria-busy={isOld || undefined} className="grid items-start gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
              <Judges area={area.id} look={look} isOld={isOld} asked={{ which: look.filter ? { filter: look.filter } : which, agents, judges: asked.judges, most }} usualName={t('rounds.name.usual', { at: momentIn(language, serverNow(), zone) })} />
              <div className="min-w-0 space-y-6">
                <WhichRuns look={look} all={whole?.agents ?? look.agents} agents={agents} most={most} go={go} />
                <MoneyOfRounds area={area} me={me} money={look.money} refresh={known.refresh} />
              </div>
            </div>
          )
        )}
      </KnownPart>
    </Page>
  )
}

/** The filter finds nothing that somebody could judge. */
function Nothing({ look, runs, area }: { look: Look; runs: Filter | null; area: string }) {
  const { t } = useTexts()
  return (
    <div className="max-w-3xl">
      <Notice title={t(look.found === 0 ? 'rounds.nothing' : 'rounds.nothing.able')}>
        <LeftOutList leftOut={look.leftOut} />
        <p className="mt-2">
          <Link to={areaPath(area, 'runs') + (runs === null ? '' : addressOf(runs))} className="font-medium underline underline-offset-2">
            {t('rounds.nothing.back')}
          </Link>
        </p>
      </Notice>
    </div>
  )
}

interface WhichRunsProps {
  look: Look
  /** Also those whose work was left out. */
  all: Look['agents']
  agents: readonly AgentAsked[] | null
  most: number
  go(next: { agents?: readonly AgentAsked[] | null; most?: number }): void
}

/** How many of them, whose work in them, and which ones cannot be judged. */
function WhichRuns({ look, all, agents, most, go }: WhichRunsProps) {
  const { t, language } = useTexts()
  const id = useId()
  const [written, setWritten] = useState(String(most))
  useEffect(() => setWritten(String(most)), [most])
  const read = /^\d{1,3}$/.test(written.trim()) ? Number(written) : 0
  const isWrong = read < 1 || read > MOST_RUNS
  // whoever takes an agent out right after the number keeps both: the number goes to the address as it is by then
  const latest = useRef(go)
  useEffect(() => {
    latest.current = go
  })
  useEffect(() => {
    if (isWrong || read === most) return
    const timer = setTimeout(() => latest.current({ most: read }), WRITES_MS)
    return () => clearTimeout(timer)
  }, [written])
  const out = leftOutOf(look.leftOut).reduce((sum, { count }) => sum + count, 0)
  const isOf = (one: AgentAsked) => (other: AgentAsked): boolean => other.package === one.package && other.agent === one.agent
  const taken = all.filter((one) => agents === null || agents.some(isOf(one)))
  const turn = (one: Look['agents'][number], isOn: boolean): void => {
    const next = all.filter((other) => (isOf(one)(other) ? isOn : taken.includes(other))).map(({ package: name, agent }) => ({ package: name, agent }))
    go({ agents: next.length === all.length ? null : next })
  }
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('rounds.runs')}
      </h2>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-label">
        <Fact name={t('rounds.runs.found')}>{look.found.toLocaleString(tagOf(language))}</Fact>
        <Fact name={t('rounds.runs.able')}>{look.able.toLocaleString(tagOf(language))}</Fact>
        <Fact name={t('rounds.runs.taken')}>
          <strong className="font-semibold">{look.runs.toLocaleString(tagOf(language))}</strong>
          {look.pieces !== look.runs && <span className="text-secondary"> · {t('rounds.runs.pieces', { count: look.pieces })}</span>}
        </Fact>
      </dl>
      <div className="mt-3 max-w-sm" data-field="most">
        <label htmlFor={`${id}-most`} className="mb-1 block text-label font-medium">
          {t('rounds.most')}
        </label>
        <input id={`${id}-most`} inputMode="numeric" autoComplete="off" maxLength={3} value={written} aria-invalid={isWrong} aria-describedby={`${id}-most-hint`} onChange={(event) => setWritten(event.target.value)} className={`${FIELD} max-w-28`} />
        <p id={`${id}-most-hint`} className={`mt-1 text-label ${isWrong ? 'font-medium text-destructive' : 'text-secondary'}`}>
          {isWrong ? t('rounds.most.wrong', { most: MOST_RUNS }) : t(look.able > look.runs ? 'rounds.most.lot' : 'rounds.most.all', { count: look.able })}
        </p>
      </div>
      {all.length > 1 && (
        <fieldset className="mt-3" data-field="agents">
          <legend className="mb-1 text-label font-medium">{t('rounds.agents')}</legend>
          {all.map((one) => {
            const isOn = taken.includes(one)
            return (
              <label key={`${one.package}/${one.agent}`} className="flex min-h-8 items-start gap-2 text-label pointer-coarse:min-h-11 pointer-coarse:items-center">
                {/* the last one stays: nobody judges the work of no agent */}
                <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={isOn} disabled={isOn && taken.length === 1} onChange={(event) => turn(one, event.target.checked)} />
                <span className="min-w-0 wrap-anywhere">
                  {visible(one.title ?? one.agent)} <span className="text-secondary">· {t('rounds.agents.pieces', { count: one.pieces })}</span>
                </span>
              </label>
            )
          })}
        </fieldset>
      )}
      {out > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-label font-medium">{t('rounds.leftOut', { count: out })}</p>
          <LeftOutList leftOut={look.leftOut} />
        </div>
      )}
    </section>
  )
}

/** Why the Runtime did not begin, in words of this page. */
const REFUSED: Readonly<Record<string, TextKey>> = {
  nothing_to_judge: 'rounds.refused.nothing_to_judge', id_taken: 'rounds.refused.id_taken', does_not_fit: 'rounds.refused.does_not_fit', no_judge: 'rounds.refused.no_judge', no_price: 'rounds.refused.no_price', no_box: 'rounds.refused.no_box',
}

interface JudgesProps {
  area: string
  look: Look
  /** What stands there is about other runs than those that are asked for now. */
  isOld: boolean
  asked: { which: Which; agents: readonly AgentAsked[] | null; judges: readonly string[] | null; most: number }
  usualName: string
}

function Judges({ area, look, isOld, asked: { which, agents, judges: wanted, most }, usualName }: JudgesProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client, voice } = useConsole()
  const leadOn = useWayOn()
  const id = useId()
  /** What somebody has turned. All others are as they were at first. */
  const [turned, setTurned] = useState<Readonly<Record<string, boolean>>>({})
  const [name, setName] = useState('')
  const [isMissing, setMissing] = useState(false)
  const [isSending, setSending] = useState(false)
  const isBusy = useRef(false)
  const [failure, setFailure] = useState<ApiError | Lost | null>(null)
  /** The Runtime makes one round of it, however often it hears of it. */
  const [round, setRound] = useState(newUuid)
  const isOn = (judge: JudgeToChoose): boolean => judge.problem === null && (turned[judge.id] ?? isOnAtFirst(judge, wanted))
  const chosen = look.judges.filter(isOn)
  const expected = expectedOf(chosen)
  const enough = enoughFor(expected, look.money.left, look.runs)
  const isTooMany = chosen.length > MOST_JUDGES
  // only the answer got lost: whether the round is there, the Runtime says
  const lost = failure instanceof Lost ? failure : null
  const there = useAnswer('quality_rounds.get', { params: { area, round }, query: {} }, { waits: lost === null, every: 5_000 })
  const hasArrived = lost !== null && there.data !== undefined
  const open = (): void => {
    voice.say(t('rounds.heard.begun'))
    leadOn(roundPath(area, round))
  }
  useEffect(() => {
    if (hasArrived) open()
  }, [hasArrived])
  const start = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (isBusy.current || isOld || isTooMany) return
    if (chosen.length === 0) return setMissing(true)
    isBusy.current = true
    setSending(true)
    setFailure(null)
    try {
      await client('quality_rounds.start', { params: { area }, body: { ...which, id: round, name: name.trim() || usualName, most, judges: chosen.map(({ judge }) => judge), ...(agents && { agents: [...agents] }) } }, { timeoutMs: LONGEST_MS })
      open()
    } catch (error) {
      const why = failureOf(error)
      setFailure(why)
      if (!(why instanceof Lost)) setRound(newUuid())
      setSending(false)
    } finally {
      isBusy.current = false
    }
  }
  const turn = (judge: JudgeToChoose, on: boolean): void => {
    setTurned({ ...turned, [judge.id]: on })
    setMissing(false)
  }
  const groups = GROUPS.map((group) => ({ group, judges: look.judges.filter((one) => groupOf(one) === group) })).filter(({ judges }) => judges.length > 0)
  return (
    <form onSubmit={(event) => void start(event)} aria-labelledby={id} data-judges className={CARD}>
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('rounds.judges')}
      </h2>
      {look.judges.length === 0 && <p className="text-label text-secondary">{t('rounds.judges.none')}</p>}
      <div className="space-y-3">
        {groups.map(({ group, judges }) => {
          const list = (
            <ul className="space-y-1">
              {judges.map((judge) => <OneJudge key={judge.id} judge={judge} isOn={isOn(judge)} turn={(on) => turn(judge, on)} />)}
            </ul>
          )
          // a long list of what hardly fits stays folded in, unless it is all there is
          return group === 'others' && groups.length > 1 ? (
            // one that is chosen at first is not hidden
            <details key={group} open={judges.some((judge) => isOnAtFirst(judge, wanted)) || undefined} className="text-label">
              <summary className="inline-flex min-h-8 cursor-pointer items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('rounds.judges.others', { count: judges.length })}</summary>
              <div className="mt-1">{list}</div>
            </details>
          ) : (
            <fieldset key={group}>
              <legend className="mb-1 text-label text-secondary">{t(group === 'others' ? 'rounds.judges.fitting' : `rounds.judges.${group}`)}</legend>
              {list}
            </fieldset>
          )
        })}
      </div>
      {(isMissing || isTooMany) && (
        <p role="alert" className="mt-2 text-label font-medium text-destructive">
          {t(isTooMany ? 'rounds.judges.many' : 'rounds.judges.missing', { most: MOST_JUDGES })}
        </p>
      )}
      <dl data-expected className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-subtle pt-3 text-label">
        <Fact name={t('rounds.costs')}>{chosen.length === 0 ? '–' : expected.usd === null ? t('rounds.costs.unknown') : dollarsIn(language, expected.usd.toFixed(6))}</Fact>
        <Fact name={t('rounds.takes')}>{chosen.length === 0 ? '–' : aboutText(language, expected.ms)}</Fact>
        <Fact name={t('rounds.model')}>{chosen.length === 0 ? '–' : [...expected.models.map(visible), ...(expected.hasProgram ? [t('rounds.model.program')] : [])].join(', ')}</Fact>
      </dl>
      {enough !== null && (
        <div className="mt-3" data-not-enough>
          <Notice title={t('rounds.notEnough')}>
            <p>{t('rounds.notEnough.for', { count: look.runs, enough: enough.toLocaleString(tagOf(language)), left: dollarsIn(language, look.money.left) })}</p>
          </Notice>
        </div>
      )}
      <label htmlFor={`${id}-name`} className="mt-3 mb-1 block text-label font-medium">
        {t('rounds.name')}
      </label>
      <input id={`${id}-name`} value={name} maxLength={200} autoComplete="off" placeholder={usualName} onChange={(event) => setName(event.target.value)} className={FIELD} />
      {failure && (
        <div role="alert" className="mt-3">
          {failure instanceof Lost ? <NoAnswer text="rounds.unsure" at={isHeard(there.heardAt, failure.since) && there.data === undefined ? there.heardAt : null} lost={failure} />
            : failure.reason && Object.hasOwn(REFUSED, failure.reason) ? <Notice kind="bad">{t(REFUSED[failure.reason]!)}</Notice> : <ErrorWords error={failure} />}
        </div>
      )}
      <Button type="submit" look="main" disabled={isSending || isOld || look.runs === 0} className="mt-3">
        {t(isSending ? 'rounds.start.sending' : 'rounds.start')}
      </Button>
      <p className="mt-2 text-label text-secondary">{t('rounds.apart')}</p>
    </form>
  )
}

function OneJudge({ judge, isOn, turn }: { judge: JudgeToChoose; isOn: boolean; turn(isOn: boolean): void }) {
  const { t, language } = useTexts()
  const id = useId()
  const { title, about, costUsd, role, problem } = judge
  return (
    <li>
      <div className="flex items-start gap-3 text-label">
        <label className="flex min-h-7 min-w-0 grow items-start gap-3 pointer-coarse:min-h-11">
          <Switch isOn={isOn} onTurn={turn} disabled={problem !== null} aria-describedby={id} />
          <span className="min-w-0 wrap-anywhere">{visible(title)}</span>
        </label>
        {problem === null && <span className="shrink-0 text-secondary tabular-nums">{role === null ? t('rounds.judge.free') : costUsd === null ? '?' : dollarsIn(language, costUsd.toFixed(6))}</span>}
      </div>
      <p id={id} className="-mt-1 ps-12 text-label text-secondary wrap-anywhere">
        {about && visible(about)}
        {problem !== null && <span className="block font-medium">{t(`rounds.judge.${problem}`)}</span>}
      </p>
    </li>
  )
}
