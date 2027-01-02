/**
 * BRN-2 step 4: the **Code coverage** panel of the project's Design page. For each connected repository: how many of
 * the files the code index takes (at its default branch head) the documents' code links cover, by how many documents,
 * two levels of folders with their counts, and the folders nothing covers, by name (`specs.designDocs.coverage`, the
 * numbers the agent's `get_code_coverage` reads). Read when the page opens and on **Refresh** (it may ask the Git host for each
 * repository's head; the server keeps the trees). Under the bar: what is not counted, by reason, with the files' names on
 * demand, and a note when many files are of unknown type (CIX-1, LeftOutFiles.tsx). A repository whose figure changed
 * because copied libraries and generated files are left out says once how much is no longer counted, with a link to the
 * project's setting, until someone who may change that setting puts the note away (CIX-5). One that the code search holds
 * in part says how much, with the folders that come first (RPO-6). A repository that cannot be read says why beside the others, and the
 * panel says when coverage is paused (`specs.repo_sync` off) or the project has no repository. A project whose releases
 * name code can have a release counted instead (RPO-10): its own documents against the code it names.
 */
import { SpecsIcon } from '../components/SpecsIcon'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { coveredPercent, type CodeCoverage, type ReleaseCoverageError, type RepositoryCoverage } from '@nexgile/platform-client'
import { ChartColumn, GitBranch, Info, RefreshCw } from 'lucide-react'
import { formatNumber, formatPercent } from '../../format'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { PartlyIndexed } from '../code/IndexedPart'
import { Submodules } from '../code/Submodules'
import { unknownFiles, type LeftOutRow } from '../code/left-out'
import { useSetFlag } from '../../shell/flags'
import { hostNameKey } from '../../shell/git-host-name'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { codeAreasPath, codeFoldersPath, projectSettingsPath, recoveryPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { START_TITLE } from '../recovery/start-words'
import { NotRead } from '../components/choices'
import { ReleaseCodeSelect } from '../releases/ReleaseCodeSelect'
import { useReleasesWithCode } from '../releases/with-code'
import { LeftOutFiles, ManyUnknownNote, type ReadLeftOutFiles } from './LeftOutFiles'

type State = { status: 'loading' } | { status: 'ready'; coverage: CodeCoverage } | { status: 'error'; error: unknown }

/** The sentence of each reason a repository was not counted; `{{host}}` is its Git host's name. */
export const COVERAGE_ERROR_KEYS: Record<ReleaseCoverageError, string> = {
  paused: 'specs.designDocs.coverage.error.paused',
  not_supported: 'specs.designDocs.coverage.error.notSupported',
  github_unavailable: 'specs.designDocs.coverage.error.hostUnavailable',
  host_unavailable: 'specs.designDocs.coverage.error.hostUnavailable',
  rate_limited: 'specs.designDocs.coverage.error.rateLimited',
  installation_suspended: 'specs.designDocs.coverage.error.installationSuspended',
  installation_removed: 'specs.designDocs.coverage.error.installationRemoved',
  repository_removed: 'specs.designDocs.coverage.error.repositoryRemoved',
  access_refused: 'specs.designDocs.coverage.error.accessRefused',
  missing_scope: 'specs.designDocs.coverage.error.missingScope',
  reading_files: 'specs.designDocs.coverage.error.readingFiles',
  release_not_found: 'specs.designDocs.coverage.error.releaseNotFound',
  release_without_code: 'specs.designDocs.coverage.error.releaseWithoutCode',
}

const counts = (covered: number, files: number) => ({ covered: formatNumber(covered), files: formatNumber(files), percent: formatPercent(coveredPercent(covered, files)) })

/** A bar of the covered share; the text beside it says the same, so it is hidden from screen readers. */
function Bar({ covered, files }: { covered: number; files: number }) {
  const width = files === 0 ? 0 : (covered * 100) / files
  return (
    <div aria-hidden="true" className="h-2 w-full overflow-hidden rounded-full bg-foreground/10">
      <div className="h-full rounded-full bg-accent" style={{ width: `${width}%` }} />
    </div>
  )
}

/** Reads the names of the files one row of a repository's `leftOut` counts. */
export type ReadRepositoryLeftOut = (repositoryId: string, row: LeftOutRow) => ReturnType<ReadLeftOutFiles>

/** What someone who may change the project's repositories can do about a repository's notes; null for everyone else. */
export interface NoteActions {
  /** The setting's address. */
  href: string
  /** The address of the folders that are indexed first (RPO-6). */
  areasHref: string
  /** The address of the project's repositories, to connect one that is a submodule (RPO-11). */
  repositoriesHref: string
  /** Puts the note away for everyone; the caller reports a failure. */
  dismiss(repositoryId: string): Promise<void>
}

/** CIX-5: how much of the repository is not counted any more. */
function NoLongerCounted({ repo, actions }: { repo: RepositoryCoverage; actions: NoteActions | null }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const [state, setState] = useState<{ busy: boolean; problem: SpecsProblem | null }>({ busy: false, problem: null })
  if (!repo.newlyLeftOut) return null
  const { folders, files } = repo.newlyLeftOut
  const text = folders > 0
    ? t('specs.codeFolders.note.folders', { count: folders, folders: formatNumber(folders) })
    : t('specs.codeFolders.note.files', { count: files, files: formatNumber(files) })
  async function dismiss() {
    if (!actions || state.busy) return
    setState({ busy: true, problem: null })
    try {
      await actions.dismiss(repo.repositoryId)
    } catch (error) {
      setState({ busy: false, problem: specsProblem(error) })
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-sunken p-3 text-label-sm" data-coverage-newly-left-out={`${folders}/${files}`}>
      <p className="flex items-start gap-1.5">
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
        <span className="min-w-0">{text}{actions ? '' : ` ${who('specs.codeFolders.note.whoCan')}`}</span>
      </p>
      {actions && (
        <div className="flex flex-wrap items-center gap-3">
          <ShellLink href={actions.href} className="font-medium text-accent underline underline-offset-4">{t('specs.codeFolders.note.open')}</ShellLink>
          <SecondaryButton onClick={() => void dismiss()} disabled={state.busy} aria-label={t('specs.codeFolders.note.dismissOf', { name: repo.fullName })} data-coverage-note-dismiss="">
            {t('specs.codeFolders.note.dismiss')}
          </SecondaryButton>
        </div>
      )}
      <SpecsProblemNotice problem={state.problem} />
    </div>
  )
}

function RepositoryPanel({ repo, readLeftOut, note }: { repo: RepositoryCoverage; readLeftOut: ReadRepositoryLeftOut; note: NoteActions | null }) {
  const { t } = useTranslation()
  const unknown = unknownFiles(repo.leftOut?.groups ?? [])
  const headingId = `code-coverage-repo-${repo.repositoryId}`
  // They are no folder, so the names of the folders with nothing covered do not hold them
  const rootUncovered = !!repo.rootFiles && repo.rootFiles.files > 0 && repo.rootFiles.covered === 0
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2 rounded-md border border-border p-3" data-coverage-repo={repo.fullName}>
      <h3 id={headingId} className="break-all font-mono text-label font-medium">
        {repo.fullName}
      </h3>
      {repo.error !== null || repo.files === null || repo.covered === null ? (
        <p className="text-label-sm" data-coverage-error={repo.error ?? ''}>
          {t(COVERAGE_ERROR_KEYS[repo.error ?? 'github_unavailable'], { host: t(hostNameKey(repo.provider)) })}
        </p>
      ) : (
        <>
          <p className="text-label-sm" data-coverage-summary={`${repo.covered}/${repo.files}/${repo.documents}`}>
            {repo.files === 0
              ? t(unknown > 0 ? 'specs.designDocs.coverage.summaryUnknown' : 'specs.designDocs.coverage.noFiles', { files: formatNumber(0), unknown: formatNumber(unknown) })
              : t('specs.designDocs.coverage.summary', { ...counts(repo.covered, repo.files), documents: formatNumber(repo.documents ?? 0) })}
          </p>
          <NoLongerCounted repo={repo} actions={note} />
          {repo.leftOut?.manyUnknown && repo.files > 0 && <ManyUnknownNote />}
          {repo.files > 0 && <Bar covered={repo.covered} files={repo.files} />}
          {repo.leftOut && <LeftOutFiles key={repo.commitSha} leftOut={repo.leftOut} read={row => readLeftOut(repo.repositoryId, row)} />}
          {repo.commitSha && (
            <p className="text-label-sm text-foreground/70">{t('specs.designDocs.coverage.commit', { branch: repo.release?.name ?? repo.defaultBranch ?? 'main', sha: repo.commitSha.slice(0, 7) })}</p>
          )}
          {repo.truncated && <p className="text-label-sm">{t('specs.designDocs.coverage.truncated')}</p>}
          {repo.partlyIndexed && <PartlyIndexed part={repo.partlyIndexed} chooseHref={note?.areasHref ?? null} />}
          {repo.submodules && <Submodules submodules={repo.submodules} connect={note ? { href: note.repositoriesHref } : 'ask'} />}
          {repo.files > 0 && (
            <>
              <table className="spec-list-table w-full border-collapse text-left text-label-sm" data-coverage-folders="">
                <caption className="sr-only">{t('specs.designDocs.coverage.caption', { repository: repo.fullName })}</caption>
                <thead>
                  <tr className="border-b border-border text-foreground/70">
                    <th scope="col" className="py-1 pr-2 font-medium">{t('specs.designDocs.coverage.folder')}</th>
                    <th scope="col" className="py-1 pr-2 text-right font-medium">{t('specs.designDocs.coverage.covered')}</th>
                    <th scope="col" className="py-1 pr-2 text-right font-medium">{t('specs.designDocs.coverage.files')}</th>
                    <th scope="col" className="py-1 text-right font-medium">{t('specs.designDocs.coverage.share')}</th>
                  </tr>
                </thead>
                <tbody>
                  {repo.rootFiles && repo.rootFiles.files > 0 && (
                    <tr className="border-b border-border align-top" data-coverage-folder="" data-coverage-counts={`${repo.rootFiles.covered}/${repo.rootFiles.files}`}>
                      <th scope="row" className="py-1 pr-2 font-normal italic">{t('specs.designDocs.coverage.rootFiles')}</th>
                      <td className="py-1 pr-2 text-right tabular-nums">{formatNumber(repo.rootFiles.covered)}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{formatNumber(repo.rootFiles.files)}</td>
                      <td className="py-1 text-right tabular-nums">{formatPercent(coveredPercent(repo.rootFiles.covered, repo.rootFiles.files))}</td>
                    </tr>
                  )}
                  {repo.folders.map(f => (
                    <tr key={f.path} className="border-b border-border align-top" data-coverage-folder={f.path} data-coverage-counts={`${f.covered}/${f.files}`}>
                      <th scope="row" className={`break-all py-1 pr-2 font-mono ${f.depth === 1 ? 'font-medium' : 'pl-4 font-normal'}`}>
                        {f.path}
                      </th>
                      <td className="py-1 pr-2 text-right tabular-nums">{formatNumber(f.covered)}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{formatNumber(f.files)}</td>
                      <td className="py-1 text-right tabular-nums">{formatPercent(coveredPercent(f.covered, f.files))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {repo.foldersTruncated && <p className="text-label-sm text-foreground/70">{t('specs.designDocs.coverage.foldersTruncated', { shown: formatNumber(repo.folders.length) })}</p>}
              <h4 className="text-label-sm font-semibold">{t('specs.designDocs.coverage.uncoveredTitle')}</h4>
              {repo.uncovered.length === 0 && !rootUncovered ? (
                <p className="text-label-sm text-foreground/70" data-coverage-uncovered="">{t('specs.designDocs.coverage.uncoveredNone')}</p>
              ) : (
                <ul className="flex flex-wrap gap-x-3 gap-y-1 text-label-sm" data-coverage-uncovered={repo.uncovered.join(' ')}>
                  {rootUncovered && <li className="italic">{t('specs.designDocs.coverage.rootFiles')}</li>}
                  {repo.uncovered.map(path => (
                    <li key={path} className="break-all font-mono">
                      {path}
                    </li>
                  ))}
                  {repo.uncoveredTruncated && <li className="text-foreground/70">{t('specs.designDocs.coverage.uncoveredMore')}</li>}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}

const withoutNote = (coverage: CodeCoverage, repositoryId: string): CodeCoverage => ({
  ...coverage,
  repositories: coverage.repositories.map(r => (r.repositoryId === repositoryId ? { ...r, newlyLeftOut: null } : r)),
})

export function CodeCoverageView({ coverage, orgSlug, projectKey, readLeftOut, note = null }: { coverage: CodeCoverage; orgSlug: string; projectKey: string; readLeftOut: ReadRepositoryLeftOut; note?: NoteActions | null }) {
  const { t } = useTranslation()
  if (coverage.paused) return <p className="text-label-sm" data-coverage-paused="">{t('specs.designDocs.coverage.paused')}</p>
  if (coverage.repositories.length === 0) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-sunken p-3" data-coverage-repos="0">
        <div className="flex min-w-0 items-center gap-2.5">
          <GitBranch aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          <p className="text-label-sm text-muted-foreground">{t('specs.designDocs.coverage.noRepository')}</p>
        </div>
        {/* only for who may connect one: `note` is theirs alone */}
        {note && (
          <ShellLink href={note.repositoriesHref} className={`${SECONDARY_BUTTON_CLASS} min-h-9 max-w-full !px-3 text-label-sm no-underline`}>
            {t('specs.designDocs.coverage.openSettings')}
          </ShellLink>
        )}
      </div>
    )
  }
  const counted = coverage.repositories.filter(r => r.error === null).length
  return (
    <div className="flex flex-col gap-3">
      {coverage.repositories.map(repo => (
        <RepositoryPanel key={repo.repositoryId} repo={repo} readLeftOut={readLeftOut} note={note} />
      ))}
      {coverage.notCounted !== undefined && (
        <p className="text-label-sm" data-coverage-more-repositories={coverage.notCounted}>
          {t('specs.designDocs.coverage.moreRepositories', { count: coverage.notCounted, more: formatNumber(coverage.notCounted), shown: formatNumber(coverage.repositories.length) })}
        </p>
      )}
      {coverage.repositories.length > 1 && counted > 0 && (
        <p className="text-label-sm font-medium" data-coverage-totals={`${coverage.totals.covered}/${coverage.totals.files}/${coverage.totals.documents}`}>
          {t('specs.designDocs.coverage.totals', { ...counts(coverage.totals.covered, coverage.totals.files), documents: formatNumber(coverage.totals.documents) })}
        </p>
      )}
    </div>
  )
}

export function CodeCoveragePanel({ orgId, orgSlug, projectId, projectKey, canManage = false, recoveryOn = false, releasesOn = false, client }: { orgId: string; orgSlug: string; projectId: string; projectKey: string; canManage?: boolean; /** RPO-7.3: the project can have long recovery runs. */ recoveryOn?: boolean; /** RPO-10: a release's code can be counted. */ releasesOn?: boolean; client: Pick<SpecsClient, 'call'> }) {
  const { t } = useTranslation()
  const [state, setState] = useState<State>({ status: 'loading' })
  const [refreshing, setRefreshing] = useState(false)
  const isInDepth = useSetFlag('specs.full_depth', orgId)
  const releases = useReleasesWithCode(client, orgId, projectId, releasesOn)
  const [release, setRelease] = useState<string | null>(null)
  const round = useRef(0)

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (quiet) setRefreshing(true)
      else setState({ status: 'loading' })
      try {
        const coverage = await client.call('specs.designDocs.coverage', { params: { orgId, projectId }, query: release ? { release } : {} })
        if (mine === round.current) setState({ status: 'ready', coverage })
      } catch (error) {
        if (mine === round.current) setState({ status: 'error', error })
      } finally {
        if (mine === round.current) setRefreshing(false)
      }
    },
    [client, orgId, projectId, release],
  )
  useEffect(() => {
    void load(false)
  }, [load])
  const readLeftOut = useCallback<ReadRepositoryLeftOut>(
    (repositoryId, row) =>
      client.call('specs.designDocs.coverageLeftOut', { params: { orgId, projectId }, query: { repositoryId, reason: row.reason, ...(row.label === null ? {} : { label: row.label }), ...(release ? { release } : {}) } }),
    [client, orgId, projectId, release],
  )
  const heading = useRef<HTMLHeadingElement>(null)
  const note = useMemo<NoteActions | null>(
    () =>
      canManage
        ? {
            href: codeFoldersPath(orgSlug, projectKey),
            areasHref: codeAreasPath(orgSlug, projectKey),
            repositoriesHref: projectSettingsPath(orgSlug, projectKey, 'repositories'),
            async dismiss(repositoryId) {
              await client.call('specs.codeRules.noteSeen', { params: { orgId, projectId, repositoryId } })
              setState(now => (now.status === 'ready' ? { status: 'ready', coverage: withoutNote(now.coverage, repositoryId) } : now))
              // the pressed button went with the note
              heading.current?.focus({ preventScroll: true })
            },
          }
        : null,
    [canManage, client, orgId, orgSlug, projectId, projectKey],
  )

  return (
    <section aria-labelledby="code-coverage-title" className={`${SPECS_PANEL} min-w-0`} data-code-coverage="">
      <header className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:items-center sm:px-5 sm:py-4">
        <div className="flex min-w-0 items-start gap-3">
          <SpecsIcon><ChartColumn className="size-5" /></SpecsIcon>
          <div className="min-w-0">
            <h2 ref={heading} tabIndex={-1} id="code-coverage-title" className="text-xl font-semibold tracking-tight outline-none">{t('specs.designDocs.coverage.title')}</h2>
            <p className="mt-1 max-w-3xl text-label-sm text-muted-foreground">{t('specs.designDocs.coverage.intro')}</p>
          </div>
        </div>
        {state.status !== 'loading' && (
          <SecondaryButton className="min-h-10 gap-2" onClick={() => void load(true)} disabled={refreshing} aria-busy={refreshing} data-coverage-refresh="">
            <RefreshCw aria-hidden="true" className={`size-4 shrink-0 ${refreshing ? 'motion-safe:animate-spin' : ''}`} />
            {refreshing ? t('specs.designDocs.coverage.refreshing') : t('specs.designDocs.coverage.refresh')}
          </SecondaryButton>
        )}
      </header>
      <div className="border-t border-border p-4 sm:px-5">
        <div className="mb-4 max-w-md empty:hidden"><NotRead choices={releases} /></div>
        {releases.items && releases.items.length > 0 && (
          <div className="mb-4 max-w-md" data-coverage-release={release ?? ''}>
            <ReleaseCodeSelect label={t('specs.designDocs.coverage.release.label')} today={t('specs.designDocs.coverage.release.today')} value={release} releases={releases.items} onChange={setRelease} />
          </div>
        )}
        {state.status === 'loading' && <SkeletonRows rows={2} label={t('specs.designDocs.coverage.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load(false)} />}
        {state.status === 'ready' && <CodeCoverageView coverage={state.coverage} orgSlug={orgSlug} projectKey={projectKey} readLeftOut={readLeftOut} note={note} />}
        {recoveryOn && release === null && state.status === 'ready' && state.coverage.repositories.length > 0 && (
          <p className="mt-3 text-label-sm" data-recovery-entry="">
            {t(isInDepth ? 'specs.recovery.entry.whole' : 'specs.recovery.entry.text')}{' '}
            <ShellLink href={recoveryPath(orgSlug, projectKey)} className="font-medium text-accent underline underline-offset-4">{t(isInDepth ? START_TITLE : 'specs.recovery.entry.link')}</ShellLink>
          </p>
        )}
      </div>
    </section>
  )
}
