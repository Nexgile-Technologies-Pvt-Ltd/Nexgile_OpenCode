/** The next release of a project (STU-8): what it still needs, the request, the report of the tests, a release for tests only, and all releases so far. */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { STUDIO_RELEASE_LIMITS, type StudioRelease, type StudioReleasePage, type StudioReleaseState } from '@nexgile/platform-client'
import { formatBytes } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { useSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, MoreButton, Problem } from '../changes/parts'
import { useOlder } from '../changes/use-pages'
import { contentOf } from '../content-of'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import type { TakeFocus } from '../meanwhile'
import { useOnce } from '../once'
import { studioProjectPath } from '../paths'
import { keepUnsent } from '../unsent'
import { arrivedOf, AskCard, AskForm, askPlace, type Unanswered } from './AskCard'
import { HowBadOfProject } from '../judges/HowBad'
import { queryOf } from '../tests/place'
import { Beside } from './Beside'
import { Cases } from './Cases'
import { Needs, Warnings } from './Needs'
import { Marks, Part, Refused, SUMMARY, useStep } from './parts'
import type { ReleasesPlace } from './place'
import { ProposeFix } from './ProposeFix'
import { Report, rowHrefOf } from './Report'
import { TestRuns } from './TestRuns'
import { nameOf, stateWords } from './words'

export interface ReleasesProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  orgSlug: string
  isPersonal: boolean
  /** Only some people see the project (ORG-1). */
  isOfSome?: boolean
  heading: RefObject<HTMLHeadingElement>
  hrefOf(to: Partial<ReleasesPlace>, branch?: string): string
  /** The person goes to another page of the view, so the focus goes to its heading. */
  onMove(): void
  /** The page has what it shows, so the focus can go to its heading. */
  onArrived(): void
  /** Says what the person just did. `holds`: for as long as the open release is in this state. When another person takes it further, the words go. */
  onSay(words: string, holds?: StudioReleaseState): void
}

/** The file that `testRelease` wrote. It is read by the service, which works everything out again. */
function AddReport({ client, params, onAdded }: Pick<ReleasesProps, 'client' | 'params'> & { onAdded(): void }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [wrong, setWrong] = useState<'tooLarge' | 'notAReport' | null>(null)
  const once = useOnce()
  const { busy, error, run } = useStep()
  const choose = (file: File) => {
    const isWrong = file.size > STUDIO_RELEASE_LIMITS.reportBytes ? 'tooLarge' : file.size === 0 ? 'notAReport' : null
    setWrong(isWrong)
    if (isWrong) return
    void run('add', async () => {
      const body = { content: await contentOf(file) }
      await once(body, (idempotencyKey) => client.call('studio.releases.addReport', { params, body }, { idempotencyKey }))
      onAdded()
    })
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border bg-sunken p-3" data-add-report="">
      <p className="min-w-0 flex-1 basis-64 text-label-sm text-secondary">{t('studio.releases.report.addAbout', { max: formatBytes(STUDIO_RELEASE_LIMITS.reportBytes) })}</p>
      <input
        ref={input} type="file" accept=".json,application/json" className="hidden" aria-hidden="true" tabIndex={-1} data-report-file=""
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) choose(file)
        }}
      />
      {wrong ? <Notice>{t(wrong === 'tooLarge' ? 'studio.releases.refused.tooLarge' : 'studio.releases.refused.notAReport')}</Notice> : <Refused error={error} />}
      <SecondaryButton onClick={() => input.current?.click()} disabled={busy !== null} className="w-fit">{t(busy ? 'studio.releases.report.adding' : 'studio.releases.report.add')}</SecondaryButton>
    </div>
  )
}

function ReleaseRow({ release, hrefOf, onMove }: { release: StudioRelease } & Pick<ReleasesProps, 'hrefOf' | 'onMove'>) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-col gap-0.5 py-2.5" data-release-row={release.id}>
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <ShellLink href={hrefOf({ release: release.id }, release.branch?.id)} onClick={onMove} className={`${LINK} min-w-0 wrap-anywhere`} data-open-release={release.id}>{nameOf(release)}</ShellLink>
        <Marks release={release} />
      </p>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{stateWords(t, release)}</p>
    </li>
  )
}

/** The newest ones, and older ones after a press. */
function AllReleases({ client, params, first, next, hrefOf, onMove }: Pick<ReleasesProps, 'client' | 'params' | 'hrefOf' | 'onMove'> & { first: readonly StudioRelease[]; next: string | null }) {
  const { t } = useTranslation()
  const newest = useMemo(() => ({ items: first, more: next !== null }), [first, next])
  const read = useCallback(async (before: string, signal: AbortSignal) => {
    const page = await client.call('studio.releases.list', { params, query: { before } }, { signal })
    return { items: page.releases, more: page.next !== null }
  }, [client, params])
  const { items, more, reading, readMore, error, again } = useOlder('releases', newest, read)
  const shown = items ?? first
  return (
    <Part title={t('studio.releases.all.title')} name="all">
      {shown.length === 0 ? <p data-no-releases="">{t('studio.releases.all.none')}</p> : <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">{shown.map((release) => <ReleaseRow key={release.id} release={release} hrefOf={hrefOf} onMove={onMove} />)}</ul>}
      {error !== null && <Problem error={error} onRetry={again} reading={reading} />}
      {more && error === null && <MoreButton onMore={readMore} reading={reading} className="w-fit" data-more-releases="">{t('studio.releases.all.more')}</MoreButton>}
    </Part>
  )
}

export function Overview({ client, params, orgSlug, isPersonal, isOfSome, heading, hrefOf, onMove, onArrived, onChanged, onSay, page, model, list, onAsked }: ReleasesProps & {
  page: StudioReleasePage
  /** Of the newest version, which the page is about. */
  model: PackageModel
  list: { releases: readonly StudioRelease[]; next: string | null }
  onAsked(release: StudioRelease, focus: TakeFocus): void
  /** Reads again what the page shows. */
  onChanged(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  useEffect(onArrived, [onArrived])
  const offersTrial = useGap('hst', params.orgId)
  const { needs, needsForTests, package: named, open, report, may, before, version } = page
  const missing = needs.filter(({ ok, code }) => !ok && code !== 'key')
  const missingForTests = needsForTests.filter(({ ok, code }) => !ok && code !== 'key')
  const waits = (forTests: boolean) => open.some((one) => one.forTests === forTests && one.againOf === undefined && !one.isOutdated)
  const allow = useCallback(async (rule: Parameters<NonNullable<Parameters<typeof Report>[0]['onAllow']>>[0], words: string, until: string, idempotencyKey: string) => {
    await client.call('studio.releases.allow', { params: { ...params, reportId: report!.id }, body: { rule, words, until } }, { idempotencyKey })
    onSay(t('studio.releases.done.allowed'))
    onChanged()
  }, [client, params, report, onSay, onChanged, t])
  // The answer to a request got lost, and the request is there: it opens as if the answer had come
  const me = useSession().session?.user.id ?? null
  const [unanswered, setUnanswered] = useState<Unanswered | null>(null)
  useEffect(() => {
    const arrived = unanswered && arrivedOf(open, unanswered, me)
    if (!arrived) return
    setUnanswered(null)
    keepUnsent(askPlace(params.projectId, unanswered.forTests), null)
    onAsked(arrived, unanswered.focus)
  }, [unanswered, open, me, params, onAsked])
  /** So often somebody pressed "Release all the same". */
  const [wish, setWish] = useState(0)
  const releaseHref = (release: string) => hrefOf({ release })
  const shared = { orgSlug, projectId: params.projectId, isPersonal, isOfSome, keyHref: hrefOf({ page: 'key' }), named, releaseHref }
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('studio.releases.title')}</h2>
        <ShellLink href={hrefOf({ page: 'key' })} onClick={onMove} className={`${LINK} rounded-lg border border-border bg-raised px-3 py-2 hover:bg-accent-tint`} data-open-key="">{t('studio.releases.key.link')}</ShellLink>
      </div>
      <p className="text-secondary">{t('studio.releases.intro')}</p>
      {open.map((one) => (
        <div key={one.id} className="flex min-w-0 flex-col gap-1 rounded-md bg-fill-selected px-3 py-2" data-open-request={one.id}>
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><span className="font-medium wrap-anywhere">{nameOf(one)}</span><Marks release={one} /></p>
          <p dir="auto" className="wrap-anywhere">{one.isOutdated ? t('studio.releases.outdatedAbout') : stateWords(t, one)}</p>
          <ShellLink href={hrefOf({ release: one.id })} onClick={onMove} className={`${LINK} w-fit`} data-open-release={one.id}>{t(one.isOutdated ? 'studio.releases.openOld' : one.state === 'approved' ? 'studio.releases.openToSign' : 'studio.releases.openToReview')}</ShellLink>
        </div>
      ))}
      {report && <Beside orgId={params.orgId} report={report} version={named?.version ?? t('studio.releases.beside.thisVersion')} onAllow={may.allow ? () => setWish((times) => times + 1) : null} aside={<HowBadOfProject client={client} params={params} agents={Object.keys(model.agents).length} changeHref={may.ask ? studioProjectPath(orgSlug, params.projectId, 'tests', queryOf({ page: 'judges', isSeverity: true })) : null} />} />}
      <div className="release-next">
        <div className="flex min-w-0 flex-col gap-6">
          <Cases report={report} model={model} testsHref={studioProjectPath(orgSlug, params.projectId, 'tests')} />
          <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3" data-release-part="next">
            <h3 id={id} className="text-title font-semibold">{t('studio.releases.next.heading')}</h3>
            <p className="text-secondary wrap-anywhere">{named ? t('studio.releases.next.title', { name: named.name, number: named.version, version }) : t('studio.releases.next.titleWithout', { version })} {before && (before.branch && before.branch.id !== params.projectId ? t('studio.branches.release.before', { version: before.version, number: before.projectVersion, branch: before.branch.name }) : t('studio.releases.next.before', { version: before.version, number: before.projectVersion }))}</p>
            <Needs needs={needs} {...shared} places={isPersonal ? undefined : page.places} isOnlyForTests={page.tests.places.length > 0} offersTrial={offersTrial} warnings={<Warnings needs={needs} orgSlug={orgSlug} projectId={params.projectId} />} />
          </section>
        </div>
        <AskCard client={client} params={params} page={page} missing={missing.length} mayAsk={may.ask} isAsked={waits(false)} onAsked={onAsked} onUnanswered={setUnanswered} onChanged={onChanged} />
      </div>
      <Part title={t('studio.releases.report.title')} name="report">
        <TestRuns client={client} params={params} orgSlug={orgSlug} page={page} mayRun={may.addReport} onSay={onSay} onChanged={onChanged} />
        {report ? <Report orgId={params.orgId} report={report} wish={wish} onAllow={may.allow ? allow : null} fix={may.addReport && <ProposeFix notPassed={report.notPassed} version={version} orgSlug={orgSlug} projectId={params.projectId} isPersonal={isPersonal} />} rowHref={rowHrefOf(orgSlug, params.projectId)} /> : <p data-no-report="">{t('studio.releases.report.none')}</p>}
        {may.addReport && <AddReport client={client} params={params} onAdded={() => { onSay(t('studio.releases.done.reportAdded')); onChanged() }} />}
      </Part>
      {may.askForTests && !waits(true) && (
        <Part title={t('studio.releases.tests.title')} name="for-tests">
          <p>{t('studio.releases.tests.about')}</p>
          <details open={isPersonal || undefined} data-for-tests-form="">
            <summary className={SUMMARY}>{t('studio.releases.tests.open')}</summary>
            <div className="mt-3 flex min-w-0 flex-col gap-3">
              <Needs needs={needsForTests} {...shared} />
              {missingForTests.length === 0
                ? <AskForm client={client} params={params} page={page} forTests onAsked={onAsked} onUnanswered={setUnanswered} onChanged={onChanged} />
                : <p>{t('studio.releases.ask.notYet', { count: missingForTests.length })}</p>}
            </div>
          </details>
        </Part>
      )}
      <AllReleases client={client} params={params} first={list.releases} next={list.next} hrefOf={hrefOf} onMove={onMove} />
    </>
  )
}
