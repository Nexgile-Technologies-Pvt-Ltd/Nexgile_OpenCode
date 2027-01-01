/**
 * `/o/:orgSlug/studio/access/people/:userId`, for Owners and Admins (FIN-3, docs/agents/project-members.md): what one person sees in Studio and
 * why, what they answer for, which keys act as them, and what to do before they leave. It changes nothing: each thing has a way to where it is
 * changed.
 */
import { useCallback, useEffect, useId, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, type StudioPersonAccess, type StudioPersonProject, type StudioPersonProjects } from '@nexgile/platform-client'
import { useDrawnEachMinute } from '../../shell/use-now'
import { formatDate, formatList, formatNumber, formatRelative } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { settingsPath } from '../../settings/registry'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { LoadingRows } from '../../shell/LoadingState'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { useSession } from '../../shell/session'
import { HANDOVER_FLAG } from '../../specs/handover/model'
import { LINK, MoreButton, Problem } from '../changes/parts'
import { useReadAgain } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../layout'
import { studioAccessPath, studioGroupPath, studioProjectPath, studioRuntimesPath, studioUnitsPath } from '../paths'
import { studioProblem } from '../studio-errors'
import { ACCESS_FLAG, RIGHT, ROLE } from './access-words'
import { AccessStore } from './access-store'
import { Find, useParts } from './AccessPage'
import { ANSWERS_FOR, answersPath, forbiddenOf, mayOf, placeWords, whyWords } from './person-words'
import { useEntryTitle } from '../project/title'

const REFRESH_MS = 30_000
const LIST = 'flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border'
const ITEM = 'min-w-0 px-3 py-2.5 text-label wrap-anywhere sm:px-4'
const SMALL = 'text-label-sm text-secondary'

const projectsOf = ({ projects }: StudioPersonProjects): StudioPersonProject[] => projects

function Projects({ client, orgId, orgSlug, userId, role }: { client: StudioClient; orgId: string; orgSlug: string; userId: string; role: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [q, setQ] = useState('')
  const ask = useCallback((query: { q: string; offset: number }) => client.call('studio.access.personProjects', { params: { orgId, userId }, query }), [client, orgId, userId])
  const { value, error, reading, again, more } = useParts('projects', ask, projectsOf, q)
  usePeriodicRefresh(() => void again(), REFRESH_MS)
  const total = value?.first.total ?? 0
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-person-projects={value ? total : undefined}>
      <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.person.projects.title')}</h2>
      <p className={SMALL}>{t('studio.person.projects.text')}</p>
      {error !== null && <Problem error={error} reading={reading} onRetry={() => void again()} />}
      {!value && error === null && <LoadingRows label={t('studio.home.loading')} />}
      {value && (total > 0 || q !== '') && <Find name="seen" label={t('studio.projects.find')} asked={q} onSearch={setQ} />}
      {value && total === 0 && <p className="py-2 text-label" data-person-sees-none="">{t(q === '' ? 'studio.person.projects.none' : 'studio.projects.foundNone')}</p>}
      {value && total > 0 && (
        <ul role="list" className={LIST}>
          {value.items.map((project) => {
            const forbidden = forbiddenOf(project)
            return (
              <li key={project.id} className="flex min-w-0 flex-col gap-1 px-3 py-3 sm:px-4" data-person-project={project.id}>
                <p className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <ShellLink href={studioProjectPath(orgSlug, project.id, 'members')} dir="auto" className="min-w-0 rounded-sm text-label font-semibold wrap-anywhere hover:text-accent">{written(project.title)}</ShellLink>
                  <span className="text-label-sm font-medium" data-person-may="">{t(RIGHT[mayOf(project)])}</span>
                </p>
                <ul role="list" className={`flex min-w-0 flex-col gap-0.5 ${SMALL}`} aria-label={t('studio.person.why.label', { name: project.title })}>
                  {project.why.map((why, at) => (
                    <li key={at} dir="auto" className="wrap-anywhere" data-person-why={why.kind}>
                      {written(whyWords(t, why))}{why.kind === 'entry' && why.reason && <span dir="auto"> “{written(why.reason)}”</span>}
                    </li>
                  ))}
                </ul>
                {forbidden.length > 0 && <p className={SMALL} data-role-forbids="">{t('studio.access.roleForbids', { role: t(role), rights: formatList(forbidden.map((right) => t(RIGHT[right]))) })}</p>}
              </li>
            )
          })}
        </ul>
      )}
      {value && value.items.length < total && <MoreButton reading={reading} onMore={more} className="self-center">{t('studio.access.more', { number: formatNumber(total - value.items.length) })}</MoreButton>}
    </section>
  )
}

/** The first things of a list, and how many more there are. */
function Things({ name, title, total, shown, children }: { name: string; title: string; total: number; shown: number; children: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  if (total === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-person-things={name}>
      <h3 id={id} className="text-label font-semibold">{title}</h3>
      <ul role="list" aria-labelledby={id} className={LIST}>{children}</ul>
      {total > shown && <p className={SMALL}>{t('studio.person.moreThings', { number: formatNumber(total - shown) })}</p>}
    </div>
  )
}

function Card({ name, title, text, children }: { name: string; title: string; text?: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} data-person-card={name}>
      <h2 id={id} className={SECTION_TITLE}>{title}</h2>
      {text && <p className={SMALL}>{text}</p>}
      {children}
    </section>
  )
}

function About({ access: { person, groups, units, answersFor, onlyManagerOf, keys }, orgId, orgSlug, isMe }: { access: StudioPersonAccess; orgId: string; orgSlug: string; isMe: boolean }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const passesOn = useFlag(HANDOVER_FLAG, orgId)
  /** Each unit once: somebody can look after it by themselves and through a group. */
  const alone = [...new Map(units.items.filter(({ isAlone }) => isAlone).map(({ unit }) => [unit.id, unit])).values()]
  const needs = answersFor.total + onlyManagerOf.total + alone.length
  const way = `${LINK} wrap-anywhere`
  return (
    <>
      <Card name="needs" title={t('studio.person.needs.title')} text={t('studio.person.needs.text')}>
        {needs === 0 && <p className="text-label" data-person-needs-none="">{t('studio.person.needs.none')}</p>}
        <Things name="manages" title={t('studio.person.needs.manages')} total={onlyManagerOf.total} shown={onlyManagerOf.items.length}>
          {onlyManagerOf.items.map(({ id, name }) => <li key={id} className={ITEM}><ShellLink href={studioProjectPath(orgSlug, id, 'members')} dir="auto" className={way}>{written(name)}</ShellLink></li>)}
        </Things>
        <Things name="alone" title={t('studio.person.needs.units')} total={alone.length} shown={alone.length}>
          {alone.map((unit) => <li key={unit.id} className={ITEM}><ShellLink href={studioUnitsPath(orgSlug, unit.id)} dir="auto" className={way}>{written(unit.name)}</ShellLink></li>)}
        </Things>
        <Things name="answers" title={t('studio.person.needs.answers')} total={answersFor.total} shown={answersFor.items.length}>
          {answersFor.items.map((one) => (
            <li key={`${one.kind} ${one.project?.id ?? ''} ${one.id}`} className={ITEM} data-person-answers={one.kind}>
              <ShellLink href={answersPath(orgSlug, one)} dir="auto" className={way}>{written(one.name)}</ShellLink>
              <span className={`block ${SMALL}`}>{t(ANSWERS_FOR[one.kind], { project: written(one.project?.name ?? '') })}</span>
            </li>
          ))}
        </Things>
      </Card>
      <Card name="places" title={t('studio.person.places.title')}>
        {groups.total + units.total === 0 && <p className="text-label" data-person-places-none="">{t('studio.person.places.none')}</p>}
        <Things name="groups" title={t('studio.access.groups.title')} total={groups.total} shown={groups.items.length}>
          {groups.items.map(({ id, kind, name }) => (
            <li key={id} className={ITEM}>
              <ShellLink href={studioGroupPath(orgSlug, id)} dir="auto" className={way}>{written(name)}</ShellLink>
              {kind === 'directory' && <span className={`block ${SMALL}`}>{t('studio.access.groups.directory')}</span>}
            </li>
          ))}
        </Things>
        <Things name="units" title={t('studio.unit.title')} total={units.total} shown={units.items.length}>
          {units.items.map((place) => (
            <li key={`${place.unit.id} ${place.through?.id ?? ''}`} className={ITEM}>
              <ShellLink href={studioUnitsPath(orgSlug, place.unit.id)} dir="auto" className={way}>{written(place.unit.name)}</ShellLink>
              <span dir="auto" className={`block ${SMALL}`}>{written(placeWords(t, place))}</span>
            </li>
          ))}
        </Things>
      </Card>
      <Card name="keys" title={t('studio.person.keys.title')} text={t('studio.person.keys.text')}>
        {keys.total === 0 ? <p className="text-label" data-person-keys-none="">{t('studio.person.keys.none')}</p> : (
          <Things name="keys" title={t('studio.person.keys.work')} total={keys.total} shown={keys.items.length}>
            {keys.items.map(({ id, name, lastUsedAt, endsAt }) => (
              <li key={id} className={ITEM}>
                <span dir="auto" className="font-medium">{written(name)}</span>
                <span className={`block ${SMALL}`}>{lastUsedAt === null ? t('studio.person.keys.never', { date: formatDate(endsAt) }) : t('studio.person.keys.used', { when: formatRelative(lastUsedAt), date: formatDate(endsAt) })}</span>
              </li>
            ))}
          </Things>
        )}
        {keys.total > 0 && <ShellLink href={settingsPath(orgSlug, 'api-tokens')} className={`${LINK} self-start`}>{t('studio.person.keys.open')}</ShellLink>}
      </Card>
      {!isMe && (
        <Card name="leaves" title={t('studio.person.leaves.title')}>
          <ol className="flex min-w-0 list-decimal flex-col gap-2 ps-5 text-label">
            <li>
              {needs === 0 ? t('studio.person.leaves.nothing') : t('studio.person.leaves.first', { count: needs, number: formatNumber(needs) })}
              {passesOn && answersFor.total > 0 && <span data-person-pass-on=""> {t('studio.person.leaves.passOn')}</span>}
            </li>
            <li>{t('studio.person.leaves.members')} <ShellLink href={settingsPath(orgSlug, 'members')} className={LINK} data-person-way="members">{t('studio.person.leaves.openMembers')}</ShellLink></li>
            <li>{t('studio.person.leaves.runtimes')} <ShellLink href={studioRuntimesPath(orgSlug)} className={LINK} data-person-way="runtimes">{t('studio.person.leaves.openRuntimes')}</ShellLink></li>
          </ol>
        </Card>
      )}
    </>
  )
}

function OpenPerson({ userId, client }: { userId: string; client: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const self = useSession().session?.user.id ?? null
  const heading = usePageHeadingFocus()
  const store = useMemo(() => new AccessStore<StudioPersonAccess>(() => client.call('studio.access.person', { params: { orgId: org.orgId, userId } })), [client, org.orgId, userId])
  const { value, error, reading } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const again = useReadAgain(store.read, error)
  useEntryTitle(value && (value.person.name || value.person.email), t('studio.access.org.title'))
  useEffect(() => void store.read(), [store])
  usePeriodicRefresh(() => void store.read(), REFRESH_MS)
  if (error !== null && studioProblem(error).switchedOff) return <FeatureDisabledPage flag={ACCESS_FLAG} />
  const mayManage = !org.personal && memberAllows(org, 'studio.people.manage')
  const isGone = error !== null && studioProblem(error).key === 'studio.errors.gone'
  const person = isGone ? null : (value?.person ?? null)
  const about = person && [person.name ? person.email : '', t(ROLE[person.role]), ...(person.approver ? [t('studio.person.approver')] : []), ...(person.endsAt ? [t('studio.person.until', { date: formatDate(person.endsAt) })] : [])].filter(Boolean)
  return (
    <div className={STUDIO_PAGE} data-studio-person={userId} data-ready={person ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioAccessPath(org.slug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.access.org.title')}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} dir="auto" className={`${PAGE_TITLE} wrap-anywhere`}>{person ? written(person.name || person.email) : t('studio.person.title')}</h1>
          {about && <p className={PAGE_DESCRIPTION} data-person-about="">{about.join(' · ')}</p>}
        </div>
      </header>
      {!mayManage && <Notice tone="info">{t(org.personal ? 'studio.access.personal' : 'studio.errors.notAllowed')}</Notice>}
      {mayManage && isGone && <Notice tone="info"><p data-person-gone="">{t('studio.person.gone')}</p></Notice>}
      {mayManage && error !== null && !isGone && <Problem error={error} reading={reading} onRetry={again} />}
      {mayManage && !value && error === null && <LoadingRows label={t('studio.access.loading')} />}
      {mayManage && person && value && (
        <div className="grid min-w-0 items-start gap-4 sm:gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Projects client={client} orgId={org.orgId} orgSlug={org.slug} userId={userId} role={ROLE[person.role]} />
          <div className="flex min-w-0 flex-col gap-4 sm:gap-6"><About access={value} orgId={org.orgId} orgSlug={org.slug} isMe={userId === self} /></div>
        </div>
      )}
    </div>
  )
}

export default function PersonPage({ userId, client = platform }: { userId: string; client?: StudioClient }) {
  return <OpenPerson key={`${useCurrentOrg().orgId} ${userId}`} userId={userId} client={client} />
}
