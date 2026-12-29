/**
 * A project's releases and baselines, `/o/:orgSlug/specs/:projectKey/releases` (SCP-4): the planned ones first, then the
 * frozen ones, newest first, each with its day, what it holds and the code it stands for; the ones an Owner deleted, with
 * who, when and why.
 *
 * Every role reads them, opens a frozen one and downloads it. Owners and Admins plan, change and freeze, and set what
 * stops a freeze; only an Owner deletes. The buttons follow the API's `allowed`, which checks each request again. A
 * release that names code has **Ask about this release** for everyone who may ask the agent (RPO-10). Below them stand the
 * fixes on release branches that the default branch does not have (RPO-14, `ReleaseFixesSection`).
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RELEASE_LIMITS, type DeletedRelease, type Release, type ReleasePage as ReleaseList, type ReleasePolicy, type ReleasesAction, type SpecProjectDetail } from '@nexgile/platform-client'
import { CalendarDays, GitBranch, Package, Plus, ShieldCheck, Snowflake } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../format'
import { PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellHash } from '../../shell/router'
import { ProjectEmpty } from '../components/ProjectEmpty'
import type { OwnInBar } from '../components/FrameBar'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { rightsOf } from '../automations/model'
import { useNewScreens } from '../hooks/useNewScreens'
import { useProjectEvents } from '../hooks/useSpecsProject'
import { projectAllows } from '../permissions'
import { WithProject } from '../pages/ProjectHomePage'
import { releaseComparePath, releasePath, scopePath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { AskAboutRelease } from './AskAgentButtons'
import { releaseProblem } from './model'
import { DownloadRelease, ReleaseKindBadge, useHolds, type ReleasesClient } from './parts'
import { DeleteReleaseDialog, FreezeDialog, PolicyDialog } from './ReleaseDialogs'
import { ReleaseFixesSection } from './ReleaseFixesSection'
import { ReleaseForm } from './ReleaseForm'

const PAGE = 25

export default function ReleasesPage({ projectKey, client = platform }: { projectKey: string; client?: ReleasesClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Releases key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}

type List =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; items: Release[]; deleted: DeletedRelease[]; nextCursor: string | null; policy: ReleasePolicy; allowed: readonly ReleasesAction[]; loadingMore: boolean; moreError: unknown }

type Dialog = { kind: 'new' } | { kind: 'policy' } | { kind: 'change' | 'freeze' | 'delete'; release: Release }

export interface ReleaseRowProps {
  orgSlug: string
  projectKey: string
  orgId: string
  release: Release
  allowed: readonly ReleasesAction[]
  client: ReleasesClient
  onDialog(dialog: Dialog): void
}

export function ReleaseRow({ orgSlug, projectKey, orgId, release: r, allowed, client, onDialog }: ReleaseRowProps) {
  const { t } = useTranslation()
  const { dateTime, day } = useVersionTimes()
  const holds = useHolds()
  const scopeOn = useFlag('specs.scope', orgId)
  const frozen = r.state === 'frozen'
  const write = allowed.includes('releases.write')
  // The source of a statement in a one-page summary leads to a release that has no page yet: `#release-<id>`
  const isAsked = useShellHash() === `#release-${r.id}`
  const row = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (!isAsked) return
    row.current?.scrollIntoView?.({ block: 'nearest' })
    row.current?.focus({ preventScroll: true })
  }, [isAsked])
  const scope = r.scope.type === 'project' ? null : r.scope.type === 'features' ? t('specs.releases.list.features', { count: r.scope.featureIds.length }) : t('specs.releases.list.specs', { count: r.scope.specIds.length })
  return (
    <li ref={row} tabIndex={isAsked ? -1 : undefined} className="flex min-w-0 scroll-mt-4 flex-col gap-3 rounded-sm px-4 py-4 outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset sm:px-5 lg:flex-row lg:items-start lg:justify-between" data-release-row={r.id} data-release-state={r.state}>
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {frozen ? (
            <ShellLink href={releasePath(orgSlug, projectKey, r.id)} className="min-w-0 text-label font-semibold wrap-anywhere underline-offset-2 hover:underline" data-release-link=""><span {...nameProps(r.name, 100)} /></ShellLink>
          ) : (
            <span className="min-w-0 text-label font-semibold wrap-anywhere" {...nameProps(r.name, 100)} data-release-name="" />
          )}
          <ReleaseKindBadge kind={r.kind} />
          {!frozen && <span className="rounded bg-foreground/[0.06] px-1.5 py-0.5 text-label-sm" data-release-planned="">{t('specs.releases.list.planned')}</span>}
        </div>
        {r.note && <p className="line-clamp-3 max-w-3xl text-label-sm whitespace-pre-line wrap-anywhere">{r.note}</p>}
        <p className="text-label-sm text-foreground/70">
          {frozen
            ? r.frozenByName
              ? t('specs.releases.list.frozenBy', { time: dateTime(r.frozenAt!), name: r.frozenByName })
              : t('specs.releases.list.frozenAt', { time: dateTime(r.frozenAt!) })
            : t('specs.releases.list.notFrozen')}
          {frozen && ` · ${holds(r)}`}
          {scope && ` · ${scope}`}
        </p>
        {(r.date || r.repositories.length > 0) && (
          <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-label-sm text-foreground/70">
            {r.date && <li className="inline-flex items-center gap-1.5"><CalendarDays aria-hidden="true" className="size-3.5 shrink-0" /><span className="sr-only">{t('specs.releases.form.date')}: </span><time dateTime={r.date}>{day(r.date)}</time></li>}
            {r.repositories.map((g) => <li key={`${g.repositoryId}:${g.fullName}:${g.ref}`} className="inline-flex min-w-0 items-center gap-1.5"><GitBranch aria-hidden="true" className="size-3.5 shrink-0" /><span className="min-w-0 wrap-anywhere">{g.fullName} <code className="font-mono">{g.ref}</code></span></li>)}
          </ul>
        )}
      </div>
      <div className="flex min-w-0 flex-wrap gap-2 lg:shrink-0 lg:justify-end">
        {frozen && <ShellLink href={releaseComparePath(orgSlug, projectKey, r.id)} className={SECONDARY_BUTTON_CLASS} aria-label={t('specs.releases.compare.of', { name: r.name })} data-release-compare="">{t('specs.releases.compare.button')}</ShellLink>}
        {frozen && <DownloadRelease orgId={orgId} release={r} client={client} />}
        {!frozen && scopeOn && <ShellLink href={scopePath(orgSlug, projectKey, { type: 'release', id: r.id })} className={SECONDARY_BUTTON_CLASS} aria-label={t('specs.scope.openOf', { name: r.name })} data-release-scope="">{t('specs.scope.title')}</ShellLink>}
        <AskAboutRelease orgId={orgId} release={r} of />
        {!frozen && write && (
          <>
            <PrimaryButton className="gap-1.5" onClick={() => onDialog({ kind: 'freeze', release: r })} aria-label={t('specs.releases.freeze.of', { name: r.name })} data-release-freeze=""><Snowflake aria-hidden="true" className="size-4 shrink-0" />{t('specs.releases.freeze.button')}</PrimaryButton>
            <SecondaryButton onClick={() => onDialog({ kind: 'change', release: r })} aria-label={t('specs.releases.list.changeOf', { name: r.name })} data-release-change="">{t('specs.releases.list.change')}</SecondaryButton>
          </>
        )}
        {allowed.includes('releases.delete') && <SecondaryButton onClick={() => onDialog({ kind: 'delete', release: r })} aria-label={t('specs.releases.delete.of', { name: r.name })} data-release-delete="">{t('specs.releases.delete.button')}</SecondaryButton>}
      </div>
    </li>
  )
}

export function DeletedReleases({ deleted }: { deleted: readonly DeletedRelease[] }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  if (deleted.length === 0) return null
  return (
    <details className={`${SPECS_PANEL} px-4 py-3 sm:px-5`} data-releases-deleted={deleted.length}>
      <summary className="cursor-pointer text-label-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{deleted.length >= RELEASE_LIMITS.deletedListed ? t('specs.releases.list.deletedNewest', { max: formatNumber(deleted.length) }) : t('specs.releases.list.deleted', { count: deleted.length })}</summary>
      <ul className="mt-3 flex min-w-0 flex-col gap-3">
        {deleted.map((d) => (
          <li key={d.id} className="flex min-w-0 flex-col gap-0.5 text-label-sm" data-release-deleted={d.id}>
            <span className="font-medium wrap-anywhere" {...nameProps(d.name, 100)} />
            <span className="text-foreground/70">{d.deletedByName ? t('specs.releases.list.deletedBy', { time: dateTime(d.deletedAt), name: d.deletedByName }) : t('specs.releases.list.deletedAt', { time: dateTime(d.deletedAt) })}</span>
            <span className="whitespace-pre-line wrap-anywhere">{t('specs.releases.list.reason', { reason: d.reason })}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

function Releases({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: ReleasesClient }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const id = useId()
  const [list, setList] = useState<List>({ status: 'loading' })
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [said, setSaid] = useState('')
  const reads = useRef(0)
  const fixesOn = useFlag('specs.release_fixes', org.orgId)
  const params = { orgId: org.orgId, projectId: project.id }

  const read = useCallback(
    async (quiet: boolean) => {
      const mine = ++reads.current
      if (!quiet) setList({ status: 'loading' })
      try {
        const page: ReleaseList = await client.call('specs.releases.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: PAGE } })
        if (mine === reads.current) setList({ status: 'ready', ...page, loadingMore: false, moreError: null })
      } catch (error) {
        // a quiet read that failed leaves the list as it is; the next event or action reads again
        if (mine === reads.current && !quiet) setList({ status: 'error', error })
      }
    },
    [client, org.orgId, project.id],
  )
  useEffect(() => {
    void read(false)
    return () => {
      reads.current += 1
    }
  }, [read])
  useProjectEvents(org.orgId, project.id, () => void read(true))

  async function more() {
    if (list.status !== 'ready' || !list.nextCursor || list.loadingMore) return
    const mine = reads.current
    setList({ ...list, loadingMore: true, moreError: null })
    try {
      const page = await client.call('specs.releases.list', { params, query: { limit: PAGE, cursor: list.nextCursor } })
      if (mine === reads.current) setList((now) => (now.status === 'ready' ? { ...now, items: [...now.items, ...page.items.filter((r) => !now.items.some((i) => i.id === r.id))], nextCursor: page.nextCursor, loadingMore: false } : now))
    } catch (moreError) {
      if (mine === reads.current) setList((now) => (now.status === 'ready' ? { ...now, loadingMore: false, moreError } : now))
    }
  }

  const done = (words: string) => {
    setDialog(null)
    setSaid(words)
    void read(true)
  }
  const close = () => {
    setDialog(null)
    // another tab may have changed what the dialog was about
    void read(true)
  }
  const write = list.status === 'ready' && list.allowed.includes('releases.write')
  /** The release of an open form as the list has it now. */
  const now = (release: Release): Release => (list.status === 'ready' && list.items.find((one) => one.id === release.id)) || release
  // a release that was frozen or deleted took the button that was pressed with it: the reader goes on from the heading
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (said && dialog === null && isFocusLost()) title.current?.focus()
  }, [list, dialog, said])

  const own: OwnInBar = {
    fact: t('specs.releases.fact'),
    action: write && { id: 'new', label: t('specs.releases.new'), icon: Plus, data: { 'data-release-new': '' }, onSelect: () => setDialog({ kind: 'new' }) },
    entries: [write && { id: 'policy', label: t('specs.releases.policy.title'), icon: ShieldCheck, data: { 'data-release-policy-open': '' }, onSelect: () => setDialog({ kind: 'policy' }) }],
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="releases" own={own}>
      <section className={`flex min-w-0 flex-col ${newScreens ? 'gap-4' : 'gap-5'}`} aria-labelledby={`${id}-title`} data-releases="">
        {newScreens ? (
          <h2 ref={title} tabIndex={-1} id={`${id}-title`} className="sr-only">{t('specs.releases.title')}</h2>
        ) : (
          <div className="specs-intro flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-col gap-1">
              <h2 ref={title} tabIndex={-1} id={`${id}-title`} className="text-xl font-semibold tracking-tight outline-none">{t('specs.releases.title')}</h2>
              <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.releases.intro')}</p>
            </div>
            {write && (
              <div className="flex min-w-0 flex-wrap gap-2 sm:shrink-0">
                <PrimaryButton onClick={() => setDialog({ kind: 'new' })} data-release-new="">{t('specs.releases.new')}</PrimaryButton>
                <SecondaryButton onClick={() => setDialog({ kind: 'policy' })} data-release-policy-open="">{t('specs.releases.policy.title')}</SecondaryButton>
              </div>
            )}
          </div>
        )}
        <p role="status" className={said ? 'text-label-sm' : 'sr-only'} data-releases-said="">{said}</p>
        {list.status === 'loading' && <SkeletonRows rows={3} label={t('specs.releases.loading')} />}
        {list.status === 'error' && <SpecsProblemNotice problem={releaseProblem(list.error)} onRetry={() => void read(false)} />}
        {list.status === 'ready' && list.items.length === 0 && (
          <ProjectEmpty icon={Package} data-releases-empty=""><p className="text-label-sm text-muted-foreground">{t(write ? 'specs.releases.emptyWriter' : 'specs.releases.empty')}</p></ProjectEmpty>
        )}
        {list.status === 'ready' && list.items.length > 0 && (
          <ul className={`${SPECS_PANEL} divide-y divide-border`} aria-labelledby={`${id}-title`} data-releases-list="">
            {list.items.map((r) => <ReleaseRow key={r.id} orgSlug={org.slug} projectKey={project.key} orgId={org.orgId} release={r} allowed={list.allowed} client={client} onDialog={setDialog} />)}
          </ul>
        )}
        {list.status === 'ready' && list.moreError != null && <SpecsProblemNotice problem={releaseProblem(list.moreError)} />}
        {list.status === 'ready' && list.nextCursor && <SecondaryButton className="self-center" onClick={() => void more()} disabled={list.loadingMore} data-releases-more="">{list.loadingMore ? t('specs.releases.loading') : t('specs.releases.list.more')}</SecondaryButton>}
        {fixesOn && <ReleaseFixesSection {...params} orgSlug={org.slug} projectKey={project.key} write={projectAllows(project, 'workItem.write')} automations={rightsOf(project.myRole).canManage} client={client} />}
        {list.status === 'ready' && <DeletedReleases deleted={list.deleted} />}
      </section>
      {dialog?.kind === 'new' && <ReleaseForm {...params} client={client} onClose={close} onSaved={({ release: r }) => done(t(r.state === 'frozen' ? 'specs.releases.said.frozen' : 'specs.releases.said.planned', { name: r.name }))} />}
      {dialog?.kind === 'change' && <ReleaseForm {...params} client={client} release={now(dialog.release)} onStale={() => void read(true)} onClose={close} onSaved={({ release: r }) => done(t('specs.releases.said.changed', { name: r.name }))} />}
      {dialog?.kind === 'freeze' && <FreezeDialog {...params} client={client} release={dialog.release} onClose={close} onFrozen={({ release: r }) => done(t('specs.releases.said.frozen', { name: r.name }))} />}
      {dialog?.kind === 'delete' && <DeleteReleaseDialog orgId={org.orgId} client={client} release={now(dialog.release)} onStale={() => void read(true)} onClose={close} onDeleted={() => done(t('specs.releases.said.deleted', { name: dialog.release.name }))} />}
      {dialog?.kind === 'policy' && list.status === 'ready' && <PolicyDialog {...params} client={client} policy={list.policy} onClose={close} onSaved={() => done(t('specs.releases.said.policy'))} />}
    </ProjectFrame>
  )
}
