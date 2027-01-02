/**
 * `/o/:orgSlug/studio/access`, for Owners and Admins (ORG-1, docs/agents/project-members.md): who sees a new project, the groups that a
 * project can name, and the projects that are shut to them, into which they can let themselves with a reason.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Plus } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import {
  memberAllows, STUDIO_ACCESS_LIMITS as L, type StudioAccessSettings, type StudioGroup, type StudioGroupList, type StudioOnePeople, type StudioOnePerson, type StudioProjectAccessKind, type StudioShutProject, type StudioShutProjects,
} from '@nexgile/platform-client'
import { LookFor } from '@nexgile/ui/look-for'
import { useDrawnEachMinute } from '../../shell/use-now'
import { formatDate, formatList, formatNumber, formatRelative } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useWayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { useTypedSearch } from '../../shell/use-typed-search'
import { LINK, MoreButton, Problem, SaidHere } from '../changes/parts'
import { useReadAgain } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../layout'
import { useOnce } from '../once'
import { studioGroupPath, studioPath, studioPersonPath, studioProjectPath, studioUnitsPath } from '../paths'
import { nameOf } from '../project/name'
import { FIELD, useStep } from '../release/parts'
import { studioProblem } from '../studio-errors'
import { keepUnsent, useUnsentText } from '../unsent'
import { ACCESS_FLAG, accessProblem, ROLE } from './access-words'
import { AccessStore, readParts } from './access-store'
import { LetIn } from './LetIn'
import { Avatar, Refused } from './parts'
import { useWordsInAddress } from '../find-in-address'
import { useKeptMost } from '../kept-place'

const REFRESH_MS = 15_000

/** A list that is read in parts: the parts before stay when it grows, and it is read again as a whole. Other words begin with the first part again. `name`: for whoever comes back to it. */
export function useParts<T extends { total: number }, I>(name: string, ask: (at: { q: string; offset: number }) => Promise<T>, itemsOf: (part: T) => I[], q: string) {
  const [count, setCount] = useKeptMost(name, 1, q, true)
  const store = useMemo(() => new AccessStore(() => readParts((part) => ask({ q, offset: part * L.page }), itemsOf, count)), [ask, itemsOf, q, count])
  const shown = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => void store.read(), [store])
  // What was there stays while more of it, or what other words find, is on its way
  const kept = useRef<typeof shown.value>(null)
  if (shown.value) kept.current = shown.value
  return { ...shown, value: shown.value ?? kept.current, again: useReadAgain(store.read, shown.error), more: () => setCount(count + 1) }
}

function NewProjects({ client, orgId, store }: { client: StudioClient; orgId: string; store: AccessStore<StudioAccessSettings> }) {
  const { t } = useTranslation()
  const id = useId()
  const { value, error, reading } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const again = useReadAgain(store.read, error)
  const { busy, error: refused, run } = useStep(() => void store.read(), accessProblem)
  const [isSaved, setIsSaved] = useState(false)
  /** Pressed, and not answered yet: the mark stands there at once. */
  const [chosen, setChosen] = useState<StudioProjectAccessKind | null>(null)
  const choose = (newProjects: StudioProjectAccessKind) => {
    if (busy !== null) return
    setIsSaved(false)
    setChosen(newProjects)
    void run('settings', async () => {
      await store.act(() => client.call('studio.access.updateSettings', { params: { orgId }, body: { newProjects } }))
      setIsSaved(true)
    }).then(() => setChosen(null))
  }
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-access-new-projects={value?.newProjects}>
      <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.access.newProjects.title')}</h2>
      <p id={`${id}-text`} className="text-label-sm text-secondary">{t('studio.access.newProjects.text')}</p>
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {!value && error === null && <LoadingRows label={t('studio.access.loading')} />}
      {value && (
        <fieldset className="flex min-w-0 flex-col gap-2" aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`} aria-busy={busy !== null || undefined}>
          {(['everyone', 'people'] as const).map((one) => (
            <label key={one} className="flex min-h-10 min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3 text-label-sm hover:bg-fill-hover has-checked:border-accent has-checked:bg-fill-selected has-focus-visible:ring-2 has-focus-visible:ring-accent">
              <input type="radio" name={`${id}-new`} value={one} checked={(chosen ?? value.newProjects) === one} onChange={() => choose(one)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] outline-none" />
              <span className="min-w-0 wrap-anywhere">{t(one === 'everyone' ? 'studio.access.newProjects.everyone' : 'studio.access.newProjects.people')}</span>
            </label>
          ))}
        </fieldset>
      )}
      <Refused error={refused} />
      <SaidHere isResult>{isSaved && <p className="text-label-sm" data-access-saved="">{t('studio.access.newProjects.saved')}</p>}</SaidHere>
    </section>
  )
}

export function Find({ label, asked, onSearch, name }: { label: string; asked: string; onSearch(words: string): void; name: string }) {
  const id = useId()
  const [words, setWords] = useTypedSearch(asked, onSearch)
  return (
    <div role="search" aria-labelledby={`${id}-what`} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <label id={`${id}-what`} htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <LookFor id={id} dir="auto" maxLength={L.query} value={words} onLook={setWords} className={`${FIELD} h-9 min-w-0 flex-1 basis-48 text-label-sm`} {...{ [`data-find-${name}`]: '' }} />
    </div>
  )
}

const projectsOf = ({ projects }: StudioShutProjects): StudioShutProject[] => projects

function Shut({ client, orgId, orgSlug }: { client: StudioClient; orgId: string; orgSlug: string }) {
  useDrawnEachMinute()
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const id = useId()
  const [q, setQ] = useWordsInAddress('project')
  const ask = useCallback((query: { q: string; offset: number }) => client.call('studio.access.shut', { params: { orgId }, query }), [client, orgId])
  const { value, error, reading, again, more } = useParts('projects', ask, projectsOf, q)
  const [wanted, setWanted] = useState<StudioShutProject | null>(null)
  usePeriodicRefresh(() => { if (wanted === null) again() }, REFRESH_MS)
  const isNone = value !== null && value.first.total === 0
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-access-shut={value?.first.total}>
      <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.access.shut.title')}</h2>
      <p className="text-label-sm text-secondary">{t('studio.access.shut.text')}</p>
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {!value && error === null && <LoadingRows label={t('studio.home.loading')} />}
      {value && (!isNone || q !== '') && <Find name="shut" label={t('studio.projects.find')} asked={q} onSearch={setQ} />}
      {isNone && <p className="py-2 text-label" data-shut-none="">{t(q === '' ? 'studio.access.shut.none' : 'studio.projects.foundNone')}</p>}
      {value && !isNone && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
          {value.items.map((project) => (
            <li key={project.id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-3 py-3 sm:px-4" data-shut-project={project.id}>
              <div className="min-w-0 flex-1 basis-56 space-y-0.5">
                <p dir="auto" className="text-label font-semibold wrap-anywhere">{written(project.title)}</p>
                <p className="text-label-sm text-secondary wrap-anywhere">
                  {project.managers.length === 0 ? t('studio.access.shut.nobody') : t('studio.access.shut.managers', { names: formatList(project.managers) })}
                  {' · '}{project.deletedAt === null ? t('studio.projects.changed', { when: formatRelative(project.updatedAt) }) : t('studio.access.shut.deleted', { date: formatDate(project.deletedAt) })}
                </p>
              </div>
              <SecondaryButton onClick={() => setWanted(project)} aria-label={t('studio.access.letIn.into', { name: project.title })} data-let-in="">{t('studio.access.letIn.button')}</SecondaryButton>
            </li>
          ))}
        </ul>
      )}
      {value && value.items.length < value.first.total && <MoreButton reading={reading} onMore={more} className="self-center">{t('studio.access.more', { number: formatNumber(value.first.total - value.items.length) })}</MoreButton>}
      {wanted && <LetIn client={client} orgId={orgId} project={wanted} onClose={() => setWanted(null)} onRefused={again} onDone={() => leadOn(studioProjectPath(orgSlug, wanted.id, 'members'))} />}
    </section>
  )
}

const groupsOf = ({ groups }: StudioGroupList): StudioGroup[] => groups

/** What somebody typed about a group, or about a new one of an organisation, and did not send. */
const groupWords = (of: string) => ({ name: `group.${of}.name`, description: `group.${of}.description` })
export const forgetGroupWords = (of: string): void => Object.values(groupWords(of)).forEach((place) => keepUnsent(place, null))

/** `of`: the group, or the organisation of a new one. */
export function GroupDialog({ group, of, busy, error, onSend, onClose }: { group: Pick<StudioGroup, 'name' | 'description'> | null; of: string; busy: boolean; error: unknown; onSend(about: { name: string; description: string }): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useUnsentText(groupWords(of).name, group?.name)
  const [description, setDescription] = useUnsentText(groupWords(of).description, group?.description)
  const [isMissing, setIsMissing] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const close = () => { forgetGroupWords(of); onClose() }
  const send = () => {
    const about = { name: nameOf(name), description: nameOf(description) }
    setIsMissing(about.name === '')
    if (about.name === '') field.current?.focus()
    else onSend(about)
  }
  return (
    <SettingsDialog
      name="studio-group" title={t(group ? 'studio.access.groups.change' : 'studio.access.groups.new')} wide busy={busy} onClose={close} onSubmit={send}
      actions={<><SecondaryButton onClick={close} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{t(group ? 'studio.project.about.save' : 'studio.access.groups.make')}</PrimaryButton></>}
    >
      <TextField
        ref={field} id={`${id}-name`} label={t('studio.access.groups.name')} value={name} maxLength={L.groupName} dir="auto" autoFocus autoComplete="off" disabled={busy} error={isMissing ? t('studio.access.groups.nameMissing') : null}
        onChange={(event) => { setName(event.target.value); setIsMissing(false) }} data-group-name=""
      />
      <TextField id={`${id}-description`} label={t('studio.access.groups.description')} hint={t('studio.access.groups.descriptionHint')} value={description} maxLength={L.groupDescription} dir="auto" autoComplete="off" disabled={busy} onChange={(event) => setDescription(event.target.value)} data-group-description="" />
      <Refused error={error} />
    </SettingsDialog>
  )
}

function Groups({ client, orgId, orgSlug }: { client: StudioClient; orgId: string; orgSlug: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [q, setQ] = useWordsInAddress('group')
  const ask = useCallback((query: { q: string; offset: number }) => client.call('studio.groups.list', { params: { orgId }, query }), [client, orgId])
  const { value, error, reading, again, more } = useParts('groups', ask, groupsOf, q)
  usePeriodicRefresh(again, REFRESH_MS)
  const [isMaking, setIsMaking] = useState(false)
  const once = useOnce()
  const { busy, error: refused, run } = useStep(undefined, accessProblem)
  const isNone = value !== null && value.first.total === 0
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-access-groups={value?.first.total}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.access.groups.title')}</h2>
        <SecondaryButton onClick={() => setIsMaking(true)} className="inline-flex items-center gap-1.5" data-group-new=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.access.groups.new')}</SecondaryButton>
      </div>
      <p className="text-label-sm text-secondary">{t('studio.access.groups.text')}</p>
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {!value && error === null && <LoadingRows label={t('studio.access.loading')} />}
      {value && (!isNone || q !== '') && <Find name="group" label={t('studio.access.groups.find')} asked={q} onSearch={setQ} />}
      {isNone && <p className="py-2 text-label" data-groups-none="">{t(q === '' ? 'studio.access.groups.none' : 'studio.access.groups.foundNone')}</p>}
      {value && !isNone && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
          {value.items.map(({ id: groupId, name, description, people, projects, fromDirectory }) => (
            <li key={groupId} className="group relative flex min-w-0 items-start gap-3 px-3 py-3 first:rounded-t-lg last:rounded-b-lg focus-within:bg-accent-tint hover:bg-sunken sm:px-4" data-group-row={groupId}>
              <Avatar name={name} isGroup />
              <div className="min-w-0 flex-1 space-y-0.5">
                <ShellLink href={studioGroupPath(orgSlug, groupId)} dir="auto" className="block text-label font-semibold wrap-anywhere after:absolute after:inset-0 group-hover:text-accent">{written(name)}</ShellLink>
                {description && <p dir="auto" className="line-clamp-2 text-label-sm wrap-anywhere">{written(description)}</p>}
                <p className="text-label-sm text-secondary">
                  {[t('studio.access.groups.people', { count: people, number: formatNumber(people) }), t('studio.access.groups.projects', { count: projects, number: formatNumber(projects) }), ...(fromDirectory ? [t('studio.access.groups.directory')] : [])].join(' · ')}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {value && value.items.length < value.first.total && <MoreButton reading={reading} onMore={more} className="self-center">{t('studio.access.more', { number: formatNumber(value.first.total - value.items.length) })}</MoreButton>}
      {isMaking && (
        <GroupDialog
          group={null} of={orgId} busy={busy !== null} error={refused} onClose={() => setIsMaking(false)}
          onSend={(body) => void run('group', async ({ isThere }) => {
            const { group } = await once(body, (idempotencyKey) => client.call('studio.groups.create', { params: { orgId }, body }, { idempotencyKey }))
            forgetGroupWords(orgId)
            if (isThere()) navigateShell(studioGroupPath(orgSlug, group.id))
          })}
        />
      )}
    </section>
  )
}

const peopleOf = ({ people }: StudioOnePeople): StudioOnePerson[] => people
/** So many people stand there before somebody writes a name. With more, the list waits for one. */
const FEW_PEOPLE = 8

/** Somebody by name or address, for the page that says what they see and why (FIN-3). */
function OnePerson({ client, orgId, orgSlug }: { client: StudioClient; orgId: string; orgSlug: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [q, setQ] = useWordsInAddress('person')
  const ask = useCallback((query: { q: string; offset: number }) => client.call('studio.access.people', { params: { orgId }, query }), [client, orgId])
  const { value, error, reading, again, more } = useParts('people', ask, peopleOf, q)
  usePeriodicRefresh(again, REFRESH_MS)
  const total = value?.first.total ?? 0
  const isShown = value !== null && total > 0 && (q !== '' || total <= FEW_PEOPLE)
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-access-person={value ? total : undefined}>
      <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.person.find.title')}</h2>
      <p className="text-label-sm text-secondary">{t('studio.person.find.text')}</p>
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {!value && error === null && <LoadingRows label={t('studio.access.loading')} />}
      {value && <Find name="somebody" label={t('studio.person.find.label')} asked={q} onSearch={setQ} />}
      {value && total === 0 && <p className="py-2 text-label" data-person-none="">{t('studio.person.find.none')}</p>}
      {value && total > 0 && !isShown && <p className="text-label-sm text-secondary">{t('studio.person.find.write')}</p>}
      {isShown && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
          {value.items.map(({ id: userId, name, email, role }) => (
            <li key={userId} className="group relative flex min-w-0 items-start gap-3 px-3 py-2.5 first:rounded-t-lg last:rounded-b-lg focus-within:bg-accent-tint hover:bg-sunken sm:px-4" data-person-row={userId}>
              <Avatar name={name || email} />
              <div className="min-w-0 flex-1">
                <ShellLink href={studioPersonPath(orgSlug, userId)} dir="auto" className="block text-label font-semibold wrap-anywhere after:absolute after:inset-0 group-hover:text-accent">{written(name || email)}</ShellLink>
                <p className="text-label-sm text-secondary wrap-anywhere">{[...(name ? [email] : []), t(ROLE[role])].join(' · ')}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {isShown && value.items.length < total && <MoreButton reading={reading} onMore={more} className="self-center">{t('studio.access.more', { number: formatNumber(total - value.items.length) })}</MoreButton>}
    </section>
  )
}

/** The way to the units of the organisation (ORG-3): from here an Owner or Admin makes the first one. */
function Units({ orgSlug }: { orgSlug: string }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-access-units="">
      <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.unit.title')}</h2>
      <p className="text-label-sm text-secondary">{t('studio.unit.about')}</p>
      <ShellLink href={studioUnitsPath(orgSlug)} className={`${LINK} self-start text-label-sm`}>{t('studio.unit.open')}</ShellLink>
    </section>
  )
}

export function OpenAccess({ client }: { client: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.access.org.title')
  const settings = useMemo(() => new AccessStore<StudioAccessSettings>(() => client.call('studio.access.settings', { params: { orgId: org.orgId } })), [client, org.orgId])
  const { error } = useSyncExternalStore(settings.subscribe, settings.getSnapshot, settings.getSnapshot)
  useEffect(() => void settings.read(), [settings])
  // Somebody else may choose the other one, or turn the switch of the page off
  usePeriodicRefresh(() => void settings.read(), REFRESH_MS)
  if (error !== null && studioProblem(error).switchedOff) return <FeatureDisabledPage flag={ACCESS_FLAG} />
  const mayManage = !org.personal && memberAllows(org, 'studio.people.manage')
  return (
    <div className={STUDIO_PAGE} data-studio-access="" data-ready="">
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioPath(org.slug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.project.back')}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.access.org.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.access.org.intro')}</p>
        </div>
      </header>
      {!mayManage && <Notice tone="info">{t(org.personal ? 'studio.access.personal' : 'studio.errors.notAllowed')}</Notice>}
      {mayManage && (
        <div className="grid min-w-0 items-start gap-4 sm:gap-6 xl:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
            <NewProjects client={client} orgId={org.orgId} store={settings} />
            <OnePerson client={client} orgId={org.orgId} orgSlug={org.slug} />
            <Shut client={client} orgId={org.orgId} orgSlug={org.slug} />
          </div>
          <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
            <Groups client={client} orgId={org.orgId} orgSlug={org.slug} />
            <Units orgSlug={org.slug} />
          </div>
        </div>
      )}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function AccessPage({ client = platform }: { client?: StudioClient }) {
  return <OpenAccess key={useCurrentOrg().orgId} client={client} />
}
