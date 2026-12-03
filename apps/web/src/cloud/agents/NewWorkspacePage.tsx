/**
 * New workspace, `/o/:orgSlug/agents/new` (WEB-04 step 3): one page in two steps, announced as "Step 1 of 2" and
 * "Step 2 of 2".
 *
 * 1. Repositories: the organisation's GitHub App installations (`git.installations.list`). With none, owners and
 *    admins install the App (`git.install`, same tab); others see "Ask an owner or admin of <org> …" with Copy link.
 *    With installations: one installation at a time (account login and initials, no image), its repositories
 *    searchable (server `query`, 300 ms after typing), paged ("Load more"), archived ones hidden, 1 to 5 chosen as
 *    checkboxes (the first chosen is the main repository). "Add or change repositories on GitHub" (`git.install`) and
 *    "Refresh list" (`repositories.sync`). A suspended installation says so, with the way to fix it.
 * 2. Name (defaults to the first repository's name) and time zone (preset to the browser's), then Create: one
 *    `workspaces.create` per click with the page's `Idempotency-Key`, then the workspace's page.
 *
 * Opened with `?repository=owner/name&returnTo=<path>` (HND-02's Run in cloud dialog), the repository is chosen when
 * the organisation has it, and Create and Cancel go back to that page (Create adds `workspace=<id>`).
 *
 * The rules are in `new-workspace.ts`; names other people chose are React text (`nameProps`).
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, WORKSPACE_REPOSITORIES_MAX, type GitInstallation, type Repository } from '@nexgile/platform-client'
import { useErrorSummary } from '../../pages/error-summary'
import { Notice, PageColumn, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import { agentsPath, canCreateWorkspace, canInstallApp, workspacePath } from './agents-model'
import { ProblemNotice } from './AgentsHomePage'
import { CopyLinkButton } from './CopyLinkButton'
import { InstallButton } from './InstallButton'
import {
  accountInitials,
  checkWorkspaceName,
  NAME_FAULT_KEYS,
  afterCreatePath,
  nameAfterSelection,
  NewWorkspaceForm,
  newWorkspaceRequest,
  presetTimeZone,
  RepositoryBrowser,
  RepositorySelection,
  requestedRepository,
  timeZoneChoices,
  type CreateProblem,
  type NameState,
} from './new-workspace'
import { workspacesStoreFor, type AgentsClient } from './workspaces-store'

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
  return (
    <fieldset className="flex flex-col gap-2">
      <legend id={id} className="mb-1 text-label-sm font-medium">{t('cloud.newWorkspace.installation.label')}</legend>
      <div className="flex flex-wrap gap-2">
        {installations.map(inst => (
          <label
            key={inst.id}
            className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-label-sm ${current === inst.id ? 'border-accent bg-accent/5' : 'border-border'}`}
          >
            <input type="radio" name={`${id}-installation`} value={inst.id} checked={current === inst.id} onChange={() => onPick(inst.id)} className="sr-only" />
            <span aria-hidden="true" className="flex size-6 items-center justify-center rounded-full bg-foreground/10 text-caption font-semibold">{accountInitials(inst.accountLogin)}</span>
            <span className="font-mono" {...nameProps(inst.accountLogin)} />
            {inst.suspended && <span className="text-destructive">{t('cloud.github.suspended')}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function RepositoryList({
  browser,
  selection,
  onToggle,
}: {
  browser: RepositoryBrowser
  selection: RepositorySelection
  onToggle(repo: Repository): void
}) {
  const { t } = useTranslation()
  const snap = useSyncExternalStore(browser.subscribe, browser.getSnapshot, browser.getSnapshot)
  const typeAhead = useTypeAhead()
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t('cloud.newWorkspace.search.label')}</label>
        <input
          id={`${id}-search`}
          type="search"
          value={snap.query}
          maxLength={100}
          autoComplete="off"
          spellCheck={false}
          onChange={event => browser.search(event.target.value)}
          className="h-9 rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
      </div>
      {selection.full && <p id={`${id}-max`} className="text-label-sm text-foreground/70">{t('cloud.newWorkspace.maxRepositories', { max: WORKSPACE_REPOSITORIES_MAX })}</p>}
      {snap.status === 'loading' && <p role="status" className="text-label-sm text-foreground/70">{t('cloud.newWorkspace.repositories.loading')}</p>}
      {snap.status === 'error' && snap.problem && (
        <div className="flex flex-col items-start gap-2">
          <Notice>{t(snap.problem.key, snap.problem.values)}</Notice>
          <SecondaryButton onClick={() => void browser.reload()}>{t('cloud.common.retry')}</SecondaryButton>
        </div>
      )}
      {snap.waitingForSync && <p role="status" className="text-label-sm text-foreground/70">{t('cloud.newWorkspace.repositories.syncing')}</p>}
      {snap.status === 'ready' && snap.items.length === 0 && !snap.waitingForSync && (
        <p className="text-label-sm text-foreground/70">{snap.query.trim() ? t('cloud.newWorkspace.repositories.noMatch') : t('cloud.newWorkspace.repositories.none')}</p>
      )}
      {snap.items.length > 0 && (
        <div role="group" aria-labelledby={`${id}-list`} onKeyDown={typeAhead} className="flex max-h-96 flex-col overflow-y-auto rounded-md border border-border" data-repository-list>
          <span id={`${id}-list`} className="sr-only">{t('cloud.newWorkspace.repositories.listLabel')}</span>
          {snap.items.map((repo) => {
            const locked = selection.locked(repo.id)
            return (
              <label key={repo.id} className={`flex items-center gap-3 border-b border-border px-3 py-2 text-label-sm last:border-b-0 ${locked ? 'opacity-60' : 'cursor-pointer hover:bg-foreground/[0.03]'}`}>
                <input
                  type="checkbox"
                  checked={selection.has(repo.id)}
                  disabled={locked}
                  aria-describedby={locked ? `${id}-max` : undefined}
                  data-typeahead={repo.fullName.slice(repo.fullName.indexOf('/') + 1).toLowerCase()}
                  onChange={() => onToggle(repo)}
                />
                <span className="min-w-0 flex-1 break-all font-mono" {...nameProps(repo.fullName)} />
                {repo.private && <span className="text-foreground/60">{t('cloud.newWorkspace.repositories.private')}</span>}
              </label>
            )
          })}
        </div>
      )}
      {snap.problem && snap.status === 'ready' && <Notice>{t(snap.problem.key, snap.problem.values)}</Notice>}
      {snap.more && (
        <SecondaryButton className="self-start" disabled={snap.loadingMore} onClick={() => void browser.loadMore()}>
          {snap.loadingMore ? t('cloud.newWorkspace.repositories.loadingMore') : t('cloud.newWorkspace.repositories.loadMore')}
        </SecondaryButton>
      )}
    </div>
  )
}

function ChosenList({ selection, onRemove }: { selection: RepositorySelection; onRemove(repo: Repository): void }) {
  const { t } = useTranslation()
  if (selection.size === 0) return <p className="text-label-sm text-foreground/70">{t('cloud.newWorkspace.chosen.none')}</p>
  return (
    <div className="flex flex-col gap-1">
      <p className="text-label-sm font-medium">{t('cloud.newWorkspace.chosen.title', { chosen: selection.size, max: WORKSPACE_REPOSITORIES_MAX })}</p>
      <ol className="flex flex-col gap-1" data-chosen>
        {selection.items.map((repo, index) => (
          <li key={repo.id} className="flex items-center gap-2 text-label-sm">
            <span className="break-all font-mono" {...nameProps(repo.fullName)} />
            {index === 0 && <span className="rounded-full bg-foreground/5 px-2 py-0.5">{t('cloud.newWorkspace.chosen.main')}</span>}
            <button type="button" className="text-foreground/70 underline" onClick={() => onRemove(repo)} aria-label={t('cloud.newWorkspace.chosen.remove', { name: repo.fullName })}>
              {t('cloud.newWorkspace.chosen.removeShort')}
            </button>
          </li>
        ))}
      </ol>
    </div>
  )
}

export default function NewWorkspacePage(props: ShellPageProps & { client?: AgentsClient }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const org = useCurrentOrg()
  const client = props.client ?? platform
  const id = useId()
  const mayCreate = canCreateWorkspace(org.role)
  const mayInstall = canInstallApp(org.role)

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
  const [form] = useState(() => new NewWorkspaceForm({ client, orgId: org.orgId, newKey: createIdempotencyKey }))
  const [creating, setCreating] = useState(false)
  const [problem, setProblem] = useState<CreateProblem | null>(null)
  const [syncNote, setSyncNote] = useState<AgentsProblem | null>(null)
  const [browser] = useState(() => new RepositoryBrowser({ client, orgId: org.orgId }))
  const [request] = useState(() => newWorkspaceRequest(typeof window === 'undefined' ? '' : window.location.search))
  const backPath = request.returnTo ?? agentsPath(org.slug)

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
        const first = answer.items.find(i => !i.suspended) ?? answer.items[0]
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

  const toggle = (repo: Repository) => {
    const next = selection.toggle(repo)
    setSelection(next)
    setName(nameAfterSelection(name, next))
    if (problem?.field === 'repositories') setProblem(null)
  }

  const nameFault = checkWorkspaceName(name.value)
  const nameRef = useRef<HTMLInputElement>(null)
  const timeZoneRef = useRef<HTMLSelectElement>(null)
  const held = form.heldSeconds() > 0
  const ready = selection.size > 0 && !nameFault && !creating && !held

  async function create() {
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
    const outcome = await form.submit({ name: name.value, repositories: selection.items, timeZone })
    // A second click while the first create is in flight: the first one's answer settles the page
    if (outcome.kind === 'busy') return
    if (outcome.kind === 'created') {
      workspacesStoreFor(org.orgId).upsert(outcome.workspace)
      navigateShell(afterCreatePath(request.returnTo, outcome.workspace.id, workspacePath(org.slug, outcome.workspace.id)))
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
      setSyncNote({ key: 'cloud.newWorkspace.refresh.queued' })
      await browser.reload()
    } catch (error) {
      const found = agentsProblem(error)
      if (!found.silent) setSyncNote(found)
    }
  }

  const currentInstallation = installations?.find(i => i.id === current) ?? null
  const showNameError = (nameTouched || name.edited) && nameFault
  const nameError = problem?.field === 'name' ? t(problem.key) : showNameError ? t(NAME_FAULT_KEYS[nameFault]) : null
  const timeZoneError = problem?.field === 'timeZone' ? t(problem.key) : null
  const errors = useErrorSummary([
    { id: `${id}-name`, label: t('cloud.newWorkspace.name.label'), message: nameError },
    { id: `${id}-tz`, label: t('cloud.newWorkspace.timeZone.label'), message: timeZoneError },
  ])

  if (!mayCreate) {
    return (
      <PageColumn wide>
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('cloud.newWorkspace.title')}</h1>
        <Notice>{t('cloud.common.notAllowed')}</Notice>
        <SecondaryButton className="self-start" onClick={() => navigateShell(backPath)}>{t('cloud.newWorkspace.back')}</SecondaryButton>
      </PageColumn>
    )
  }

  return (
    <PageColumn wide>
      <div className="flex flex-col gap-1">
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('cloud.newWorkspace.title')}</h1>
        <p className="text-label-sm text-foreground/70">{t('cloud.newWorkspace.description')}</p>
      </div>

      <section className="flex flex-col gap-3" aria-labelledby={`${id}-step1`} data-step="repositories">
        <h2 id={`${id}-step1`} className="text-label-lg font-semibold">{t('cloud.newWorkspace.step1')}</h2>
        {loadProblem && (
          <div className="flex flex-col items-start gap-2">
            <Notice>{t(loadProblem.key, loadProblem.values)}</Notice>
            <SecondaryButton onClick={() => setAttempt(n => n + 1)}>{t('cloud.common.retry')}</SecondaryButton>
          </div>
        )}
        {!loadProblem && installations === null && <p role="status" className="text-label-sm text-foreground/70">{t('cloud.newWorkspace.installations.loading')}</p>}
        {installations && installations.length === 0 && (
          <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border p-5">
            <p className="text-label-sm">{t('cloud.newWorkspace.installations.none')}</p>
            {mayInstall ? (
              <InstallButton orgId={org.orgId} client={client} label={t('cloud.github.install')} />
            ) : (
              <>
                <p className="text-label-sm" data-ask-admin>{t('cloud.newWorkspace.askAdmin', { org: org.name })}</p>
                <CopyLinkButton />
              </>
            )}
          </div>
        )}
        {installations && installations.length > 0 && (
          <>
            <InstallationPicker
              installations={installations}
              current={current}
              onPick={(next) => {
                setCurrent(next)
                void browser.selectInstallation(next, installations.find(i => i.id === next)?.createdAt)
              }}
            />
            {currentInstallation?.suspended && (
              <Notice>
                {t('cloud.newWorkspace.installations.suspended', { account: currentInstallation.accountLogin })}{' '}
                {mayInstall ? t('cloud.newWorkspace.installations.suspendedFix') : t('cloud.newWorkspace.installations.suspendedAsk')}
              </Notice>
            )}
            <div className="flex flex-wrap items-start gap-2">
              {mayInstall && <InstallButton orgId={org.orgId} client={client} label={t('cloud.github.changeRepositories')} secondary />}
              {mayInstall && <SecondaryButton onClick={() => void refreshList()}>{t('cloud.newWorkspace.refresh.label')}</SecondaryButton>}
            </div>
            {syncNote && (syncNote.key === 'cloud.newWorkspace.refresh.queued' ? <Notice tone="info">{t(syncNote.key)}</Notice> : <Notice>{t(syncNote.key, syncNote.values)}</Notice>)}
            <RepositoryList browser={browser} selection={selection} onToggle={toggle} />
            <ChosenList selection={selection} onRemove={toggle} />
            {problem?.field === 'repositories' && <Notice>{t(problem.key)}</Notice>}
          </>
        )}
      </section>

      <section className="flex flex-col gap-3" aria-labelledby={`${id}-step2`} data-step="name">
        <h2 id={`${id}-step2`} className="text-label-lg font-semibold">{t('cloud.newWorkspace.step2')}</h2>
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void create()
          }}
        >
          {errors.summary}
          <TextField
            ref={nameRef}
            id={`${id}-name`}
            label={t('cloud.newWorkspace.name.label')}
            hint={t('cloud.newWorkspace.name.hint')}
            value={name.value}
            autoComplete="off"
            error={nameError}
            onChange={(event) => {
              setName({ value: event.target.value, edited: true })
              if (problem?.field === 'name') setProblem(null)
            }}
            onBlur={() => setNameTouched(true)}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-tz`} className="text-label-sm font-medium">{t('cloud.newWorkspace.timeZone.label')}</label>
            <select
              ref={timeZoneRef}
              id={`${id}-tz`}
              value={timeZone}
              aria-invalid={timeZoneError ? true : undefined}
              aria-describedby={`${id}-tz-hint${timeZoneError ? ` ${id}-tz-error` : ''}`}
              onChange={event => setTimeZone(event.target.value)}
              className="h-9 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {zones.map(zone => <option key={zone} value={zone}>{zone}</option>)}
            </select>
            <p id={`${id}-tz-hint`} className="text-label-sm text-foreground/60">{t('cloud.newWorkspace.timeZone.hint')}</p>
            {timeZoneError && <p id={`${id}-tz-error`} className="text-label-sm text-destructive">{timeZoneError}</p>}
          </div>
          {problem && !problem.field && <ProblemNotice problem={problem} orgSlug={org.slug} />}
          {selection.size === 0 && <p id={`${id}-needs`} className="text-label-sm text-foreground/70">{t('cloud.newWorkspace.needsRepository')}</p>}
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={!ready} aria-disabled={!ready} aria-describedby={selection.size === 0 ? `${id}-needs` : undefined}>
              {creating ? t('cloud.newWorkspace.creating') : t('cloud.newWorkspace.create')}
            </PrimaryButton>
            <SecondaryButton onClick={() => navigateShell(backPath)}>{t('cloud.common.cancel')}</SecondaryButton>
          </div>
        </form>
      </section>
    </PageColumn>
  )
}
