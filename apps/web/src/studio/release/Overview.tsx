/** The next release of a project (STU-8): what it still needs, the request, the report of the tests, a release for tests only, and all releases so far. */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_RELEASE_LIMITS, type StudioRelease, type StudioReleasePage, type StudioReleaseState } from '@nexgile/platform-client'
import { formatBytes } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { contentOf } from '../content-of'
import type { StudioClient } from '../home-store'
import { keptCount, useKeepPlace } from '../kept-place'
import type { TakeFocus } from '../meanwhile'
import { useOnce } from '../once'
import { Needs, Warnings } from './Needs'
import { Marks, Part, Refused, SUMMARY, useStep, WordsField } from './parts'
import type { ReleasesPlace } from './place'
import { Report } from './Report'
import { TestRuns } from './TestRuns'
import { useUnsentText } from '../unsent'
import { nameOf, stateWords } from './words'

export interface ReleasesProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  orgSlug: string
  isPersonal: boolean
  heading: RefObject<HTMLHeadingElement>
  hrefOf(to: Partial<ReleasesPlace>): string
  /** The person goes to another page of the view, so the focus goes to its heading. */
  onMove(): void
  /** The page has what it shows, so the focus can go to its heading. */
  onArrived(): void
  /** Says what the person just did. `holds`: for as long as the open release is in this state. When another person takes it further, the words go. */
  onSay(words: string, holds?: StudioReleaseState): void
}

/** The form of a request. A press sends one, also when the answer to it is lost. */
function AskForm({ client, params, page, forTests, onAsked, onChanged }: Pick<ReleasesProps, 'client' | 'params'> & { page: StudioReleasePage; forTests: boolean; onAsked(release: StudioRelease, focus: TakeFocus): void; onChanged(): void }) {
  const { t } = useTranslation()
  const [words, setWords] = useUnsentText(`release.${forTests ? 'tests' : 'ask'}.${params.projectId}`)
  const [isTouched, setTouched] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep(onChanged)
  const submit = () => {
    setTouched(true)
    if (words.trim() === '') return
    void run('ask', async ({ focus }) => {
      const body = { version: page.version, words, forTests }
      const release = await once(body, (idempotencyKey) => client.call('studio.releases.ask', { params, body }, { idempotencyKey }))
      setWords('')
      onAsked(release, focus)
    })
  }
  const Button = forTests ? SecondaryButton : PrimaryButton
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); submit() }} className="flex min-w-0 flex-col gap-3" data-ask-form={forTests ? 'tests' : 'real'}>
      <WordsField name={forTests ? 'tests' : 'ask'} label={t(forTests ? 'studio.releases.tests.why' : 'studio.releases.ask.why')} hint={t(forTests ? 'studio.releases.tests.whyHint' : 'studio.releases.ask.whyHint')} value={words} onChange={setWords} isMissing={isTouched && words.trim() === ''} disabled={busy !== null} />
      <Refused error={error} />
      <Button type="submit" disabled={busy !== null} className="w-fit">{t(busy ? 'studio.releases.ask.busy' : forTests ? 'studio.releases.tests.press' : 'studio.releases.ask.press')}</Button>
    </form>
  )
}

/** The file that `testRelease` wrote. It is read by the service, which works everything out again. */
function AddReport({ client, params, onAdded }: Pick<ReleasesProps, 'client' | 'params'> & { onAdded(): void }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [isTooLarge, setTooLarge] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep()
  const choose = (file: File) => {
    setTooLarge(file.size > STUDIO_RELEASE_LIMITS.reportBytes)
    if (file.size > STUDIO_RELEASE_LIMITS.reportBytes) return
    void run('add', async () => {
      const body = { content: await contentOf(file) }
      await once(body, (idempotencyKey) => client.call('studio.releases.addReport', { params, body }, { idempotencyKey }))
      onAdded()
    })
  }
  return (
    <div className="flex min-w-0 flex-col gap-2" data-add-report="">
      <p className="text-label-sm text-secondary">{t('studio.releases.report.addAbout', { max: formatBytes(STUDIO_RELEASE_LIMITS.reportBytes) })}</p>
      <input
        ref={input} type="file" accept=".json,application/json" className="hidden" aria-hidden="true" tabIndex={-1} data-report-file=""
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) choose(file)
        }}
      />
      {isTooLarge ? <Notice>{t('studio.releases.refused.tooLarge')}</Notice> : <Refused error={error} />}
      <SecondaryButton onClick={() => input.current?.click()} disabled={busy !== null} className="w-fit">{t(busy ? 'studio.releases.report.adding' : 'studio.releases.report.add')}</SecondaryButton>
    </div>
  )
}

function ReleaseRow({ release, hrefOf, onMove }: { release: StudioRelease } & Pick<ReleasesProps, 'hrefOf' | 'onMove'>) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-col gap-0.5 py-2.5" data-release-row={release.id}>
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <ShellLink href={hrefOf({ release: release.id })} onClick={onMove} className={`${LINK} min-w-0 wrap-anywhere`} data-open-release={release.id}>{nameOf(release)}</ShellLink>
        <Marks release={release} />
      </p>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{stateWords(t, release)}</p>
    </li>
  )
}

/** The newest ones, and older ones after a press. */
function AllReleases({ client, params, first, next, hrefOf, onMove }: Pick<ReleasesProps, 'client' | 'params' | 'hrefOf' | 'onMove'> & { first: readonly StudioRelease[]; next: string | null }) {
  const { t } = useTranslation()
  const [older, setOlder] = useState<{ releases: readonly StudioRelease[]; next: string | null } | null>(null)
  const { busy, error, run } = useStep()
  const before = older ? older.next : next
  const more = (count = 1) => run('more', async () => {
    const releases: StudioRelease[] = []
    let from = before
    while (from !== null && releases.length < count) {
      const page = await client.call('studio.releases.list', { params, query: { before: from } })
      releases.push(...page.releases)
      from = page.next
    }
    setOlder((last) => ({ releases: [...(last?.releases ?? []), ...releases], next: from }))
  })
  // Who comes back finds the older ones that they had asked for
  const [again] = useState(() => keptCount('releases.older'))
  useKeepPlace('releases.older', older ? older.releases.length : again)
  const readAgain = useRef(() => { if (again > 0) void more(again) })
  useEffect(() => readAgain.current(), [])
  const shown = [...first, ...(older?.releases ?? []).filter(({ id }) => !first.some((one) => one.id === id))]
  return (
    <Part title={t('studio.releases.all.title')} name="all">
      {shown.length === 0 ? <p data-no-releases="">{t('studio.releases.all.none')}</p> : <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">{shown.map((release) => <ReleaseRow key={release.id} release={release} hrefOf={hrefOf} onMove={onMove} />)}</ul>}
      <Refused error={error} />
      {before !== null && <SecondaryButton onClick={() => void more()} disabled={busy !== null} className="w-fit" data-more-releases="">{t('studio.releases.all.more')}</SecondaryButton>}
    </Part>
  )
}

export function Overview({ client, params, orgSlug, isPersonal, heading, hrefOf, onMove, onArrived, onChanged, onSay, page, list, onAsked }: ReleasesProps & {
  page: StudioReleasePage
  list: { releases: readonly StudioRelease[]; next: string | null }
  onAsked(release: StudioRelease, focus: TakeFocus): void
  /** Reads again what the page shows. */
  onChanged(): void
}) {
  const { t } = useTranslation()
  useEffect(onArrived, [onArrived])
  const { needs, needsForTests, package: named, open, report, may, before, version } = page
  const missing = needs.filter(({ ok, code }) => !ok && code !== 'key')
  const missingForTests = needsForTests.filter(({ ok, code }) => !ok && code !== 'key')
  const waits = (forTests: boolean) => open.some((one) => one.forTests === forTests && !one.isOutdated)
  const allow = useCallback(async (rule: Parameters<NonNullable<Parameters<typeof Report>[0]['onAllow']>>[0], words: string, until: string, idempotencyKey: string) => {
    await client.call('studio.releases.allow', { params: { ...params, reportId: report!.id }, body: { rule, words, until } }, { idempotencyKey })
    onSay(t('studio.releases.done.allowed'))
    onChanged()
  }, [client, params, report, onSay, onChanged, t])
  const shared = { orgSlug, projectId: params.projectId, isPersonal, keyHref: hrefOf({ page: 'key' }), named }
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('studio.releases.title')}</h2>
        <ShellLink href={hrefOf({ page: 'key' })} onClick={onMove} className={LINK} data-open-key="">{t('studio.releases.key.link')}</ShellLink>
      </div>
      <p className="text-secondary">{t('studio.releases.intro')}</p>
      {open.map((one) => (
        <div key={one.id} className="flex min-w-0 flex-col gap-1 rounded-md bg-fill-selected px-3 py-2" data-open-request={one.id}>
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><span className="font-medium wrap-anywhere">{nameOf(one)}</span><Marks release={one} /></p>
          <p dir="auto" className="wrap-anywhere">{one.isOutdated ? t('studio.releases.outdatedAbout') : stateWords(t, one)}</p>
          <ShellLink href={hrefOf({ release: one.id })} onClick={onMove} className={`${LINK} w-fit`} data-open-release={one.id}>{t(one.isOutdated ? 'studio.releases.openOld' : one.state === 'approved' ? 'studio.releases.openToSign' : 'studio.releases.openToReview')}</ShellLink>
        </div>
      ))}
      <Part title={named ? t('studio.releases.next.title', { name: named.name, number: named.version, version }) : t('studio.releases.next.titleWithout', { version })} name="next">
        {before && <p className="text-secondary">{t('studio.releases.next.before', { version: before.version, number: before.projectVersion })}</p>}
        <Needs needs={needs} {...shared} warnings={<Warnings needs={needs} orgSlug={orgSlug} projectId={params.projectId} />} />
        {!waits(false) && may.ask && (missing.length === 0
          ? <AskForm client={client} params={params} page={page} forTests={false} onAsked={onAsked} onChanged={onChanged} />
          : <p data-not-yet={missing.length}>{t('studio.releases.ask.notYet', { count: missing.length })}</p>)}
        {!may.ask && <p className="text-secondary" data-may-not-ask="">{t('studio.releases.ask.notForRole')}</p>}
      </Part>
      <Part title={t('studio.releases.report.title')} name="report">
        <TestRuns client={client} params={params} orgSlug={orgSlug} page={page} mayRun={may.addReport} onSay={onSay} onChanged={onChanged} />
        {report ? <Report report={report} onAllow={may.allow ? allow : null} /> : <p data-no-report="">{t('studio.releases.report.none')}</p>}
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
                ? <AskForm client={client} params={params} page={page} forTests onAsked={onAsked} onChanged={onChanged} />
                : <p>{t('studio.releases.ask.notYet', { count: missingForTests.length })}</p>}
            </div>
          </details>
        </Part>
      )}
      <AllReleases client={client} params={params} first={list.releases} next={list.next} hrefOf={hrefOf} onMove={onMove} />
    </>
  )
}
