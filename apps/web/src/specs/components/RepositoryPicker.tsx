/**
 * The Repositories tab of a project's settings (SPC-16 step 6), for people allowed `repositories.manage` (everybody else
 * reads `ConnectedRepositories.tsx`): the
 * connected repositories with their specs and steering folders, Disconnect, and Connect: a repository of the
 * organisation's Git connections (PLT-05's `GET …/repositories`, so only this organisation's), with the folders
 * (defaults `.nexgile/specs` and `.nexgile/steering`). A repository connected to another project of the organisation
 * can be connected too (projects may share one): it is shown with a note, as far as the person can see the other
 * projects. With more than five repositories the list says which five the agent keeps open and which it opens when a
 * question needs one (RPO-5.1), and a project admin chooses. Below the list: the folders of the connected repositories
 * that are not counted (`CodeFolders.tsx`, CIX-5), those that are indexed first in a large one (`CodeAreas.tsx`,
 * RPO-6), and the code page of mainframe files (`CodePages.tsx`, CIX-9). An imported database (DBR-1.2) is a repository
 * of the project too, but it is not in this list: it has its own section, `database/DatabaseImports.tsx`, and so has
 * uploaded code (RPO-17), `uploads/UploadedCode.tsx`.
 * Under it, a new repository from one of the organisation's templates (`new-repository/`, SCP-9).
 * A repository whose server is behind a relay says when nothing comes through to it now (RPO-9).
 * Without a Git connection, the empty state links to the organisation's Git settings (WEB-07).
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { AGENT_WORKSPACE_REPOSITORIES, DEFAULT_SPECS_ROOT, DEFAULT_STEERING_ROOT, roleAllows, SpecRepositoryRoot, steeringInSpecs, type AgentReads, type Repository, type SpecProjectDetail, type SpecProjectRepository } from '@nexgile/platform-client'
import { FolderGit2 } from 'lucide-react'
import { Notice, PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsTable, type SettingsColumn } from '../../settings/components/SettingsTable'
import { usePagedList } from '../../settings/components/use-paged-list'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useShellSearch } from '../../shell/router'
import { relayProblem } from '../../shell/relay-state'
import { placeOf, repositoryChoices } from '../../shell/repository-choices'
import { formatList } from '../../format'
import { DatabaseImports } from '../database/DatabaseImports'
import { allRepositories } from '../every-page'
import { lostWithout } from '../forks/model'
import { isUploadedCode } from '../uploads/model'
import { UploadedCode } from '../uploads/UploadedCode'
import { hostedRepositories } from '../database/model'
import { CodeReadCell } from '../code/CodeReadState'
import { useCodeReads } from '../code/use-code-reads'
import { useChangedSettings } from '../hooks/use-changed-settings'
import { useNewScreens } from '../hooks/useNewScreens'
import { projectsStore, type SpecsClient } from '../hooks/useSpecsProject'
import { useStaysInSight } from '../hooks/useStaysInSight'
import { isForOldSystem, oldSystemPath, orgGitSettingsPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { NewRepository } from '../new-repository/NewRepository'
import { CodeOwnersSetting } from '../code-owners/CodeOwnersSetting'
import { NewChecksOffer } from '../differences/ChecksOffer'
import { CodeAreasSetting } from './CodeAreas'
import { CodeFolders } from './CodeFolders'
import { CodePagesSetting } from './CodePages'
import { RepairUnread, RepositoryFolders, WhyUnread } from './ConnectedRepositories'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from './parts'
import { BegunBefore } from '../new-change/BegunSays'
import { ProjectEmpty } from './ProjectEmpty'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from './ProjectSettingsParts'
import { SPECS_LINK_WRAP } from './specs-styles'

/** 100 a page. */
export const REPOSITORY_PAGES_MAX = 10
/** The note on shared repositories reads the other projects' connections only up to this many projects. */
export const SHARED_NOTE_MAX_PROJECTS = 50

/** A folder as SPC-01 takes it, or the words of why not. */
export function rootFault(value: string): string | null {
  if (value.trim() === '') return 'specs.project.repositories.folderRequired'
  return SpecRepositoryRoot.safeParse(value.trim()).success ? null : 'specs.project.repositories.folderInvalid'
}

/** What the search found, as the choice below it offers it: one that the project has already is counted by neither. */
export function searchFinding<R extends Pick<Repository, 'id' | 'provider' | 'host' | 'fullName' | 'canPush'>>(found: readonly R[], hasMore: boolean, connected: ReadonlySet<string>): { key: string; count: number } {
  const count = repositoryChoices(found, connected).length
  if (found.length === 0) return { key: 'specs.project.repositories.searchNone', count }
  if (count === 0) return { key: hasMore ? 'specs.project.repositories.searchConnectedMore' : 'specs.project.repositories.searchConnected', count }
  return { key: hasMore ? 'specs.project.repositories.searchMore' : 'specs.project.repositories.searchFound', count }
}

/** The steering folder as SPC-01 takes it beside this specs folder, or the words of why not. */
export function steeringRootFault(specsRoot: string, steeringRoot: string): string | null {
  return rootFault(steeringRoot) ?? (steeringInSpecs(specsRoot.trim(), steeringRoot.trim()) ? 'specs.project.repositories.steeringInSpecs' : null)
}

type Choices =
  | { status: 'loading' }
  | { status: 'ready'; repositories: Repository[]; installations: number; truncated: boolean; elsewhere: ReadonlyMap<string, string[]> }
  | { status: 'error'; error: unknown }

/** The organisation's repositories and installations, and which other projects connect each repository. */
async function loadChoices(client: SpecsClient, orgId: string, projectId: string): Promise<Exclude<Choices, { status: 'loading' } | { status: 'error' }>> {
  const [installations, repositories] = await Promise.all([
    client.call('git.installations.list', { params: { orgId } }),
    (async () => {
      const all: Repository[] = []
      let cursor: string | undefined
      for (let page = 0; page < REPOSITORY_PAGES_MAX; page += 1) {
        const answer = await client.call('repositories.list', { params: { orgId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
        all.push(...answer.items)
        if (!answer.nextCursor) return { all, truncated: false }
        cursor = answer.nextCursor
      }
      return { all, truncated: true }
    })(),
  ])
  const elsewhere = new Map<string, string[]>()
  try {
    // The other projects the person can see, at most 50, four at a time; a failure only drops the note
    const projects = (await projectsStore(orgId, client).refresh().then(() => projectsStore(orgId, client).getSnapshot().items)).filter(p => p.id !== projectId).slice(0, SHARED_NOTE_MAX_PROJECTS)
    for (let index = 0; index < projects.length; index += 4) {
      await Promise.all(projects.slice(index, index + 4).map(async (project) => {
        for (const connection of await allRepositories(client, { orgId, projectId: project.id })) elsewhere.set(connection.gitRepositoryId, [...(elsewhere.get(connection.gitRepositoryId) ?? []), project.name])
      }))
    }
  } catch {
    elsewhere.clear()
  }
  return { status: 'ready', repositories: repositories.all, installations: installations.items.length, truncated: repositories.truncated, elsewhere }
}

/** Which of the repositories that the agent keeps open are not in the table: code that was uploaded or imported. */
export const keptOpenWithoutRow = (connected: readonly Pick<SpecProjectRepository, 'provider' | 'agentReads' | 'fullName'>[]): string[] =>
  connected.filter(r => r.provider === 'import' && r.agentReads === 'kept_open').map(r => r.fullName)

/** What goes with a repository that is taken out of the project, before it does. `forks`: those whose comparisons go too (RPO-15). */
export function DisconnectWords({ forks }: { forks: readonly string[] }) {
  const { t, i18n } = useTranslation()
  return (
    <>
      <p>{t('specs.project.repositories.disconnectDescription')}</p>
      {forks.length > 0 && <p className="mt-2 wrap-anywhere" role="status" data-disconnect-forks={forks.length}>{t('specs.project.repositories.disconnectForks', { names: formatList(forks, { locale: i18n.language || 'en' }) })}</p>}
    </>
  )
}

export function RepositoriesSettings({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const [connected, connectedList] = usePagedList<SpecProjectRepository>(`repositories:${org.orgId}:${project.id}`, cursor =>
    client.call('specs.repositories.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 100, ...(cursor ? { cursor } : {}) } }),
  )
  useChangedSettings(org.orgId, project.id, ['specs.repository.'], () => void connectedList.refresh())
  const [choices, setChoices] = useState<Choices>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  // said beside the form, which stands below a list that can be long
  const [connectedName, setConnectedName] = useState<string | null>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const connectedRef = useRef<HTMLDivElement>(null)
  useStaysInSight(connectedRef, pageRef, connectedName)
  const [disconnecting, setDisconnecting] = useState<SpecProjectRepository | null>(null)
  const [lostForks, setLostForks] = useState<{ of: string; names: string[] } | null>(null)
  const [changing, setChanging] = useState<string | null>(null)
  const [changeProblem, setChangeProblem] = useState<SpecsProblem | null>(null)
  const opensOthers = useFlag('specs.open_repository', org.orgId)
  // HLP-4: how much of each is read
  const newScreens = useNewScreens()
  const codeRead = useCodeReads(newScreens ? { client, orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key } : null, connected.items.map(r => `${r.id}${r.agentReads}`).join(' '))

  useEffect(() => {
    let cancelled = false
    setChoices({ status: 'loading' })
    loadChoices(client, org.orgId, project.id).then(
      value => { if (!cancelled) setChoices(value) },
      error => { if (!cancelled) setChoices({ status: 'error', error }) },
    )
    return () => {
      cancelled = true
    }
  }, [client, org.orgId, project.id, round])

  // RPO-5.1: said and chosen once the project has more repositories than the agent keeps open, or somebody chose
  const choosesReads = connected.items.length > AGENT_WORKSPACE_REPOSITORIES || connected.items.some(r => r.agentReadsChosen)

  async function changeReads(repository: SpecProjectRepository, agentReads: AgentReads) {
    if (changing !== null) return
    setChanging(repository.id)
    setChangeProblem(null)
    setNotice(null)
    setConnectedName(null)
    try {
      await client.call('specs.repositories.update', { params: { orgId: org.orgId, projectId: project.id, repositoryId: repository.id }, body: { agentReads } })
      setNotice(t(agentReads === 'kept_open' ? 'specs.project.repositories.nowKeptOpen' : 'specs.project.repositories.nowWhenNeeded', { name: repository.fullName }))
    } catch (error) {
      setChangeProblem(specsProblem(error))
    }
    // another repository may have taken the place, or given it up; after a refusal, what the list is now
    await connectedList.refresh()
    setChanging(null)
  }

  function askDisconnect(repository: SpecProjectRepository) {
    setDisconnecting(repository)
    client.call('specs.forks.get', { params: { orgId: org.orgId, projectId: project.id } }).then(
      data => setLostForks({ of: repository.id, names: lostWithout(repository.id, data) }),
      // the question stands without it
      () => setLostForks(null),
    )
  }

  function relayNote(gitRepositoryId: string) {
    const relay = choices.status === 'ready' ? choices.repositories.find(r => r.id === gitRepositoryId)?.relay : undefined
    const stop = relayProblem(relay, i18n.language || 'en', serverNow())
    return stop && <span className="text-destructive" data-relay-problem={relay?.problem}>{t(stop.key, stop.values)}</span>
  }

  const actions = (r: SpecProjectRepository, className: string) => (
    <div className={`flex-wrap gap-1.5 ${className}`}>
      {choosesReads && !r.removed && (
        <SecondaryButton
          aria-disabled={changing !== null}
          onClick={() => void changeReads(r, r.agentReads === 'kept_open' ? 'when_needed' : 'kept_open')}
          aria-label={t(r.agentReads === 'kept_open' ? 'specs.project.repositories.openWhenNeededOf' : 'specs.project.repositories.keepOpenOf', { name: r.fullName })}
          data-agent-reads-change=""
        >
          {t(r.agentReads === 'kept_open' ? 'specs.project.repositories.openWhenNeeded' : 'specs.project.repositories.keepOpen')}
        </SecondaryButton>
      )}
      <SecondaryButton onClick={() => askDisconnect(r)} aria-label={t('specs.project.repositories.disconnectOf', { name: r.fullName })}>
        {t('specs.project.repositories.disconnect')}
      </SecondaryButton>
    </div>
  )

  const columns: SettingsColumn<SpecProjectRepository>[] = [
    {
      key: 'name',
      header: t('specs.project.repositories.columnRepository'),
      cell: r => (
        <div className="flex min-w-0 flex-col">
          <span className="break-all font-mono" data-repository-name="">{r.fullName}</span>
          <WhyUnread repository={r} />
          {!r.removed && relayNote(r.gitRepositoryId)}
          {!r.removed && !r.unread && <CodeReadCell {...codeRead} repositoryId={r.gitRepositoryId} />}
          {choosesReads && !r.removed && (
            <span className="text-foreground/70" data-agent-reads={r.agentReads}>
              {t(r.agentReads === 'kept_open' ? 'specs.project.repositories.keptOpen' : opensOthers ? 'specs.project.repositories.whenNeeded' : 'specs.project.repositories.notReadNow')}
            </span>
          )}
          {/* on a phone the folders and the buttons stand under the name: beside it they broke it after every few letters */}
          <RepositoryFolders repository={r} className="flex @2xl:hidden" />
          {actions(r, 'mt-2 flex @2xl:hidden')}
        </div>
      ),
    },
    {
      key: 'folders',
      header: t('specs.project.repositories.columnFolders'),
      wideOnly: 'table',
      cell: r => <RepositoryFolders repository={r} className="flex min-w-56" />,
    },
    {
      key: 'actions',
      header: <span className="sr-only">{t('specs.project.repositories.columnActions')}</span>,
      className: 'text-right',
      wideOnly: 'table',
      cell: r => actions(r, 'flex justify-end'),
    },
  ]

  const hosted = useMemo(() => hostedRepositories(connected.items), [connected.items])
  // uploaded code and imported databases have sections of their own and no row here, and take one of the places all the same
  const keptWithoutRow = keptOpenWithoutRow(connected.items)
  // an imported database is in UTF-8; mainframe files can come as an archive too
  const withCodePage = useMemo(() => connected.items.filter(r => r.provider !== 'import' || isUploadedCode(r)), [connected.items])
  const connectedIds = useMemo(() => new Set(connected.items.map(r => r.gitRepositoryId)), [connected.items])
  const noInstallation = choices.status === 'ready' && choices.installations === 0
  // there is something to choose, or that is not known yet: "No repositories connected" would send somebody back whose Git account was just connected (QAL-1)
  const isFirst = newScreens && connected.status === 'ready' && hosted.length === 0 && !noInstallation && (choices.status === 'loading' || (choices.status === 'ready' && choices.repositories.length > 0))
  // who came from "What the old system does" for its code finds the way back, beside what was connected just now or below what was there
  const isOldSystem = isForOldSystem(useShellSearch())
  const goOn = isOldSystem && <ShellLink href={oldSystemPath(org.slug, project.key)} className={`w-fit ${SPECS_LINK_WRAP}`} data-old-system-go-on="">{t('specs.oldSystem.first.goOn')}</ShellLink>

  return (
    <div ref={pageRef} className="flex min-w-0 flex-col gap-5" data-repositories-settings="">
      <ProjectSettingsHeading title={t('specs.project.repositories.title')} description={t(isOldSystem ? 'specs.oldSystem.connect.description' : 'specs.project.repositories.description')} />
      {notice && <Notice tone="info">{notice}</Notice>}
      {choosesReads && <p className="text-label-sm text-foreground/70" data-agent-reads-note="">{t(opensOthers ? 'specs.project.repositories.readsNote' : 'specs.project.repositories.readsNoteOff', { max: AGENT_WORKSPACE_REPOSITORIES })}{keptWithoutRow.length > 0 && ` ${t('specs.project.repositories.readsNoteImports', { names: keptWithoutRow.join(', ') })}`}</p>}
      <SpecsProblemNotice problem={changeProblem} />
      {connected.status === 'ready' && hosted.length === 0 && !isFirst && (
        <ProjectEmpty icon={FolderGit2} data-specs-empty={noInstallation ? 'no-installation' : 'repositories'}>
          <h3 className="text-label-lg font-semibold">{t('specs.project.repositories.emptyTitle')}</h3>
          {noInstallation
            ? (
                <>
                  <p className="text-label-sm text-foreground/70">{t('specs.project.repositories.noInstallation')}</p>
                  {roleAllows(org.role, 'git.installation.manage')
                    ? <ShellLink href={orgGitSettingsPath(org.slug)} className={PRIMARY_BUTTON_CLASS} data-git-settings-link="">{t('specs.project.repositories.connectGit')}</ShellLink>
                    : (
                        <p className="text-label-sm text-foreground/70">
                          {t('specs.project.repositories.connectGitWho')}{' '}
                          <ShellLink href={orgGitSettingsPath(org.slug)} className="font-medium text-accent underline underline-offset-4" data-git-settings-link="">{t('specs.project.repositories.gitSettings')}</ShellLink>
                        </p>
                      )}
                </>
              )
            : <p className="text-label-sm text-foreground/70">{t(isOldSystem ? 'specs.oldSystem.connect.empty' : 'specs.project.repositories.emptyConnect')}</p>}
        </ProjectEmpty>
      )}
      {(connected.status !== 'ready' || hosted.length > 0) && (
        <SettingsTable
          name="project-repositories"
          caption={t('specs.project.repositories.caption', { project: project.name })}
          columns={columns}
          snapshot={{ ...connected, items: hosted }}
          rowKey={r => r.id}
          rowLabel={r => r.fullName}
          emptyText={t('specs.project.repositories.emptyTitle')}
          onLoadMore={() => void connectedList.loadMore()}
          onRetry={() => void (connected.status === 'error' ? connectedList.load() : connectedList.loadMore())}
        />
      )}
      <RepairUnread org={org} repositories={hosted} />
      {choices.status === 'loading' && <SkeletonRows rows={1} label={t('specs.project.repositories.loadingChoices')} />}
      {choices.status === 'error' && <SpecsProblemNotice problem={specsProblem(choices.error)} onRetry={() => setRound(n => n + 1)} />}
      {choices.status === 'ready' && !noInstallation && (
        <RepositoryPicker
          org={org}
          project={project}
          client={client}
          repositories={choices.repositories}
          connected={connectedIds}
          elsewhere={choices.elsewhere}
          truncated={choices.truncated}
          isFirst={isFirst && !isOldSystem}
          foldsFolders={isOldSystem || newScreens}
          onConnected={(connection) => {
            connectedList.update(items => [...items.filter(r => r.id !== connection.id), connection])
            // it may have taken the place of another one that was kept open
            void connectedList.refresh()
            setNotice(null)
            setConnectedName(connection.fullName)
          }}
        />
      )}
      {connectedName && (
        // the list above it grows
        <div ref={connectedRef}>
          <Notice tone="info">{t('specs.project.repositories.connected', { name: connectedName })} {goOn}</Notice>
        </div>
      )}
      {newScreens && !isOldSystem && hosted.length > 0 && <BegunBefore org={org} project={project} client={client} />}
      {/* DFT-6: whether somebody should be told when it and the documents say different things */}
      <NewChecksOffer client={client} org={org} project={project} at="repositories" level={3} of={connected.items.map(r => r.id).join(' ')} />
      {/* What can be set for the code comes after it was connected: what was said and asked about it stays beside its list */}
      {connected.status === 'ready' && connected.items.length > 0 && <CodeFolders orgId={org.orgId} projectId={project.id} repositories={connected.items} client={client} />}
      {connected.status === 'ready' && connected.items.length > 0 && <CodeAreasSetting orgId={org.orgId} projectId={project.id} repositories={connected.items} client={client} />}
      {/* RPO-12: who owns the code, and who that is here */}
      {connected.status === 'ready' && connected.items.length > 0 && <CodeOwnersSetting orgId={org.orgId} projectId={project.id} repositories={connected.items} client={client} />}
      {connected.status === 'ready' && withCodePage.length > 0 && <CodePagesSetting orgId={org.orgId} projectId={project.id} repositories={withCodePage} client={client} />}
      {/* SCP-9: a new repository, made from one of the organisation's templates */}
      {choices.status === 'ready' && !noInstallation && (
        <NewRepository
          org={org}
          project={project}
          client={client}
          onConnected={({ repository }) => {
            connectedList.update(items => [...items.filter(r => r.id !== repository.id), repository])
            void connectedList.refresh()
          }}
        />
      )}
      <UploadedCode orgId={org.orgId} orgSlug={org.slug} projectId={project.id} projectKey={project.key} client={client} onChanged={() => void connectedList.refresh()} />
      {(connectedName ? connected.items.some(isUploadedCode) : connected.items.length > 0) && goOn}
      <DatabaseImports orgId={org.orgId} orgSlug={org.slug} projectId={project.id} projectKey={project.key} client={client} onChanged={() => void connectedList.refresh()} />
      {disconnecting && (
        <ConfirmDialog
          name="disconnect-repository"
          danger
          title={t('specs.project.repositories.disconnectTitle', { name: disconnecting.fullName })}
          description={<DisconnectWords forks={lostForks?.of === disconnecting.id ? lostForks.names : []} />}
          confirmLabel={t('specs.project.repositories.disconnect')}
          busyLabel={t('specs.project.repositories.disconnecting')}
          describe={error => specsProblem(error)}
          onClose={() => setDisconnecting(null)}
          onConfirm={async () => {
            const connection = disconnecting
            try {
              await client.call('specs.repositories.disconnect', { params: { orgId: org.orgId, projectId: project.id, repositoryId: connection.id } })
            } catch (error) {
              // somebody else took it out in the meantime, which is what was asked for
              if (!specsProblem(error).gone) throw error
            }
            connectedList.update(items => items.filter(r => r.id !== connection.id))
            // another one has its place now
            void connectedList.refresh()
            setConnectedName(null)
            setNotice(t('specs.project.repositories.disconnected', { name: connection.fullName }))
            setDisconnecting(null)
          }}
        />
      )}
    </div>
  )
}

/** The server is asked once a person stops typing for this long. */
const SEARCH_PAUSE_MS = 250

/** Repositories by their name, for an organisation that has more than the list holds; `found` is null while nothing is searched. */
function useRepositorySearch(client: SpecsClient, orgId: string, on: boolean) {
  const [text, setText] = useState('')
  const [answer, setAnswer] = useState<{ found: Repository[]; hasMore: boolean } | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const query = text.trim()
  useEffect(() => {
    setProblem(null)
    if (!on || query === '') {
      setAnswer(null)
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => {
      client.call('repositories.list', { params: { orgId }, query: { query, limit: 100 } }, { signal: controller.signal }).then(
        page => setAnswer({ found: page.items, hasMore: page.nextCursor !== null }),
        (error: unknown) => { if (!controller.signal.aborted) setProblem(specsProblem(error)) },
      )
    }, SEARCH_PAUSE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [client, orgId, on, query])
  return { text, change: setText, found: answer?.found ?? null, hasMore: answer?.hasMore ?? false, problem }
}

/** Connect: a repository of the organisation and its two folders. */
export function RepositoryPicker({ org, project, client, repositories, connected, elsewhere, truncated, isFirst, foldsFolders, onConnected }: {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  repositories: readonly Repository[]
  connected: ReadonlySet<string>
  elsewhere: ReadonlyMap<string, string[]>
  truncated: boolean
  /** The project has none yet, and here is what it can have. */
  isFirst: boolean
  /** Its two folders for texts stay closed: hardly anybody changes them, and the code of an old system is only read. */
  foldsFolders: boolean
  onConnected(connection: SpecProjectRepository): void
}) {
  const { t } = useTranslation()
  const id = useId()
  /** Undefined: the person has not looked at the list yet. */
  const [picked, setPicked] = useState<Repository | null | undefined>(undefined)
  const search = useRepositorySearch(client, org.orgId, truncated)
  const offered = useMemo(() => {
    const listed = search.found ?? repositories
    // the one that was chosen stays when the next search does not find it
    return repositoryChoices(picked && !listed.some(r => r.id === picked.id) ? [picked, ...listed] : listed, connected, elsewhere)
  }, [search.found, repositories, connected, elsewhere, picked])
  const finding = useMemo(() => search.found && searchFinding(search.found, search.hasMore, connected), [search.found, search.hasMore, connected])
  const [specsRoot, setSpecsRoot] = useState(DEFAULT_SPECS_ROOT)
  const [steeringRoot, setSteeringRoot] = useState(DEFAULT_STEERING_ROOT)
  const [showsFolders, setShowsFolders] = useState(false)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const submitter = useMemo(
    () => new Submitter<{ gitRepositoryId: string; specsRoot: string; steeringRoot: string }, SpecProjectRepository>((body, idempotencyKey) =>
      client.call('specs.repositories.connect', { params: { orgId: org.orgId, projectId: project.id }, body }, { idempotencyKey })),
    [client, org.orgId, project.id],
  )
  // the first one of a project, and there is no other: nothing to choose
  const only = picked === undefined && !truncated && connected.size === 0 && offered.length === 1 && !elsewhere.has(offered[0]!.id) ? offered[0] : undefined
  const chosen = picked ? offered.find(r => placeOf(r) === placeOf(picked)) : only
  const sharedWith = chosen ? elsewhere.get(chosen.id) ?? [] : []
  const specsFault = touched ? rootFault(specsRoot) : null
  const steeringFault = touched ? steeringRootFault(specsRoot, steeringRoot) : null

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy) return
    setTouched(true)
    const isFolderWrong = rootFault(specsRoot) !== null || steeringRootFault(specsRoot, steeringRoot) !== null
    if (isFolderWrong) setShowsFolders(true)
    if (!chosen || isFolderWrong) return
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit({ gitRepositoryId: chosen.id, specsRoot: specsRoot.trim(), steeringRoot: steeringRoot.trim() })
    setBusy(false)
    if (outcome.kind === 'done') {
      onConnected(outcome.value)
      setPicked(undefined)
      search.change('')
      setTouched(false)
    } else if (outcome.kind === 'failed') {
      setProblem(specsProblem(outcome.error))
    }
  }

  const folders = (
    <div className="grid gap-4 @lg:grid-cols-2">
      <RootField id={`${id}-specs`} label={t('specs.project.repositories.specsFolder')} hint={t('specs.project.repositories.specsFolderHint')} value={specsRoot} onChange={setSpecsRoot} fault={specsFault} disabled={busy} />
      <RootField id={`${id}-steering`} label={t('specs.project.repositories.steeringFolder')} hint={t('specs.project.repositories.steeringFolderHint')} value={steeringRoot} onChange={setSteeringRoot} fault={steeringFault} disabled={busy} />
    </div>
  )

  if (offered.length === 0 && !truncated) {
    return (
      <div className="flex flex-col gap-1.5">
        <p className="text-label-sm text-foreground/70" data-no-repositories-left="">{repositories.length === 0 ? t('specs.project.repositories.noneInOrg') : t('specs.project.repositories.allConnected')}</p>
        <NotInTheList org={org} />
      </div>
    )
  }
  return (
    <form noValidate onSubmit={event => void submit(event)} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`} aria-labelledby={`${id}-title`} data-connect-repository="">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`${id}-title`} className="text-label font-medium">{t(isFirst ? 'specs.project.repositories.firstTitle' : 'specs.project.repositories.connectTitle')}</h3>
        {isFirst && <p className="text-label-sm text-foreground/70" data-connect-first="">{t('specs.project.repositories.firstText')}</p>}
      </div>
      {truncated && (
        <div className="flex flex-col gap-1.5" data-repository-search="">
          <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t('specs.project.repositories.search')}</label>
          <input
            id={`${id}-search`}
            type="search"
            value={search.text}
            disabled={busy}
            maxLength={100}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={`${id}-search-state`}
            onChange={event => search.change(event.target.value)}
            className="h-9 min-w-0 rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
          <p id={`${id}-search-state`} role="status" className="text-label-sm text-foreground/70">
            {finding ? t(finding.key, { count: finding.count }) : t('specs.project.repositories.truncated')}
          </p>
          <SpecsProblemNotice problem={search.problem} />
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-repository`} className="text-label-sm font-medium">{t('specs.project.repositories.repository')}</label>
        <select
          id={`${id}-repository`}
          value={chosen?.id ?? ''}
          disabled={busy}
          aria-invalid={touched && !chosen ? true : undefined}
          aria-describedby={sharedWith.length > 0 ? `${id}-shared` : touched && !chosen ? `${id}-repository-error` : undefined}
          onChange={event => setPicked(offered.find(r => r.id === event.target.value) ?? null)}
          className="h-9 rounded-md border border-border bg-background px-2 text-label-sm"
          data-repository-select=""
        >
          <option value="">{t('specs.project.repositories.choose')}</option>
          {offered.map(r => (
            <option key={r.id} value={r.id}>
              {elsewhere.has(r.id) ? t('specs.project.repositories.optionShared', { name: r.name }) : r.name}
            </option>
          ))}
        </select>
        {touched && !chosen && <p id={`${id}-repository-error`} className="text-label-sm text-destructive">{t('specs.project.repositories.chooseRequired')}</p>}
        {sharedWith.length > 0 && <p id={`${id}-shared`} className="text-label-sm text-foreground/70" data-shared-note="">{t('specs.project.repositories.sharedNote', { projects: sharedWith.join(', ') })}</p>}
        <NotInTheList org={org} />
      </div>
      {foldsFolders ? (
        <details open={showsFolders} onToggle={event => setShowsFolders(event.currentTarget.open)} data-connect-folders="">
          <summary className="w-fit cursor-pointer text-label-sm text-foreground/70">{t('specs.oldSystem.connect.folders')}</summary>
          <div className="pt-3">{folders}</div>
        </details>
      ) : folders}
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void submit() : undefined} retrying={busy} />
      <div>
        <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-connect-button="">
          {busy ? t('specs.project.repositories.connecting') : t('specs.project.repositories.connect')}
        </PrimaryButton>
      </div>
    </form>
  )
}

/** Where a repository comes from that this list does not have, and who can bring it. */
function NotInTheList({ org }: { org: CurrentOrg }) {
  const { t } = useTranslation()
  return (
    <p className="text-label-sm text-foreground/70" data-repository-missing="">
      {t(roleAllows(org.role, 'git.installation.manage') ? 'specs.project.repositories.missing' : 'specs.project.repositories.missingWho')}{' '}
      <ShellLink href={orgGitSettingsPath(org.slug)} className="font-medium text-accent underline underline-offset-4">{t('specs.project.repositories.gitSettings')}</ShellLink>
    </p>
  )
}

function RootField({ id, label, hint, value, onChange, fault, disabled }: { id: string; label: string; hint: string; value: string; onChange(value: string): void; fault: string | null; disabled: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <input
        id={id}
        value={value}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        maxLength={220}
        aria-invalid={fault ? true : undefined}
        aria-describedby={fault ? `${id}-hint ${id}-error` : `${id}-hint`}
        onChange={event => onChange(event.target.value)}
        className={`h-9 min-w-0 rounded-md border bg-background px-3 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${fault ? 'border-destructive' : 'border-border'}`}
      />
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>
      {fault && <p id={`${id}-error`} className="text-label-sm text-destructive">{t(fault)}</p>}
    </div>
  )
}
