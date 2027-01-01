/**
 * `problems/failed`: the runs that failed, put together by what failed. After an outage an operator lets all of one cause go on at once, with one
 * reason, and takes out those that somebody has done by hand in the meantime. The Runtime says of each what became of it (docs/agents/console.md).
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useId, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import { Section } from '../../inbox/pages/parts.tsx'
import { maySee, type AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts, type Shown } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { nameOfRun } from '../name.ts'
import type { Times } from '../times.ts'
import { nameIn } from '../types.ts'
import { problemKey } from '../words.ts'
import { PartOf } from './PartOf.tsx'
import { EFFECTS } from './AgainButton.tsx'
import { useTimes } from './useTimes.ts'

type Failed = Answer<'runs.failed'>
type Group = Failed['groups'][number]
type One = Group['runs'][number]
type Outcome = Answer<'runs.retry_steps'>['results'][number]
/** `results`: null when the answer got lost and the page has found out by itself that it was done. */
interface Became {
  sent: readonly One[]
  results: readonly Outcome[] | null
}

const EVERY_MS = 5000
/** How long ago they failed at most, in hours. */
const WITHIN = [24, 168, 720] as const
/** A list that is longer is closed at first. */
const SHORT = 8

const hasToWait = ({ after, isUnknown }: One): boolean => after !== null || isUnknown
const keyOf = ({ package: name, workflow, step, code }: Group): string => JSON.stringify([name, workflow, step.id, code])
/** The same run that fails again is another failure. */
const isIn = ({ groups }: Failed, { id, endedAt }: One): boolean => groups.some(({ runs }) => runs.some((run) => run.id === id && run.endedAt === endedAt))
/** In words what the code of the step says, when it is one of the usual ones after an outage or one of the gateway's. */
const LINK = 'font-medium underline underline-offset-2'

export function FailedTogether({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const within = WITHIN.find((hours) => String(hours) === address.query().get('within')) ?? WITHIN[0]
  const known = useAnswer('runs.failed', { params: { area: area.id }, query: { endedWithinHours: within } }, { every: EVERY_MS })
  const [became, setBecame] = useState<Became | null>(null)
  const [lost, setLost] = useState<{ sent: readonly One[]; since: number } | null>(null)
  const { data, at } = known
  // The answer to a press got lost, and perhaps the whole group is gone meanwhile, with its button
  useEffect(() => {
    if (lost === null || !data || !isHeard(at, lost.since)) return
    setLost(null)
    if (lost.sent.some((one) => !isIn(data, one))) setBecame({ sent: lost.sent, results: null })
  }, [at, lost])
  const groups = data?.groups ?? []
  const times = useTimes(groups.map(({ firstAt }) => firstAt).toSorted()[0], groups.map(({ lastAt }) => lastAt).toSorted().at(-1))
  return (
    <Page title={t('problems.together.title')} known={known}>
      <div className="max-w-3xl space-y-8">
        <p className="max-w-prose">{t('problems.together.what')}</p>
        <nav aria-label={t('problems.together.within')} className="flex flex-wrap gap-x-4 gap-y-1 text-label">
          {WITHIN.map((hours) => (
            <Link key={hours} to={`${areaPath(area.id, 'problems', 'failed')}?within=${hours}`} aria-current={hours === within ? 'true' : undefined} className={`inline-flex min-h-8 items-center underline-offset-4 pointer-coarse:min-h-11 ${hours === within ? 'font-semibold underline decoration-2' : 'hover:underline'}`}>
              {t(hours === 24 ? 'problems.together.day' : 'problems.together.days', { count: hours / 24 })}
            </Link>
          ))}
        </nav>
        <BecameOf area={area.id} became={became} />
        {data && groups.length === 0 && <Notice kind="good">{t('problems.together.none')}</Notice>}
        {groups.map((group) => (
          <OneGroup key={keyOf(group)} area={area} group={group} known={known} times={times} onDone={setBecame} onLost={(sent) => setLost({ sent, since: serverNow() })} />
        ))}
        {data?.more && <p>{t('problems.together.more')}</p>}
        {data !== undefined && data.cannot > 0 && (
          <p>
            {t('problems.together.cannot', { count: data.cannot })}{' '}
            <Link to={`${areaPath(area.id, 'runs')}?${new URLSearchParams({ state: 'failed,overdue', ...(within <= 168 && { ended: String(within) }) }).toString()}`} className={LINK}>
              {t('problems.failed.all')}
            </Link>
          </p>
        )}
        <p className="border-t border-subtle pt-4 text-label">
          <Link to={areaPath(area.id, 'problems')} className="underline underline-offset-2">
            {t('problems.together.back')}
          </Link>
        </p>
      </div>
    </Page>
  )
}

function OneGroup({ area, group, known, times, onDone, onLost }: { area: AreaOfMe; group: Group; known: Shown<Failed>; times: Times; onDone(became: Became): void; onLost(sent: readonly One[]): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const { package: name, workflow, workflowTitle, step, code, count, runs, isOneByOne } = group
  const [out, setOut] = useState<ReadonlySet<string>>(new Set())
  const [isOpen] = useState(runs.length <= SHORT)
  const [became, setBecame] = useState<Became | null>(null)
  /** So many are on their way. The list below gets shorter meanwhile, and the question stays as it was answered. */
  const [onTheirWay, setOnTheirWay] = useState(0)
  const mayPress = maySee({ needs: 'runs.retry_steps' }, area.roles)
  const canGoOn = isOneByOne ? [] : runs.filter((run) => !hasToWait(run))
  const chosen = canGoOn.filter(({ id }) => !out.has(id))
  const effect = nameIn(EFFECTS, code)
  const why = problemKey(code)
  const [first, last] = [times.moment(group.firstAt), times.moment(group.lastAt)]

  const send = async (reason: string): Promise<void> => {
    const sent = { sent: chosen, results: null }
    setBecame(sent)
    setOnTheirWay(chosen.length)
    try {
      const { results } = await client('runs.retry_steps', { params: { area: area.id }, body: { runs: chosen.map(({ id }) => id), reason } })
      setBecame({ ...sent, results })
      onDone({ ...sent, results })
    } catch (error) {
      if (!(error instanceof ApiError)) onLost(chosen)
      throw error
    } finally {
      setOnTheirWay(0)
    }
  }
  const tick = (id: string, isIn: boolean): void => setOut(new Set(isIn ? [...out].filter((one) => one !== id) : [...out, id]))
  return (
    <Section also={`${id}-why ${id}-of`} title={t('problems.together.group', { step: visible(step.title ?? (step.id.startsWith('@') ? t('runs.itself') : step.id)), workflow: visible(workflowTitle ?? workflow) })}>
      <div className="space-y-3 rounded-lg border bg-paper px-4 py-4">
        <div>
          <p className="font-medium text-destructive">{t(first === last ? 'problems.together.countAt' : 'problems.together.count', { count, first, last })}</p>
          <p id={`${id}-why`} className="break-words">{why ? t(why) : `(${code})`}</p>
          <p id={`${id}-of`} className="text-label break-words text-secondary">{name}</p>
        </div>
        {isOneByOne && <p>{t('problems.together.oneByOne')}</p>}
        <details open={isOpen}>
          <summary className="min-h-6 cursor-pointer text-label pointer-coarse:min-h-11">
            {t(canGoOn.length === 0 || !mayPress ? 'problems.together.list' : 'problems.together.takeOut', { count: runs.length })}
          </summary>
          <ul className="mt-2 divide-y divide-subtle">
            {runs.map((run) => (
              <li key={run.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2 text-label">
                {mayPress && !isOneByOne && !hasToWait(run) ? (
                  <label className="flex min-h-6 min-w-0 items-start gap-3 pointer-coarse:min-h-11">
                    <input type="checkbox" className="mt-1 size-4 shrink-0" checked={!out.has(run.id)} onChange={(event) => tick(run.id, event.target.checked)} />
                    <NameAndTime run={run} times={times} />
                  </label>
                ) : (
                  <span className="min-w-0">
                    <NameAndTime run={run} times={times} />
                    <Waiting area={area.id} run={run} />
                  </span>
                )}
                <Link to={areaPath(area.id, 'runs', run.id)} className="underline underline-offset-2">
                  {t('problems.to.run')} <span className="sr-only">{visible(nameOfRun(run))}</span>
                </Link>
              </li>
            ))}
          </ul>
        </details>
        {count > runs.length && <p className="text-label">{t('problems.together.first', { count: runs.length, all: count })}</p>}
        {mayPress && !isOneByOne && chosen.length === 0 && <p className="text-label font-medium">{t(canGoOn.length === 0 ? 'problems.together.allWait' : 'problems.together.nobody')}</p>}
        {mayPress && chosen.length > 0 && (
          <ReasonDialog
            label={t('problems.together.press', { count: chosen.length })}
            title={t('problems.together.sure', { count: onTheirWay || chosen.length })}
            confirm={t('problems.together.now')}
            confirmLook="main"
            reasonLabel={t('problems.together.reason')}
            send={send}
            failed={({ error, isHeard }) => (error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'problems.together.unsure')}</Notice>)}
            refresh={() => void known.refresh()}
            at={known.at}
            hasArrived={() => became !== null && known.data !== undefined && became.sent.some((one) => !isIn(known.data!, one))}
            goesAway
            // the page says what became of them
            said={() => null}
            // a run that was taken out stays out: the next press is for the others
            onDone={() => void known.refresh()}
          >
            <div className="space-y-1 text-label">
              <p>{t('problems.together.effect')}</p>
              {step.isAgent && <p>{t('runs.again.agent')}</p>}
              {effect && <p>{t(effect)}</p>}
              <p className="font-medium">{t('problems.together.byHand')}</p>
            </div>
          </ReasonDialog>
        )}
      </div>
    </Section>
  )
}

function NameAndTime({ run, times }: { run: One; times: Times }) {
  const { t } = useTexts()
  return (
    <span className="min-w-0 break-words">
      <bdi className="font-medium">{visible(nameOfRun(run))}</bdi>
      <PartOf run={run} />
      {run.isTest && ` · ${t('runs.test')}`} <span className="text-secondary">{t('problems.together.at', { at: times.moment(run.endedAt) })}</span>
    </span>
  )
}

/** Why a run has no box to tick. */
function Waiting({ area, run: { after, isUnknown } }: { area: string; run: One }) {
  const { t } = useTexts()
  if (!after && !isUnknown) return null
  return (
    <span className="block">
      {after ? t('problems.together.after', { workflow: visible(after.workflowTitle ?? after.workflow) }) : t('problems.together.unknown')}{' '}
      <Link to={after ? areaPath(area, 'runs', after.id) : areaPath(area, 'inbox', 'unknown')} className={LINK}>
        {t(after ? 'runs.again.after.go' : 'agents.problem.unknown_results.go')}
      </Link>
    </span>
  )
}

/** What became of those of the last press: how many go on, and each one that does not, with the reason. */
function BecameOf({ area, became }: { area: string; became: Became | null }) {
  const { t } = useTexts()
  const results = became?.results ?? []
  const goOn = results.filter(({ outcome }) => outcome === 'goes_on').length
  const others = [...Map.groupBy(results.filter(({ outcome }) => outcome !== 'goes_on'), ({ outcome }) => outcome)].map(([outcome, some]) => ({
    says: t(`problems.together.${outcome as Exclude<Outcome['outcome'], 'goes_on'>}`, { count: some.length }),
    runs: some.flatMap(({ id }) => became!.sent.filter((run) => run.id === id)),
  }))
  const title = became === null ? '' : became.results === null ? t('problems.together.lost') : t(goOn === 0 ? 'problems.together.nobodyGoesOn' : 'problems.together.goOn', { count: goOn })
  // without the names: they can be many
  useHeard(() => [title, ...others.map(({ says }) => says)].join(' ').trim(), { when: became, isAnswer: true })
  if (became === null) return null
  return (
    <Notice kind={became.results !== null && others.length === 0 ? 'good' : 'info'} title={title}>
      {others.map(({ says, runs }) => (
        <div key={says} className="mt-2">
          <p>{says}</p>
          <ul className="ms-4 list-disc">
            {runs.map((run) => (
              <li key={run.id} className="break-words">
                <Link to={areaPath(area, 'runs', run.id)} className="inline-block min-h-6 max-w-full underline underline-offset-2 pointer-coarse:min-h-11">
                  <bdi>{visible(nameOfRun(run))}</bdi>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Notice>
  )
}
