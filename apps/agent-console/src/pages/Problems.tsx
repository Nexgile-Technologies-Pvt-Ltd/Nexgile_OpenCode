/**
 * `areas/<area>/problems`: everything that somebody has to look at, in one place: runs that hang, results that nobody knows, agents without a
 * person, what the Runtime has noticed, such as a connection that fails, and entries that are not as they were approved (docs/agents/console.md).
 * `problems/failed`: the runs that failed, to let many of them go on at once. `problems/rules`: what the rules for texts have found.
 * `problems/kept`: what business systems keep otherwise than it was sent (docs/agents/kept-otherwise.md).
 */
import { useId, useState, type ReactNode } from 'react'
import { pageOf, titleOf, type Trouble } from '../agents/troubles.ts'
import { StopButton } from '../agents/pages/StopButton.tsx'
import { maySetStops, useStops } from '../agents/pages/StopsThatHold.tsx'
import type { AgentRow } from '../agents/words.ts'
import { ApiError, type Answer } from '../api/client.ts'
import { API_ROUTES } from '../api/routes.ts'
import { Section } from '../inbox/pages/parts.tsx'
import { withLateTexts } from '../i18n/index.ts'
import { nameOfRun, workflowOfRun } from '../runs/name.ts'
import { FailedTogether } from '../runs/pages/FailedTogether.tsx'
import { PartOf } from '../runs/pages/PartOf.tsx'
import { StateMark } from '../runs/pages/StateMark.tsx'
import { useTimes } from '../runs/pages/useTimes.ts'
import { FoundByRules } from '../rules/pages/FoundByRules.tsx'
import { BySeverity, type Asked } from '../rules/pages/BySeverity.tsx'
import { nameOfRule } from '../rules/names.ts'
import { fromSeverity, leastOf } from '../rules/words.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts, type Shown } from '../state/console.tsx'
import { failureOf, Lost, useLostRemoval } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { Link } from '../ui/Link.tsx'
import { NoAnswer } from '../ui/NoAnswer.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Failed, Page } from '../ui/Page.tsx'
import { SeverityMark } from '../ui/SeverityMark.tsx'
import { OpenPage } from '../shell/OpenPage.tsx'
import { type ConsolePageProps, isHere, mayOpen, maySee, PAGES } from './index.ts'

const EVERY = { every: 10_000 }
/** Longer than this a run that failed does not stand here: nobody can say that they have seen it. */
const FAILED_HOURS = 24
const MOST_FAILED = 20
/** Of those that ended in the middle, and that nobody has seen to since (docs/agents/stops.md). */
const LEFT = { has: 'left', last: '90d' } as const
/** Nobody has read what came for the case after the run had begun (docs/agents/came-again.md). */
const CAME = { has: 'came_again', last: '90d' } as const
const LEFT_EVERY = { every: 60_000 }
/** One that was tried again went well then, or its last try stands here. */
const FAILED = { state: 'failed,overdue', endedWithinHours: FAILED_HOURS, without: 'tried_again', limit: 200 } as const
const KEPT = { path: 'problems/kept', load: async () => (await withLateTexts(import('../inbox/pages/SystemsKeep.tsx'), 'content.kind', 'otherwise', 'otherwise.how', 'runs.head')).SystemsKeep }
type Run = Answer<'runs.in_trouble'>['runs'][number]
type FailedRun = Answer<'runs.list'>['runs'][number]

const mayNote = (roles: readonly string[]): boolean => (API_ROUTES['troubles.note'].roles as readonly string[]).some((role) => roles.includes(role))

export function Problems(props: ConsolePageProps) {
  const [part] = props.rest
  if (part === 'kept') return <OpenPage page={KEPT} area={props.area} />
  return part === 'failed' ? <FailedTogether area={props.area} /> : part === 'rules' ? <FoundByRules area={props.area} /> : <AllProblems {...props} />
}

function AllProblems({ area, me }: ConsolePageProps) {
  const { t } = useTexts()
  const { address, voice } = useConsole()
  usePlace()
  const withNoted = address.query().get('seen') === '1'
  const least = leastOf(address.query().get('from'))
  const isWorstFirst = address.query().get('order') === 'worst'
  const ofArea = { params: { area: area.id } }
  const runs = useAnswer('runs.in_trouble', ofArea, EVERY)
  const over = useAnswer('runs.list', { ...ofArea, query: FAILED }, EVERY)
  const inbox = useAnswer('inbox.count', ofArea, EVERY)
  const agents = useAnswer('agents.list', { ...ofArea, query: { only: 'problems' } }, EVERY)
  const troubles = useAnswer('troubles.list', { ...ofArea, ...((withNoted || least || isWorstFirst) && { query: { ...(withNoted && { withNoted: 'true' as const }), ...(least && { severity: fromSeverity(least) }), ...(isWorstFirst && { order: 'worst' as const }) } }) }, EVERY)
  const tools = useAnswer('tools.list_changes', ofArea, EVERY)
  const sources = useAnswer('sources.list_changes', ofArea, EVERY)
  const canFind = isHere({ feature: 'runs' }, area)
  const left = useAnswer('runs.numbers', { ...ofArea, query: LEFT }, { ...LEFT_EVERY, waits: !canFind })
  const came = useAnswer('runs.numbers', { ...ofArea, query: CAME }, { ...LEFT_EVERY, waits: !canFind })
  const kept = useAnswer('kept_otherwise.list', ofArea, LEFT_EVERY)
  const stops = useStops(area.id)
  const isNew = ({ id }: Trouble): boolean => troubles.data?.troubles.some((one) => one.id === id && one.notedAt === null) !== false
  const [onNoted, onLost] = useLostRemoval(String(withNoted), troubles.at, isNew, () => {
    // its button is not there any more
    document.querySelector<HTMLElement>('main h1')?.focus()
    voice.say(t('problems.noted'))
  })

  const addressWith = ({ seen, least: from, isWorstFirst: isWorst }: { seen: boolean } & Asked): string => {
    const query = new URLSearchParams({ ...(seen && { seen: '1' }), ...(from && { from }), ...(isWorst && { order: 'worst' }) }).toString()
    return areaPath(area.id, 'problems') + (query && `?${query}`)
  }

  const all = [runs, over, inbox, agents, troubles, tools, sources, kept] as const
  const isAllHere = [...all, ...(canFind ? [left, came] : [])].every(({ data, error }) => data !== undefined && error === null)
  // as old as the oldest of them. One that is refused says so in its own place, and when all of them are, one sentence is enough
  const known = {
    data: all.every(({ data, error }) => data !== undefined || error !== null) ? true : undefined,
    at: all.some(({ at }) => at === null) ? null : Math.min(...all.map(({ at }) => at!)),
    error: all.every(({ error }) => error !== null) ? runs.error : null,
    refresh: runs.refresh,
    isLost: all.some(({ data, isLost }) => data === undefined && isLost),
  }
  // the last end first: one that began a month ago can have failed just now
  const failed = (over.data?.runs ?? []).toSorted((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? ''))
  const unknown = inbox.data?.unknown ?? 0
  const unseen = sources.data?.unseen.filter(({ isNotSetUp }) => !isNotSetUp).length ?? 0
  // nothing is wrong with them, so they are no problem that counts
  const notSetUp = (sources.data?.unseen.length ?? 0) - unseen
  const changes = (sources.data?.changes.length ?? 0) + unseen
  const behind = left.data?.runs ?? 0
  const unread = came.data?.runs ?? 0
  const otherwise = kept.data?.kept.filter(({ state }) => state === 'now').length ?? 0
  const count = (runs.data?.runs.length ?? 0) + failed.length + behind + unread + unknown + (agents.data?.found ?? 0) + (troubles.data?.troubles.filter(({ notedAt }) => notedAt === null).length ?? 0) + otherwise + (tools.data?.changes.length ?? 0) + changes
  return (
    <Page
      title={t('problems.title')}
      known={known}
      actions={maySetStops(area.roles) && <StopButton area={area} me={me} targets={[{ covers: 'area', id: null, name: t('agents.stop.covers.area', { name: area.name }), openRuns: agents.data?.openRuns ?? null }]} stops={stops} onStopped={() => void stops.refresh()} />}
    >
      <div className="max-w-3xl space-y-8">
        {isAllHere && count === 0 && <Notice kind="good">{t('problems.none')}</Notice>}
        <Part title={t('problems.runs')} known={runs} count={runs.data?.runs.length} more={runs.data?.more}>
          <List>
            {runs.data?.runs.map((run) => (
              <OneRun key={run.id} area={area.id} run={run} />
            ))}
          </List>
        </Part>
        <Part title={t('problems.failed')} known={over} count={failed.length}>
          <List>
            {failed.slice(0, MOST_FAILED).map((run) => (
              <OneFailed key={run.id} area={area.id} run={run} />
            ))}
          </List>
          <p className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-label">
            <Go to={areaPath(area.id, 'problems', 'failed')}>{t(maySee({ needs: 'runs.retry_steps' }, area.roles) ? 'problems.failed.together' : 'problems.failed.byCause')}</Go>
            <Go to={`${areaPath(area.id, 'runs')}?${new URLSearchParams({ state: FAILED.state, ended: String(FAILED_HOURS) }).toString()}`}>{t('problems.failed.all')}</Go>
          </p>
        </Part>
        <Part title={t('problems.came')} known={came} count={unread}>
          <p>
            {t('problems.came.count', { count: unread })} <Go to={`${areaPath(area.id, 'runs')}?${new URLSearchParams({ ...CAME, show: 'list' })}`}>{t('problems.came.go')}</Go>
          </p>
        </Part>
        <Part title={t('problems.left')} known={left} count={behind}>
          <p>
            {t('problems.left.count', { count: behind })} <Go to={`${areaPath(area.id, 'runs')}?${new URLSearchParams({ ...LEFT, show: 'list' })}`}>{t('problems.left.go')}</Go>
          </p>
        </Part>
        <Part title={t('problems.unknown')} known={inbox} count={unknown}>
          <Notice kind="bad" title={t('problems.unknown.count', { count: unknown })}>
            <p>{t('agents.problem.unknown_results.more')}</p>
            <Link to={areaPath(area.id, 'inbox', 'unknown')} className="font-medium underline underline-offset-2">
              {t('agents.problem.unknown_results.go')}
            </Link>
          </Notice>
        </Part>
        <Part title={t('problems.kept')} known={kept} count={otherwise}>
          <p>
            {t('problems.kept.count', { count: otherwise })} <Go to={areaPath(area.id, 'problems', 'kept')}>{t('problems.kept.go')}</Go>
          </p>
        </Part>
        <Part title={t('problems.agents')} known={agents} count={agents.data?.found}>
          <List>
            {agents.data?.agents.map((agent) => (
              <OneAgent key={`${agent.package}/${agent.id}`} area={area.id} agent={agent} />
            ))}
          </List>
          {agents.data && agents.data.found > agents.data.agents.length && (
            <Link to={`${areaPath(area.id, 'agents')}?only=problems`} className="mt-2 inline-block text-label underline underline-offset-2">
              {t('problems.agents.all', { count: agents.data.found })}
            </Link>
          )}
        </Part>
        <Part title={t('problems.noticed')} known={troubles} count={least || isWorstFirst ? 1 : troubles.data?.troubles.length} more={troubles.data?.more}>
          <BySeverity least={least} isWorstFirst={isWorstFirst} go={(next) => address.go(addressWith({ seen: withNoted, ...next }))} />
          {troubles.data?.troubles.length === 0 && <p className="text-secondary">{t('problems.noticed.noneSoBad')}</p>}
          <List>
            {troubles.data?.troubles.map((trouble) => (
              <OneTrouble key={trouble.id} area={area} trouble={trouble} at={troubles.at} refresh={troubles.refresh} onNoted={onNoted} onLost={onLost} />
            ))}
          </List>
        </Part>
        <Part title={t('tools.title')} known={tools} count={tools.data?.changes.length}>
          <p>
            {t('problems.tools', { count: tools.data?.changes.length ?? 0 })} <Go to={areaPath(area.id, 'tools')}>{t('problems.to.tools')}</Go>
          </p>
        </Part>
        <Part title={t('sources.title')} known={sources} count={changes + notSetUp}>
          <p>
            {changes > unseen && t('problems.sources', { count: changes - unseen })} {unseen > 0 && t('problems.sources.unseen', { count: unseen })} {notSetUp > 0 && t('problems.sources.notSetUp', { count: notSetUp })} <Go to={areaPath(area.id, 'sources')}>{t('problems.to.sources')}</Go>
          </p>
        </Part>
        <p className="border-t border-subtle pt-4 text-label">
          <Link to={addressWith({ seen: !withNoted, least, isWorstFirst })} className="underline underline-offset-2">
            {t(withNoted ? 'problems.withoutSeen' : 'problems.withSeen')}
          </Link>
          {isHere({ feature: 'organization_rules' }, area) && maySee({ needs: 'rule_finds.list' }, area.roles) && (
            <Link to={areaPath(area.id, 'problems', 'rules')} className="ms-6 underline underline-offset-2">
              {t('rules.found.go')}
            </Link>
          )}
        </p>
      </div>
    </Page>
  )
}

/** Only when there is something in it, or when the Runtime refused to say. */
function Part({ title, known: { error, refresh }, count = 0, more, children }: { title: string; known: Pick<Shown<unknown>, 'error' | 'refresh'>; count?: number; more?: boolean; children: ReactNode }) {
  const { t } = useTexts()
  if (!error && count === 0) return null
  return (
    <Section title={title}>
      {error ? <Failed error={error} refresh={refresh} /> : children}
      {!error && more && <p className="mt-2 text-label text-secondary">{t('access.more')}</p>}
    </Section>
  )
}

const List = ({ children }: { children: ReactNode }) => <ul className="divide-y divide-subtle rounded-lg border bg-paper">{children}</ul>

/** `of`: the lines that tell it apart from others with the same words, for whoever hears the page. */
const Go = ({ to, of, children }: { to: string; of?: string; children: ReactNode }) => (
  <Link to={to} aria-describedby={of} className="font-medium underline underline-offset-2">
    {children}
  </Link>
)

function OneRun({ area, run }: { area: string; run: Run }) {
  const { id, package: name, startedAt, trouble, steps } = run
  const { t } = useTexts()
  const times = useTimes(startedAt, undefined)
  return (
    <li className="px-4 py-3">
      <Link to={areaPath(area, 'runs', id)} className="font-medium break-words underline-offset-2 hover:underline">
        <bdi>{visible(nameOfRun(run))}</bdi>
      </Link>
      <p className="text-label break-words text-secondary">
        {t('problems.run.of', { workflow: visible(workflowOfRun(t, run)), package: name, at: times.moment(startedAt) })}
        <PartOf run={run} />
      </p>
      <p className="my-1 font-medium break-words text-destructive">{t(`problems.run.${trouble}`)}</p>
      <p className="text-label">{t(`problems.run.${trouble}.more`)}</p>
      {steps.length > 0 && (
        <ul className="ms-4 list-disc text-label">
          {steps.map(({ step, failures, since, error }) => (
            <li key={step} className="break-words">
              {!trouble.endsWith('_missing') && <>{t('problems.step', { step, at: times.moment(since) })} {failures > 0 && t('problems.step.failed', { count: failures })} </>}
              {error !== null && <bdi className="break-words">{visible(error)}</bdi>}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

function OneFailed({ area, run }: { area: string; run: FailedRun }) {
  const { id, package: name, state, createdAt, endedAt } = run
  const { t } = useTexts()
  const times = useTimes(createdAt, endedAt ?? undefined)
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 px-4 py-3">
      <div className="min-w-0">
        <Link to={areaPath(area, 'runs', id)} className="font-medium break-words underline-offset-2 hover:underline">
          <bdi>{visible(nameOfRun(run))}</bdi>
        </Link>
        <p className="text-label break-words text-secondary">
          {t('problems.run.of', { workflow: visible(workflowOfRun(t, run)), package: name, at: times.moment(createdAt) })}
          <PartOf run={run} />
        </p>
      </div>
      <StateMark state={state} />
    </li>
  )
}

function OneAgent({ area, agent: { package: name, id, title, packageTitle, problems } }: { area: string; agent: AgentRow }) {
  const { t } = useTexts()
  return (
    <li className="px-4 py-3">
      <Link to={areaPath(area, 'agents', name, id)} className="font-medium break-words underline-offset-2 hover:underline">
        {visible(title)}
      </Link>
      <span className="text-label text-secondary"> · {visible(packageTitle)}</span>
      <p className="text-label font-medium break-words text-destructive">{problems.map((problem) => t(`agents.problem.${problem}`)).join(' · ')}</p>
    </li>
  )
}

/** `at`: when the list came. */
function OneTrouble({ area, trouble, at, refresh, onNoted, onLost }: { area: ConsolePageProps['area']; trouble: Trouble; at: number | null; refresh(): Promise<void>; onNoted(trouble: Trouble): void; onLost(trouble: Trouble): void }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const [state, setState] = useState<'idle' | 'sends' | Lost | ApiError>('idle')
  const { id, code, message, firstAt, lastAt, times: count, notedAt, about, person, severity } = trouble
  const times = useTimes(firstAt, lastAt)
  const own = useId()
  const of = `${own}-what ${own}-more`
  const page = pageOf(trouble)
  const isTheirs = PAGES.some((one) => one.path === page?.parts[0] && mayOpen(one, area)) && (page?.feature === undefined || isHere({ feature: page.feature }, area))
  const note = async (): Promise<void> => {
    setState('sends')
    try {
      await client('troubles.note', { params: { area: area.id, trouble: id }, body: { times: count } })
      onNoted(trouble)
      setState('idle')
    } catch (error) {
      const failure = failureOf(error)
      setState(failure)
      if (failure instanceof Lost) onLost(trouble)
    }
    await refresh()
  }
  return (
    <li className="px-4 py-3">
      <h3 id={`${own}-what`} className="font-medium break-words">
        {code === 'content.rule' && about.what && about.rule ? nameOfRule(texts, { what: about.what, rule: about.rule }) : t(titleOf(code), { code })}{person && <>: <bdi>{visible(person)}</bdi></>} {severity && <SeverityMark severity={severity} />}
      </h3>
      {/* the Runtime writes them in English */}
      <p id={`${own}-more`} lang="en" className="my-1 text-label break-words">
        {visible(message)}
      </p>
      <p className="text-label text-secondary">
        {t('problems.times', { count, at: times.moment(lastAt) })} {count > 1 && t('problems.first', { at: times.moment(firstAt) })} {notedAt !== null && t('problems.seenAt', { at: times.moment(notedAt) })}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-label">
        {page && isTheirs && <Go of={of} to={areaPath(area.id, ...page.parts) + (page.query !== undefined ? `?${page.query}` : page.open === undefined ? '' : `?${new URLSearchParams({ open: page.open })}`)}>{t(page.text)}</Go>}
        {notedAt === null && mayNote(area.roles) && (
          <Button disabled={state === 'sends'} aria-describedby={of} onClick={() => void note()}>
            {t('problems.note')}
          </Button>
        )}
      </div>
      <div role="alert" className="mt-2 empty:hidden">
        {state instanceof Lost && notedAt === null && <NoAnswer text="problems.note.unsure" at={at} lost={state} />}
        {state instanceof ApiError && state.code === 'conflict' && <Notice kind="bad">{t('problems.note.again')}</Notice>}
      </div>
      {state instanceof ApiError && state.code !== 'conflict' && <ErrorNotice error={state} />}
    </li>
  )
}
