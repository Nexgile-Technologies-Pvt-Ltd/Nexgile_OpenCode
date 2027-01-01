/**
 * An imported database against the project's repositories (DBR-1.2), on the project's Design page and on the import's own:
 * the routines that are in both and differ, those only in the database, and those whose text the database keeps
 * encrypted. Each opens in the import, and a different one also at its lines in the repository. Under the lists: which
 * commit of which repository was read, and what was not.
 *
 * The platform compares after each new version, after a push and after a repository was connected or disconnected; the
 * last result stays while a new one is made. **Compare again** is for everyone who reads the project.
 */
import { useKeptOpen } from '../../shell/kept-place'
import { SpecsIcon } from '../components/SpecsIcon'
import { SPECS_LIST } from '../components/specs-styles'
import { useCallback, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeComparison, CodeImport, ComparedRoutine, DifferentRoutine } from '@nexgile/platform-client'
import { ChevronDown, ChevronRight, Database, RefreshCw } from 'lucide-react'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { databaseFilePath, databaseImportPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { Again } from './DatabaseImports'
import { comparisonIsWorking, databasesOf, importIsWorking, importProblem, LIST_FIRST, REPOSITORY_NOTE_KEYS, routineName } from './model'
import { ImportFullName, PendingUpload, VersionFacts, type ImportsClient } from './parts'

const LINK = 'font-medium text-accent underline underline-offset-4'

/** A list that opens, its first rows at first; the answer holds at most 1,000 of them. */
export function OpenList<T>({ name, title, note, total, items, open: opened = false, row }: { name: string; title: string; note?: string; total: number; items: readonly T[]; open?: boolean; row(item: T): ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useKeptOpen(`database.${name}`, opened)
  const [all, setAll] = useKeptOpen(`database-all.${name}`)
  if (total === 0) return null
  const shown = all ? items : items.slice(0, LIST_FIRST)
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <div className="flex min-w-0 flex-col gap-2" data-database-list={name} data-database-total={total}>
      <button type="button" aria-expanded={open} aria-controls={`${id}-list`} onClick={() => setOpen(!open)} className="flex w-fit max-w-full items-center gap-1.5 rounded-sm text-start text-label-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <Chevron aria-hidden="true" className={`size-4 shrink-0 ${open ? '' : 'rtl:rotate-180'}`} />
        <span>{title}</span>
      </button>
      <div id={`${id}-list`} hidden={!open} className="flex min-w-0 flex-col gap-2">
        {open && (
          <>
            {note && <p className="max-w-3xl text-label-sm text-foreground/70">{note}</p>}
            <ul className={SPECS_LIST}>{shown.map(row)}</ul>
            {shown.length < items.length && (
              <SecondaryButton className="self-start" onClick={() => setAll(true)} data-database-show-all="">
                {t('specs.database.showAll', { count: items.length, shown: formatNumber(items.length) })}
              </SecondaryButton>
            )}
            {all && items.length < total && <p className="text-label-sm text-foreground/70">{t('specs.database.more', { shown: formatNumber(items.length), total: formatNumber(total) })}</p>}
          </>
        )}
      </div>
    </div>
  )
}

function RoutineRow({ routine, href, children }: { routine: ComparedRoutine; href: string; children?: ReactNode }) {
  return (
    <li className="flex min-w-0 flex-col gap-1 p-3 text-label-sm" data-database-routine={routineName(routine)}>
      <p className="min-w-0 wrap-anywhere">
        <span className="text-foreground/70">{routine.kind}</span>{' '}
        <ShellLink href={href} className={`font-mono ${LINK}`}><bdi {...nameProps(routineName(routine), 300)} /></ShellLink>
      </p>
      {children}
    </li>
  )
}

/** What a comparison found. */
export function ComparisonResult({ comparison, fileHref }: { comparison: CodeComparison; fileHref(path: string): string }) {
  const { t } = useTranslation()
  const r = comparison.result
  if (!r) return null
  const read = r.repositories.filter((x) => x.commitSha !== null)
  const names = new Map(r.repositories.map((x) => [x.repositoryId, x.fullName]))
  const nothing = r.same + r.different.total + r.onlyInDatabase.total + r.unreadable.total === 0
  return (
    <div className="flex min-w-0 flex-col gap-3" data-database-comparison={`${r.same}/${r.different.total}/${r.onlyInDatabase.total}/${r.unreadable.total}`}>
      <p className="text-label-sm">
        {nothing ? t('specs.database.compare.nothing') : t('specs.database.compare.summary', { same: formatNumber(r.same), different: formatNumber(r.different.total), only: formatNumber(r.onlyInDatabase.total) })}
      </p>
      <OpenList<DifferentRoutine>
        name="different"
        title={t('specs.database.compare.different', { total: formatNumber(r.different.total) })}
        note={t('specs.database.compare.differentNote')}
        total={r.different.total}
        items={r.different.items}
        open
        row={(x) => (
          <RoutineRow key={x.path} routine={x} href={fileHref(x.path)}>
            <p className="min-w-0 text-foreground/70 wrap-anywhere">
              {t('specs.database.compare.inRepository', { repository: names.get(x.other.repositoryId) ?? '' })}{' '}
              {x.other.url
                ? <a href={x.other.url} target="_blank" rel="noreferrer" className={`font-mono ${LINK}`} data-database-other="">{`${x.other.path}:${x.other.line}`}</a>
                : <span className="font-mono">{`${x.other.path}:${x.other.line}`}</span>}
            </p>
          </RoutineRow>
        )}
      />
      <OpenList<ComparedRoutine>
        name="only-in-database"
        title={t('specs.database.compare.only', { total: formatNumber(r.onlyInDatabase.total) })}
        note={t(read.length === 0 ? 'specs.database.compare.onlyNoRepository' : 'specs.database.compare.onlyNote')}
        total={r.onlyInDatabase.total}
        items={r.onlyInDatabase.items}
        open={r.different.total === 0}
        row={(x) => <RoutineRow key={x.path} routine={x} href={fileHref(x.path)} />}
      />
      <OpenList<ComparedRoutine>
        name="unreadable"
        title={t('specs.database.compare.unreadable', { total: formatNumber(r.unreadable.total) })}
        note={t('specs.database.compare.unreadableNote')}
        total={r.unreadable.total}
        items={r.unreadable.items}
        row={(x) => <RoutineRow key={x.path} routine={x} href={fileHref(x.path)} />}
      />
      <ul className="flex min-w-0 flex-col gap-1 text-label-sm text-foreground/70" data-database-repositories={r.repositories.length}>
        {r.repositories.map((x) => (
          <li key={x.repositoryId} className="wrap-anywhere" data-database-repository={x.fullName} data-database-note={x.note ?? ''}>
            {x.commitSha !== null && t('specs.database.compare.repository', { repository: x.fullName, sha: x.commitSha.slice(0, 7), count: x.routines, routines: formatNumber(x.routines), files: formatNumber(x.files) })}
            {x.note && <> {t(REPOSITORY_NOTE_KEYS[x.note], { repository: x.fullName, files: formatNumber(x.files) })}</>}
          </li>
        ))}
      </ul>
      <p className="text-label-sm text-foreground/70">{t('specs.database.compare.at', { version: formatNumber(r.version), when: formatDateTime(r.at) })}</p>
    </div>
  )
}

/** One import's comparison with its state and **Compare again**. */
export function ImportComparison({ orgId, orgSlug, projectId, projectKey, item, client }: { orgId: string; orgSlug: string; projectId: string; projectKey: string; item: Pick<CodeImport, 'id' | 'name' | 'current'>; client: ImportsClient }) {
  const { t } = useTranslation()
  const on = useFlag('specs.code_imports', orgId)
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const read = useCallback(() => client.call('specs.codeImports.comparison', { params: { orgId, importId: item.id } }), [client, item.id, orgId])
  const { state, reload } = useQuietRead(read, orgId, projectId)
  if (state.status === 'loading') return <SkeletonRows rows={2} label={t('specs.database.compare.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={importProblem(state.error)} onRetry={() => void reload(false)} />
  const working = comparisonIsWorking(state.value)
  async function again() {
    if (asking) return
    setAsking(true)
    setProblem(null)
    try {
      await client.call('specs.codeImports.compare', { params: { orgId, importId: item.id } })
      await reload(true)
    } catch (error) {
      setProblem(importProblem(error))
    }
    setAsking(false)
  }
  return (
    <div className="flex min-w-0 flex-col gap-3" data-database-compare-state={state.value.state}>
      {working && <Again run={() => void reload(true)} />}
      <ComparisonResult comparison={state.value} fileHref={(path) => databaseFilePath(orgSlug, projectKey, item.id, path)} />
      {working && <p role="status" className="text-label-sm">{t(state.value.result ? 'specs.database.compare.runningAgain' : 'specs.database.compare.running')}</p>}
      {state.value.state === 'failed' && <p className="text-label-sm" role="alert">{t('specs.database.compare.failed')}</p>}
      {on && !working && state.value.state !== 'none' && (
        <SecondaryButton className="gap-2 self-start" onClick={() => void again()} disabled={asking} aria-busy={asking} aria-label={t('specs.database.compare.againOf', { name: item.name })} data-database-compare="">
          <RefreshCw aria-hidden="true" className={`size-4 shrink-0 ${asking ? 'motion-safe:animate-spin' : ''}`} />
          {t('specs.database.compare.again')}
        </SecondaryButton>
      )}
      <SpecsProblemNotice problem={problem} />
    </div>
  )
}

/** The Design page's section; nothing for a project without an import. */
export function DatabasePanel({ orgId, orgSlug, projectId, projectKey, client }: { orgId: string; orgSlug: string; projectId: string; projectKey: string; client: ImportsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const read = useCallback(async () => databasesOf((await client.call('specs.codeImports.list', { params: { orgId, projectId } })).items), [client, orgId, projectId])
  const { state, reload } = useQuietRead(read, orgId, projectId)
  const items = state.status === 'ready' ? state.value.filter((i) => i.current) : []
  if (state.status === 'loading') return <div data-answer-waits="" />
  if (state.status === 'ready' && items.length === 0) return null
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} min-w-0`} data-database-panel={items.length}>
      {items.some(importIsWorking) && <Again run={() => void reload(true)} />}
      <header className="flex min-w-0 items-start gap-3 px-4 py-3 sm:px-5 sm:py-4">
        <SpecsIcon><Database className="size-5" /></SpecsIcon>
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.database.title')}</h2>
          <p className="mt-1 max-w-3xl text-label-sm text-muted-foreground">{t('specs.database.panelIntro')}</p>
        </div>
      </header>
      <div className="flex min-w-0 flex-col gap-5 border-t border-border p-4 sm:px-5">
        {state.status === 'error' && <SpecsProblemNotice problem={importProblem(state.error)} onRetry={() => void reload(false)} />}
        {items.map((item) => (
          <section key={item.id} aria-labelledby={`${id}-${item.id}`} className="flex min-w-0 flex-col gap-3" data-database-panel-import={item.id}>
            <div className="flex min-w-0 flex-col gap-1">
              <h3 id={`${id}-${item.id}`} className="text-label font-semibold wrap-anywhere">
                <ShellLink href={databaseImportPath(orgSlug, projectKey, item.id)} className="underline-offset-4 hover:underline"><span {...nameProps(item.name, 200)} /></ShellLink>
              </h3>
              <VersionFacts version={item.current!} />
              <ImportFullName item={item} />
            </div>
            <PendingUpload item={item} />
            <ImportComparison key={item.current!.number} orgId={orgId} orgSlug={orgSlug} projectId={projectId} projectKey={projectKey} item={item} client={client} />
          </section>
        ))}
      </div>
    </section>
  )
}
