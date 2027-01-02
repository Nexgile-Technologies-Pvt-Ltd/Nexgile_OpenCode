/**
 * One version of an environment against another (MCH-4, docs/cloud/environments.md): in one line under the versions ("14 against 13: vite 6.0.1 → 6.0.3,
 * 12 packages more, +18 MB"), and as a window with the lines of the descriptions, every package and the commits. All of it is code of the repositories,
 * so only who looks after environments and may open each of them sees it; for the others there is no line.
 */
import { useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { EnvironmentBuildView, EnvironmentComparison, EnvironmentView } from '@nexgile/platform-client'
import { diffLines, type DiffLine } from '@nexgile/shared/artifacts/version-diff'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { SettingsLoading } from '../components/SettingsLoading'
import { useLoaded } from '../components/use-loaded'
import { formatBytes } from '../usage-format'
import { builtText, comparisonParts, environmentName, environmentProblem, versionsText } from './environments-model'

const useComparison = (environmentId: string, from: number, to: number) => {
  const { orgId } = useCurrentOrg()
  return useLoaded(`environment-compare:${environmentId}:${from}:${to}`, () => platform.call('environments.compare', { params: { orgId, environmentId }, query: { from, to } }))
}

/** The line below the versions. Nothing where the two cannot be compared: it is not worth a warning there. */
export function CompareLine({ environment, from, to, onOpen }: { environment: EnvironmentView; from: number; to: number; onOpen(): void }) {
  const { t, i18n } = useTranslation()
  const { state } = useComparison(environment.id, from, to)
  if (state.status !== 'ready') return null
  const parts = comparisonParts(state.data, bytes => formatBytes(bytes, i18n.language || 'en'))
  return (
    <div className="flex flex-col items-start gap-2 text-label-sm" data-environment-compared={`${from}:${to}`}>
      <p className="[overflow-wrap:anywhere]">
        <span className="font-semibold">{t('web.settings.environments.compare.against', { to, from })}</span>{' '}
        {parts.length === 0 ? t('web.settings.environments.compare.same') : `${parts.map(part => t(part.key, part.values)).join(', ')}.`}
      </p>
      <SecondaryButton className="!px-3 !text-label-sm" onClick={onOpen} data-environment-compare="">{t('web.settings.environments.compare.open')}</SecondaryButton>
    </div>
  )
}

export function CompareDialog({ environment, builds, from: first, to: second, onClose }: {
  environment: EnvironmentView
  /** The versions to choose from, as far as the page has read them. */
  builds: readonly EnvironmentBuildView[]
  from: number
  to: number
  onClose(): void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [[from, to], setPair] = useState<readonly [number, number]>([first, second])
  const { state, reload } = useComparison(environment.id, from, to)
  const options = useMemo(() => {
    const numbers = new Set([first, second, ...builds.filter(b => b.state === 'good').map(b => b.number)])
    return [...numbers].sort((a, b) => b - a).map((number) => {
      const endedAt = builds.find(b => b.number === number)?.endedAt
      return { number, label: endedAt ? `${number} · ${builtText(endedAt, serverNow(), locale)}` : String(number) }
    })
  }, [builds, first, second, locale])
  return (
    <SettingsDialog
      name="compare-versions"
      wide="xl"
      scrollBody
      title={t('web.settings.environments.compare.title', { name: environmentName(environment) })}
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <VersionField label={t('web.settings.environments.compare.from')} value={from} options={options} onChange={number => setPair([number, to])} />
        <VersionField label={t('web.settings.environments.compare.to')} value={to} options={options} onChange={number => setPair([from, number])} />
      </div>
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && (environmentProblem(state.error).values?.number ? <ProblemNotice problem={environmentProblem(state.error)} inline /> : <LoadFailed error={state.error} onRetry={reload} name="environment-compare" />)}
      {state.status === 'ready' && <Comparison comparison={state.data} locale={locale} />}
    </SettingsDialog>
  )
}

function VersionField({ label, value, options, onChange }: { label: string; value: number; options: ReadonlyArray<{ number: number; label: string }>; onChange(number: number): void }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <select id={id} value={value} onChange={event => onChange(Number(event.target.value))} className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
        {options.map(option => <option key={option.number} value={option.number}>{option.label}</option>)}
      </select>
    </div>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <h3 id={id} className="text-label font-semibold">{title}</h3>
      {children}
    </section>
  )
}

function Comparison({ comparison, locale }: { comparison: EnvironmentComparison; locale: string }) {
  const { t } = useTranslation()
  const { files, packages, commits, from, to } = comparison
  const parts = comparisonParts({ ...comparison, files: [], packages: null }, bytes => formatBytes(bytes, locale))
  return (
    <div className="flex min-w-0 flex-col gap-6 text-label-sm" data-comparison={`${from.number}:${to.number}`}>
      <Part title={t('web.settings.environments.descriptionLabel')}>
        {files.length === 0 && <p className="text-secondary">{t('web.settings.environments.compare.sameDescription')}</p>}
        {files.map(file => <FileDifference key={`${file.repository}:${file.path}`} file={file} />)}
      </Part>
      <Part title={t('web.settings.environments.compare.packages')}>
        {packages ? <Packages packages={packages} /> : <p className="text-secondary">{t('web.settings.environments.compare.unknownPackages')}</p>}
        {parts.length > 0 && <p className="text-secondary">{t('web.settings.environments.compare.disk')} {parts.map(part => t(part.key, part.values)).join(', ')}</p>}
      </Part>
      <Part title={t('web.settings.environments.compare.commits')}>
        <ul className="flex flex-col gap-1.5">
          {commits.map((c) => {
            const [a, b] = [c.from?.slice(0, 7), c.to?.slice(0, 7)]
            return (
              <li key={c.repositoryId} className="[overflow-wrap:anywhere]">
                {c.fullName && <span id={`commit-${c.repositoryId}`} className="font-medium">{c.fullName}: </span>}
                {a === b ? t('web.settings.environments.compare.sameCommit', { commit: b ?? '' }) : <code className="font-mono text-caption">{[a, b].filter(Boolean).join(' → ')}</code>}
                {c.url && <> · <a href={c.url} target="_blank" rel="noopener noreferrer" aria-describedby={c.fullName ? `commit-${c.repositoryId}` : undefined} className="rounded-sm text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('web.settings.environments.compare.onHost')}</a></>}
              </li>
            )
          })}
        </ul>
      </Part>
    </div>
  )
}

const LOOK: Readonly<Record<DiffLine['kind'], { sign: string; look: string; word: string | null }>> = {
  same: { sign: ' ', look: '', word: null },
  added: { sign: '+', look: 'bg-[var(--diff-add)]', word: 'web.settings.environments.compare.lineCame' },
  removed: { sign: '−', look: 'bg-destructive/10', word: 'web.settings.environments.compare.lineWent' },
}
/** Lines beside a change that are shown with it. */
const AROUND = 3

function FileDifference({ file }: { file: EnvironmentComparison['files'][number] }) {
  const { t } = useTranslation()
  const name = file.path
  const lines = useMemo(() => (file.from === null || file.to === null ? null : diffLines(file.from, file.to)), [file])
  if (!lines) return <p className="[overflow-wrap:anywhere]"><code className="font-mono text-caption">{name}</code>: {t(file.from === null ? 'web.settings.environments.compare.fileCame' : 'web.settings.environments.compare.fileWent')}</p>
  const isNear = (index: number) => lines.slice(Math.max(0, index - AROUND), index + AROUND + 1).some(line => line.kind !== 'same')
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <code className="font-mono text-caption [overflow-wrap:anywhere]">{name}</code>
      <div role="region" aria-label={name} tabIndex={0} className="max-h-72 overflow-auto rounded-md border border-border bg-sunken p-3 font-mono text-caption focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
        {lines.map((line, index) => {
          if (!isNear(index)) return index > 0 && isNear(index - 1) ? <div key={index} aria-hidden="true" className="text-tertiary">…</div> : null
          const { sign, look, word } = LOOK[line.kind]
          return (
            <div key={index} className={`flex min-w-0 gap-2 ${look}`} data-line={line.kind}>
              <span aria-hidden="true" className="select-none text-tertiary">{sign}</span>
              <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{word && <span className="sr-only">{t(word)} </span>}{line.text || ' '}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Packages that are shown before somebody asks for all of them. */
const SHOWN = 20
const LISTS = [
  ['changed', 'web.settings.environments.compare.list.changed'], ['added', 'web.settings.environments.compare.list.added'], ['removed', 'web.settings.environments.compare.list.removed'],
] as const

function Packages({ packages }: { packages: NonNullable<EnvironmentComparison['packages']> }) {
  const { t } = useTranslation()
  const { counts } = packages
  if (counts.changed + counts.added + counts.removed === 0) return <p className="text-secondary">{t('web.settings.environments.compare.samePackages')}</p>
  return LISTS.map(([kind, title]) => counts[kind] > 0 && <PackageList key={kind} title={t(title, { count: counts[kind] })} count={counts[kind]} list={packages[kind]} />)
}

function PackageList({ title, count, list }: { title: string; count: number; list: NonNullable<EnvironmentComparison['packages']>['changed'] }) {
  const { t } = useTranslation()
  const id = useId()
  const [all, setAll] = useState(false)
  const shown = all ? list : list.slice(0, SHOWN)
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <p id={id} className="font-medium">{title}</p>
      <ul aria-labelledby={id} className="grid w-full min-w-0 gap-x-6 md:grid-cols-2">
        {shown.map(p => (
          <li key={`${p.ecosystem} ${p.name}`} className="flex min-w-0 flex-wrap gap-x-2 border-b border-border py-1 [overflow-wrap:anywhere]" data-package={p.name}>
            <span className={p.isDirect ? 'font-medium' : ''}>{p.name}</span>
            <span className="tabular-nums text-secondary">{versionsText(p)}</span>
          </li>
        ))}
      </ul>
      {!all && list.length > SHOWN && <SecondaryButton className="!px-3 !text-label-sm" onClick={() => setAll(true)}>{t('web.settings.environments.compare.showAll', { number: formatNumber(list.length) })}</SecondaryButton>}
      {all && count > list.length && <p className="text-secondary">{t('web.settings.environments.compare.notAll', { number: formatNumber(count - list.length) })}</p>}
    </div>
  )
}
