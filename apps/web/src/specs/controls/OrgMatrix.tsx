/**
 * The matrix of a list of the organisation (SCP-7): each control with its state for the organisation, which is the weakest
 * one of the projects it is relevant for, and in every project the person can open. The other projects count too, and the
 * page says how many they are.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DemandList, OrgControl, OrgControlPage } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { usePagedList } from '../../settings/components/use-paged-list'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { Person } from '../demands/DemandDialog'
import { controlQuery, demandsHref, demandsProblem, hasFilters, type DemandFilters } from '../demands/model'
import type { DemandsClient } from '../demands/parts'
import { CELL, ControlFilterBar, ControlName, HEAD, MatrixBox, StateNumbers } from './ControlViews'
import { ControlBadge, NotRelevant, Reasons } from './parts'

export interface OrgMatrixProps {
  client: DemandsClient
  org: Pick<CurrentOrg, 'orgId' | 'slug'>
  list: Pick<DemandList, 'id' | 'name'>
  filters: DemandFilters
  people: readonly Person[]
  me: string | null
  /** Another number reads the controls again. */
  round: number
  hrefOf(demandId: string): string
  onFilters(filters: DemandFilters): void
}

export function OrgMatrix({ client, org, list, filters, people, me, round, hrefOf, onFilters }: OrgMatrixProps) {
  const { t } = useTranslation()
  const query = controlQuery('matrix', filters)
  const [page, setPage] = useState<Omit<OrgControlPage, 'items' | 'nextCursor'> | null>(null)
  const [rows, rowsList] = usePagedList<OrgControl>(JSON.stringify([list.id, query]), async (cursor) => {
    const { items, nextCursor, ...rest } = await client.call('specs.controlLists.controls', { params: { orgId: org.orgId, listId: list.id }, query: { ...query, ...(cursor ? { cursor } : {}) } })
    setPage(rest)
    return { items, nextCursor }
  })
  useEffect(() => {
    if (round > 0) void rowsList.refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- another list is read by itself
  }, [round])
  const problem = rows.error === null || rows.error === undefined ? null : demandsProblem(rows.error)
  return (
    <>
      {page && <StateNumbers counts={page.counts} filters={filters} onFilters={onFilters} />}
      <ControlFilterBar filters={filters} people={people} me={me} onFilters={onFilters} />
      <p className="text-label-sm text-foreground/70" data-org-projects={page?.projects.length} data-org-hidden-projects={page?.hiddenProjects}>
        {t('specs.controls.org.weakest')}
        {page && page.projects.length + page.hiddenProjects === 0 && ` ${t('specs.controls.org.noProject')}`}
        {page && page.hiddenProjects > 0 && ` ${t('specs.controls.org.hiddenProjects', { count: page.hiddenProjects })}`}
      </p>
      {rows.status === 'loading' && <SkeletonRows rows={4} label={t('specs.demands.loading')} />}
      {rows.status === 'error' && <SpecsProblemNotice problem={problem} onRetry={() => void rowsList.load()} />}
      {rows.status === 'ready' && rows.items.length === 0 && <p role="status" className="text-label-sm text-foreground/70" data-controls-none="">{t(hasFilters(filters) ? 'specs.controls.matrix.noMatch' : 'specs.controls.matrix.empty')}</p>}
      {rows.items.length > 0 && page && (
        <>
          <p role="status" className="text-label-sm text-foreground/70" data-controls-total={page.total}>{t('specs.demands.rows.shown', { shown: rows.items.length, total: page.total })}</p>
          <OrgMatrixTable items={rows.items} projects={page.projects} list={list} orgSlug={org.slug} hrefOf={hrefOf} />
          {rows.status === 'ready' && problem && <SpecsProblemNotice problem={problem} />}
          {rows.hasMore && <SecondaryButton className="self-center" disabled={rows.loadingMore} onClick={() => void rowsList.loadMore()} data-controls-more="">{t(rows.loadingMore ? 'specs.demands.loading' : 'specs.demands.rows.more')}</SecondaryButton>}
        </>
      )}
    </>
  )
}

export function OrgMatrixTable({ items, projects, list, orgSlug, hrefOf }: { items: readonly OrgControl[]; projects: OrgControlPage['projects']; list: Pick<DemandList, 'id' | 'name'>; orgSlug: string; hrefOf(demandId: string): string }) {
  const { t } = useTranslation()
  return (
    <MatrixBox caption={t('specs.controls.org.caption', { list: list.name })}>
      <thead>
        <tr className="border-b border-border text-foreground/70">
          <th scope="col" className={`${HEAD} w-1/4`}>{t('specs.controls.file.columns.control')}</th>
          <th scope="col" className={HEAD}>{t('specs.controls.org.state')}</th>
          <th scope="col" className={HEAD}>{t('specs.controls.file.columns.owner')}</th>
          {projects.map((p) => (
            <th key={p.id} scope="col" className={HEAD} data-org-project={p.key}>
              <ShellLink href={demandsHref(orgSlug, p.key, { list: list.id, view: 'matrix' })} className="wrap-anywhere underline underline-offset-2"><span dir="auto">{p.name}</span></ShellLink>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {items.map((c) => (
          <tr key={c.demandId} className="border-b border-border last:border-0" data-control={c.demandId} data-control-number={c.number ?? ''}>
            <th scope="row" className={`${CELL} text-start font-normal`}>
              <ShellLink href={hrefOf(c.demandId)} className="block min-w-0 underline-offset-2 hover:underline" data-control-open=""><ControlName control={c} /></ShellLink>
            </th>
            <td className={CELL}>
              <span className="flex min-w-0 flex-col items-start gap-1">
                <ControlBadge state={c.state} />
                {c.notRelevant ? <NotRelevant said={c.notRelevant} /> : <Reasons reasons={c.reasons} />}
              </span>
            </td>
            <td className={`${CELL} wrap-anywhere`} dir="auto">{c.ownerUserId === null ? <span className="text-foreground/70">{t('specs.demands.owner.none')}</span> : (c.ownerName ?? t('specs.demands.owner.former'))}</td>
            {projects.map((p) => {
              const here = c.projects.find((x) => x.projectId === p.id)
              return <td key={p.id} className={CELL}>{here && <span className="flex min-w-0 flex-col items-start gap-1"><ControlBadge state={here.state} /><Reasons reasons={here.reasons} /></span>}</td>
            })}
          </tr>
        ))}
      </tbody>
    </MatrixBox>
  )
}
