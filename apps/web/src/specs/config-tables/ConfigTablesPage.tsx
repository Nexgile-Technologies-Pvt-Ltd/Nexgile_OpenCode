/**
 * Configuration tables, `/o/:orgSlug/specs/:projectKey/config-tables` (DBR-2), for everyone who reads the project: the
 * small tables of the customer's database that hold limits, periods and switches, exported and imported by a person, so
 * that a rule can rest on the row that holds its number. Who edits the project's documents imports one here.
 *
 * A list of feature flags (DBR-5) is one of them: **Import flag states** says which paths of the code customers go through.
 * So is the plan of a night batch (DBR-6): **Import a plan of batch jobs** says in which order its jobs run.
 *
 * Under them, the tables that the code reads like settings (`Candidates.tsx`), each with the query that exports it.
 */
import { useWhoCan } from '../components/only-read'
import { SPECS_LIST } from '../components/specs-styles'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConfigTable, ConfigTableKind, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useWayFromHere } from '../../shell/router'
import { USES_LINK } from '../code-uses/UsesResult'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { configTablesPath, designTextPath } from '../paths'
import { Candidates } from './Candidates'
import { ImportTableDialog } from './ImportTableDialog'
import { dayWords, tablesProblem } from './model'

export default function ConfigTablesPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <TablesView key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}

function TablesView({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const on = useFlag('specs.config_tables', org.orgId)
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="design" title={t('specs.configTables.title')}>
      <ShellLink href={designTextPath(org.slug, project.key)} className="self-start text-label-sm hover:text-accent">{t('specs.codeUses.back')}</ShellLink>
      {on ? <Tables org={org} project={project} client={client} /> : <div data-config-off=""><Notice tone="info">{t('specs.configTables.off')}</Notice></div>}
    </ProjectFrame>
  )
}

function Tables({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const graphOn = useFlag('cloud.code_graph', org.orgId)
  const read = useCallback(() => client.call('specs.configTables.list', { params: { orgId: org.orgId, projectId: project.id } }), [client, org.orgId, project.id])
  const { state, reload } = useQuietRead(read, org.orgId, project.id)
  const plansOn = useFlag('specs.job_plans', org.orgId)
  /** The name that the new table begins with, and what it is; null while none is imported. */
  const [importing, setImporting] = useState<{ name: string; kind?: ConfigTableKind } | null>(null)
  const pathOf = (tableId: string) => configTablesPath(org.slug, project.key, tableId)
  const mayImport = state.status === 'ready' && state.value.allowed.includes('import')
  return (
    <>
      <section aria-labelledby="config-tables" className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-config-tables={state.status === 'ready' ? state.value.items.length : undefined}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-3xl">
            <h2 id="config-tables" className="text-label-lg font-semibold">{t('specs.configTables.list.title')}</h2>
            <p className="text-label-sm text-foreground/70">{t('specs.configTables.intro')}</p>
            <p className="mt-2 text-label-sm text-foreground/70">{t('specs.configTables.flags.intro')}</p>
            {plansOn && <p className="mt-2 text-label-sm text-foreground/70">{t('specs.configTables.jobs.intro')}</p>}
          </div>
          {mayImport && (
            <div className="flex min-w-0 flex-wrap gap-2">
              <PrimaryButton onClick={() => setImporting({ name: '' })} data-config-import="">{t('specs.configTables.list.import')}</PrimaryButton>
              <SecondaryButton onClick={() => setImporting({ name: '', kind: 'flags' })} data-config-import-flags="">{t('specs.configTables.flags.import')}</SecondaryButton>
              {plansOn && <SecondaryButton onClick={() => setImporting({ name: '', kind: 'jobs' })} data-config-import-jobs="">{t('specs.configTables.jobs.import')}</SecondaryButton>}
            </div>
          )}
        </div>
        {state.status === 'loading' ? (
          <SkeletonRows rows={3} label={t('specs.configTables.loading')} />
        ) : state.status === 'error' ? (
          <SpecsProblemNotice problem={tablesProblem(state.error)} onRetry={() => void reload(false)} />
        ) : (
          <TableList items={state.value.items} mayImport={mayImport} pathOf={pathOf} />
        )}
      </section>
      {graphOn && <Candidates org={org} project={project} client={client} tables={state.status === 'ready' ? state.value.items : []} mayImport={mayImport} pathOf={pathOf} onImport={(name) => setImporting({ name })} />}
      {importing !== null && (
        <ImportTableDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          before={null}
          name={importing.name}
          kind={importing.kind ?? 'settings'}
          tablePath={pathOf}
          onImported={({ table }) => leadOn(pathOf(table.id))}
          onClose={() => setImporting(null)}
        />
      )}
    </>
  )
}

export function TableList({ items, mayImport, pathOf }: { items: readonly ConfigTable[]; mayImport: boolean; pathOf(tableId: string): string }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  if (items.length === 0) return <p className="text-label-sm" data-config-none="">{who(mayImport ? 'specs.configTables.list.none' : 'specs.configTables.list.noneReader')}</p>
  return (
    <ul className={SPECS_LIST}>
      {items.map((table) => (
        <li key={table.id} className="flex min-w-0 flex-col gap-1 p-3 text-label-sm sm:flex-row sm:items-baseline sm:justify-between sm:gap-4" data-config-table={table.name}>
          <p className="min-w-0 wrap-anywhere">
            <ShellLink href={pathOf(table.id)} className={`font-mono ${USES_LINK}`}><bdi>{table.name}</bdi></ShellLink>
            {table.system && <span className="text-foreground/70"> {table.system}</span>}
            {table.kind !== 'settings' && <span className="ml-2 rounded-full border border-border px-2 py-0.5 whitespace-nowrap" data-config-kind={table.kind}>{t(table.kind === 'flags' ? 'specs.configTables.flags.kind' : 'specs.configTables.jobs.kind')}</span>}
          </p>
          <p className="flex min-w-0 flex-wrap gap-x-3 text-foreground/70 sm:shrink-0">
            <span>{t('specs.configTables.rows', { count: table.rows, rows: formatNumber(table.rows) })}</span>
            <span>{t('specs.configTables.exportOf', { day: dayWords(table.takenOn) })}</span>
            {table.sources > 0 && <span>{t('specs.configTables.sources', { count: table.sources, sources: formatNumber(table.sources) })}</span>}
            {table.toCheck > 0 && <strong className="font-medium text-foreground" data-config-to-check={table.toCheck}>{t('specs.configTables.toCheck', { count: table.toCheck, sources: formatNumber(table.toCheck) })}</strong>}
          </p>
        </li>
      ))}
    </ul>
  )
}
