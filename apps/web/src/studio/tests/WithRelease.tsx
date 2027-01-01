/** Which cases of a set run with the tests of a release (#2412), what came out of them there, and whether all of them do: whoever may lock cases says so, and sees before what that is each time. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_TESTS_LIMITS, type StudioSetWithRelease, type StudioTestCase, type StudioTestSet } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { usePress, type TakeFocus } from '../meanwhile'
import { studioProblem } from '../studio-errors'
import { Section } from './parts'
import type { TestsPlace } from './place'
import { testsProblem } from './problems'
import { useKept } from './use-kept'

/** For how many cases of test sets one run of the tests has room, in the language of the page. */
export const roomWords = () => ({ most: formatNumber(STUDIO_TESTS_LIMITS.releaseCases), megabytes: formatNumber(STUDIO_TESTS_LIMITS.releaseBytes / 1024 / 1024) })

interface Props {
  client: StudioClient
  params: { orgId: string; projectId: string }
  set: StudioTestSet
  hrefOf(to: Partial<TestsPlace>): string
  onMove(): void
  mayDecide: boolean
  /** The switch `studio.gaps.qua`. Without it nobody turns it on, and what was turned on can be taken back. */
  hasQuality: boolean
  onSaid(words: string): void
}

export function WithRelease({ client, params, set, hrefOf, onMove, mayDecide, hasQuality, onSaid }: Props) {
  const { t } = useTranslation()
  const { orgId, projectId } = params
  const { id, allWithRelease = false } = set
  const ask = useCallback((signal: AbortSignal) => client.call('studio.tests.withRelease', { params: { orgId, projectId, setId: id } }, { signal }), [client, orgId, projectId, id])
  const { value, error, again } = useKept(ask)
  // another number of cases, or another word of somebody, is another answer
  const now = [set.updatedAt, allWithRelease, set.cases.ready, set.cases.open, set.locked].join(' ')
  const read = useRef(now)
  useEffect(() => {
    if (read.current === now) return
    read.current = now
    again()
  }, [now, again])
  const [isAsking, setAsking] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  return (
    <Section title={t('studio.tests.release.title')} name="release">
      <SaidHere>{!value && error === null && <p className="text-secondary">{t('studio.tests.reading')}</p>}</SaidHere>
      {error !== null && <Problem error={error} onRetry={again} />}
      {value && (
        <>
          <p data-with-release={value.locked + value.open} data-of={value.ready}>{whatRuns(t, value, { isOfRuns: set.runs !== null, isAll: allWithRelease })}</p>
          {value.noRoom > 0 && <p data-no-room={value.noRoom}>{t('studio.tests.release.noRoom', { count: value.noRoom, number: formatNumber(value.noRoom), ...roomWords() })}</p>}
          {value.notThere > 0 && set.isThere && <p className="text-destructive" data-not-there={value.notThere}>{t('studio.tests.release.notThere', { count: value.notThere, number: formatNumber(value.notThere) })}</p>}
          {set.tests.kind === 'rule' && value.ready > 0 && <p className="text-secondary">{t('studio.tests.release.rule')}</p>}
          {value.last && (
            <p data-last-tests={value.last.passed}>
              {t('studio.tests.release.last', { count: value.last.cases, number: formatNumber(value.last.cases), passed: formatNumber(value.last.passed), time: formatDateTime(value.last.at), version: value.last.version })}{' '}
              {hasQuality && <ShellLink href={hrefOf({ page: 'report', report: value.last.report })} onClick={onMove} className={LINK} data-to-report="">{t('studio.tests.release.report')}</ShellLink>}
            </p>
          )}
          {mayDecide && value.ifAll && set.isThere && (allWithRelease || (hasQuality && value.ready > 0)) && (
            <SecondaryButton ref={opener} onClick={() => setAsking(true)} className="w-fit" data-all-with-release={allWithRelease ? 'off' : 'on'}>{t(allWithRelease ? 'studio.tests.release.off' : 'studio.tests.release.on')}</SecondaryButton>
          )}
          {isAsking && value.ifAll && (
            <SayAll
              client={client} params={params} set={set} now={value} ifAll={value.ifAll} onClose={() => setAsking(false)}
              onSaid={(words, focus) => {
                setAsking(false)
                onSaid(words)
                focus(opener.current)
              }}
            />
          )}
        </>
      )}
    </Section>
  )
}

type Words = ReturnType<typeof useTranslation>['t']
const counted = (t: Words, key: string, count: number): string => t(key, { count, number: formatNumber(count) })

/** Which of its cases run, and which do not. What has no room, and what the newest version cannot run, has sentences of its own. */
export function whatRuns(t: Words, { ready, locked, open, noRoom, notThere }: StudioSetWithRelease, { isOfRuns, isAll }: { isOfRuns: boolean; isAll: boolean }): string {
  if (ready === 0) return t(isOfRuns ? 'studio.tests.release.noRun' : 'studio.tests.release.noCase')
  const runs = locked + open
  const others = ready - runs - noRoom - notThere
  if (runs === ready) return counted(t, isOfRuns ? 'studio.tests.release.allRuns' : 'studio.tests.release.all', runs)
  if (isOfRuns || isAll) return counted(t, 'studio.tests.release.some', runs)
  if (locked === 0) return counted(t, 'studio.tests.release.noneLocked', ready)
  return others === 0 ? counted(t, 'studio.tests.release.some', runs) : `${counted(t, 'studio.tests.release.locked', locked)} ${counted(t, 'studio.tests.release.others', others)}`
}

/** Asks before it is so: how many runs of how many cases that is each time, and what it changes for the next release. */
function SayAll({ client, params, set, now, ifAll, onClose, onSaid }: Pick<Props, 'client' | 'params' | 'set'> & { now: StudioSetWithRelease; ifAll: NonNullable<StudioSetWithRelease['ifAll']>; onClose(): void; onSaid(words: string, focus: TakeFocus): void }) {
  const { t } = useTranslation()
  const press = usePress(testsProblem)
  const isOn = set.allWithRelease === true
  const runs = ifAll.open * now.times
  return (
    <ConfirmDialog
      name="all-with-release" title={t(isOn ? 'studio.tests.release.ask.offTitle' : 'studio.tests.release.ask.onTitle', { title: set.title })} describe={studioProblem} onClose={onClose}
      description={isOn ? <p data-fewer={now.open}>{counted(t, 'studio.tests.release.ask.off', now.open)} {t('studio.tests.release.ask.again')}</p> : (
        <>
          <p data-more={ifAll.open} data-runs={runs}>{t('studio.tests.release.ask.on', { count: ifAll.open, number: formatNumber(ifAll.open), times: formatNumber(now.times), runs: formatNumber(runs) })} {t(set.tests.kind === 'rule' ? 'studio.tests.release.ask.free' : 'studio.tests.release.ask.costs')}</p>
          {ifAll.noRoom > 0 && <p data-no-room={ifAll.noRoom}>{t('studio.tests.release.noRoom', { count: ifAll.noRoom, number: formatNumber(ifAll.noRoom), ...roomWords() })}</p>}
          <p>{t('studio.tests.release.ask.later')} {t('studio.tests.release.ask.again')}</p>
        </>
      )}
      confirmLabel={t(isOn ? 'studio.tests.release.off' : 'studio.tests.release.on')} busyLabel={t('studio.tests.release.saving')}
      onConfirm={async () => {
        const pressed = press()
        await pressed.watch(client.call('studio.tests.updateSet', { params: { ...params, setId: set.id }, body: { allWithRelease: !isOn } }))
        onSaid(t(isOn ? 'studio.tests.done.lockedWithRelease' : 'studio.tests.done.allWithRelease'), pressed.focus)
      }}
    />
  )
}

/** What came out of a case when it last ran with the tests of a release. */
export function LastTests({ tests: { at, version, runs, passed, why }, isShort = false }: { tests: NonNullable<StudioTestCase['lastTests']>; isShort?: boolean }) {
  const { t } = useTranslation()
  const isRight = passed === runs
  if (isRight && isShort) return null
  return (
    <p dir="auto" className={`wrap-anywhere ${isRight ? 'text-label-sm text-secondary' : 'text-label-sm text-destructive'}`} data-case-tested={`${passed}/${runs}`}>
      {t(isRight ? 'studio.tests.case.tested.right' : 'studio.tests.case.tested.wrong', { time: formatDateTime(at), version, count: runs, runs: formatNumber(runs), passed: formatNumber(passed) })}{!isRight && why && ` ${why}`}
    </p>
  )
}
