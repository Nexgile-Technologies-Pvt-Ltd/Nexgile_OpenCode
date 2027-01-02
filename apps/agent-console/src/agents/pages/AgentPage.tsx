/**
 * `agents/<package>/<agent>`: one agent, for the person who asks what it does and whether to stop it. Beside its name stands the stop button,
 * then what holds it now, what is wrong, what it may do with how much of its limits is used, and what it did last.
 */
import { accessPath } from '../../identities/address.ts'
import { mayGiveAccess } from '../../identities/draft.ts'
import { Section } from '../../inbox/pages/parts.tsx'
import { API_ROUTES } from '../../api/routes.ts'
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { type TextKey, withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { Dot } from '../../runs/pages/StateMark.tsx'
import type { Tone } from '../../runs/sentence.ts'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { codeOfAgent, mayUseCode } from '../../ready-code/place.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { dayIn } from '../../ui/time.ts'
import { approvalCondition, doorWords, limitText, listOf, NOT_GIVEN, personalFields, toolSentences, usedText } from '../one-agent.ts'
import { dollarsIn, type Agent, type Limit, type Problem, type StopTarget, type Tool } from '../words.ts'
import { ClosedBases } from './ClosedBases.tsx'
import { AgentState } from './AgentList.tsx'
import { StopButton } from './StopButton.tsx'
import { maySetStops, StopsLeftOver, StopsThatHold, useStops } from './StopsThatHold.tsx'

const EVERY_MS = 5000
/** Six numbers of the runs in which this agent worked, only in areas that have the part `runs`. */
const CARDS = { path: 'agents/runs', load: async () => (await withLateTexts(import('../../runs/pages/CardsOfRuns.tsx'), 'runs.cards', 'runs.find')).CardsOfRuns }

export function AgentPage({ area, me, package: name, id }: { area: AreaOfMe; me: { id: string }; package: string; id: string }) {
  const texts = useTexts()
  const { t } = texts
  const known = useAnswer('agents.get', { params: { area: area.id, package: name, agent: id } }, { every: EVERY_MS })
  const stops = useStops(area.id)
  const agent = known.data?.agent
  const refresh = (): void => {
    void stops.refresh()
    void known.refresh()
  }
  const names = new Map(agent ? namesOf(agent) : [])
  names.set('area:null', area.name)
  // the list of the stops is newer than the agent: one that was set this moment is shown at once
  const holding = agent ? (stops.data?.stops ?? []).filter((stop) => agent.stops.includes(stop.stopId) || (stop.covers === 'agent' && stop.id === agent.id)) : []
  return (
    <Page
      title={agent ? visible(agent.title) : t('agents.one')}
      known={known}
      actions={
        agent && (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {mayUseCode(area) && <LinkButton to={codeOfAgent(area.id, agent)}>{t('agents.code')}</LinkButton>}
            {maySetStops(area.roles) && <StopButton area={area.id} me={me} targets={targetsOf(texts, area, agent, known.data!.openRuns)} note={noteOf(texts, agent)} stops={stops} onStopped={refresh} />}
          </div>
        )
      }
    >
      {agent && (
        <div className="max-w-3xl space-y-6">
          {holding.length > 0 && (
            <Section title={t('agents.stops.ofAgent')}>
              <StopsThatHold area={area} stops={holding} names={names} at={stops.at} refresh={refresh} />
            </Section>
          )}
          <StopsLeftOver area={area.id} over={(stops.data?.over ?? []).filter((stop) => stop.covers === 'agent' && stop.id === agent.id)} names={names} />
          <Head agent={agent} />
          {isHere({ feature: 'runs' }, area) && <OpenPage page={CARDS} area={area} only={{ package: name, agent: id }} />}
          {agent.door && <Door door={agent.door} />}
          {agent.problems.length > 0 && <Problems area={area} agent={agent} />}
          <May agent={agent} />
          <Personal area={area.id} agent={agent} />
          <Where area={area.id} agent={agent} />
          <Did area={area} agent={agent} />
          <p className="border-t border-subtle pt-4">
            <Link to={areaPath(area.id, 'agents')} className="underline underline-offset-2">
              {t('agents.toList')}
            </Link>
          </p>
        </div>
      )}
    </Page>
  )
}

function* namesOf(agent: Agent): Generator<[string, string]> {
  yield [`agent:${agent.id}`, agent.title]
  yield [`release:${agent.release.id}`, `${agent.packageTitle} ${agent.release.version}`]
  for (const { id, title } of agent.workflows) yield [`workflow:${id}`, title]
  for (const { id, title } of agent.tools) yield [`tool:${id}`, title]
}

/** The agent itself first, then its parts from the small to the large. Nobody has to type a name. */
function targetsOf({ t }: ReturnType<typeof useTexts>, area: AreaOfMe, agent: Agent, openRuns: number): [StopTarget, ...StopTarget[]] {
  const target = (covers: StopTarget['covers'], id: string | null, name: string, open: number | null): StopTarget => ({ covers, id, name: t(`agents.stop.covers.${covers}`, { name: visible(name) }), openRuns: open })
  const connections = new Set(agent.tools.flatMap(({ connection, account, also }) => (connection === null ? [] : [{ connection, account }, ...also].map((one) => one.account ?? one.connection))))
  return [
    target('agent', agent.id, agent.title, agent.openRuns),
    ...agent.tools.filter(({ kind }) => kind !== 'rule').map(({ id, title }) => target('tool', id, title, null)),
    ...agent.workflows.map(({ id, title, openRuns: open }) => target('workflow', id, title, open)),
    target('release', agent.release.id, `${agent.packageTitle} ${agent.release.version}`, null),
    ...[...connections].map((name) => target('connection', name, name, null)),
    ...(agent.model.name === null ? [] : [target('model', agent.model.name, agent.model.name, null)]),
    target('area', null, area.name, openRuns),
  ]
}

const noteOf = ({ t, language }: ReturnType<typeof useTexts>, { sameName }: Agent): string | undefined =>
  sameName.length === 0 ? undefined : t('agents.stop.sameName', { names: new Intl.ListFormat(language).format(sameName.map(({ title, packageTitle }) => `${visible(title)} (${visible(packageTitle)})`)) })

function Head({ agent }: { agent: Agent }) {
  const { t, language } = useTexts()
  const { sponsor, until, today, model, step } = agent
  const rows: Array<[TextKey, string]> = [
    ['agents.head.sponsor', sponsor ? visible(sponsor.name) + (until ? ` · ${t('agents.until', { day: dayIn(language, until) })}` : '') : t('agents.sponsor.none')],
    ['agents.head.today', `${t('agents.today.runs', { count: today.runs })} · ${t('agents.today.cost', { amount: dollarsIn(language, today.costUsd) })}${today.callsWithoutPrice > 0 ? ` · ${t('agents.today.noPrice', { count: today.callsWithoutPrice })}` : ''}`],
    ['agents.head.release', `${visible(agent.packageTitle)} ${agent.release.version}${agent.release.isActive ? '' : ` · ${t('agents.release.old')}`}`],
    ['agents.head.level', t(agent.level === 'governed' ? 'agents.level.governed.more' : 'agents.level.native.more')],
    ['agents.head.model', model.name === null ? t('agents.model.none', { role: model.role }) : `${visible(model.name)} (${visible(model.connection ?? '')})`],
    ['agents.head.step', t('agents.step', { amount: step.money.amount, currency: step.money.currency, count: step.modelCalls })],
  ]
  return (
    <section aria-label={t('agents.head')}>
      <p className="mb-2">
        <AgentState state={agent.state} />
      </p>
      {agent.description && <p className="mb-3 break-words">{visible(agent.description)}</p>}
      <dl className="divide-y divide-subtle rounded-lg border bg-paper text-label">
        {rows.map(([key, value]) => (
          <div key={key} className="grid gap-x-4 px-4 py-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
            <dt className="text-secondary">{t(key)}</dt>
            <dd className="min-w-0 wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** Of an agent of another kit: how it comes in, and what nobody should expect of this level. */
function Door({ door }: { door: NonNullable<Agent['door']> }) {
  const texts = useTexts()
  const { t } = texts
  const { keys, runs, noCase } = doorWords(texts, door)
  return (
    <Section title={t('agents.door')}>
      <p className="break-words">
        {keys} {runs}
      </p>
      {noCase && (
        <div className="mt-3">
          <Notice title={noCase.title}>
            <p>{noCase.more}</p>
          </Notice>
        </div>
      )}
      <h3 className="mt-4 font-medium">{t('agents.door.not')}</h3>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-label">
        {NOT_GIVEN.map((key) => (
          <li key={key} className="break-words">
            {t(key)}
          </li>
        ))}
      </ul>
    </Section>
  )
}

/** What an administrator repairs on the page "People and keys". */
const OF_ACCESS: readonly Problem[] = ['no_sponsor', 'no_access', 'paused', 'sponsor_gone']

function Problems({ area, agent }: { area: AreaOfMe; agent: Agent }) {
  const { t } = useTexts()
  return (
    <Section title={t('agents.problems')}>
      <ul className="space-y-2">
        {agent.problems.map((problem) => (
          <li key={problem}>
            <Notice kind="bad" titleId={`problem-${problem}`} title={t(`agents.problem.${problem}`)}>
              <p>{t(`agents.problem.${problem}.more`)}</p>
              {problem === 'base_closed' && <ClosedBases area={area} bases={agent.closedBases ?? []} />}
              {problem === 'unknown_results' && (
                <Link to={areaPath(area.id, 'inbox', 'unknown')} aria-describedby={`problem-${problem}`} className="font-medium underline underline-offset-2">
                  {t('agents.problem.unknown_results.go')}
                </Link>
              )}
              {OF_ACCESS.includes(problem) && mayGiveAccess(area.roles) && (
                <Link to={accessPath(area.id, { kind: 'agent', package: agent.package, id: agent.id })} aria-describedby={`problem-${problem}`} className="font-medium underline underline-offset-2">
                  {t('agents.problem.goAccess')}
                </Link>
              )}
            </Notice>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function May({ agent }: { agent: Agent }) {
  const { t } = useTexts()
  return (
    <Section title={t('agents.may')}>
      {agent.tools.length === 0 ? (
        <p>{t('agents.may.nothing')}</p>
      ) : (
        <ul className="divide-y divide-subtle rounded-lg border bg-paper">
          {agent.tools.map((tool) => (
            <OneTool key={`${tool.kind}:${tool.id}`} tool={tool} workflows={agent.workflows} />
          ))}
        </ul>
      )}
      <p className="mt-2 text-label text-secondary">{t('agents.may.policies')}</p>
    </Section>
  )
}

/** What its package marks as personal and hands to it. What stands in a free text nobody can say before. */
function Personal({ area, agent }: { area: string; agent: Agent }) {
  const texts = useTexts()
  const { t, language } = texts
  return (
    <Section title={t('agents.personal')}>
      {agent.personal.length === 0 ? (
        <p>{t('agents.personal.nothing')}</p>
      ) : (
        <ul className="divide-y divide-subtle rounded-lg border bg-paper text-label">
          {agent.personal.map((data) => (
            <li key={data.id} className="px-4 py-2 break-words">
              <p>{personalFields(texts, data)}</p>
              <p className="text-secondary">{t('agents.personal.from', { reads: listOf(language, data.from) })}</p>
            </li>
          ))}
        </ul>
      )}
      {agent.personalUnsaid.length > 0 && <p className="mt-2 text-label break-words">{t('agents.personal.unsaid', { reads: listOf(language, agent.personalUnsaid) })}</p>}
      <p className="mt-2 text-label text-secondary">
        {t('agents.personal.texts')}{' '}
        <Link to={areaPath(area, 'overview')} className="underline underline-offset-2">
          {t('content.title')}
        </Link>
      </p>
    </Section>
  )
}

function OneTool({ tool, workflows }: { tool: Tool; workflows: Agent['workflows'] }) {
  const texts = useTexts()
  const { t } = texts
  const [first, ...rest] = toolSentences(texts, tool)
  const condition = approvalCondition(tool)
  return (
    <li className="px-4 py-3">
      <h3 className="font-medium break-words">{first}</h3>
      {rest.length > 0 && <p className="text-label break-words">{rest.join(' ')}</p>}
      {condition !== null && (
        <p className="text-label">
          {t('agents.tool.condition')} <code className="font-mono text-mono-ui break-all">{condition}</code>
        </p>
      )}
      {(tool.change?.limits ?? []).map((limit, index) => (
        <LimitBar key={index} limit={limit} workflows={workflows} />
      ))}
    </li>
  )
}

/** The bar repeats what the words say. */
export function LimitBar({ limit, workflows }: { limit: Limit; workflows: Agent['workflows'] }) {
  const texts = useTexts()
  const { t } = texts
  const times = useTimes(limit.until ?? undefined, limit.until ?? undefined)
  const used = usedText(texts, limit, workflows)
  const share = limit.used === null ? 0 : Math.min((Number(limit.used) / Number(limit.max)) * 100, 100)
  return (
    <div className="mt-2 text-label">
      <p>{limitText(texts, limit)}</p>
      {used !== null && (
        <>
          <div aria-hidden className="my-1 h-2 max-w-sm overflow-hidden rounded-full bg-fill-selected">
            <div className={`h-full ${limit.isNear ? 'bg-destructive-solid' : 'bg-info-solid'}`} style={{ width: `${share}%` }} />
          </div>
          <p className={limit.isNear ? 'font-medium text-destructive' : 'text-secondary'}>
            {used} {limit.isFull ? t('agents.limit.full') : limit.isNear ? t('agents.limit.near') : ''} {limit.until !== null && t('agents.limit.until', { at: times.moment(limit.until) })}
          </p>
        </>
      )}
    </div>
  )
}

function Where({ area, agent }: { area: string; agent: Agent }) {
  const { t } = useTexts()
  const team = [...agent.helpers.map((one) => ({ ...one, text: 'agents.where.asks' as const })), ...agent.askedBy.map((one) => ({ ...one, text: 'agents.where.askedBy' as const }))]
  return (
    <Section title={t('agents.where')}>
      <ul className="divide-y divide-subtle rounded-lg border bg-paper text-label">
        {agent.workflows.map(({ id, title, openRuns }) => (
          <li key={id} className="px-4 py-2 break-words">
            {t('agents.where.workflow', { workflow: visible(title) })} {t('agents.where.open', { count: openRuns })}
          </li>
        ))}
        {team.map(({ id, title, package: other, text }) => (
          <li key={`${text} ${other} ${id}`} className="px-4 py-2 break-words">
            <Link to={areaPath(area, 'agents', other ?? agent.package, id)} className="underline underline-offset-2">
              {t(text, { agent: visible(title) })}
            </Link>
          </li>
        ))}
        {agent.workflows.length + team.length === 0 && <li className="px-4 py-2">{t('agents.where.nowhere')}</li>}
      </ul>
    </Section>
  )
}

const TONES: Record<Agent['actions'][number]['state'], Tone> = { claimed: 'waiting', sent: 'waiting', done: 'good', failed: 'bad', unknown: 'bad' }

/** Who may see what was sent: the others get to the run. */
const mayOpenActions = (roles: readonly string[]): boolean => (API_ROUTES['actions.get'].roles as readonly string[]).some((role) => roles.includes(role))

function Did({ area, agent }: { area: AreaOfMe; agent: Agent }) {
  const { t } = useTexts()
  const { actions } = agent
  const times = useTimes(actions.at(-1)?.at, actions[0]?.at)
  return (
    <Section title={t('agents.did')}>
      {actions.length === 0 ? (
        <p>{t('agents.did.nothing')}</p>
      ) : (
        <ul className="divide-y divide-subtle rounded-lg border bg-paper text-label">
          {actions.map(({ id, runId, action, title, state, at }) => (
            <li key={id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
              <time dateTime={at} className="text-secondary">
                {times.moment(at)}
              </time>
              <Link to={areaPath(area.id, 'runs', runId, ...(mayOpenActions(area.roles) ? ['actions', id] : []))} className="min-w-0 flex-1 basis-32 break-words underline underline-offset-2">
                {visible(title ?? action)}
              </Link>
              <span className="inline-flex items-center gap-2 font-medium">
                <Dot tone={TONES[state]} />
                {t(`agents.did.${state}`)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
