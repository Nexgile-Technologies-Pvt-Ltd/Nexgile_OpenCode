/**
 * The programmes on the Specs home (SGN-4): those the person can open, each with its key, their role and how many
 * projects are in it, and **New programme** for people who may make projects: who leads a programme may have no role on any
 * project. Nothing shows while the switch is off, nor to somebody who has no programme and could not make one.
 */
import { formatNumber } from '../../format'
import { SPECS_PANEL } from '../components/specs-styles'
import { useMemo, useSyncExternalStore, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Network, Plus } from 'lucide-react'
import type { ProgrammeListItem } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { navigateShell } from '../../shell/router'
import { KeyBadge, RoleBadge, ShellLink, SpecsProblemNotice } from '../components/parts'
import { PROJECTS_REFRESH_MS, type SpecsClient } from '../hooks/useSpecsProject'
import type { ListSnapshot } from '../list-store'
import { newProgrammePath, programmePath } from '../paths'
import { PROJECT_NAME_MAX } from '../project-form'
import { programmeProblem, PROGRAMMES_FLAG, programmesStore } from './model'

export function ProgrammesView({ orgSlug, snapshot, mayCreate, onRetry }: { orgSlug: string; snapshot: ListSnapshot<ProgrammeListItem>; mayCreate: boolean; onRetry(): void }) {
  const { t } = useTranslation()
  const items = snapshot.items
  if (snapshot.status === 'loading') return <div data-answer-waits="" />
  if (items.length === 0 && snapshot.error === null && !mayCreate) return null
  return (
    <section aria-labelledby="specs-programmes-heading" className={`min-w-0 ${SPECS_PANEL}`} data-programmes={items.length}>
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-success-tint text-success">
            <Network aria-hidden="true" className="size-5" />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex items-center gap-2">
              <h2 id="specs-programmes-heading" className="text-label-lg font-semibold">{t('specs.programmes.title')}</h2>
              {snapshot.complete && !snapshot.truncated && snapshot.error === null && <span className="rounded-full bg-success-tint px-2 py-0.5 text-caption text-success">{formatNumber(items.length)}</span>}
            </div>
            <p className="text-label-sm text-muted-foreground">{t('specs.programmes.intro')}</p>
          </div>
        </div>
        {mayCreate && (
          <SecondaryButton className="min-h-10 shrink-0 gap-2 rounded-lg" onClick={() => navigateShell(newProgrammePath(orgSlug))} data-new-programme="">
            <Plus aria-hidden="true" className="size-4 shrink-0" />
            {t('specs.programmes.new.open')}
          </SecondaryButton>
        )}
      </div>
      {snapshot.error !== null && <div className="px-4 pb-4 sm:px-5"><SpecsProblemNotice problem={programmeProblem(snapshot.error)} onRetry={onRetry} /></div>}
      {items.length > 0 && (
        <ul className="divide-y divide-border border-t border-border" data-programmes-list="">
          {items.map(p => (
            <li key={p.id} className="group relative grid min-w-0 grid-cols-[minmax(0,1fr)_1rem] items-center gap-x-4 gap-y-2 px-4 py-3 transition-colors hover:bg-accent-tint/30 focus-within:bg-accent-tint/30 sm:grid-cols-[minmax(0,1fr)_auto_1rem] sm:px-5" data-programme-row={p.key}>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <ShellLink href={programmePath(orgSlug, p.key)} className="min-w-0 text-label font-semibold wrap-anywhere after:absolute after:inset-0 group-hover:text-accent focus-visible:text-accent" data-programme-link="">
                  <span {...nameProps(p.name, PROJECT_NAME_MAX)} />
                </ShellLink>
                <KeyBadge projectKey={p.key} />
              </div>
              <div className="flex flex-wrap items-center gap-3 max-sm:col-span-2 max-sm:row-start-2 sm:gap-6">
                <span className="text-label-sm text-muted-foreground" data-programme-projects={p.projectsCount}>{t('specs.programmes.projectsCount', { count: p.projectsCount })}</span>
                <RoleBadge role={p.myRole} />
              </div>
              <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground group-hover:text-accent rtl:rotate-180" />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function ProgrammesBlock({ orgId, orgSlug, mayCreate, client }: { orgId: string; orgSlug: string; mayCreate: boolean; client?: SpecsClient }) {
  const on = useFlag(PROGRAMMES_FLAG, orgId)
  return on ? <LiveProgrammes orgId={orgId} orgSlug={orgSlug} mayCreate={mayCreate} client={client} /> : null
}

function LiveProgrammes({ orgId, client, ...rest }: { orgId: string; orgSlug: string; mayCreate: boolean; client?: SpecsClient }) {
  const store = useMemo(() => programmesStore(orgId, client), [orgId, client])
  useEffect(() => {
    void store.start()
  }, [store])
  usePeriodicRefresh(() => void store.refresh(), PROJECTS_REFRESH_MS)
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  return <ProgrammesView {...rest} snapshot={snapshot} onRetry={() => void store.refresh()} />
}
