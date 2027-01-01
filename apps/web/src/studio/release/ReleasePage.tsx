/**
 * One release of a project (STU-8): what happened to it, and for the second person everything that they decide about: what is different since
 * the release before, what the tests say, and what nobody tested. Then the signature, the file, and taking it back.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { studioReleaseFilePath, type StudioRelease, type StudioReleaseDetails, type StudioReleaseState, type StudioReviewRefusal, type StudioTestRule } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { versionInText } from '../../company-map/versions/words'
import { formatBytes, formatList, formatNumber } from '../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { statusOf } from '../../shell/errors'
import { ShellLink } from '../../shell/ShellLink'
import { comparisonPath, stepTitles } from '../changes/comparison'
import { InWords, talkOf } from '../changes/InWords'
import { LINK, Problem, Reading } from '../changes/parts'
import { toFirstWrong } from '../first-wrong'
import { useOnce } from '../once'
import { useNameInTitle } from '../project/title'
import { useKept } from '../tests/use-kept'
import { Untouched } from '../tests/Untouched'
import { Needs, Warnings } from './Needs'
import type { ReleasesProps } from './Overview'
import { LABEL, Marks, Part, Refused, Step, useStep, WordsField } from './parts'
import { Report, rowHrefOf } from './Report'
import { Again, OtherSignature, type OnAsked } from './Again'
import { Scripts } from './Scripts'
import { Sign } from './Sign'
import { TryHosted } from './TryHosted'
import { keepUnsent, useUnsentText } from '../unsent'
import { elsewhereWords, nameOf, nameOr } from './words'

/** The person who asked waits for somebody else here. */
const LOOK_AGAIN_MS = 15_000
const NOT: Readonly<Record<Exclude<StudioReviewRefusal, 'not_open'>, string>> = {
  role: 'studio.releases.review.not.role', other_unit: 'studio.releases.review.not.otherUnit', edited_by_you: 'studio.releases.review.not.editedByYou', asked_by_you: 'studio.releases.review.not.askedByYou', personal_space: 'studio.releases.review.not.personalSpace',
}

interface ReleasePageProps extends ReleasesProps {
  /** The newest version of the project, whose steps have the titles that a condition speaks of. */
  newest: { version: number; model: PackageModel }
  /** The person asked for one more signature of this release. */
  onAsked: OnAsked
}

/** The changes since the release before, in words. For the first release: what the package is. */
function Different({ client, params, orgSlug, details: { release, before, needs }, newest, onRead }: Pick<ReleasePageProps, 'client' | 'params' | 'orgSlug' | 'newest'> & { details: StudioReleaseDetails; onRead(): void }) {
  const { t } = useTranslation()
  const { orgId, projectId } = params
  const [from, to] = [before?.projectVersion ?? null, release.projectVersion]
  // the last release can come from another branch (BLD-8)
  const of = before?.branch && before.branch.id !== projectId ? before.branch.id : null
  const pathOf = useCallback((place: object) => comparisonPath(orgSlug, projectId, { of, from, to, ...place }), [orgSlug, projectId, of, from, to])
  const read = useCallback((signal: AbortSignal) => client.call('studio.versions.compare', { params: { orgId, projectId }, query: { to, ...(from !== null && { from }), ...(of !== null && { of }) } }, { signal }), [client, orgId, projectId, of, from, to])
  const { value: comparison, error, again } = useKept(read)
  const isRead = comparison !== null || error !== null
  useEffect(() => {
    if (isRead) onRead()
  }, [isRead, onRead])
  const talk = useMemo(() => comparison && talkOf(comparison, pathOf), [comparison, pathOf])
  const titles = useMemo(() => stepTitles(newest.model), [newest.model])
  const elsewhere = elsewhereWords(t, needs, release.package)
  return (
    <Part title={t('studio.releases.different.title')} name="different">
      {release.againOf !== undefined && <p data-same-files="">{t('studio.releases.again.sameFiles')}</p>}
      {(before || release.againOf === undefined) && <p>{before ? of === null ? t('studio.releases.different.since', { version: before.version }) : t('studio.branches.release.since', { version: before.version, branch: before.branch!.name }) : release.branch ? t('studio.branches.release.first', { branch: release.branch.name }) : t('studio.releases.different.first')}</p>}
      {elsewhere !== null && <Notice tone="info"><span dir="auto" className="wrap-anywhere" data-elsewhere="">{elsewhere}</span></Notice>}
      <ShellLink href={pathOf({})} className={`${LINK} w-fit`} data-open-comparison="">{t('studio.releases.different.link')}</ShellLink>
      {error !== null && <Problem error={error} onRetry={again} />}
      {!comparison && error === null && <Reading text={t('studio.changes.reading')} />}
      {comparison && <Scripts comparison={comparison} hrefOf={(file) => pathOf({ form: 'files', file })} />}
      {comparison && talk && (from === null
        // everything is new: a list of all of it says less than the picture
        ? <details data-first-release=""><summary className="w-fit cursor-pointer rounded-sm font-medium">{t('studio.releases.different.all')}</summary><div className="mt-2"><InWords comparison={comparison} talk={talk} titles={titles} /></div></details>
        : <InWords comparison={comparison} talk={talk} titles={titles} />)}
    </Part>
  )
}

/** What the report itself does not say, and the cases that a person still has to look at. `open`: how many. */
export function Gaps({ report, open }: { report: StudioReleaseDetails['report']; open: number }) {
  const { t } = useTranslation()
  // Without a comparison, both rules that need one say so. One sentence is enough
  const notChecked = report?.rules.filter(({ rule, outcome }) => outcome === 'not_checked' && (report.comparedWith || (rule !== 'not_worse' && rule !== 'cost'))) ?? []
  const failedReserves = report?.reserves.filter(({ passed }) => !passed) ?? []
  return (
    <ul role="list" className="flex min-w-0 list-disc flex-col gap-1 ps-5">
      {report && !report.comparedWith && <li data-not-compared="">{t('studio.releases.notTested.noComparison')}</li>}
      {notChecked.map(({ rule, message }) => <li key={rule} dir="auto" className="wrap-anywhere" data-not-checked={rule}>{message}</li>)}
      {report && report.models.length > 0 && report.reserves.length === 0 && <li data-no-reserve="">{t('studio.releases.notTested.noReserve')}</li>}
      {failedReserves.length > 0 && <li dir="auto" className="wrap-anywhere" data-reserve-failed="">{t('studio.releases.notTested.reserveFailed', { count: failedReserves.length, models: formatList(failedReserves.map(({ name }) => name)) })}</li>}
      {open > 0 && <li data-open-cases={open}>{t('studio.releases.notTested.openCases', { count: open, number: formatNumber(open) })}</li>}
    </ul>
  )
}

/** What nobody tested: rules, steps and actions without a test, and what the report could not check. */
function NotTested({ client, params, report, onRead }: Pick<ReleasePageProps, 'client' | 'params'> & { report: StudioReleaseDetails['report']; onRead(): void }) {
  const { t } = useTranslation()
  const read = useCallback((signal: AbortSignal) => client.call('studio.tests.get', { params }, { signal }), [client, params])
  const { value: tests, error, again } = useKept(read)
  const isRead = tests !== null || error !== null
  useEffect(() => {
    if (isRead) onRead()
  }, [isRead, onRead])
  return (
    <Part title={t('studio.releases.notTested.title')} name="not-tested">
      <p className="text-secondary">{t('studio.releases.notTested.about')}</p>
      <Gaps report={report} open={tests?.sets.reduce((sum, { cases }) => sum + cases.open, 0) ?? 0} />
      {error !== null && <Problem error={error} onRetry={again} />}
      {!tests && error === null && <Reading text={t('studio.tests.reading')} />}
      {tests && (tests.untouched
        ? <Untouched untouched={tests.untouched} mayDecide={tests.mayDecide} hasLocked={tests.sets.some(({ locked }) => (locked ?? 0) > 0)} />
        : <p>{t('studio.releases.notTested.tooLarge')}</p>)}
    </Part>
  )
}

/** Where the words of the second person stay until they are sent. */
const reviewOf = (releaseId: string): string => `release.review.${releaseId}`

/** The second person: a sentence, and yes or no. */
function Review({ client, params, isOfSome, details: { release, report, needs, editors, mayNotReview }, onDone, onChanged }: Pick<ReleasePageProps, 'client' | 'params' | 'isOfSome'> & { details: StudioReleaseDetails; onDone(words: string, holds: StudioReleaseState): void; onChanged(): void }) {
  const { t } = useTranslation()
  const [words, setWords] = useUnsentText(reviewOf(release.id))
  const [wroteNone, setWroteNone] = useState(false)
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep(onChanged)
  const once = useOnce()
  const at = { params: { ...params, releaseId: release.id } }
  const form = useRef<HTMLFormElement>(null)
  const missing = needs.filter(({ ok, code }) => !ok && code !== 'key')
  const isMissing = isTouched && words.trim() === ''
  if (mayNotReview !== null) return mayNotReview === 'not_open' ? null : <p data-may-not-review={mayNotReview}>{t(isOfSome && mayNotReview === 'role' ? 'studio.releases.review.not.roleOfSome' : NOT[mayNotReview])}</p>
  const decide = (step: 'approve' | 'refuse') => {
    setTouched(true)
    // two buttons, and none that Enter presses
    if (words.trim() === '') return toFirstWrong(form.current)
    void run(step, async () => {
      const answer = { words, report: report!.id, wroteNone }
      if (step === 'approve') await once({ step, ...answer }, (idempotencyKey) => client.call('studio.releases.approve', { ...at, body: answer }, { idempotencyKey }))
      else await once({ step, words }, (idempotencyKey) => client.call('studio.releases.refuse', { ...at, body: { words } }, { idempotencyKey }))
      setWords('')
      if (step === 'approve') onDone(t('studio.releases.done.approved'), 'approved')
      else onDone(t('studio.releases.done.refused'), 'refused')
    })
  }
  return (
    <form ref={form} noValidate onSubmit={(event) => event.preventDefault()} className="flex min-w-0 flex-col gap-3" data-review-form="">
      <WordsField name="review" label={t('studio.releases.review.words')} hint={t('studio.releases.review.wordsHint')} value={words} onChange={setWords} isMissing={isMissing} disabled={busy !== null} />
      {editors.unknown.length > 0 && (
        <label className={`${LABEL} flex min-w-0 items-start gap-2`} data-unknown-writers={editors.unknown.length}>
          <input type="checkbox" checked={wroteNone} onChange={(event) => setWroteNone(event.target.checked)} disabled={busy !== null} className="mt-1 size-4 shrink-0" />
          <span className="wrap-anywhere">{t('studio.releases.review.wroteNone', { count: editors.unknown.length, versions: formatList(editors.unknown.map(formatVersion)) })}</span>
        </label>
      )}
      {missing.length > 0 && <Notice>{t('studio.releases.review.notReady')}</Notice>}
      <Refused error={error} />
      <div className="flex min-w-0 flex-wrap gap-3">
        <PrimaryButton onClick={() => decide('approve')} disabled={busy !== null || missing.length > 0 || (editors.unknown.length > 0 && !wroteNone)} data-approve="">{t(busy === 'approve' ? 'studio.releases.review.approving' : 'studio.releases.review.approve')}</PrimaryButton>
        <DangerButton onClick={() => decide('refuse')} disabled={busy !== null} data-refuse="">{t(busy === 'refuse' ? 'studio.releases.review.refusing' : 'studio.releases.review.refuse')}</DangerButton>
      </div>
    </form>
  )
}

const formatVersion = (version: number): string => String(version)

/** Why nobody should use it any more. Everybody who has it reads this. */
function TakeBackDialog({ client, params, release, onDone, onChanged, onClose }: Pick<ReleasePageProps, 'client' | 'params'> & { release: StudioRelease; onDone(words: string, holds: StudioReleaseState): void; onChanged(): void; onClose(): void }) {
  const { t } = useTranslation()
  const [words, setWords] = useState('')
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep(onChanged)
  const once = useOnce()
  const submit = () => {
    setTouched(true)
    if (words.trim() === '') return
    void run('takeBack', async () => {
      await once(words, (idempotencyKey) => client.call('studio.releases.takeBack', { params: { ...params, releaseId: release.id }, body: { words } }, { idempotencyKey }))
      onDone(t('studio.releases.done.takenBack'), 'taken_back')
    })
  }
  return (
    <SettingsDialog
      name="take-back-release" title={t('studio.releases.takeBack.title', { name: nameOf(release) })} description={<p>{t('studio.releases.takeBack.about')}</p>} busy={busy !== null} onClose={onClose} onSubmit={submit}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton><DangerButton type="submit" disabled={busy !== null}>{t(busy ? 'studio.releases.takeBack.busy' : 'studio.releases.takeBack.press')}</DangerButton></>}
    >
      <WordsField name="take-back" label={t('studio.releases.takeBack.why')} hint={t('studio.releases.takeBack.whyHint')} value={words} onChange={setWords} isMissing={isTouched && words.trim() === ''} disabled={busy !== null} />
      <Refused error={error} />
    </SettingsDialog>
  )
}

export function ReleasePage({ id, onState, ...shared }: ReleasePageProps & { id: string; /** Called with each new state that it reads. */ onState(state: StudioReleaseState): void }) {
  const { t } = useTranslation()
  const { client, params, newest, onArrived } = shared
  const at = useMemo(() => ({ ...params, releaseId: id }), [params, id])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new version of the project makes a request old
  const read = useCallback((signal: AbortSignal) => client.call('studio.releases.get', { params: at }, { signal }), [client, at, newest.version])
  const { value: details, error, reading, again } = useKept(read)
  useNameInTitle(details ? nameOf(details.release) : error === null ? undefined : null)
  const isOpen = details !== null && (details.release.state === 'asked' || details.release.state === 'approved')
  usePeriodicRefresh(() => {
    if (isOpen && !reading) again()
  }, LOOK_AGAIN_MS)
  const isThere = details !== null
  useEffect(() => {
    if (isThere) onArrived()
  }, [isThere, onArrived])
  const state = details?.release.state
  useEffect(() => {
    if (state) onState(state)
    // decided: what was written about it for that was sent, or is not needed any more
    if (state && state !== 'asked') keepUnsent(reviewOf(id), null)
  }, [id, state, onState])
  if (!details) {
    if (error === null) return <Reading text={t('studio.releases.reading')} />
    return statusOf(error) === 404 ? <p data-release-gone="">{t('studio.releases.gone')}</p> : <Problem error={error} onRetry={again} />
  }
  return (
    <>
      {error !== null && <Problem error={error} onRetry={again} />}
      <OneRelease {...shared} details={details} onChanged={again} />
    </>
  )
}

export function OneRelease({ client, params, orgSlug, isPersonal, isOfSome, heading, hrefOf, onMove, onSay, onAsked, newest, details, isRead = false, onChanged }: ReleasePageProps & { details: StudioReleaseDetails; /** What stands above the decision is there from the start: for a test that draws the page once. */ isRead?: boolean; /** Reads it again. */ onChanged(): void }) {
  const { t } = useTranslation()
  const [isTakingBack, setTakingBack] = useState(false)
  const { busy, error: refused, run } = useStep(onChanged)
  const once = useOnce()
  // What is different and what no test looked at are read after the release. The decision below them comes when both are there: they
  // would push its buttons away under the finger, and it is made about them
  const [isCompared, setCompared] = useState(isRead)
  const [areTestsRead, setTestsRead] = useState(isRead)
  const onCompared = useCallback(() => setCompared(true), [])
  const onTestsRead = useCallback(() => setTestsRead(true), [])
  /** What this person has just done with it. */
  const goes = useRef<StudioReleaseState>()
  const done = (words: string, holds?: StudioReleaseState) => {
    goes.current = holds
    onSay(words, holds)
    onChanged()
  }
  const { release, needs, editors, report, may, companyMap } = details
  const { asked, reviewed, published, takenBack, state, isOutdated, forTests } = release
  const isLive = (state === 'asked' || state === 'approved') && !isOutdated
  const isAllRead = isCompared && (forTests || areTestsRead)
  // Signed, or taken back: its button is gone, and the page says something else from its top. Whoever had the focus on it goes on there
  useEffect(() => {
    if (goes.current === state && (state === 'published' || state === 'taken_back') && isFocusLost()) heading.current?.focus()
    goes.current = undefined
  }, [state, heading])
  const allow = report && isLive && details.mayNotReview === null
    ? async (rule: StudioTestRule, words: string, until: string, idempotencyKey: string) => {
        await client.call('studio.releases.allow', { params: { ...params, reportId: report.id }, body: { rule, words, until } }, { idempotencyKey })
        done(t('studio.releases.done.allowed'))
      }
    : null
  return (
    <article className="flex min-w-0 flex-col gap-4" data-release={release.id} data-state={state} data-outdated={isOutdated || undefined}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <h2 ref={heading} tabIndex={-1} dir="auto" className="min-w-0 text-label-lg font-semibold outline-none wrap-anywhere">{nameOf(release)}</h2>
        <Marks release={release} />
      </div>
      {isOutdated && <Notice>{t('studio.releases.outdatedAbout')} <ShellLink href={hrefOf({})} onClick={onMove} className="underline underline-offset-2" data-ask-again="">{t('studio.releases.askAgain')}</ShellLink></Notice>}
      {forTests && <Notice tone="info">{t('studio.releases.tests.mark')}</Notice>}
      <OtherSignature release={release} hrefOf={hrefOf} onMove={onMove} />
      {details.again && <Again client={client} params={params} release={release} again={details.again} hrefOf={hrefOf} onMove={onMove} onAsked={onAsked} onChanged={onChanged} />}
      <Part title={t('studio.releases.steps.title')} name="steps">
        <ol role="list" className="flex min-w-0 flex-col gap-3">
          <Step name="asked" words="studio.releases.happened.asked" said={asked} />
          {reviewed && <Step name="reviewed" words={state === 'refused' ? 'studio.releases.happened.refused' : 'studio.releases.happened.approved'} said={reviewed} />}
          {published && <Step name="published" words="studio.releases.happened.published" said={published} />}
          {takenBack && <Step name="taken_back" words="studio.releases.happened.takenBack" said={takenBack} />}
          {state === 'withdrawn' && <li data-release-step="withdrawn">{t('studio.releases.happened.withdrawn')}</li>}
        </ol>
        <p className="text-label-sm text-secondary">{t('studio.releases.steps.version', { version: release.projectVersion })} <span className="font-mono wrap-anywhere" data-digest="">{release.digest}</span></p>
        {companyMap && <p className="text-label-sm text-secondary" data-made-with={companyMap.version.number ?? companyMap.version.at}>{t('studio.releases.steps.companyMap', { version: versionInText(t, companyMap.version), count: companyMap.copies, number: formatNumber(companyMap.copies) })}</p>}
        {release.places && <p dir="auto" className="text-label-sm wrap-anywhere" data-release-goes-to={release.places.length}>{t('studio.releases.goesTo', { places: formatList(release.places.map(({ runtime, area }) => runtime === null ? area : t('studio.releases.need.place.one', { area, runtime }))) })}</p>}
        {may.withdraw && (
          <>
            <Refused error={refused} />
            <SecondaryButton onClick={() => void run('withdraw', async () => { await once('withdraw', (idempotencyKey) => client.call('studio.releases.withdraw', { params: { ...params, releaseId: release.id } }, { idempotencyKey })); done(t('studio.releases.done.withdrawn'), 'withdrawn') })} disabled={busy !== null} className="w-fit" data-withdraw="">{t('studio.releases.withdrawPress')}</SecondaryButton>
          </>
        )}
      </Part>

      {published && (
        <Part title={t('studio.releases.file.title')} name="file">
          <p dir="auto" className="wrap-anywhere">{t('studio.releases.file.signedWith', { key: published.key })} {t(state === 'taken_back' ? 'studio.releases.file.takenBack' : state === 'replaced' ? 'studio.releases.file.replaced' : 'studio.releases.file.about')}</p>
          <p><a href={studioReleaseFilePath({ ...params, releaseId: release.id })} download className={LINK} data-release-file="">{t('studio.releases.file.load', { size: formatBytes(published.file.bytes) })}</a></p>
          {may.takeBack && <DangerButton onClick={() => setTakingBack(true)} className="w-fit" data-take-back="">{t('studio.releases.takeBack.press')}</DangerButton>}
        </Part>
      )}

      {state === 'published' && <TryHosted client={client} params={params} releaseId={release.id} orgSlug={orgSlug} isPersonal={isPersonal} />}

      {isLive && needs.some(({ ok }) => !ok) && (
        <Part title={t('studio.releases.missing.title')} name="missing">
          <Needs needs={needs.filter(({ ok }) => !ok)} named={{ name: release.package, version: release.version }} orgSlug={orgSlug} projectId={params.projectId} isPersonal={isPersonal} isOfSome={isOfSome} keyHref={hrefOf({ page: 'key' })} />
        </Part>
      )}
      {isLive && needs.some((need) => need.code === 'check' && need.warnings > 0) && (
        <Part title={t('studio.releases.warnings.title')} name="warnings"><Warnings needs={needs} orgSlug={orgSlug} projectId={params.projectId} isOpen /></Part>
      )}
      {isLive && !forTests && (
        <Part title={t('studio.releases.editors.title')} name="editors">
          <p dir="auto" className="wrap-anywhere">
            {editors.people.length > 0 && t('studio.releases.editors.people', { names: formatList(editors.people.map(({ person }) => nameOr(t, person))) })}{' '}
            {editors.unknown.length > 0 && t('studio.releases.editors.unknown', { count: editors.unknown.length, versions: formatList(editors.unknown.map(formatVersion)) })}
          </p>
        </Part>
      )}
      <Different client={client} params={params} orgSlug={orgSlug} details={details} newest={newest} onRead={onCompared} />
      {!forTests && (
        <Part title={t('studio.releases.report.title')} name="report">
          {report ? <Report orgId={params.orgId} report={report} version={release.version} onAllow={allow} rowHref={rowHrefOf(orgSlug, params.projectId)} /> : <p data-no-report="">{t('studio.releases.report.none')}</p>}
        </Part>
      )}
      {isLive && !forTests && <NotTested client={client} params={params} report={report} onRead={onTestsRead} />}
      {isLive && state === 'asked' && (
        <Part title={t('studio.releases.review.title')} name="review">
          {isAllRead || details.mayNotReview !== null ? <Review key={release.id} client={client} params={params} isOfSome={isOfSome} details={details} onDone={done} onChanged={onChanged} /> : <Reading text={t('studio.changes.reading')} />}
        </Part>
      )}
      {isLive && state === 'approved' && (
        <Part title={t('studio.releases.sign.title')} name="sign">
          {may.sign
            ? isAllRead ? <Sign client={client} params={params} release={release} isReady={needs.every(({ ok }) => ok)} keyHref={hrefOf({ page: 'key' })} onDone={done} onChanged={onChanged} /> : <Reading text={t('studio.changes.reading')} />
            : <p data-may-not-sign="">{t('studio.releases.sign.notForRole')}</p>}
        </Part>
      )}
      {isTakingBack && <TakeBackDialog client={client} params={params} release={release} onChanged={onChanged} onClose={() => { setTakingBack(false); onChanged() }} onDone={(...said) => { setTakingBack(false); done(...said) }} />}
    </article>
  )
}
