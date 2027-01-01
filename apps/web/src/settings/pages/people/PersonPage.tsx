/** One person of the organisation, for Owners and Admins (SEE-5): what the list says about them, and the same numbers month by month, with their projects and agents. */
import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { OrgRole, PeopleColumn, PersonMonth } from '@nexgile/platform-client'
import { formatDate, formatDay, formatMonth, formatNumber } from '../../../format'
import { PROJECT_BACK } from '../../../pages/page-headings'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { statusOf } from '../../../shell/errors'
import { useProductFlags } from '../../../shell/flags'
import { useOwnTranslation } from '../../../shell/own-installation'
import { ShellLink } from '../../../shell/ShellLink'
import { studioAgentPath, studioProjectPath } from '../../../studio/paths'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsColumn, SettingsPageHeading } from '../../components/SettingsPageHeading'
import { settingsProblem } from '../../settings-errors'
import { MonthsLine, usePerson } from './PersonCard'
import { COLUMN_NAMES, moneyWords, nameOf, numberWords, tokenWords } from './words'

const COLUMNS = [
  ['tries', ({ tries }) => formatNumber(tries)], ['releases', ({ releases }) => formatNumber(releases)], ['changes', ({ changes }) => formatNumber(changes)], ['answers', ({ answers }) => formatNumber(answers)],
  ['tokens', ({ tokens }) => tokenWords(tokens)], ['cost', ({ costUsd }) => moneyWords(costUsd)], ['runs', ({ runs }) => formatNumber(runs)],
] as const satisfies ReadonlyArray<readonly [name: string, words: (month: PersonMonth) => string]>
const CARD = 'flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-raised p-4 shadow-lift-1'

export function PersonPage({ orgId, orgSlug, userId, back, roleLabel }: { orgId: string; orgSlug: string; userId: string; back: string; roleLabel(role: OrgRole): string }) {
  const { t } = useOwnTranslation()
  const { state, reload } = usePerson(orgId, userId)
  const { studioOn } = useProductFlags(orgId)
  const isGone = state.status === 'error' && statusOf(state.error) === 404
  const data = state.status === 'ready' ? state.data : null
  const { member = null, signedIn = null, activeOn = null, invitedBy = null, numbers = {} } = data?.person ?? {}
  const word = (column: PeopleColumn): string => t(COLUMN_NAMES.words[column][0])
  const facts: ReadonlyArray<[label: string, value: ReactNode]> = data && member ? [
    [word('role'), roleLabel(member.role)],
    [word('signed_in'), signedIn?.state === 'on' ? formatDay(signedIn.on) : signedIn?.state === 'never' ? t('web.settings.people.never') : data.daysSince ? t('web.settings.people.notSince', { day: formatDay(data.daysSince) }) : '–'],
    [word('way'), signedIn?.state === 'on' && signedIn.by ? t(`web.settings.people.way.${signedIn.by}`) : '–'],
    [word('active'), activeOn ? formatDay(activeOn) : '–'],
    [word('since'), formatDate(member.joinedAt)],
    [word('invited_by'), invitedBy ? invitedBy.name ?? t('web.settings.people.noName') : '–'],
    ...(member.endsOn ? [[word('ends'), formatDay(member.endsOn)] as [string, string]] : []),
    [word('projects'), numberWords(t, 'projects', numbers) ?? '–'],
    [word('looks_after'), numberWords(t, 'looks_after', numbers) ?? '–'],
    [word('tasks'), numberWords(t, 'tasks', numbers) ?? '–'],
  ] : []
  const columns = COLUMNS.filter(([name]) => name !== 'runs' || data?.hasRuns)
  return (
    <SettingsColumn>
      <div className="flex min-w-0 flex-col items-start gap-3" data-people-person-page={data ? userId : isGone ? 'gone' : ''}>
        <ShellLink href={back} className={PROJECT_BACK} data-people-back=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('web.settings.people.person.back')}</ShellLink>
        <SettingsPageHeading title={data ? <span dir="auto" className="wrap-anywhere">{nameOf(t, data.person)}</span> : t('web.settings.people.person.page')}>{member?.email ?? null}</SettingsPageHeading>
      </div>
      {state.status === 'loading' && <p role="status" className="text-label-sm text-secondary">{t('web.shell.loading')}</p>}
      {isGone && <Notice tone="info">{t('web.settings.people.person.gone')}</Notice>}
      {state.status === 'error' && !isGone && (
        <div className="flex flex-col items-start gap-2">
          <ProblemNotice problem={settingsProblem(state.error)} inline />
          <SecondaryButton onClick={reload}>{t('cloud.common.tryAgain')}</SecondaryButton>
        </div>
      )}
      {data && (
        <>
          <dl className={`${CARD} !grid gap-x-8 sm:grid-cols-2 xl:grid-cols-5`} data-people-facts="">
            {facts.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-label-sm text-secondary">{label}</dt><dd className="text-label wrap-anywhere">{value}</dd></div>)}
          </dl>
          <section aria-labelledby="people-months" className={CARD}>
            <h2 id="people-months" className="text-label font-semibold">{t('web.settings.people.person.months', { count: data.months.length, number: formatNumber(data.months.length) })}</h2>
            <div className="grid min-w-0 gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-4">
              {(['tries', 'releases', 'tokens', 'cost'] as const).map((line) => <MonthsLine key={line} name={line} months={data.months} />)}
            </div>
            <div className="relative overflow-x-auto rounded-md border border-border" role="region" aria-labelledby="people-months" tabIndex={0}>
              <table className="w-full border-collapse text-start text-label-sm tabular-nums" data-people-months="">
                <thead className="bg-sunken text-secondary">
                  <tr><th scope="col" className="px-3 py-2 text-start font-medium">{t('web.settings.people.month')}</th>{columns.map(([name]) => <th key={name} scope="col" className="px-3 py-2 text-end font-medium">{t(`web.settings.people.line.${name}`)}</th>)}</tr>
                </thead>
                <tbody>
                  {data.months.toReversed().map((month) => (
                    <tr key={month.month} className="border-t border-border">
                      <th scope="row" className="whitespace-nowrap px-3 py-2 text-start font-normal">{formatMonth(month.month)}</th>
                      {columns.map(([name, words]) => <td key={name} className="px-3 py-2 text-end">{words(month)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
            <Places title={t('web.settings.people.person.projects')} empty={t('web.settings.people.person.projects.none')}>
              {data.projects.map(({ id, title, lastOn }) => (
                <li key={id} className="flex min-w-0 flex-wrap items-baseline gap-x-3 py-2">
                  <Place href={studioOn ? studioProjectPath(orgSlug, id) : null}>{title}</Place>
                  {lastOn && <span className="text-secondary">{t('web.settings.people.person.savedOn', { day: formatDay(lastOn) })}</span>}
                </li>
              ))}
            </Places>
            <Places title={t('web.settings.people.person.agents')} empty={t('web.settings.people.person.agents.none')}>
              {data.agents.map(({ projectId, project, name }) => (
                <li key={`${projectId}:${name}`} className="flex min-w-0 flex-wrap items-baseline gap-x-3 py-2">
                  <Place href={studioOn && projectId !== null ? studioAgentPath(orgSlug, projectId, name) : null}>{name}</Place>
                  {project !== null && <span dir="auto" className="min-w-0 text-secondary wrap-anywhere">{project}</span>}
                </li>
              ))}
            </Places>
          </div>
        </>
      )}
    </SettingsColumn>
  )
}

function Place({ href, children }: { href: string | null; children: string }) {
  if (href === null) return <span dir="auto" className="min-w-0 font-medium wrap-anywhere">{children}</span>
  return <ShellLink href={href} dir="auto" className="min-w-0 font-medium text-accent wrap-anywhere hover:underline pointer-coarse:-my-2 pointer-coarse:py-2">{children}</ShellLink>
}
function Places({ title, empty, children }: { title: string; empty: string; children: ReactNode[] }) {
  return (
    <section className={CARD}>
      <h2 className="text-label font-semibold">{title}</h2>
      {children.length === 0 ? <p className="text-label-sm text-secondary">{empty}</p> : <ul className="divide-y divide-border text-label-sm">{children}</ul>}
    </section>
  )
}
