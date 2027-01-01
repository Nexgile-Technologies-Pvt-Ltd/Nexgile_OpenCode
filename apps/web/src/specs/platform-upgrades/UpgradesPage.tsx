/**
 * What a project has on SAP and Salesforce, `/o/:orgSlug/specs/:projectKey/upgrades` (IMP-9, docs/specs/platform-upgrades.md): its
 * components by the way they were made and how much an upgrade puts each way at risk, the versions of Salesforce's API they call, and
 * the upgrades that were compared with the vendor's notes.
 *
 * Everyone in the project reads it. Whoever edits its documents has the repositories read again, changes a risk with a reason and
 * starts an upgrade. A repository that was not read, or not whole, is named above everything else.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Platform, PlatformApiVersions, PlatformOverview, PlatformUpgradeSummary, PlatformWayCount, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate, formatDay, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform as platformClient } from '../../shell/platform'
import { useWayFromHere } from '../../shell/router'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useChoicesInAddress } from '../hooks/useInAddress'
import { useOneAction } from '../hooks/useOneAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { featuresPath, platformUpgradePath } from '../paths'
import { Components, FILTER_VALUES, NO_FILTERS, type Filters, type Place } from './Components'
import { RiskDialog, UpgradeDialog } from './dialogs'
import { AT_WORK_MS, CLASS_KEYS, isAtWork, PLATFORM_KEYS, roundOf, upgradesProblem, wayWords } from './model'
import { AtWork, LINK, Panel, RepositoryLine, RiskBadge, UnreadRepositories } from './parts'

/** How many components were made in each way, what an upgrade means for it, and why this project says otherwise. */
export function Ways({ platform, ways, mayEdit, onShow, onRisk }: { platform: Platform; ways: readonly PlatformWayCount[]; mayEdit: boolean; onShow(way: PlatformWayCount): void; onRisk(way: PlatformWayCount): void }) {
  const { t } = useTranslation()
  return (
    <ul className={`${SPECS_PANEL} flex min-w-0 flex-col divide-y divide-border`} data-platform-ways={platform}>
      {ways.map((w) => {
        const words = wayWords(platform, w.way)
        return (
          <li key={w.way} className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3 text-label-sm sm:px-5" data-platform-way={w.way}>
            <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h4 className="font-semibold">{t(words.name)}</h4>
                <RiskBadge risk={w.risk} />
                <span className="text-foreground/70">{t(CLASS_KEYS[w.class])}</span>
              </div>
              <p className="text-foreground/80">{t(words.text)}</p>
              {w.changed && (
                <p className="wrap-anywhere" data-risk-changed="">
                  {t('specs.upgrades.risk.changedBy', { person: w.changed.by?.name ?? t('specs.upgrades.component.somebody'), date: formatDate(w.changed.at) })} <span dir="auto">{w.changed.reason}</span>
                </p>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <SecondaryButton onClick={() => onShow(w)} aria-label={t('specs.upgrades.ways.show', { count: w.count, formatted: formatNumber(w.count), way: t(words.name) })} data-way-count={w.count}>{t('specs.upgrades.ways.count', { count: w.count, formatted: formatNumber(w.count) })}</SecondaryButton>
              {mayEdit && <SecondaryButton onClick={() => onRisk(w)} aria-label={t('specs.upgrades.risk.changeOf', { way: t(words.name) })} data-way-risk="">{t('specs.upgrades.risk.change')}</SecondaryButton>}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** Calls stop with their version; what was only saved with an old one goes on running, and both are said apart. */
export function ApiVersions({ versions, onShow }: { versions: PlatformApiVersions; onShow(api: 'calls' | 'saved'): void }) {
  const { t } = useTranslation()
  const id = useId()
  const leaving = (of: PlatformApiVersions['calls']) => of.filter((v) => v.state === 'retired' || v.state === 'ending')
  const lines = (of: PlatformApiVersions['calls'], kind: 'calls' | 'saved') => (
    <ul className="flex min-w-0 list-disc flex-col gap-0.5 ps-5">
      {leaving(of).map((v) => (
        <li key={v.version} data-api-version={v.version} data-api-kind={kind}>
          {t(v.state === 'retired' ? 'specs.upgrades.api.lineRetired' : 'specs.upgrades.api.lineEnding', { count: v.count, formatted: formatNumber(v.count), version: v.version.toFixed(1), release: v.since ?? '' })}
        </li>
      ))}
    </ul>
  )
  return (
    <Panel id={id} title={t('specs.upgrades.api.title')}>
      <div className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 text-label-sm sm:px-5`} data-api-versions="">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="font-semibold">{t('specs.upgrades.api.calls')}</h3>
          <p>{t(leaving(versions.calls).length > 0 ? 'specs.upgrades.api.callsText' : versions.calls.length > 0 ? 'specs.upgrades.api.callsFine' : 'specs.upgrades.api.callsNone')}</p>
          {leaving(versions.calls).length > 0 && <>{lines(versions.calls, 'calls')}<SecondaryButton className="self-start" onClick={() => onShow('calls')} data-api-show="calls">{t('specs.upgrades.api.show')}</SecondaryButton></>}
        </div>
        {leaving(versions.saved).length > 0 && (
          <div className="flex min-w-0 flex-col gap-1">
            <h3 className="font-semibold">{t('specs.upgrades.api.saved')}</h3>
            <p>{t('specs.upgrades.api.savedText')} <a href={versions.codeSource} target="_blank" rel="noreferrer noopener" className={LINK}>{t('specs.upgrades.api.codeSource')}</a></p>
            {lines(versions.saved, 'saved')}
            <SecondaryButton className="self-start" onClick={() => onShow('saved')} data-api-show="saved">{t('specs.upgrades.api.show')}</SecondaryButton>
          </div>
        )}
        <p className="text-foreground/70">
          {t('specs.upgrades.api.checked', { date: formatDay(versions.checkedOn), newest: versions.newest.toFixed(1) })} <a href={versions.source} target="_blank" rel="noreferrer noopener" className={LINK}>{t('specs.upgrades.api.source')}</a>
        </p>
      </div>
    </Panel>
  )
}

export function UpgradeList({ upgrades, at }: { upgrades: readonly PlatformUpgradeSummary[]; at: Place }) {
  const { t } = useTranslation()
  if (upgrades.length === 0) return <p className="text-label-sm" data-upgrades-empty="">{t('specs.upgrades.upgrades.empty')}</p>
  return (
    <ul className={`${SPECS_PANEL} flex min-w-0 flex-col divide-y divide-border`} data-upgrades={upgrades.length}>
      {upgrades.map((u) => (
        <li key={u.id} className="flex min-w-0 flex-col gap-1 px-4 py-3 text-label-sm sm:px-5" data-upgrade={u.name}>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2">
            <h3 className="min-w-0 font-semibold"><ShellLink href={platformUpgradePath(at.orgSlug, at.projectKey, u.id)} className={`${LINK} wrap-anywhere`}><span dir="auto">{u.name}</span></ShellLink></h3>
            <span className="text-foreground/70">
              {t(PLATFORM_KEYS[u.platform])}
              {u.plannedOn && ` · ${t('specs.upgrades.upgrades.planned', { date: formatDay(u.plannedOn) })}`}
              {!u.open && ` · ${t('specs.upgrades.upgrades.closed')}`}
            </span>
          </div>
          <p>
            {isAtWork(u.state)
              ? t('specs.upgrades.atWork.comparing')
              : u.state === 'failed'
                ? t('specs.upgrades.upgrades.failed')
                : u.counts && t('specs.upgrades.upgrades.counts', { touched: formatNumber(u.counts.touched), maybe: formatNumber(u.counts.maybe), notNamed: formatNumber(u.counts.notNamed) })}
          </p>
        </li>
      ))}
    </ul>
  )
}

type Dialog = { kind: 'upgrade' } | { kind: 'risk'; platform: Platform; way: PlatformWayCount } | null

function UpgradesOf({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = org
  const params = { orgId, projectId: project.id }
  const at = { orgSlug: org.slug, projectKey: project.key }
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; value: PlatformOverview } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [dialog, setDialog] = useState<Dialog>(null)
  const [filters, setFilters] = useChoicesInAddress<Filters>(NO_FILTERS, FILTER_VALUES)
  const reads = useRef(0)
  const list = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const value = await client.call('specs.platform.get', { params: { orgId, projectId: project.id } })
      if (mine === reads.current) setState({ status: 'ready', value })
    } catch (error) {
      if (mine === reads.current) setState((now) => (now.status === 'ready' ? now : { status: 'error', error }))
    }
  }, [client, orgId, project.id])
  useEffect(() => {
    void load()
    return () => {
      reads.current += 1
    }
  }, [load])
  useProjectEventsOf(orgId, project.id, (event) => event.type === 'platform_upgrades.changed', () => void load())
  const value = state.status === 'ready' ? state.value : null
  const atWork = value !== null && (isAtWork(value.state) || value.upgrades.some((u) => isAtWork(u.state)))
  useEffect(() => {
    if (!atWork) return
    const timer = setInterval(() => void load(), AT_WORK_MS)
    return () => clearInterval(timer)
  }, [atWork, load])

  const { busy, problem, run } = useOneAction(upgradesProblem)
  const readAgain = () =>
    run(async () => {
      const now = await client.call('specs.platform.read', { params })
      reads.current += 1
      setState({ status: 'ready', value: now })
    })
  const take = (now: PlatformOverview) => {
    reads.current += 1
    setDialog(null)
    setState({ status: 'ready', value: now })
  }
  const show = (part: Partial<Filters>) => {
    setFilters({ ...NO_FILTERS, ...part })
    list.current?.focus()
  }

  const inventory = value?.inventory ?? null
  const mayEdit = value?.enabled === true && value.mayEdit
  const readButton = mayEdit && <SecondaryButton disabled={busy || isAtWork(value!.state)} onClick={() => void readAgain()} data-platform-read="">{t(inventory ? 'specs.upgrades.readAgain' : 'specs.upgrades.read')}</SecondaryButton>
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.upgrades.title')}>
      <nav aria-label={t('specs.parity.backLabel')}>
        <ShellLink href={featuresPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.parity.back')}</ShellLink>
      </nav>
      <div className="flex min-w-0 flex-col gap-6" data-platform-upgrades={state.status}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <p className="max-w-3xl flex-1 basis-64 text-label-sm text-muted-foreground">{t('specs.upgrades.intro')}</p>
          {value && (
            <div className="flex min-w-0 flex-wrap gap-2">
              {readButton}
              {mayEdit && <PrimaryButton onClick={() => setDialog({ kind: 'upgrade' })} data-upgrade-new="">{t('specs.upgrades.new')}</PrimaryButton>}
            </div>
          )}
        </div>
        {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.upgrades.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={upgradesProblem(state.error)} onRetry={() => void load()} />}
        <SpecsProblemNotice problem={problem} onRetry={() => void readAgain()} retrying={busy} />
        {value && (
          <>
            {!value.enabled && <Notice tone="info">{t('specs.upgrades.off')}</Notice>}
            <AtWork state={value.state} atWork={t('specs.upgrades.atWork.reading')} failed={t(inventory ? 'specs.upgrades.atWork.failedBefore' : 'specs.upgrades.atWork.failed')} />
            <Panel id={`${id}-upgrades`} title={t('specs.upgrades.upgrades.title')}><UpgradeList upgrades={value.upgrades} at={at} /></Panel>
            {!inventory && !isAtWork(value.state) && <p className="text-label-sm" data-inventory-empty="">{t(mayEdit ? 'specs.upgrades.inventory.emptyRead' : 'specs.upgrades.inventory.empty')}</p>}
            {inventory && (
              <>
                <Panel id={`${id}-inventory`} title={t('specs.upgrades.inventory.title')}>
                  <p className="text-label-sm" data-inventory-objects={inventory.objects}>{t('specs.upgrades.inventory.taken', { count: inventory.objects, formatted: formatNumber(inventory.objects), date: formatDate(inventory.takenAt) })}</p>
                  <RepositoryLine repositories={inventory.repositories} />
                  <UnreadRepositories repositories={inventory.repositories} />
                  {inventory.cut && <Notice tone="info">{t('specs.upgrades.inventory.cut', { count: inventory.objects, formatted: formatNumber(inventory.objects) })}</Notice>}
                  {inventory.platforms.length === 0 && <p className="text-label-sm" data-inventory-none="">{t('specs.upgrades.inventory.none')}</p>}
                  {inventory.platforms.map((p) => (
                    <div key={p.platform} className="flex min-w-0 flex-col gap-2">
                      <h3 className="font-semibold">{t('specs.upgrades.inventory.of', { platform: t(PLATFORM_KEYS[p.platform]), count: p.objects, formatted: formatNumber(p.objects) })}</h3>
                      <Ways platform={p.platform} ways={p.ways} mayEdit={mayEdit} onShow={(w) => show({ platform: p.platform, way: w.way })} onRisk={(way) => setDialog({ kind: 'risk', platform: p.platform, way })} />
                    </div>
                  ))}
                </Panel>
                {inventory.apiVersions && <ApiVersions versions={inventory.apiVersions} onShow={(api) => show({ platform: 'salesforce', api })} />}
                {inventory.platforms.length > 0 && (
                  <div ref={list} tabIndex={-1} className="min-w-0 focus:outline-none">
                    <Panel id={`${id}-components`} title={t('specs.upgrades.components.title')}>
                      <Components client={client} params={params} at={at} upgrade={null} platforms={inventory.platforms.map((p) => p.platform)} filters={filters} round={roundOf(inventory)} onFilters={setFilters} />
                    </Panel>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
      {dialog?.kind === 'upgrade' && value && (
        <UpgradeDialog client={client} params={params} platforms={inventory?.platforms.map((p) => p.platform) ?? []} upgrade={null} onClose={() => setDialog(null)} onStale={() => void load()} onDone={(u) => leadOn(platformUpgradePath(org.slug, project.key, u.id))} />
      )}
      {dialog?.kind === 'risk' && <RiskDialog client={client} params={params} platform={dialog.platform} way={inventory?.platforms.find((p) => p.platform === dialog.platform)?.ways.find((w) => w.way === dialog.way.way) ?? dialog.way} onClose={() => setDialog(null)} onStale={() => void load()} onDone={take} />}
    </ProjectFrame>
  )
}

export default function UpgradesPage({ projectKey, client = platformClient }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <UpgradesOf key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
