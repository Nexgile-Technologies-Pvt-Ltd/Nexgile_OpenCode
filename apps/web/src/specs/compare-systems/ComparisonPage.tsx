/**
 * RPO-16, `/o/:orgSlug/specs/compare/:comparisonId`: one capability in two or three systems. Which features are compared,
 * the table that the agent made of their rules, and the rules that are in no row of it. A person has them compared again
 * after rules or features changed; the table says of each rule whether it changed since. The file is the same table.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ComparedFeature, ComparedProject, FeatureComparison } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDate, formatNumber } from '../../format'
import { useFlag } from '../../shell/flags'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useJobInLine, waitingJob } from '../../cloud/line/JobInLine'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { wayFromHere } from '../../shell/router'
import { useShellTitle } from '../../shell/titles'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL, SpecsScreen } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { compareSystemsPath } from '../paths'
import { ComparisonTable } from './ComparisonTable'
import { JobTrouble } from '../agent/JobTrouble'
import { unlessGone } from '../specs-errors'
import { compareProblem, exportPath, isAtWork, jobFailure, titleOf } from './model'
import { FeatureOf, LINK, once, usePress, useRead, useWhileAtWork } from './parts'

export interface ComparisonViewProps {
  orgId: string
  orgSlug: string
  comparison: FeatureComparison
  busy: boolean
  onCompare(): void
  onStop(): void
  onTakeOut(feature: ComparedFeature): void
  onDelete(): void
}

/** The page's body, apart from its requests (unit tests render it with `react-dom/server`). */
export function ComparisonView({ orgId, orgSlug, comparison: c, busy, onCompare, onStop, onTakeOut, onDelete }: ComparisonViewProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  // an agent compares them
  const usesAi = useFlag('cloud.ai', orgId)
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const running = isAtWork(c)
  const failure = jobFailure(c)
  const waits = useJobInLine({ projectId: c.job?.projectId ?? '', jobId: waitingJob(c.job) })
  const projects = new Map<string, ComparedProject>(c.systems.map((s) => [s.project.id, s.project]))
  // one feature of each of two systems has to stay
  const mayTake = (projectId: string) => c.systems.length > 2 || (c.systems.find((s) => s.project.id === projectId)?.features.length ?? 0) > 1
  const Compare = c.comparedAt ? SecondaryButton : PrimaryButton
  return (
    <>
      <section className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4`} aria-labelledby="compared-features" data-comparison={c.id}>
        <h2 id="compared-features" tabIndex={-1} className="text-lg font-semibold tracking-tight outline-none">{t('specs.compareSystems.one.heading')}</h2>
        <ul role="list" className="flex min-w-0 flex-col gap-2 text-label-sm">
          {c.systems.flatMap((s) =>
            s.features.map((f) => (
              <li key={f.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" data-compared-feature={f.title}>
                <FeatureOf orgSlug={orgSlug} project={s.project} feature={f} />
                <span className="text-foreground/70">{f.rules === 0 ? t('specs.compareSystems.one.noRules') : t('specs.compareSystems.one.rules', n(f.rules))}{c.comparedAt && !f.isCompared && ` · ${t('specs.compareSystems.one.later')}`}</span>
                {c.mayChange && !running && mayTake(s.project.id) && <SecondaryButton disabled={busy} onClick={once(() => onTakeOut(f))} aria-label={t('specs.compareSystems.one.takeOutOf', { feature: f.title, project: s.project.name })} data-compare-take-out="">{t('specs.compareSystems.one.takeOut')}</SecondaryButton>}
              </li>
            )),
          )}
        </ul>
        {c.systems.length < 2 && <p className="text-label-sm" data-compare-system-gone="">{t('specs.compareSystems.one.systemGone')}</p>}
        <div className="flex min-w-0 flex-col gap-1 text-label-sm" role="status" data-compare-job={c.job?.status ?? 'none'}>
          {running && !waits.card && <p>{t('specs.compareSystems.one.running')}</p>}
          {failure && <p className="text-destructive wrap-anywhere" data-compare-failed={c.job?.errorCode ?? ''}>{t(failure)}</p>}
          {c.job?.status === 'failed' && <JobTrouble projectId={c.job.projectId} errorCode={c.job.errorCode} at={c.job.at} />}
          {c.comparedAt ? (
            <p className="text-foreground/70">{c.comparedByName ? t('specs.compareSystems.one.comparedBy', { name: c.comparedByName, date: formatDate(c.comparedAt, { locale }) }) : t('specs.compareSystems.one.comparedOn', { date: formatDate(c.comparedAt, { locale }) })}</p>
          ) : (
            !running && <p>{t('specs.compareSystems.notComparedYet')}</p>
          )}
        </div>
        {waits.card}
        {waits.live}
        {c.enabled && !running && usesAi && <p className="max-w-3xl text-label-sm text-foreground/70">{t(c.mayChange ? 'specs.compareSystems.one.compareHelp' : 'specs.compareSystems.one.compareReader')}</p>}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {c.mayCompare && <Compare disabled={busy} onClick={once(onCompare)} data-compare-start="">{t(c.comparedAt ? 'specs.compareSystems.one.compareAgain' : 'specs.compareSystems.one.compare')}</Compare>}
          {c.job?.mayStop && !waits.card && <SecondaryButton disabled={busy} onClick={once(onStop)} data-compare-stop="">{t('specs.compareSystems.one.stop')}</SecondaryButton>}
          {c.mayChange && <SecondaryButton disabled={busy} onClick={once(onDelete)} data-compare-delete="">{t('specs.compareSystems.one.delete')}</SecondaryButton>}
          {c.comparedAt && <a href={exportPath(orgId, c.id)} download className={`inline-flex min-h-11 items-center rounded-sm px-1 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${LINK}`} data-compare-export="">{t('specs.compareSystems.one.export')}</a>}
        </div>
      </section>
      {c.comparedAt && (
        <section className="flex min-w-0 flex-col gap-3" aria-labelledby="compared-rules">
          <h2 id="compared-rules" className="text-lg font-semibold tracking-tight">{t('specs.compareSystems.table.label')}</h2>
          <ComparisonTable comparison={c} />
        </section>
      )}
      {c.comparedAt && c.left.length > 0 && (
        <details className="min-w-0" data-compare-left={c.left.length + c.moreLeft}>
          <summary className="w-fit cursor-pointer rounded-sm text-label font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.compareSystems.leftHeading')} <span className="font-normal text-foreground/70">({formatNumber(c.left.length + c.moreLeft, { locale })})</span></summary>
          <p className="mt-2 text-label-sm text-foreground/70">{t('specs.compareSystems.leftText')}</p>
          <ul className="mt-2 flex min-w-0 list-disc flex-col gap-1 ps-5 text-label-sm">
            {c.left.map((r) => (
              <li key={r.id} className="min-w-0 wrap-anywhere">
                <span className="text-foreground/70" dir="auto">{shortName(projects.get(r.projectId)?.name ?? '', 80)}: </span>
                {r.ref && <span className="font-mono text-foreground/70">{r.ref} </span>}
                <span dir="auto">{r.text}</span>
              </li>
            ))}
            {c.moreLeft > 0 && <li>{t('specs.compareSystems.moreLeft', n(c.moreLeft))}</li>}
          </ul>
        </details>
      )}
    </>
  )
}

export default function ComparisonPage({ comparisonId, client = platform }: { comparisonId: string; client?: SpecsClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  useShellTitle('specs.compareSystems.title')
  const params = { orgId, comparisonId }
  const read = useRead<FeatureComparison>(`${orgId}:${comparisonId}`, () => client.call('specs.comparisons.get', { params }))
  const { value, load, keep } = read
  const again = useCallback(() => void load(), [load])
  const { busy, problem, press } = usePress(again)
  const [said, setSaid] = useState('')
  const [isDeleting, setDeleting] = useState(false)
  useWhileAtWork(isAtWork(value), again)
  // the button that was pressed went with its feature: the focus goes to the heading of the list
  useEffect(() => {
    if (said !== '' && isFocusLost()) document.getElementById('compared-features')?.focus()
  }, [value, said])

  const back = compareSystemsPath(slug, value?.systems.map((s) => s.project.key))
  const isGone = read.problem?.gone === true
  return (
    <SpecsScreen orgSlug={slug} title={value && !isGone ? shortName(titleOf(value.systems), 200) : t('specs.compareSystems.title')} data-comparison-page="">
      <nav aria-label={t('specs.compareSystems.one.backLabel')}>
        <ShellLink href={isGone ? compareSystemsPath(slug) : back} className={`text-label-sm ${LINK}`} data-compare-back-to-all="">{t('specs.compareSystems.one.back')}</ShellLink>
      </nav>
      {value?.enabled === false && !isGone && <div data-compare-off=""><Notice tone="info">{t('specs.compareSystems.off')}</Notice></div>}
      {!value && !read.problem && <SkeletonRows rows={4} label={t('specs.compareSystems.one.loading')} />}
      {isGone ? <p className="text-label" role="alert" data-comparison-gone="">{t('specs.compareSystems.one.gone')}</p> : read.problem && <SpecsProblemNotice problem={read.problem} onRetry={again} />}
      {problem && !isGone && <SpecsProblemNotice problem={problem} />}
      <p role="status" data-press-result="" className="rounded-md bg-accent/10 px-3 py-2 text-label-sm wrap-anywhere empty:hidden" data-compare-said="">{said}</p>
      {value && !isGone && (
        <ComparisonView
          orgId={orgId}
          orgSlug={slug}
          comparison={value}
          busy={busy}
          onCompare={() =>
            void press(async () => {
              setSaid('')
              keep(await client.call('specs.comparisons.compare', { params }))
            })
          }
          onStop={() =>
            void press(async () => {
              if (value.job) await client.call('specs.agentJobs.cancel', { params: { orgId, jobId: value.job.id } })
              await load()
            })
          }
          onTakeOut={(feature) =>
            void press(async () => {
              setSaid('')
              const now = await unlessGone(client.call('specs.comparisons.removeFeature', { params: { ...params, documentId: feature.id } }))
              if (now) keep(now)
              else await load()
              setSaid(t('specs.compareSystems.one.takenOut', { feature: feature.title }))
            })
          }
          onDelete={() => setDeleting(true)}
        />
      )}
      {isDeleting && value && (
        <ConfirmDialog
          name="delete-comparison"
          danger
          title={t('specs.compareSystems.one.deleteTitle')}
          description={<p>{t('specs.compareSystems.one.deleteText')}</p>}
          confirmLabel={t('specs.compareSystems.one.delete')}
          busyLabel={t('specs.compareSystems.one.deleting')}
          describe={compareProblem}
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            const leadOn = wayFromHere()
            await unlessGone(client.call('specs.comparisons.delete', { params }))
            leadOn(back, { isGone: true })
          }}
        />
      )}
    </SpecsScreen>
  )
}
