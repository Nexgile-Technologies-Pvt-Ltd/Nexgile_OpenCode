/**
 * RUL-7, `/o/:orgSlug/specs/:projectKey/what-changed`: which features do something else since their rules were last right.
 *
 * - **Look what changed** compares the code in the worker and costs nothing. Features whose code only moved are settled by
 *   that. For those that may do something else now the page says what reading them costs, beside what reading everything
 *   again would, and starts the agent only when somebody presses the button.
 * - What the agent finds is listed with its suggestion and who is asked. Rules are changed in the documents and in the
 *   queue of rules to check, never here.
 * - Everyone who reads the project's documents reads the page; who edits them presses its buttons.
 *
 * While the worker or the agent is at it, the page asks again every few seconds: not every step is a project event.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { GitCompare } from 'lucide-react'
import type { FeatureRecheck, FeatureRecheckItem, LatestFeatureRecheck, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { JobTrouble } from '../agent/JobTrouble'
import { costWords } from '../agent/model'
import { useWithoutPrice, WithoutPrice } from '../agent/without-price'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { differencePath, differencesPath, featurePath, featuresPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { CLOSED, codeWords, GROUP_WORDS, groupsOf, isAtWork, isQuiet, recheckProblem, saidByPerson, type Words } from './model'
import { RecheckRow, type RowActions } from './RecheckRow'

const AT_WORK_MS = 4_000

export interface WhatChangedViewProps extends RowActions {
  projectId: string
  data: LatestFeatureRecheck
  place: { orgSlug: string; projectKey: string }
  onLook(): void
  onStart(): void
  onStop(): void
}

/** The page's body, apart from the requests (unit tests render it with `react-dom/server`). */
export function WhatChangedView({ projectId, data, place, busy, onLook, onStart, onStop, ...row }: WhatChangedViewProps) {
  const { t, i18n } = useTranslation()
  const who = useWhoCan()
  const locale = i18n.language || 'en'
  const { recheck, mayLook } = data
  const look = mayLook && !isAtWork(recheck) && (
    <PrimaryButton disabled={busy} onClick={onLook} data-recheck-look="">{t(recheck ? 'specs.whatChanged.lookAgain' : 'specs.whatChanged.look')}</PrimaryButton>
  )
  if (!recheck) {
    return (
      <ProjectEmpty icon={GitCompare} data-recheck-none="">
        <h2 className="text-label-lg font-semibold">{t('specs.whatChanged.none')}</h2>
        <p className="max-w-xl text-label-sm text-foreground/70">{who(mayLook ? 'specs.whatChanged.noneHow' : 'specs.whatChanged.noneReader')}</p>
        {look}
      </ProjectEmpty>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-6" data-recheck={recheck.id} data-recheck-run={recheck.state}>
      <section className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} aria-label={t('specs.whatChanged.result')}>
        {recheck.lookedAt && (
          <p className="text-label-sm text-foreground/70">
            {recheck.createdBy?.name ? t('specs.whatChanged.lookedBy', { date: formatDate(recheck.lookedAt, { locale }), name: recheck.createdBy.name }) : t('specs.whatChanged.lookedOn', { date: formatDate(recheck.lookedAt, { locale }) })}
          </p>
        )}
        <RunWords projectId={projectId} recheck={recheck} locale={locale} differences={differencesPath(place.orgSlug, place.projectKey)} />
        {(look || recheck.allowed.length > 0) && (
          <div className="flex min-w-0 flex-wrap gap-2">
            {recheck.allowed.includes('start') && <PrimaryButton disabled={busy} onClick={onStart} data-recheck-start="">{t(recheck.state === 'ready' ? 'specs.whatChanged.start.button' : 'specs.whatChanged.start.rest')}</PrimaryButton>}
            {recheck.allowed.includes('stop') && <SecondaryButton disabled={busy} onClick={onStop} data-recheck-stop="">{t('specs.whatChanged.stop')}</SecondaryButton>}
            {look && (recheck.allowed.includes('start') ? <SecondaryButton disabled={busy} onClick={onLook} data-recheck-look="">{t('specs.whatChanged.lookAgain')}</SecondaryButton> : look)}
          </div>
        )}
      </section>
      {groupsOf(recheck.items).map(({ group, items }) => (
        <Features key={group} title={t(GROUP_WORDS[group].title)} count={formatNumber(items.length, { locale })} help={GROUP_WORDS[group].help && t(GROUP_WORDS[group].help)} closed={CLOSED.has(group)} name={group}>
          {items.map((item) => <RecheckRow key={item.feature.id} item={item} href={featurePath(place.orgSlug, place.projectKey, item.feature.name)} differenceHref={(number) => differencePath(place.orgSlug, place.projectKey, number)} busy={busy} {...row} />)}
        </Features>
      ))}
    </div>
  )
}

function Features({ title, count, help, closed, name, children }: { title: string; count: string; help: string | null; closed: boolean; name: string; children: ReactNode }) {
  const id = useId()
  const list = (
    <>
      {help && <p className="text-label-sm text-foreground/70">{help}</p>}
      <ul role="list" className={`${SPECS_PANEL} divide-y divide-border`} aria-labelledby={id}>{children}</ul>
    </>
  )
  const heading = <h2 id={id} className="inline text-label-lg font-semibold">{title} <span className="font-normal text-foreground/70">({count})</span></h2>
  if (!closed) return <section className="flex min-w-0 flex-col gap-2" data-recheck-group={name}>{heading}{list}</section>
  return (
    <details className="min-w-0" data-recheck-group={name}>
      <summary className="w-fit cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{heading}</summary>
      <div className="mt-2 flex min-w-0 flex-col gap-2">{list}</div>
    </details>
  )
}

/** Where the comparison and the reading stand, in a sentence or two. */
function RunWords({ projectId, recheck, locale, differences }: { projectId: string; recheck: FeatureRecheck; locale: string; /** The page of what code and documents say differently. */ differences: string }) {
  const { t } = useTranslation()
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const { state, estimate, items, spentUsd } = recheck
  const isUnpriced = useWithoutPrice(projectId)
  // what a person said to be right is not read by the agent
  const read = items.filter((i) => i.state !== null && !saidByPerson(i))
  const code = recheck.error === null ? null : codeWords(recheck.error)
  const begun = read.filter((i) => i.state === 'reading').length
  const lines: Words[] =
    state === 'looking'
      ? [{ key: 'specs.whatChanged.run.looking' }]
      : state === 'failed'
        ? [{ key: 'specs.whatChanged.run.failed' }]
        : state === 'stopped' && recheck.lookedAt === null
          ? [{ key: 'specs.whatChanged.run.lookStopped' }]
          : isQuiet(recheck)
            ? [{ key: 'specs.whatChanged.run.nothing' }]
            : state === 'reading'
              ? [{ key: 'specs.whatChanged.run.reading', values: { done: formatNumber(read.filter((i) => i.state === 'done' || i.state === 'failed').length, { locale }), ...n(read.length) } }]
              : state === 'stopped'
                ? [{ key: 'specs.whatChanged.run.stopped' }]
                : read.length === 0
                  ? items.length === 0 ? [{ key: 'specs.whatChanged.run.noFeatures' }] : [{ key: 'specs.whatChanged.run.nothingToRead' }]
                  : state === 'done' ? [{ key: read.some((i) => i.state === 'failed') ? 'specs.whatChanged.run.donePartly' : 'specs.whatChanged.run.done' }] : []
  return (
    <div className="flex min-w-0 flex-col gap-1.5" role="status">
      {lines.map((l) => <p key={l.key} className="min-w-0 text-label wrap-anywhere">{t(l.key, l.values)}{code && <> {t(code.key, code.values)}</>}</p>)}
      {read.some((i) => i.error === 'turn_failed') && <JobTrouble projectId={projectId} errorCode="turn_failed" at={recheck.lookedAt ?? recheck.createdAt} />}
      {isQuiet(recheck) && (
        <p className="min-w-0 text-label-sm text-foreground/70 wrap-anywhere" data-recheck-not-the-rules="">
          {t('specs.whatChanged.run.notTheRules')}{' '}
          <ShellLink href={differences} className="underline underline-offset-2">{t('specs.whatChanged.run.differences')}</ShellLink>
        </p>
      )}
      {state === 'stopped' && begun > 0 && <p className="min-w-0 text-label wrap-anywhere" data-recheck-finishing={begun}>{t('specs.whatChanged.run.finishing', n(begun))}</p>}
      {estimate && state !== 'reading' && (
        <>
          <p className="min-w-0 text-label font-semibold wrap-anywhere" data-recheck-estimate={estimate.features}>{t('specs.whatChanged.start.title', n(estimate.features))}</p>
          <p className="max-w-3xl text-label-sm">{t('specs.whatChanged.start.text', n(estimate.files))}</p>
          <p className="max-w-3xl text-label-sm" data-recheck-cost="">
            {isUnpriced ? <WithoutPrice of="cost" /> : (
              <>
                {t('specs.whatChanged.start.cost', { low: costWords(estimate.lowUsd, locale), high: costWords(estimate.highUsd, locale) })}{' '}
                {t('specs.whatChanged.start.whole', { ...n(estimate.whole.features), low: costWords(estimate.whole.lowUsd, locale), high: costWords(estimate.whole.highUsd, locale) })}
              </>
            )}
          </p>
        </>
      )}
      {spentUsd > 0 && <p className="text-label-sm text-foreground/70" data-recheck-spent={spentUsd}>{t('specs.whatChanged.spent', { cost: costWords(spentUsd, locale) })}</p>}
    </div>
  )
}

function WhatChanged({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const [data, setData] = useState<LatestFeatureRecheck | null>(null)
  const [unread, setUnread] = useState<SpecsProblem | null>(null)
  const [refused, setRefused] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [settling, setSettling] = useState<FeatureRecheckItem | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const round = useRef(0)

  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.rechecks.latest', { params })
      if (mine !== round.current) return
      setData(answer)
      setUnread(null)
    } catch (error) {
      if (mine === round.current) setUnread(recheckProblem(error))
    }
  }, [client, params])
  useEffect(() => {
    void read()
    return () => {
      // an answer after the page is left is nobody's
      round.current += 1
    }
  }, [read])
  const readAgain = useCallback(() => void read(), [read])
  useProjectEvents(org.orgId, project.id, readAgain)
  const atWork = isAtWork(data?.recheck ?? null)
  useEffect(() => {
    if (!atWork) return
    const timer = setInterval(readAgain, AT_WORK_MS)
    return () => clearInterval(timer)
  }, [atWork, readAgain])

  /** One press at a time; `send` answers the look as it is then, or null to read it again. */
  async function press(send: () => Promise<FeatureRecheck | null>) {
    if (busy) return
    setBusy(true)
    setRefused(null)
    setSaid(null)
    try {
      const recheck = await send()
      if (recheck) {
        // a read that started before this answer is older than it
        round.current += 1
        setData((before) => before && { ...before, recheck })
      } else await read()
    } catch (error) {
      const problem = recheckProblem(error)
      setRefused(problem)
      if (problem.stale || problem.notAllowed) void read()
    } finally {
      setBusy(false)
    }
  }
  const id = data?.recheck?.id ?? ''
  const n = (count: number) => ({ count, number: formatNumber(count, { locale: i18n.language || 'en' }) })
  const takeLines = (item: FeatureRecheckItem) =>
    void press(async () => {
      const { taken, left } = await client.call('specs.rechecks.takeLines', { params: { ...params, recheckId: id, documentId: item.feature.id } })
      setSaid([t('specs.whatChanged.take.done', n(taken)), ...(left > 0 ? [t('specs.whatChanged.take.left', n(left))] : [])].join(' '))
      return null
    })

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.whatChanged.title')}>
      <nav aria-label={t('specs.parity.backLabel')}>
        <ShellLink href={featuresPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.parity.back')}</ShellLink>
      </nav>
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.whatChanged.intro')}</p>
      {data && !data.enabled && <p className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-recheck-off="">{t('specs.whatChanged.off')}</p>}
      {!data && !unread && <SkeletonRows rows={5} label={t('specs.whatChanged.loading')} />}
      {unread && <SpecsProblemNotice problem={unread} onRetry={readAgain} />}
      {refused && <SpecsProblemNotice problem={refused} />}
      <p role="status" data-press-result="" className="rounded-md bg-accent/10 px-3 py-2 text-label-sm wrap-anywhere empty:hidden" data-recheck-said="">{said ?? ''}</p>
      {data && (
        <WhatChangedView
          projectId={project.id}
          data={data}
          place={{ orgSlug: org.slug, projectKey: project.key }}
          mayLook={data.mayLook}
          busy={busy}
          onLook={() => void press(() => client.call('specs.rechecks.create', { params }))}
          onStart={() => void press(() => client.call('specs.rechecks.start', { params: { ...params, recheckId: id } }))}
          onStop={() => void press(() => client.call('specs.rechecks.stop', { params: { ...params, recheckId: id } }))}
          onTakeLines={takeLines}
          onSettle={setSettling}
        />
      )}
      {settling && (
        <ConfirmDialog
          name="settle-feature"
          title={t('specs.whatChanged.settle.title', { title: settling.feature.title })}
          description={t('specs.whatChanged.settle.text')}
          confirmLabel={t('specs.whatChanged.settle.confirm')}
          busyLabel={t('specs.whatChanged.settle.busy')}
          describe={recheckProblem}
          onClose={() => setSettling(null)}
          onConfirm={async () => {
            const recheck = await client.call('specs.rechecks.settle', { params: { ...params, recheckId: id, documentId: settling.feature.id } })
            round.current += 1
            setData((before) => before && { ...before, recheck })
            setSettling(null)
            setSaid(t('specs.whatChanged.settle.done', { title: settling.feature.title }))
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function WhatChangedPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <WhatChanged key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
