/**
 * The tables that the code of a repository reads like settings (DBR-2): it never changes them, or their names or columns
 * say so. Each with the reason, where it is made and read, and a query that a person runs in the customer's database to
 * export it. Nexgile never opens that database itself.
 */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConfigTable, ConfigTableCandidate, SpecProjectDetail } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { usesRepositories } from '../code-uses/CodeUsesPage'
import { FileLink, MachineState, USES_LINK } from '../code-uses/UsesResult'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectSettingsPath } from '../paths'
import { projectAllows } from '../permissions'
import { useCandidates, type CandidatesSnapshot } from './candidates-store'
import { CANDIDATE_REASON_KEYS, tablesProblem } from './model'

/** What the Uses page says of uses, said of tables. */
const MACHINE_WORDS: Readonly<Record<string, string>> = {
  'specs.codeUses.asleep': 'specs.configTables.candidates.machine.asleep',
  'specs.codeUses.startingUp': 'specs.configTables.candidates.machine.startingUp',
  'specs.codeUses.building': 'specs.configTables.candidates.machine.building',
  'specs.codeUses.buildingFirst': 'specs.configTables.candidates.machine.buildingFirst',
  'specs.codeUses.noGraph.notAvailable': 'specs.configTables.candidates.machine.notAvailable',
  'specs.codeUses.noGraph.off': 'specs.configTables.candidates.machine.off',
  'specs.codeUses.unavailable.oldVersion': 'specs.configTables.candidates.machine.oldVersion',
  'specs.codeUses.unavailable.tooMany': 'specs.configTables.candidates.machine.tooMany',
  'specs.codeUses.errors.notRead': 'specs.configTables.candidates.machine.notRead',
  'specs.codeUses.errors.noMachines': 'specs.configTables.candidates.machine.noMachines',
}

interface CandidatesProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  tables: readonly ConfigTable[]
  mayImport: boolean
  pathOf(tableId: string): string
  onImport(name: string): void
}

export function Candidates(props: CandidatesProps) {
  const { org, project, client } = props
  const { t } = useTranslation()
  const id = useId()
  const read = useCallback(() => usesRepositories(client, org.orgId, project.id), [client, org.orgId, project.id])
  const { state, reload } = useQuietRead(read, org.orgId, project.id)
  const [chosen, setChosen] = useState<string | null>(null)
  const repositories = state.status === 'ready' ? state.value : []
  const repository = repositories.find((r) => r.id === chosen) ?? repositories[0] ?? null
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-config-candidates="">
      <div className="max-w-3xl min-w-0">
        <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.configTables.candidates.title')}</h2>
        <p className="text-label-sm text-foreground/70">{t('specs.configTables.candidates.intro')}</p>
      </div>
      {state.status === 'loading' ? (
        <SkeletonRows rows={2} label={t('specs.codeUses.loading')} />
      ) : state.status === 'error' ? (
        <SpecsProblemNotice problem={tablesProblem(state.error)} onRetry={() => void reload(false)} />
      ) : !repository ? (
        <p className="text-label-sm" data-config-no-repository="">
          {t('specs.codeUses.errors.noRepository')} {projectAllows(project, 'repositories.manage') && <ShellLink href={projectSettingsPath(org.slug, project.key, 'repositories')} className={USES_LINK}>{t('specs.codeUses.connect')}</ShellLink>}
        </p>
      ) : (
        <>
          {repositories.length > 1 && (
            <div className="flex min-w-0 max-w-xl flex-col gap-1">
              <label htmlFor={`${id}-repository`} className="text-label-sm font-medium">{t('specs.codeUses.repository')}</label>
              <select id={`${id}-repository`} value={repository.id} onChange={(event) => setChosen(event.target.value)} className={SPECS_FIELD} data-config-repository="">
                {repositories.map((r) => <option key={r.id} value={r.id}>{r.fullName}</option>)}
              </select>
            </div>
          )}
          <RepositoryCandidates key={repository.id} {...props} repository={repository.id} />
        </>
      )}
    </section>
  )
}

function RepositoryCandidates({ org, project, client, tables, repository, ...rest }: CandidatesProps & { repository: string }) {
  // a table that was imported or taken away changes what a candidate says of it
  const { snapshot, store } = useCandidates(client, org.orgId, project.id, repository, tables.length)
  return <CandidatesResult snapshot={snapshot} {...rest} onStart={() => void store.start()} onAsk={() => void store.ask()} />
}

export interface CandidatesResultProps {
  snapshot: CandidatesSnapshot
  mayImport: boolean
  pathOf(tableId: string): string
  onImport(name: string): void
  onStart(): void
  onAsk(): void
}

export function CandidatesResult({ snapshot, mayImport, pathOf, onImport, onStart, onAsk }: CandidatesResultProps) {
  const { t } = useTranslation()
  const { answer, asking, starting } = snapshot
  const problem = snapshot.problem && { ...snapshot.problem, key: MACHINE_WORDS[snapshot.problem.key] ?? snapshot.problem.key }
  if (!answer) return problem ? <SpecsProblemNotice problem={problem} onRetry={onAsk} retrying={asking} /> : <SkeletonRows rows={3} label={t('specs.configTables.candidates.asking')} />
  if (answer.state !== 'answered')
    return (
      <div className="flex min-w-0 flex-col gap-3" aria-busy={asking}>
        <MachineState answer={answer} starting={starting} asking={asking} words={MACHINE_WORDS} onStart={onStart} onAsk={onAsk} />
        <SpecsProblemNotice problem={problem} />
      </div>
    )
  const { items, tables, more, commit } = answer
  return (
    <div className="flex min-w-0 flex-col gap-3" aria-busy={asking} data-config-found={items.length}>
      <p role="status" className="text-label-sm">
        {items.length === 0
          ? t(tables === 0 ? 'specs.configTables.candidates.noTables' : 'specs.configTables.candidates.none', { count: tables, tables: formatNumber(tables) })
          : t('specs.configTables.candidates.found', { count: items.length + more, found: formatNumber(items.length + more), tables: formatNumber(tables) })}
      </p>
      {items.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
          {items.map((candidate) => <Candidate key={`${candidate.name}/${candidate.made?.file ?? ''}`} candidate={candidate} mayImport={mayImport} pathOf={pathOf} onImport={onImport} />)}
        </ul>
      )}
      {more > 0 && <p className="text-label-sm text-foreground/70">{t('specs.configTables.candidates.more', { count: more, tables: formatNumber(more) })}</p>}
      {commit && <p className="text-label-sm text-foreground/70">{t('specs.configTables.candidates.asOf', { commit: commit.slice(0, 7) })}</p>}
    </div>
  )
}

function Candidate({ candidate: c, mayImport, pathOf, onImport }: { candidate: ConfigTableCandidate; mayImport: boolean; pathOf(tableId: string): string; onImport(name: string): void }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-col gap-2 p-3 text-label-sm" data-config-candidate={c.name}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="font-mono font-medium wrap-anywhere"><bdi>{c.name}</bdi></h3>
          <ul className="flex min-w-0 flex-col text-foreground/80">
            {c.why.map((reason) => <li key={reason} data-config-why={reason}>{t(CANDIDATE_REASON_KEYS[reason])}</li>)}
          </ul>
        </div>
        {c.tableId ? (
          <ShellLink href={pathOf(c.tableId)} className={`${USES_LINK} shrink-0`} aria-label={t('specs.configTables.candidates.openOf', { table: c.name })} data-config-imported="">{t('specs.configTables.candidates.open')}</ShellLink>
        ) : (
          mayImport && <SecondaryButton onClick={() => onImport(c.name)} aria-label={t('specs.configTables.candidates.importOf', { table: c.name })} data-config-import-candidate={c.name}>{t('specs.configTables.candidates.import')}</SecondaryButton>
        )}
      </div>
      <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-foreground/70">
        {c.made && <span className="min-w-0">{t('specs.configTables.candidates.made')} <span className="font-mono"><FileLink url={c.made.url} file={c.made.file} line={c.made.line}>{`${c.made.file}:${c.made.line}`}</FileLink></span></span>}
        <span className="min-w-0">
          {t('specs.configTables.candidates.readers', { count: c.readers, readers: formatNumber(c.readers) })}
          {c.readBy.map((reader) => <span key={`${reader.file}:${reader.line}:${reader.name}`}> <span className="font-mono"><FileLink url={reader.url} file={reader.file} line={reader.line}>{`${reader.name} (${reader.file}:${reader.line})`}</FileLink></span></span>)}
        </span>
      </p>
      <Query name={c.name} text={c.select} />
      {c.without.length > 0 && <p className="text-foreground/70" data-config-without="">{t('specs.configTables.candidates.without', { count: c.without.length, columns: formatList(c.without) })}</p>}
    </li>
  )
}

/** The query that exports a table, to copy. */
function Query({ name, text }: { name: string; text: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const copy = () =>
    // a page without HTTPS has no clipboard at all
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(() => setCopied('yes'), () => setCopied('no'))
  return (
    <div className="flex min-w-0 flex-wrap items-start gap-2 sm:flex-nowrap">
      <pre className="max-h-40 min-w-0 flex-1 overflow-auto rounded-md border border-border bg-sunken px-3 py-2 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere" tabIndex={0} role="region" aria-label={t('specs.configTables.candidates.queryOf', { table: name })} data-config-query="">{text}</pre>
      <div className="flex items-center gap-2">
        <SecondaryButton onClick={() => void copy()} aria-label={t('specs.configTables.candidates.copyOf', { table: name })} data-config-copy="">{t('specs.configTables.candidates.copy')}</SecondaryButton>
        <span role="status" data-config-copied={copied ?? undefined}>{copied ? t(copied === 'yes' ? 'specs.configTables.candidates.copied' : 'specs.configTables.candidates.notCopied') : ''}</span>
      </div>
    </div>
  )
}
