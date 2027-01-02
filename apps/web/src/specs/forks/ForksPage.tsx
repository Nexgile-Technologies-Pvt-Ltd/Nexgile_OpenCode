/**
 * RPO-15, `/o/:orgSlug/specs/:projectKey/forks`: the forks of a product, one for each customer, and what each does differently.
 *
 * - A project admin says once which repository is the base and who each fork is for.
 * - **Compare** costs nothing: it sorts out what only moved or looks different, and says how far a fork is behind.
 * - What is left the agent reads, when somebody starts it for the forks they choose, with the cost of each before.
 * - The table shows the features down and the customers across; a cell opens its evidence in both repositories.
 *
 * Everyone who reads the project's documents reads the page. While the worker or the agent is at it, the page asks again
 * every few seconds: not every step is a project event.
 */
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GitFork } from 'lucide-react'
import type { ForkCell, ProductForks, SpecProjectDetail } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { once, usePress, useRead, useWhileAtWork } from '../compare-systems/parts'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { featuresPath, projectSettingsPath } from '../paths'
import { CellDialog } from './CellDialog'
import { EditForksDialog, StartForksDialog } from './dialogs'
import { useWithoutPrice } from '../agent/without-price'
import { ForkPanel } from './ForkPanel'
import { ForksTable } from './ForksTable'
import { forksProblem, isAtWork, startable } from './model'

export interface ForksViewProps {
  data: ProductForks
  /** Nobody entered a price for the agent's model. */
  isUnpriced?: boolean
  place: { orgSlug: string; projectKey: string }
  busy: boolean
  onEdit(): void
  onStart(): void
  /** Null: every fork that nothing goes on with. */
  onCompare(repositoryId: string | null): void
  onStop(comparisonId: string): void
  onOpen(cell: ForkCell, row: string, fork: string): void
}

/** The page's body, apart from the requests (unit tests render it with `react-dom/server`). */
export function ForksView({ data, isUnpriced = false, place, busy, onEdit, onStart, onCompare, onStop, onOpen }: ForksViewProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const { base, forks, mayManage, mayCompare } = data
  if (!base) {
    const few = data.repositories.length < 2
    return (
      <ProjectEmpty icon={GitFork} data-forks-none="">
        <h2 className="text-label-lg font-semibold">{t('specs.forks.none')}</h2>
        <p className="max-w-xl text-label-sm text-foreground/70">{who(!mayManage ? 'specs.forks.noneReader' : few ? 'specs.forks.noneFew' : 'specs.forks.noneHow')}</p>
        {mayManage && (few ? <ShellLink href={projectSettingsPath(place.orgSlug, place.projectKey, 'repositories')} className="text-label-sm underline underline-offset-2 hover:text-accent" data-forks-repositories="">{t('specs.forks.toRepositories')}</ShellLink> : <PrimaryButton disabled={busy} onClick={onEdit} data-forks-edit="">{t('specs.forks.choose')}</PrimaryButton>)}
      </ProjectEmpty>
    )
  }
  const free = forks.filter((f) => f.allowed.includes('compare'))
  const compareAll = mayCompare && free.length > 0
  const isFirst = forks.every((f) => f.compared === null)
  const toRead = startable(data).length > 0
  return (
    <div className="flex min-w-0 flex-col gap-6" data-forks={forks.length} data-wide="">
      <section className={`${SPECS_PANEL} min-w-0`} aria-label={t('specs.forks.list')}>
        <div className="flex min-w-0 flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-start sm:justify-between">
          <p className="min-w-0 text-label wrap-anywhere" data-forks-of={base.fullName}>{t('specs.forks.baseIs')} <span className="font-semibold">{base.fullName}</span></p>
          {mayManage && <SecondaryButton disabled={busy} onClick={onEdit} className="shrink-0" data-forks-edit="">{t('specs.forks.edit.button')}</SecondaryButton>}
        </div>
        <ul role="list" className="divide-y divide-border">
          {forks.map((f, i) => <ForkPanel key={f.repository.id} fork={f} isUnpriced={isUnpriced} base={base.fullName} rows={data.rows} index={i} busy={busy} onCompare={() => onCompare(f.repository.id)} onStop={() => onStop(f.comparison!.id)} />)}
        </ul>
        {(compareAll || toRead) && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-border p-4">
            {toRead && <PrimaryButton disabled={busy} onClick={once(onStart)} data-forks-start="">{t('specs.forks.start.button')}</PrimaryButton>}
            {compareAll && (toRead || !isFirst ? <SecondaryButton disabled={busy} onClick={once(() => onCompare(null))} data-forks-compare="">{t('specs.forks.compareAll')}</SecondaryButton> : <PrimaryButton disabled={busy} onClick={once(() => onCompare(null))} data-forks-compare="">{t('specs.forks.compareAll')}</PrimaryButton>)}
            {isFirst && <p className="min-w-0 text-label-sm text-foreground/70">{t('specs.forks.free')}</p>}
          </div>
        )}
      </section>
      {!isFirst && <ForksTable data={data} place={place} onOpen={onOpen} />}
    </div>
  )
}

function Forks({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const { value: data, problem: unread, load, keep } = useRead<ProductForks>(`${org.orgId}:${project.id}`, () => client.call('specs.forks.get', { params }), forksProblem)
  const again = useCallback(() => void load(), [load])
  const { busy, problem: refused, press } = usePress(again, forksProblem)
  const [open, setOpen] = useState<'edit' | 'start' | { cell: string; row: string; fork: string } | null>(null)
  const close = () => setOpen(null)
  useProjectEvents(org.orgId, project.id, again)
  useWhileAtWork(data?.forks.some(isAtWork) ?? false, again)
  const isUnpriced = useWithoutPrice(project.id)

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.forks.title')}>
      <nav aria-label={t('specs.parity.backLabel')}>
        <ShellLink href={featuresPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.parity.back')}</ShellLink>
      </nav>
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.forks.intro')}</p>
      {data && !data.enabled && <div data-forks-off=""><Notice tone="info">{t('specs.forks.off')}</Notice></div>}
      {!data && !unread && <SkeletonRows rows={5} label={t('specs.forks.loading')} />}
      {unread && <SpecsProblemNotice problem={unread} onRetry={again} />}
      {refused && <SpecsProblemNotice problem={refused} />}
      {data && (
        <ForksView
          data={data}
          isUnpriced={isUnpriced}
          place={{ orgSlug: org.slug, projectKey: project.key }}
          busy={busy}
          onEdit={() => setOpen('edit')}
          onStart={() => setOpen('start')}
          onCompare={(id) => void press(async () => keep(await client.call('specs.forks.compare', { params, body: id ? { repositoryIds: [id] } : {} })))}
          onStop={(comparisonId) => void press(async () => keep(await client.call('specs.forks.stop', { params: { ...params, comparisonId } })))}
          onOpen={(cell, row, fork) => setOpen({ cell: cell.id, row, fork })}
        />
      )}
      {data && open === 'edit' && (
        <EditForksDialog
          data={data}
          onClose={close}
          onSave={async (body) => {
            keep(await client.call('specs.forks.set', { params, body }))
            close()
          }}
        />
      )}
      {data && open === 'start' && (
        <StartForksDialog
          data={data}
          isUnpriced={isUnpriced}
          onClose={close}
          onStart={async (comparisonIds) => {
            keep(await client.call('specs.forks.start', { params, body: { comparisonIds } }))
            close()
          }}
        />
      )}
      {open !== null && typeof open === 'object' && <CellDialog client={client} params={params} place={{ orgSlug: org.slug, projectKey: project.key }} cellId={open.cell} row={open.row} fork={open.fork} comparedAt={data?.forks.find((f) => f.name === open.fork)?.compared?.at ?? null} onClose={close} />}
    </ProjectFrame>
  )
}

export default function ForksPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Forks key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
