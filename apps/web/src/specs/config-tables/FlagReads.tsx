/**
 * Where the code of a repository reads the flags of a list (DBR-5), and what does not fit together: flags that nothing reads,
 * reads of a flag whose state nobody knows, and names that are put together while the code runs, which nobody can resolve
 * by reading.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConfigTable, SpecProjectDetail } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { FileLink, MachineState, USES_LINK } from '../code-uses/UsesResult'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useFlagReads, type FlagReadsSnapshot } from './flag-reads-store'
import { FLAG_MACHINE_WORDS, reportOf, type AnsweredReads } from './flags-model'
import { OfRepository } from './OfRepository'

interface FlagReadsProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  table: Pick<ConfigTable, 'id' | 'version'>
}

export function FlagReads(props: FlagReadsProps) {
  const { org, project, client } = props
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-config-flag-reads="">
      <div className="max-w-3xl min-w-0">
        <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.configTables.flags.reads.title')}</h2>
        <p className="text-label-sm text-foreground/70">{t('specs.configTables.flags.reads.intro')}</p>
      </div>
      <OfRepository org={org} project={project} client={client}>{(repository) => <RepositoryReads {...props} repository={repository} />}</OfRepository>
    </section>
  )
}

function RepositoryReads({ org, project, client, table, repository }: FlagReadsProps & { repository: string }) {
  const { snapshot, store } = useFlagReads(client, { orgId: org.orgId, projectId: project.id, tableId: table.id, version: table.version }, repository)
  return <FlagReadsResult snapshot={snapshot} onStart={() => void store.start()} onAsk={() => void store.ask()} />
}

export function FlagReadsResult({ snapshot, onStart, onAsk }: { snapshot: FlagReadsSnapshot; onStart(): void; onAsk(): void }) {
  const { t } = useTranslation()
  const { answer, asking, starting } = snapshot
  const problem = snapshot.problem && { ...snapshot.problem, key: FLAG_MACHINE_WORDS[snapshot.problem.key] ?? snapshot.problem.key }
  if (!answer) return problem ? <SpecsProblemNotice problem={problem} onRetry={onAsk} retrying={asking} /> : <SkeletonRows rows={3} label={t('specs.configTables.flags.reads.asking')} />
  if (answer.state !== 'answered')
    return (
      <div className="flex min-w-0 flex-col gap-3" aria-busy={asking}>
        <MachineState answer={answer} starting={starting} asking={asking} words={FLAG_MACHINE_WORDS} onStart={onStart} onAsk={onAsk} />
        <SpecsProblemNotice problem={problem} />
      </div>
    )
  return <Report answer={answer} asking={asking} />
}

type Place = AnsweredReads['flags'][number]['at'][number] | AnsweredReads['unresolved'][number] | AnsweredReads['unknown'][number]['at'][number]

function Report({ answer, asking }: { answer: AnsweredReads; asking: boolean }) {
  const { t } = useTranslation()
  const { unused, unknownOfList, unknown, read } = reportOf(answer)
  const { unresolved, unresolvedTotal, readers, commit, cut } = answer
  const unknownTotal = answer.unknownTotal + unknownOfList.length
  const place = (p: Place) => (
    <li key={`${p.file}:${p.line}:${p.name}`} className="min-w-0">
      <span className="font-mono"><FileLink url={p.url} file={p.file} line={p.line}>{`${p.file}:${p.line}`}</FileLink></span>{' '}
      <span className="text-foreground/70 wrap-anywhere">{'through' in p && p.through ? t('specs.configTables.flags.reads.through', { name: p.name, through: p.through }) : p.name}</span>
    </li>
  )
  const places = (all: readonly Place[], total: number) => (
    <ul className="flex min-w-0 flex-col">
      {all.map(place)}
      {total > all.length && <li className="text-foreground/70">{t('specs.configTables.flags.reads.morePlaces', { count: total - all.length, places: formatNumber(total - all.length) })}</li>}
    </ul>
  )
  const item = (key: string, name: string, children: ReactNode) => (
    <li key={key} className="flex min-w-0 flex-col gap-0.5 p-3 text-label-sm" data-config-read={name}>
      <p className="font-mono font-medium wrap-anywhere"><bdi>{name}</bdi></p>
      {children}
    </li>
  )
  const part = (what: string, title: string, hint: string, items: ReactNode[], more = 0) =>
    items.length > 0 && (
      <div className="flex min-w-0 flex-col gap-2" data-config-reads={what}>
        <div>
          <h3 className="text-label-lg font-semibold">{title}</h3>
          <p className="max-w-3xl text-label-sm text-foreground/70">{hint}</p>
        </div>
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">{items}</ul>
        {more > 0 && <p className="text-label-sm text-foreground/70">{t('specs.configTables.flags.reads.moreNames', { count: more, names: formatNumber(more) })}</p>}
      </div>
    )
  return (
    <div className="flex min-w-0 flex-col gap-5" aria-busy={asking} data-config-reads-of={answer.flags.length}>
      {cut && <Notice tone="info"><span data-config-reads-cut="">{t('specs.configTables.flags.reads.cut')}</span></Notice>}
      <p role="status" className="text-label-sm">
        {/* after another import the numbers of the one before stand here until the machine has answered */}
        {asking ? t('specs.configTables.flags.reads.asking') : unused.length + unknownTotal + unresolvedTotal === 0 ? t('specs.configTables.flags.reads.fits') : t('specs.configTables.flags.reads.said', { unused: formatNumber(unused.length), unknown: formatNumber(unknownTotal), unresolved: formatNumber(unresolvedTotal) })}
      </p>
      {part(
        'unused',
        t('specs.configTables.flags.reads.unused', { flags: formatNumber(unused.length) }),
        t('specs.configTables.flags.reads.unusedHint'),
        unused.map((f) =>
          item(f.name, f.name, (f.tests > 0 || f.elsewhere || f.perhaps > 0) && (
            <ul className="flex min-w-0 flex-col text-foreground/70">
              {f.tests > 0 && <li>{t('specs.configTables.flags.reads.onlyTests', { count: f.tests, places: formatNumber(f.tests) })}</li>}
              {f.elsewhere && <li>{t('specs.configTables.flags.reads.elsewhere')} <span className="font-mono"><FileLink url={f.elsewhere.url} file={f.elsewhere.file} line={f.elsewhere.line}>{`${f.elsewhere.file}:${f.elsewhere.line}`}</FileLink></span></li>}
              {f.perhaps > 0 && <li>{t('specs.configTables.flags.reads.perhaps')}</li>}
            </ul>
          )),
        ),
      )}
      {part(
        'unknown',
        t('specs.configTables.flags.reads.unknown', { flags: formatNumber(unknownTotal) }),
        t('specs.configTables.flags.reads.unknownHint'),
        [
          ...unknownOfList.map((f) => item(`list/${f.name}`, f.name, <><p className="text-foreground/70">{t('specs.configTables.flags.path.unknown')}</p>{places(f.at, f.reads)}</>)),
          ...unknown.map((u) => item(`code/${u.name}`, u.name, <><p className="text-foreground/70">{t('specs.configTables.flags.reads.notInList')}</p>{places(u.at, u.reads)}</>)),
        ],
        answer.unknownTotal - unknown.length,
      )}
      {part(
        'unresolved',
        t('specs.configTables.flags.reads.unresolved', { places: formatNumber(unresolvedTotal) }),
        t('specs.configTables.flags.reads.unresolvedHint'),
        unresolved.map((u) => item(`${u.file}:${u.line}:${u.pattern ?? ''}`, u.pattern ?? t('specs.configTables.flags.reads.noPattern'), <ul>{place(u)}</ul>)),
        unresolvedTotal - unresolved.length,
      )}
      {read.length > 0 && (
        <details>
          <summary className={`w-fit cursor-pointer text-label-sm ${USES_LINK}`} data-config-reads-open="">{t('specs.configTables.flags.reads.all', { count: read.length, flags: formatNumber(read.length) })}</summary>
          <ul className="mt-2 flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" data-config-reads="read">
            {read.map((f) => item(f.name, f.name, places(f.at, f.reads)))}
          </ul>
        </details>
      )}
      {(readers.length > 0 || commit) && (
        <p className="text-label-sm text-foreground/70 wrap-anywhere">
          {readers.length > 0 && t('specs.configTables.flags.reads.readers', { readers: formatList(readers) })} {commit && t('specs.configTables.candidates.asOf', { commit: commit.slice(0, 7) })}
        </p>
      )}
    </div>
  )
}
