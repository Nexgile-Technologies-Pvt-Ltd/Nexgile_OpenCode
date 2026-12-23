/**
 * The programmes on the Specs home (SGN-4): those the person can open, each with its key, their role and how many
 * projects are in it, and **New programme** for people who may make projects: who leads a programme may have no role on any
 * project. Nothing shows while the switch is off, nor to somebody who has no programme and could not make one.
 */
import { useMemo, useSyncExternalStore, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Network, Plus } from 'lucide-react'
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
  if (snapshot.status === 'loading') return null
  if (items.length === 0 && snapshot.error === null && !mayCreate) return null
  return (
    <section aria-labelledby="specs-programmes-heading" className="flex min-w-0 flex-col gap-3" data-programmes={items.length}>
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="specs-programmes-heading" className="text-label-lg font-semibold">{t('specs.programmes.title')}</h2>
          <p className="max-w-2xl text-label-sm text-muted-foreground">{t('specs.programmes.intro')}</p>
        </div>
        {mayCreate && (
          <SecondaryButton className="min-h-10 gap-2" onClick={() => navigateShell(newProgrammePath(orgSlug))} data-new-programme="">
            <Plus aria-hidden="true" className="size-4 shrink-0" />
            {t('specs.programmes.new.open')}
          </SecondaryButton>
        )}
      </div>
      <SpecsProblemNotice problem={snapshot.error === null ? null : programmeProblem(snapshot.error)} onRetry={onRetry} />
      {items.length > 0 && (
        <ul className="divide-y divide-border rounded-xl border border-border bg-raised shadow-lift-1" data-programmes-list="">
          {items.map(p => (
            <li key={p.id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 md:px-5" data-programme-row={p.key}>
              <Network aria-hidden="true" className="size-4 shrink-0 text-accent" />
              <div className="flex min-w-0 flex-1 basis-48 flex-wrap items-center gap-2">
                <ShellLink href={programmePath(orgSlug, p.key)} className="min-w-0 text-label-lg font-semibold underline-offset-4 wrap-anywhere hover:text-accent hover:underline" data-programme-link="">
                  <span {...nameProps(p.name, PROJECT_NAME_MAX)} />
                </ShellLink>
                <KeyBadge projectKey={p.key} />
              </div>
              <span className="text-label-sm" data-programme-projects={p.projectsCount}>{t('specs.programmes.projectsCount', { count: p.projectsCount })}</span>
              <RoleBadge role={p.myRole} />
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
