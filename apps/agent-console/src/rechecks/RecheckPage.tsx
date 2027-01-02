/**
 * `areas/<area>/runs/rechecks/<recheck>`: cases that are done already, at which several people look again, each once. `?run=<run>`: one of them is open. `?state=`, `?by=` and `?after=`: which stand in
 * the list below. Nothing happens to a run by itself here: the page leads to it, and says what came of it (docs/agents/rechecks.md).
 */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { type ApiError, addressOf } from '../api/client.ts'
import { withLateTexts } from '../i18n/index.ts'
import { type ConsolePageProps } from '../pages/index.ts'
import { type Filter, filterOf } from '../runs/filter.ts'
import { filterWords } from '../runs/find-words.ts'
import { tagOf } from '../runs/lengths.ts'
import { caseInWords } from '../runs/name.ts'
import { timesIn } from '../runs/times.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import { type Shown, useAnswer, useConsole, usePlace, useTexts, useWayOn } from '../state/console.tsx'
import { failureOf, Lost } from '../state/lost.ts'
import { useActWith } from '../ui/act.tsx'
import { Button, ButtonLink } from '../ui/Button.tsx'
import { CARD } from '../ui/card.ts'
import { CopyText } from '../ui/CopyText.tsx'
import { FIELD } from '../ui/field.ts'
import { Lingers } from '../ui/Lingers.tsx'
import { Link } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { KnownPart, Page } from '../ui/Page.tsx'
import { ReasonDialog } from '../ui/ReasonDialog.tsx'
import { separatorFor } from '../ui/spreadsheet.ts'
import { Said } from '../ui/Voice.tsx'
import { Cases } from './Cases.tsx'
import type { OneCaseProps } from './OneCase.tsx'
import { ACT_WORDS, Progress, Refused, Ways } from './parts.tsx'
import { recheckPath } from './paths.ts'
import { leftOf, nameIn, type Outcome, type Recheck, type RecheckPageOf, type RunInRecheck, STATES } from './words.ts'

/** One case needs the words for everything that a run can do. Whoever looks at the numbers alone does not load them. */
const CASE = { path: 'runs/recheck/case', load: async () => (await withLateTexts(import('./OneCase.tsx'), 'files', 'inside', 'outside.why', 'quality.problem', 'quality.result', 'rechecks', 'runs.asker', 'runs.code', 'runs.column', 'runs.content', 'runs.fact', 'runs.fit', 'runs.job', 'runs.leaves', 'runs.leftOut', 'runs.memory', 'runs.panel', 'runs.problem', 'runs.proposed', 'runs.protect', 'runs.scored', 'runs.sentences', 'runs.source', 'runs.story', 'runs.used', 'runs.value', 'runs.values', 'severity')).OneCase }

const EVERY_MS = 10_000
/** The filter of a recheck is asked again for what has come since. */
const MORE_MS = 60_000
const LONGEST_WHY = 2_000

export function RecheckPage({ area, me, rest }: ConsolePageProps) {
  const recheck = rest[1]!
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const known = useAnswer('rechecks.get', { params: { area: area.id, recheck } }, { every: EVERY_MS })
  const isGone = known.error?.status === 404
  return known.data ? <One key={recheck} area={area} me={me} known={known} page={known.data} asked={address.query()} /> : (
    <Page title={t('rechecks.one')} above={<Ways area={area.id} />} {...(!isGone && { known })}>{isGone && <Notice>{t('rechecks.gone')}</Notice>}</Page>
  )
}

interface OneProps extends Pick<ConsolePageProps, 'area' | 'me'> {
  known: Shown<RecheckPageOf>
  page: RecheckPageOf
  asked: URLSearchParams
}

/** What a person hears and reads after they have said what came of a case, or when no case is left for them. */
type Told = { is: 'said'; row: RunInRecheck; outcome: Outcome | null } | { is: 'none' } | { is: 'only' }

function One({ area, me, known, page, asked }: OneProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address, client } = useConsole()
  const leadOn = useWayOn()
  const id = useId()
  const { recheck, people, timeZone } = page
  const params = { area: area.id, recheck: recheck.id }
  const open = asked.get('run') || null
  const filtered = Object.fromEntries(['state', 'by', 'after'].flatMap((name) => (asked.get(name) ? [[name, asked.get(name)!]] : [])))
  const pathOf = (more: Readonly<Record<string, string>>): string => recheckPath(area.id, recheck.id, more)
  const [isChanging, setChanging] = useState(false)
  const [told, setTold] = useState<Told | null>(null)
  const [trouble, setTrouble] = useState<ApiError | Lost | null>(null)
  const [isGoingOn, setGoingOn] = useState(false)
  const isBusy = useRef(false)
  const choices = useAnswer('runs.choices', { params: { area: area.id }, query: {} }, { waits: recheck.chosen.filter === null }).data
  const times = timesIn(language, timeZone, recheck.at, recheck.ended?.at ?? recheck.at)
  const filter: Filter | null = recheck.chosen.filter === null ? null : filterOf(new URLSearchParams(recheck.chosen.filter))
  const refresh = (): Promise<void> => known.refresh()
  const mayLook = recheck.may.includes('look')

  /** The next one for this person. `after`: they leave this one behind them. */
  const goOn = async (after: string | null, then: Told | null): Promise<void> => {
    if (isBusy.current) return
    isBusy.current = true
    setGoingOn(true)
    setTrouble(null)
    try {
      const { run } = await client('rechecks.next', { params, body: after === null ? {} : { after } })
      setTold(run === null ? (then ?? { is: 'none' }) : run === after ? { is: 'only' } : then)
      if (run !== open) leadOn(pathOf(run === null ? filtered : { ...filtered, run }), open === null ? undefined : { replace: true })
      void refresh()
    } catch (error) {
      setTold(then)
      setTrouble(failureOf(error))
      void refresh()
    } finally {
      isBusy.current = false
      setGoingOn(false)
    }
  }
  /** To the button that opened it: whoever has only the keyboard goes on from there. */
  const changed = (): void => {
    setChanging(false)
    document.getElementById(`${id}-change`)?.focus()
  }
  const file = address.base + addressOf('rechecks.file', params, { language, separator: separatorFor(language) })
  return (
    <Page
      title={visible(recheck.name)}
      above={<Ways area={area.id} runs={filter} />}
      actions={
        <div className="flex flex-wrap gap-2">
          <ButtonLink href={file} download>{t('rechecks.file')}</ButtonLink>
          {recheck.may.includes('change') && <Button id={`${id}-change`} aria-expanded={isChanging} onClick={() => setChanging(!isChanging)}>{t('rechecks.change')}</Button>}
          {recheck.may.includes('end') && <End area={area.id} recheck={recheck} known={known} />}
          <Again area={area.id} recheck={recheck} known={known} />
        </div>
      }
    >
      <div className="-mt-2 mb-6 max-w-4xl space-y-1 sm:-mt-5">
        <p data-why className="whitespace-pre-wrap wrap-anywhere"><bdi>{visible(recheck.why)}</bdi></p>
        <p className="text-label text-secondary wrap-anywhere">
          {t('rechecks.by', { who: nameIn(texts, recheck.by), at: times.moment(recheck.at) })}{' '}
          {filter === null ? t('rechecks.which.named', { count: recheck.chosen.named ?? recheck.runs }) : t('rechecks.which.filter', { filter: filterWords(texts, filter, choices, timeZone) })}{recheck.chosen.searched && ` ${t('rechecks.which.searched')}`}
        </p>
      </div>
      <KnownPart known={known}>
        <Lingers isShown={isChanging}><Change area={area.id} recheck={recheck} known={known} onDone={changed} /></Lingers>
        {recheck.ended && (
          <div className="mb-6 max-w-3xl">
            <Notice title={t('rechecks.ended', { who: nameIn(texts, recheck.ended.by), at: times.moment(recheck.ended.at) })}>{recheck.ended.why !== null && <bdi className="block whitespace-pre-wrap wrap-anywhere">{t('rechecks.ended.why', { why: visible(recheck.ended.why) })}</bdi>}</Notice>
          </div>
        )}
        {/* on a telephone, the run that somebody looks at comes before who else does, and how to ask more people */}
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
          <Card title={t('rechecks.numbers', { count: recheck.runs })} data="numbers">
            <Progress recheck={recheck} />
            <ul data-numbers className="mt-3 divide-y divide-subtle text-label">
              {STATES.filter((state) => state !== 'working' || recheck.counts.working > 0).map((state) => (
                <li key={state} data-number={state} className="flex items-baseline gap-3 py-1.5">
                  <strong className="min-w-8 shrink-0 text-end font-semibold tabular-nums">{recheck.counts[state].toLocaleString(tagOf(language))}</strong>
                  <span className="min-w-0">{recheck.counts[state] > 0 ? <Link to={pathOf({ state, ...(open && { run: open }) })} className="underline underline-offset-2">{t(`rechecks.state.${state}`)}</Link> : t(`rechecks.state.${state}`)}</span>
                </li>
              ))}
            </ul>
            {recheck.hidden > 0 && <p className="mt-2 text-label text-secondary">{t('rechecks.hidden', { count: recheck.hidden })}</p>}
          </Card>
          <div className="min-w-0 space-y-6 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            <More area={area.id} recheck={recheck} known={known} />
            <Said when={told} className="empty:hidden">{told && <Then told={told} recheck={recheck} pathOf={(run) => pathOf({ ...filtered, run })} open={open} />}</Said>
            <div role="alert" className="empty:hidden">{trouble && (trouble instanceof Lost ? <Notice kind="bad">{t('rechecks.next.lost')}</Notice> : <Refused error={trouble} />)}</div>
            {mayLook && open === null && recheck.counts.open > 0 && <Button look="main" disabled={isGoingOn} onClick={() => void goOn(null, null)}>{t(people.some(({ person }) => person.id === me.id) ? 'rechecks.next.on' : 'rechecks.next')}</Button>}
            {open !== null && (
              <OpenPage<OneCaseProps>
                page={CASE} of={page} area={area} me={me} run={open} closePath={pathOf(filtered)} refresh={refresh} isGoingOn={isGoingOn}
                onSaid={(row, outcome, wasOpen) => {
                  const said: Told = { is: 'said', row, outcome }
                  if (wasOpen) void goOn(row.run, said)
                  else setTold(said)
                }}
                onLater={() => void goOn(open, null)}
              />
            )}
            <Cases area={area.id} page={page} asked={asked} open={open} pathOf={pathOf} refresh={refresh} />
            <p className="text-label text-secondary">{t('runs.head.zone', { zone: timeZone })}</p>
          </div>
          <div className="min-w-0 space-y-6">
            {people.length > 0 && (
              <Card title={t('rechecks.people')} data="people">
                <ul className="divide-y divide-subtle text-label">
                  {people.map(({ person, decided, holds }) => (
                    <li key={person.id} data-person={person.id} className="py-1.5">
                      {decided !== 0 ? <Link to={pathOf({ by: person.id, ...(open && { run: open }) })} className="underline underline-offset-2"><bdi>{nameIn(texts, person)}</bdi></Link> : <bdi>{nameIn(texts, person)}</bdi>}
                      <span className="block text-secondary tabular-nums">{[...(decided !== null && decided > 0 ? [t('rechecks.people.done', { count: decided })] : []), ...(holds !== null ? [t('rechecks.people.holds')] : [])].join(' ')}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            {mayLook && (
              <Card title={t('rechecks.share')} data="share">
                <p className="mb-2 text-label text-secondary">{t('rechecks.share.what')}</p>
                <CopyText text={new URL(address.base + recheckPath(area.id, recheck.id), globalThis.location.origin).href} name={t('rechecks.share.name')} label={t('rechecks.share.copy')} copied="rechecks.share.copied" notCopied="rechecks.share.copied.not" />
              </Card>
            )}
          </div>
        </div>
      </KnownPart>
    </Page>
  )
}

function Card({ title, data, children }: { title: string; data: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} data-card={data} className={CARD}>
      <h2 id={id} className="mb-2 text-label-lg font-semibold">{title}</h2>
      {children}
    </section>
  )
}

/** What was said of the case before, with the way back to it, and what is left. */
function Then({ told, recheck, pathOf, open }: { told: Told; recheck: Recheck; pathOf(run: string): string; open: string | null }) {
  const { t } = useTexts()
  const isLast = open === null && recheck.ended === null
  return (
    <div data-then className="space-y-1 text-label">
      {told.is === 'said' && (
        <p>
          {t('rechecks.after.said', { outcome: t(`rechecks.state.${told.outcome ?? 'open'}`) })}{' '}
          {open === told.row.run ? <bdi>{visible(caseInWords(t, told.row, false))}</bdi> : <Link to={pathOf(told.row.run)} className="underline underline-offset-2"><bdi>{visible(caseInWords(t, told.row, false))}</bdi></Link>}
        </p>
      )}
      {told.is === 'only' && <p>{t('rechecks.after.only')}</p>}
      {isLast && told.is !== 'only' && <p className="font-medium">{recheck.counts.open > 0 ? t('rechecks.after.others', { count: recheck.counts.open }) : recheck.counts.working > 0 ? t('rechecks.after.working', { count: recheck.counts.working }) : t('rechecks.after.none')}</p>}
    </div>
  )
}

/** An agent can go on with its mistake after somebody has begun to look: what the filter finds now and nobody has taken in. */
function More({ area, recheck, known }: { area: string; recheck: Recheck; known: Shown<RecheckPageOf> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const params = { area, recheck: recheck.id }
  const isAsked = recheck.may.includes('more')
  const more = useAnswer('rechecks.look_more', { params }, { every: MORE_MS, waits: !isAsked })
  const act = useActWith({ data: known.data, at: known.at, refresh: async () => void (await Promise.all([known.refresh(), more.refresh()])) }, ACT_WORDS)
  const count = isAsked ? (more.data?.more?.able ?? 0) : 0
  if (count === 0) return act.trouble
  const { runs } = recheck
  return (
    <div data-more>
      <Notice title={t('rechecks.more', { count })}>
        <p>{t('rechecks.more.what')}</p>
        <Button className="mt-2" disabled={act.isBusy} onClick={() => void act.run(() => client('rechecks.take_more', { params }, { timeoutMs: 60_000 }), { isDone: ({ recheck: now }) => now.runs > runs, said: t('rechecks.more.said') })}>{t('rechecks.more.now', { count })}</Button>
        <div className="mt-2 empty:hidden">{act.trouble}</div>
      </Notice>
    </div>
  )
}

interface ActProps { area: string; recheck: Recheck; known: Shown<RecheckPageOf> }

function End({ area, recheck, known }: ActProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const left = leftOf(recheck)
  return (
    <ReasonDialog
      label={t('rechecks.end')} title={t('rechecks.end.title')} confirm={t('rechecks.end.now')} confirmLook="main" reasonLabel={left > 0 ? t('rechecks.end.why') : null} goesAway at={known.at} refresh={() => void known.refresh()} said={() => t('rechecks.heard.ended')}
      onOpen={() => undefined} send={(why) => client('rechecks.end', { params: { area, recheck: recheck.id }, body: why === '' ? {} : { why } })} hasArrived={() => recheck.ended !== null}
      failed={({ error, isHeard }) => (error === null ? <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'rechecks.unsure')}</Notice> : <Refused error={error} />)}
      onDone={() => void known.refresh()}
    >
      <p className="text-label">{left > 0 ? t('rechecks.end.left', { count: left }) : t('rechecks.end.all')}</p>
      <p className="text-label">{t('rechecks.end.what')}</p>
    </ReasonDialog>
  )
}

/** It stays when its button goes: it says that it was done. */
function Again({ area, recheck, known }: ActProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const act = useActWith(known, ACT_WORDS)
  const heading = (): void => document.querySelector<HTMLElement>('main h1')?.focus()
  return (
    <>
      {recheck.may.includes('again') && <Button disabled={act.isBusy} onClick={() => void act.run(() => client('rechecks.again', { params: { area, recheck: recheck.id } }), { isDone: ({ recheck: now }) => now.ended === null, said: t('rechecks.heard.again'), onDone: heading })}>{t('rechecks.again')}</Button>}
      <div className="basis-full empty:hidden">{act.trouble}</div>
    </>
  )
}

function Change({ area, recheck, known, onDone }: ActProps & { onDone(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [name, setName] = useState(recheck.name)
  const [why, setWhy] = useState(recheck.why)
  /** The one that somebody has before them: a newer one is not overwritten in silence. */
  const [seen, setSeen] = useState(recheck.revision)
  const act = useActWith(known, ACT_WORDS)
  const isBehind = act.refused?.reason === 'changed_meanwhile'
  useEffect(() => {
    // the page shows what the other person wrote, above this form: whoever presses once more has seen it
    if (isBehind) setSeen(recheck.revision)
  }, [isBehind, recheck.revision])
  const wanted = { name: name.trim(), why: why.trim() }
  const isWhole = wanted.name !== '' && wanted.why !== ''
  return (
    <form
      aria-label={t('rechecks.change')} className={`${CARD} mb-6 max-w-2xl space-y-3 text-label`}
      onSubmit={(event) => {
        event.preventDefault()
        if (!isWhole) return
        if (wanted.name === recheck.name && wanted.why === recheck.why) return onDone()
        void act.run(() => client('rechecks.change', { params: { area, recheck: recheck.id }, body: { revision: seen, ...wanted } }), { isDone: ({ recheck: now }) => now.name === wanted.name && now.why === wanted.why, said: t('rechecks.heard.changed'), onDone })
      }}
    >
      <div>
        <label htmlFor={`${id}-name`} className="mb-1 block font-medium">{t('rechecks.name')}</label>
        <input id={`${id}-name`} autoFocus value={name} maxLength={200} autoComplete="off" required onChange={(event) => setName(event.target.value)} className={FIELD} />
      </div>
      <div>
        <label htmlFor={`${id}-why`} className="mb-1 block font-medium">{t('rechecks.why')}</label>
        <textarea id={`${id}-why`} rows={4} value={why} maxLength={LONGEST_WHY} required onChange={(event) => setWhy(event.target.value)} className={FIELD} />
      </div>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" look="main" disabled={act.isBusy || !isWhole}>{t('rechecks.change.now')}</Button>
        <Button disabled={act.isBusy} onClick={onDone}>{t('reason.back')}</Button>
      </div>
      <div className="empty:hidden">{act.trouble}</div>
    </form>
  )
}
