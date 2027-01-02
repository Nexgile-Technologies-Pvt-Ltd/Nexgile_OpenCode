/**
 * New workspace, `/o/:orgSlug/agents/new` (WEB-04 step 3): one page in two steps, announced as "Step 1 of 2" and
 * "Step 2 of 2".
 *
 * 1. Repositories: the organisation's Git accounts (`git.installations.list`: GitHub App installations and connections
 *    of other hosts, each with its host's name once there is one that is not on GitHub). With none, owners and admins
 *    install the App (`git.install`, same tab) or go to Settings, Git, for another host; others see "Ask an owner or admin of <org> …" with Copy link.
 *    With installations: one installation at a time (account login and initials, no image), its repositories
 *    searchable (server `query`, 300 ms after typing), paged ("Load more"), archived ones hidden, 1 to 5 chosen as
 *    checkboxes (the first chosen is the main repository). "Add or change repositories on GitHub" (`git.install`; for an
 *    account of another host the link to Settings, Git) and "Refresh list" (`repositories.sync`). A suspended installation says so, with the way to fix it. Uploaded code the
 *    person may take (RPO-17) is chosen beside them, also without an installation (`UploadedCodeChoice.tsx`).
 * 2. Name (defaults to the first repository's name), time zone (preset to the browser's), size, and for an organisation
 *    with machines of its own where it runs (MCH-9), then Create: one `workspaces.create` per click with the page's `Idempotency-Key`, then the workspace's page.
 *
 * Opened with `?repository=owner/name&returnTo=<path>` (HND-02's Run in cloud dialog), the repository is chosen when
 * the organisation has it, and Create and Cancel go back to that page (Create adds `workspace=<id>`).
 *
 * The rules are in `new-workspace.ts`; names other people chose are React text (`nameProps`).
 */
import { serverNow } from '../../server-clock'
import { LoadingStatus } from '../../shell/LoadingState'
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderGit2, Github, LockKeyhole, RefreshCw, Search, Settings2, X, type LucideIcon } from 'lucide-react'
import { createIdempotencyKey, WORKSPACE_REPOSITORIES_MAX, type GitInstallation, type MachineSystem, type Repository, type ResourceClassName } from '@nexgile/platform-client'
import { browserPage } from '../../host/page'
import { useErrorSummary } from '../../pages/error-summary'
import { Notice, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton, TextField } from '../../pages/page-parts'
import { suspendedFixUrl } from '../../settings/pages/git-model'
import { apart, nameProps } from '../../shell/display'
import { hostNameKey } from '../../shell/git-host-name'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { relayProblem } from '../../shell/relay-state'
import { navigateShell, wayFromHere } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { agentsProblem, QUOTA_SIZE_KEY, type AgentsProblem } from './agents-errors'
import { agentsPath, canCreateWorkspace, canInstallApp, gitSettingsPath, workspacePath } from './agents-model'
import { ProblemNotice } from './ProblemNotice'
import { useNoneWords } from '../repository-rights/my-rights'
import { RightsNote } from '../repository-rights/RightsNote'
import { CopyLinkButton } from './CopyLinkButton'
import { RequestError } from '../../notifications/RequestError'
import { formatList, zoneName } from '../../format'
import { InstallButton, isAppNotConfigured } from './InstallButton'
import { UploadedCodeChoice, uploadAsRepository, useWorkspaceUploads } from './UploadedCodeChoice'
import {
  accountHosts,
  accountInitials,
  accountsLabelKey,
  checkWorkspaceName,
  firstAccount,
  NAME_FAULT_KEYS,
  afterCreatePath,
  changedOnGitHub,
  nameAfterSelection,
  NewWorkspaceForm,
  newWorkspaceRequest,
  presetTimeZone,
  RepositoryBrowser,
  RepositorySelection,
  signInRefused,
  requestedRepository,
  timeZoneChoices,
  type CreateProblem,
  type NameState,
  type WorkspaceRepository,
} from './new-workspace'
import { markAnswered } from './timezone-notice'
import { sizeOptions } from './workspace-settings'
import { ChosenEnvironment } from './WorkspaceEnvironment'
import { useEnvironmentChoice } from './workspace-environment'
import { askedPlace, cardsAt, isChoice, NO_PLACES, placeName, placeOf, placeSays, placeValue, SYSTEM_NAME_KEYS, useWorkspacePlaces } from './workspace-places'
import { Choice } from './WorkspaceSettingsDialog'
import { workspacesStoreFor, type AgentsClient } from './workspaces-store'

const SETUP_PANEL = 'rounded-2xl border border-border bg-raised shadow-lift-1'
const SETUP_SECTION = 'flex min-w-0 flex-col gap-3 px-4 py-4 sm:px-6'
const ACTION_SIZE = 'min-h-11 rounded-[0.625rem]'
const FIELD_SIZE = 'min-h-11 w-full rounded-[0.625rem] [&:not([aria-invalid=true])]:border-[color:var(--border-control)]'

function StepHeading({ id, title, icon: Icon }: { id: string; title: string; icon: LucideIcon }) {
  return (
    <h2 id={id} className="flex items-center gap-3 text-lg font-semibold tracking-tight">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-tint text-accent max-[16rem]:hidden" aria-hidden="true">
        <Icon className="size-[18px]" />
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
    </h2>
  )
}

/** Type-ahead in a list of checkboxes: a printable key moves the focus to the next one whose label starts with it. */
function useTypeAhead() {
  const typed = useRef({ text: '', at: 0 })
  return (event: KeyboardEvent<HTMLElement>) => {
    if (event.key.length !== 1 || event.key === ' ' || event.ctrlKey || event.metaKey || event.altKey) return
    const now = Date.now()
    typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : '') + event.key.toLowerCase(), at: now }
    const boxes = [...event.currentTarget.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:not(:disabled)')]
    const start = Math.max(0, boxes.indexOf(document.activeElement as HTMLInputElement))
    const order = [...boxes.slice(start + (typed.current.text.length === 1 ? 1 : 0)), ...boxes.slice(0, start + 1)]
    const match = order.find(box => (box.dataset.typeahead ?? '').startsWith(typed.current.text))
    if (match) {
      event.preventDefault()
      match.focus()
    }
  }
}

function InstallationPicker({ installations, current, onPick }: { installations: GitInstallation[]; current: string | null; onPick(id: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const hosts = accountHosts(installations)
  return (
    <fieldset className="min-w-0">
      <legend id={id} className="mb-1 text-label-sm font-medium">{t(accountsLabelKey(installations))}</legend>
      <div className="flex flex-wrap gap-2">
        {installations.map(inst => (
          <label
            key={inst.id}
            className={`flex min-h-11 max-w-full cursor-pointer flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-label-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${current === inst.id ? 'border-accent/40 bg-accent-tint' : 'border-border bg-background hover:bg-sunken'}`}
          >
            <input type="radio" name={`${id}-installation`} value={inst.id} checked={current === inst.id} onChange={() => onPick(inst.id)} className="sr-only" />
            <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-foreground/10 text-caption font-semibold">{accountInitials(inst.accountLogin)}</span>
            <span className="min-w-0 font-semibold [overflow-wrap:anywhere]" {...nameProps(inst.accountLogin)} />
            {hosts.get(inst.id) && <span className="text-muted-foreground" data-account-host="">{t(hosts.get(inst.id) ?? '')}</span>}
            {inst.suspended && <span className="text-destructive">{t('cloud.github.suspended')}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function RepositoryList({
  orgId,
  browser,
  provider,
  selection,
  onToggle,
}: {
  orgId: string
  browser: RepositoryBrowser
  /** The host of the chosen account. */
  provider: GitInstallation['provider'] | undefined
  selection: RepositorySelection
  onToggle(repo: Repository): void
}) {
  const { t } = useTranslation()
  const snap = useSyncExternalStore(browser.subscribe, browser.getSnapshot, browser.getSnapshot)
  const typeAhead = useTypeAhead()
  const id = useId()
  const forThem = useNoneWords(orgId)
  const isSyncing = snap.waitingForSync && !forThem
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t('cloud.newWorkspace.search.label')}</label>
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            id={`${id}-search`}
            type="search"
            value={snap.query}
            maxLength={100}
            autoComplete="off"
            spellCheck={false}
            onChange={event => browser.search(event.target.value)}
            className={`${FIELD_SIZE} border bg-background ps-10 pe-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent`}
          />
        </div>
      </div>
      {selection.full && <p id={`${id}-max`} className="text-label-sm text-foreground/70">{t('cloud.newWorkspace.maxRepositories', { max: WORKSPACE_REPOSITORIES_MAX })}</p>}
      {snap.status === 'loading' && <LoadingStatus>{t('cloud.newWorkspace.repositories.loading')}</LoadingStatus>}
      {snap.status === 'error' && snap.problem && (
        <div className="flex flex-col items-start gap-2">
          <Notice>{t(snap.problem.key, snap.problem.values)}</Notice>
          <SecondaryButton onClick={() => void browser.reload()}>{t('cloud.common.retry')}</SecondaryButton>
        </div>
      )}
      {isSyncing && <p role="status" className="text-label-sm text-foreground/70">{t('cloud.newWorkspace.repositories.syncing', { host: t(hostNameKey(provider)) })}</p>}
      {snap.status === 'ready' && snap.items.length === 0 && !isSyncing && (
        <p className="text-label-sm text-foreground/70">{snap.query.trim() ? t('cloud.newWorkspace.repositories.noMatch') : forThem ? t(forThem.sentence) : t(provider === undefined || provider === 'github' ? 'cloud.newWorkspace.repositories.none' : 'cloud.newWorkspace.repositories.noneOther')}</p>
      )}
      {snap.items.length > 0 && (
        <div role="group" aria-labelledby={`${id}-list`} onKeyDown={typeAhead} className="flex max-h-80 flex-col overflow-y-auto rounded-xl border border-border bg-background" data-repository-list>
          <span id={`${id}-list`} className="sr-only">{t('cloud.newWorkspace.repositories.listLabel')}</span>
          {snap.items.map((repo) => {
            const locked = selection.locked(repo.id)
            const checked = selection.has(repo.id)
            return (
              <label key={repo.id} className={`flex min-h-12 shrink-0 items-center gap-3 border-b border-border px-3 py-2.5 text-label-sm last:border-b-0 sm:px-4 ${checked ? 'cursor-pointer bg-accent-tint' : locked ? 'opacity-60' : 'cursor-pointer hover:bg-sunken'}`}>
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-accent-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  checked={checked}
                  disabled={locked}
                  aria-describedby={locked ? `${id}-max` : undefined}
                  data-typeahead={repo.fullName.slice(repo.fullName.indexOf('/') + 1).toLowerCase()}
                  onChange={() => onToggle(repo)}
                />
                <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]" {...nameProps(repo.fullName)} />
                {repo.private && (
                  <span className="inline-flex max-w-24 items-center gap-1 rounded-md bg-sunken px-2 py-0.5 text-caption text-secondary [overflow-wrap:anywhere]">
                    <LockKeyhole aria-hidden="true" className="size-3 shrink-0 max-[16rem]:hidden" />
                    {t('cloud.newWorkspace.repositories.private')}
                  </span>
                )}
              </label>
            )
          })}
        </div>
      )}
      {snap.problem && snap.status === 'ready' && <RequestError problem={snap.problem} />}
      {snap.more && (
        <SecondaryButton className="self-start" disabled={snap.loadingMore} onClick={() => void browser.loadMore()}>
          {snap.loadingMore ? t('cloud.newWorkspace.repositories.loadingMore') : t('cloud.newWorkspace.repositories.loadMore')}
        </SecondaryButton>
      )}
    </div>
  )
}

function ChosenList({ selection, onRemove }: { selection: RepositorySelection; onRemove(repo: WorkspaceRepository): void }) {
  const { t } = useTranslation()
  const heading = useId()
  return (
    <section aria-labelledby={heading} className="grid min-w-0 gap-3 rounded-xl border border-border bg-sunken p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={heading} className="text-label font-semibold">{t('cloud.newWorkspace.chosen.heading')}</h3>
        <p role="status" className="rounded-md border border-border bg-raised px-2 py-0.5 text-caption font-medium text-secondary tabular-nums">
          {t('cloud.newWorkspace.chosen.count', { chosen: selection.size, max: WORKSPACE_REPOSITORIES_MAX })}
        </p>
      </div>
      {selection.size === 0 ? (
        <p className="text-label-sm text-secondary">{t('cloud.newWorkspace.chosen.none')}</p>
      ) : (
        <>
          <ol className="divide-y divide-border rounded-lg border border-border bg-raised" data-chosen>
            {selection.items.map((repo, index) => (
              <li key={repo.id} className="flex min-h-12 items-center gap-2 p-1.5 ps-3 text-label-sm">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  <span className="min-w-0 font-medium [overflow-wrap:anywhere]" {...nameProps(repo.fullName)} />
                  {index === 0 && <span className="rounded-full bg-accent-tint px-2 py-0.5 text-caption font-medium text-accent">{t('cloud.newWorkspace.chosen.main')}</span>}
                </div>
                <button
                  type="button"
                  className="grid size-11 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-focus"
                  onClick={() => onRemove(repo)}
                  aria-label={t('cloud.newWorkspace.chosen.remove', { name: repo.fullName })}
                  title={t('cloud.newWorkspace.chosen.removeShort')}
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              </li>
            ))}
          </ol>
          <p className="text-label-sm text-secondary">{t('cloud.newWorkspace.chosen.hint')}</p>
        </>
      )}
    </section>
  )
}

export default function NewWorkspacePage(props: ShellPageProps & { client?: AgentsClient }) {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const org = useCurrentOrg()
  const client = props.client ?? platform
  const id = useId()
  const mayCreate = canCreateWorkspace(org)
  const mayInstall = canInstallApp(org)

  const [installations, setInstallations] = useState<GitInstallation[] | null>(null)
  const [loadProblem, setLoadProblem] = useState<AgentsProblem | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [current, setCurrent] = useState<string | null>(null)
  const [selection, setSelection] = useState(() => new RepositorySelection())
  const chosenRef = useRef(selection)
  chosenRef.current = selection
  const [name, setName] = useState<NameState>({ value: '', edited: false })
  const [nameTouched, setNameTouched] = useState(false)
  const preset = useMemo(() => presetTimeZone(), [])
  const zones = useMemo(() => timeZoneChoices(preset), [preset])
  const [timeZone, setTimeZone] = useState(preset)
  const [size, setSize] = useState<ResourceClassName>('small')
  const [system, setSystem] = useState<MachineSystem>('linux')
  const places = useWorkspacePlaces(client, org.orgId, mayCreate, useMemo(() => ({ repositoryIds: selection.items.map(r => r.id) }), [selection]), size, system)
  // MCH-11: the last machine with that system went away for good
  if (system !== 'linux' && places !== NO_PLACES && !places.systems?.includes(system)) setSystem('linux')
  const [pickedPlace, setPickedPlace] = useState<string | null>(null)
  const place = isChoice(places) ? placeOf(places.items, pickedPlace) : null
  const placeSaid = place && placeSays(place, places.rule)
  const cards = cardsAt(places, place)
  const environment = useEnvironmentChoice(client, org.orgId, useMemo(() => selection.items.map(r => r.id), [selection]), mayCreate)
  // the last card went while the form was open: what was chosen stays in the list, and the page says that it cannot be had
  const isCardGone = size === 'gpu' && cards.length === 0 && !placeSaid?.error && !places.conflict
  const [form] = useState(() => new NewWorkspaceForm({ client, orgId: org.orgId, newKey: createIdempotencyKey, clock: { preset, onChosen: workspaceId => markAnswered(browserPage(), workspaceId) } }))
  const [creating, setCreating] = useState(false)
  const [problem, setProblem] = useState<CreateProblem | null>(null)
  const [syncNote, setSyncNote] = useState<AgentsProblem | null>(null)
  const [browser] = useState(() => new RepositoryBrowser({ client, orgId: org.orgId }))
  const [request] = useState(() => newWorkspaceRequest(typeof window === 'undefined' ? '' : window.location.search))
  const backPath = request.returnTo ?? agentsPath(org.slug)
  const uploads = useWorkspaceUploads(client, org.orgId, mayCreate)
  const hasUploads = (uploads.items?.length ?? 0) > 0

  useEffect(() => () => browser.dispose(), [browser])

  // `?repository=owner/name`: chosen once the installations are read, on its installation (nothing happens when the
  // organisation does not have it, or the person chose something first)
  const preselected = useRef(false)
  const loaded = installations !== null
  useEffect(() => {
    const wanted = request.repository
    if (!mayCreate || !wanted || !loaded) return
    let live = true
    client.call('repositories.list', { params: { orgId: org.orgId }, query: { query: wanted, limit: 100 } }).then(
      (page) => {
        const repo = requestedRepository(page.items, wanted)
        if (!live || !repo || preselected.current || chosenRef.current.size > 0) return
        preselected.current = true
        const next = chosenRef.current.toggle(repo)
        setSelection(next)
        setName(name => nameAfterSelection(name, next))
        setCurrent(repo.installationId)
        void browser.selectInstallation(repo.installationId)
      },
      () => undefined,
    )
    return () => { live = false }
  }, [client, org.orgId, mayCreate, request.repository, loaded, browser])

  // the same for uploaded code, which is in no installation
  useEffect(() => {
    const wanted = request.repository?.toLowerCase()
    const upload = uploads.items?.find(u => u.fullName.toLowerCase() === wanted)
    if (!upload || preselected.current || chosenRef.current.size > 0) return
    preselected.current = true
    const next = chosenRef.current.toggle(uploadAsRepository(upload))
    setSelection(next)
    setName(name => nameAfterSelection(name, next))
  }, [request.repository, uploads.items])

  // A 429 holds Create for its Retry-After: show the page again when the wait is over
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!problem?.retryAfterSeconds) return
    const timer = setTimeout(() => setTick(n => n + 1), problem.retryAfterSeconds * 1000 + 50)
    return () => clearTimeout(timer)
  }, [problem])

  useEffect(() => {
    if (!mayCreate) return
    let live = true
    setLoadProblem(null)
    client.call('git.installations.list', { params: { orgId: org.orgId } }).then(
      (answer) => {
        if (!live) return
        setInstallations(answer.items)
        const first = firstAccount(answer.items)
        if (first) {
          setCurrent(first.id)
          void browser.selectInstallation(first.id, first.createdAt)
        }
      },
      (error) => {
        const found = agentsProblem(error)
        if (live && !found.silent) setLoadProblem(found)
      },
    )
    return () => { live = false }
  }, [client, org.orgId, attempt, mayCreate, browser])

  const toggle = (repo: WorkspaceRepository) => {
    const next = selection.toggle(repo)
    setSelection(next)
    setName(nameAfterSelection(name, next))
    // a rule about these repositories, or about no field at all, was said of the ones before
    if (problem && (!problem.field || problem.field === 'repositories')) setProblem(null)
  }

  const nameFault = checkWorkspaceName(name.value)
  const nameRef = useRef<HTMLInputElement>(null)
  const timeZoneRef = useRef<HTMLSelectElement>(null)
  const held = form.heldSeconds() > 0
  const ready = selection.size > 0 && !nameFault && !creating && !held && !placeSaid?.error && !places.conflict && !isCardGone

  async function create() {
    const leadOn = wayFromHere()
    if (!ready) {
      setNameTouched(true)
      // WEB-12: a name in error takes the focus, under the summary
      if (nameFault && !creating) {
        errors.show()
        nameRef.current?.focus()
      }
      return
    }
    setCreating(true)
    setProblem(null)
    const outcome = await form.submit({ name: name.value, repositories: selection.items, timeZone, size, ...(place ? { place: askedPlace(place) } : {}), ...(system === 'linux' ? {} : { system }) })
    // A second click while the first create is in flight: the first one's answer settles the page
    if (outcome.kind === 'busy') return
    if (outcome.kind === 'created') {
      workspacesStoreFor(org.orgId).upsert(outcome.workspace)
      leadOn(afterCreatePath(request.returnTo, outcome.workspace.id, workspacePath(org.slug, outcome.workspace.id)))
      return
    }
    if (outcome.kind === 'failed') setProblem(outcome.problem)
    if (outcome.kind === 'invalid') setNameTouched(true)
    setCreating(false)
    const field = outcome.kind === 'invalid' ? 'name' : outcome.kind === 'failed' ? outcome.problem.field : undefined
    if (field === 'name' || field === 'timeZone') {
      errors.show()
      ;(field === 'name' ? nameRef : timeZoneRef).current?.focus()
    }
  }

  async function refreshList() {
    setSyncNote(null)
    try {
      await client.call('repositories.sync', { params: { orgId: org.orgId }, body: current ? { installationId: current } : {} }, { idempotencyKey: createIdempotencyKey() })
      const queued: AgentsProblem = { key: 'cloud.newWorkspace.refresh.queued', values: { host: t(hostNameKey(installations?.find(i => i.id === current)?.provider)) } }
      setSyncNote(queued)
      await browser.synced(() => setSyncNote(said => (said === queued ? null : said)))
    } catch (error) {
      // no App on this service, so nobody to ask GitHub: the list as the database has it now
      if (isAppNotConfigured(error)) return void (await browser.reload())
      const found = agentsProblem(error)
      if (!found.silent) setSyncNote(found)
    }
  }

  const currentInstallation = installations?.find(i => i.id === current) ?? null
  // RPO-9: a workspace can be made while a relay is away, and does not get its repository until it is back
  const relayStop = relayProblem(currentInstallation?.connection?.relay, i18n.language || 'en', serverNow())
  const showNameError = (nameTouched || name.edited) && nameFault
  const nameError = problem?.field === 'name' ? t(problem.key) : showNameError ? t(NAME_FAULT_KEYS[nameFault]) : null
  const timeZoneError = problem?.field === 'timeZone' ? t(problem.key) : null
  const errors = useErrorSummary([
    { id: `${id}-name`, label: t('cloud.newWorkspace.name.label'), message: nameError },
    { id: `${id}-tz`, label: t('cloud.newWorkspace.timeZone.label'), message: timeZoneError },
  ])

  return (
    <div className="min-h-full bg-background font-sans text-foreground">
      <div className="flex w-full flex-col gap-5 px-4 pt-3 pb-5 sm:gap-6 sm:px-8 sm:pt-4 sm:pb-6 [@media(min-width:40rem)_and_(min-height:44rem)]:gap-8 [@media(min-width:40rem)_and_(min-height:44rem)]:pt-6 [@media(min-width:40rem)_and_(min-height:44rem)]:pb-12">
        <div className="flex flex-col gap-2">
          <h1 ref={heading} tabIndex={-1} className="text-3xl font-semibold tracking-tight outline-none [overflow-wrap:anywhere]">{t('cloud.newWorkspace.title')}</h1>
          {mayCreate && <p className="text-label text-muted-foreground sm:text-copy">{t('cloud.newWorkspace.description')}</p>}
        </div>

        {mayCreate ? (
          <div className={SETUP_PANEL}>
            <section className={SETUP_SECTION} aria-labelledby={`${id}-step1`} data-step="repositories">
              <StepHeading id={`${id}-step1`} title={t('cloud.newWorkspace.step1')} icon={FolderGit2} />
              {loadProblem && (
                <div className="flex flex-col items-start gap-2">
                  <Notice>{t(loadProblem.key, loadProblem.values)}</Notice>
                  <SecondaryButton onClick={() => setAttempt(n => n + 1)}>{t('cloud.common.retry')}</SecondaryButton>
                </div>
              )}
              {!loadProblem && installations === null && <LoadingStatus>{t('cloud.newWorkspace.installations.loading')}</LoadingStatus>}
              {installations && installations.length === 0 && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-border bg-sunken p-3">
                  <div className="flex min-w-0 grow basis-64 items-start gap-3">
                    <Github aria-hidden="true" className="mt-0.5 hidden size-5 shrink-0 sm:block" />
                    <div className="flex min-w-0 flex-col gap-2">
                      <p className="text-label text-muted-foreground">{t('cloud.newWorkspace.installations.none')}</p>
                      {mayInstall && <p className="text-label-sm"><a href={gitSettingsPath(org.slug)} className="rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-other-host="">{t('cloud.newWorkspace.installations.otherHost')}</a></p>}
                      {!mayInstall && <p className="text-label-sm" data-ask-admin>{t('cloud.newWorkspace.askAdmin', { org: org.name })}</p>}
                    </div>
                  </div>
                  {mayInstall ? (
                    <InstallButton orgId={org.orgId} personal={org.personal} teamName={org.personal ? undefined : org.name} client={client} label={t('cloud.github.connect')} className={`${ACTION_SIZE} font-semibold enabled:hover:brightness-95`} />
                  ) : <CopyLinkButton />}
                </div>
              )}
              {installations && installations.length > 0 && (
                <>
                  <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-3 border-b border-border pb-4">
                    <InstallationPicker
                      installations={installations}
                      current={current}
                      onPick={(next) => {
                        setCurrent(next)
                        void browser.selectInstallation(next, installations.find(i => i.id === next)?.createdAt)
                      }}
                    />
                    {mayInstall && (
                      <div className="flex flex-wrap items-start gap-2">
                        {changedOnGitHub(currentInstallation) ? (
                          <InstallButton orgId={org.orgId} client={client} label={t('cloud.github.changeRepositories')} className={ACTION_SIZE} secondary installedUrl={() => (currentInstallation ? suspendedFixUrl(currentInstallation, browser.repositoryUrl()) : null)} />
                        ) : (
                          <a href={gitSettingsPath(org.slug)} className={`${SECONDARY_BUTTON_CLASS} ${ACTION_SIZE}`} data-manage-connections="">{t('cloud.newWorkspace.installations.manage')}</a>
                        )}
                        <SecondaryButton className={`${ACTION_SIZE} gap-2`} onClick={() => void refreshList()}>
                          <RefreshCw aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                          {t('cloud.newWorkspace.refresh.label')}
                        </SecondaryButton>
                      </div>
                    )}
                  </div>
                  {currentInstallation?.suspended && (
                    <Notice>
                      {t('cloud.newWorkspace.installations.suspended', { account: currentInstallation.accountLogin })}{' '}
                      {mayInstall ? t('cloud.newWorkspace.installations.suspendedFix') : t('cloud.newWorkspace.installations.suspendedAsk')}
                    </Notice>
                  )}
                  {currentInstallation && signInRefused(currentInstallation) && (
                    <Notice>
                      <span data-sign-in-refused="">
                        {t('cloud.newWorkspace.installations.refused', { account: currentInstallation.accountLogin })}{' '}
                        {mayInstall ? t('cloud.newWorkspace.installations.refusedFix') : t('cloud.newWorkspace.installations.refusedAsk')}
                      </span>
                    </Notice>
                  )}
                  <RightsNote orgId={org.orgId} onLooked={() => void browser.reload()} />
                  {relayStop && <Notice><span data-relay-problem="">{t(relayStop.key, relayStop.values)} {t('cloud.newWorkspace.installations.relayStops')}</span></Notice>}
                  {syncNote && (syncNote.key === 'cloud.newWorkspace.refresh.queued' ? <Notice tone="info">{t(syncNote.key, syncNote.values)}</Notice> : <RequestError problem={syncNote} />)}
                </>
              )}
              {installations && installations.length > 0 || hasUploads ? (
                <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,22rem)] lg:gap-6">
                  <div className="flex min-w-0 flex-col gap-5">
                    {installations && installations.length > 0 && <RepositoryList orgId={org.orgId} browser={browser} provider={currentInstallation?.provider} selection={selection} onToggle={toggle} />}
                    <UploadedCodeChoice uploads={uploads} selection={selection} onToggle={toggle} />
                  </div>
                  <ChosenList selection={selection} onRemove={toggle} />
                </div>
              ) : <UploadedCodeChoice uploads={uploads} selection={selection} onToggle={toggle} />}
              {problem?.field === 'repositories' && <Notice>{t(problem.key)}</Notice>}
            </section>

            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault()
                void create()
              }}
            >
              <section className={`${SETUP_SECTION} border-t border-border`} aria-labelledby={`${id}-step2`} data-step="name">
                <StepHeading id={`${id}-step2`} title={t('cloud.newWorkspace.step2')} icon={Settings2} />
                {errors.summary}
                <div className="grid gap-3 md:grid-cols-2 md:gap-5">
                  <TextField
                    ref={nameRef}
                    id={`${id}-name`}
                    label={t('cloud.newWorkspace.name.label')}
                    hint={t('cloud.newWorkspace.name.hint')}
                    value={name.value}
                    autoComplete="off"
                    className={FIELD_SIZE}
                    error={nameError}
                    onChange={(event) => {
                      setName({ value: event.target.value, edited: true })
                      if (problem?.field === 'name') setProblem(null)
                    }}
                    onBlur={() => setNameTouched(true)}
                  />
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <label htmlFor={`${id}-tz`} className="text-label-sm font-medium">{t('cloud.newWorkspace.timeZone.label')}</label>
                    <select
                      ref={timeZoneRef}
                      id={`${id}-tz`}
                      value={timeZone}
                      aria-invalid={timeZoneError ? true : undefined}
                      aria-describedby={`${id}-tz-hint${timeZoneError ? ` ${id}-tz-error` : ''}`}
                      onChange={event => setTimeZone(event.target.value)}
                      className={`${FIELD_SIZE} border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${timeZoneError ? 'border-destructive' : ''}`}
                    >
                      {zones.map(zone => <option key={zone} value={zone}>{zoneName(zone)}</option>)}
                    </select>
                    <p id={`${id}-tz-hint`} className="text-label-sm text-muted-foreground">{t('cloud.newWorkspace.timeZone.hint')}</p>
                    {timeZoneError && <p id={`${id}-tz-error`} className="text-label-sm text-destructive">{timeZoneError}</p>}
                  </div>
                  {places.systems && (
                    <Choice<MachineSystem>
                      id={`${id}-system`}
                      label={t('cloud.newWorkspace.system.label')}
                      hint={t(system === 'linux' ? 'cloud.newWorkspace.system.hint' : 'cloud.newWorkspace.system.noContainer')}
                      className={FIELD_SIZE}
                      value={system}
                      options={places.systems.map((one) => ({ value: one, label: t(SYSTEM_NAME_KEYS[one]) }))}
                      onChange={(next) => {
                        setSystem(next)
                        setPickedPlace(null)
                        if (problem && !problem.field) setProblem(null)
                      }}
                    />
                  )}
                  <Choice<ResourceClassName>
                    id={`${id}-size`}
                    label={t('cloud.workspace.size.label')}
                    hint={t('cloud.newWorkspace.sizeHint')}
                    className={FIELD_SIZE}
                    value={size}
                    error={isCardGone ? t('cloud.workspace.size.noCard') : null}
                    options={sizeOptions(t, { disk: true, cards, has: size })}
                    onChange={(next) => {
                      setSize(next)
                      if (problem?.key === QUOTA_SIZE_KEY) setProblem(null)
                    }}
                  />
                  {place && placeSaid && (
                    <Choice<string>
                      id={`${id}-place`}
                      label={t('cloud.newWorkspace.place.label')}
                      hint={placeSaid.hints.map(({ key }) => t(key)).join(' ')}
                      error={placeSaid.error && t(placeSaid.error.key)}
                      className={FIELD_SIZE}
                      value={placeValue(place)}
                      options={places.items.map((one) => {
                        const { key, values } = placeName(one)
                        return { value: placeValue(one), label: t(key, values) }
                      })}
                      onChange={(next) => {
                        setPickedPlace(next)
                        if (problem && !problem.field) setProblem(null)
                      }}
                    />
                  )}
                </div>
                {environment && <ChosenEnvironment choice={environment} orgSlug={org.slug} repositories={selection.items} isElsewhere={place !== null && place.kind !== 'cloud'} />}
                {places.conflict && <div data-place-conflict=""><Notice>{t('cloud.workspace.rule.conflict', { pools: formatList(places.conflict.map(apart)) })}</Notice></div>}
                {problem && !problem.field && <ProblemNotice problem={problem} orgSlug={org.slug} />}
              </section>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-border px-4 py-3 sm:px-6">
                {selection.size === 0 && <p id={`${id}-needs`} className="text-label-sm text-muted-foreground">{t('cloud.newWorkspace.needsRepository')}</p>}
                <div className="flex flex-wrap gap-2 sm:ms-auto">
                  <PrimaryButton className={`${ACTION_SIZE} font-semibold enabled:hover:brightness-95`} type="submit" disabled={!ready} aria-disabled={!ready} aria-describedby={selection.size === 0 ? `${id}-needs` : undefined}>
                    {creating ? t('cloud.newWorkspace.creating') : t('cloud.newWorkspace.create')}
                  </PrimaryButton>
                  <SecondaryButton className={ACTION_SIZE} onClick={() => navigateShell(backPath)}>{t('cloud.common.cancel')}</SecondaryButton>
                </div>
              </div>
            </form>
          </div>
        ) : (
          <div className={`${SETUP_PANEL} ${SETUP_SECTION} items-start`}>
            <Notice>{t('cloud.common.notAllowed')}</Notice>
            <SecondaryButton className={ACTION_SIZE} onClick={() => navigateShell(backPath)}>{t('cloud.newWorkspace.back')}</SecondaryButton>
          </div>
        )}
      </div>
    </div>
  )
}
