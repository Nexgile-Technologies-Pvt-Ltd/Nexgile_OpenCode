/** The tests of the newest version in a connected Runtime (STU-8, #1470): start them, see how they are, stop them, and why no report came. */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { type StudioReleasePage, type StudioTestPlace, type StudioTestRun } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { JudgingCost } from '../judges/JudgingCost'
import { useOnce } from '../once'
import { studioProjectPath, studioRuntimesPath } from '../paths'
import { roomWords } from '../tests/WithRelease'
import { FIELD, LABEL, Refused, useStep } from './parts'
import { nameOr } from './words'

type Running = StudioTestRun & { state: 'waiting' | 'running' }
export const isRunning = (run: StudioTestRun | null): run is Running => run !== null && (run.state === 'waiting' || run.state === 'running')

const keyOf = ({ runtimeId, area }: StudioTestPlace): string => `${runtimeId} ${area}`

interface Props {
  client: StudioClient
  params: { orgId: string; projectId: string }
  orgSlug: string
  page: Pick<StudioReleasePage, 'version' | 'tests' | 'report'>
  mayRun: boolean
  onSay(words: string): void
  onChanged(): void
}

export function TestRuns({ client, params, orgSlug, page: { version, tests, report }, mayRun, onSay, onChanged }: Props) {
  const { t } = useTranslation()
  const { places, last } = tests
  const { busy, error, run } = useStep(onChanged)
  const once = useOnce()
  // a report that somebody added after it is the newer word
  const isPast = last?.state === 'failed' && report !== null && report.addedAt > (last.endedAt ?? '')
  // it is an alert, and that has a place of its own
  const hasFailed = last !== null && !isRunning(last) && last.state !== 'done' && last.state !== 'stopped'
  const stop = (id: string) =>
    run('stop', async () => {
      const { state } = await client.call('studio.releases.stopTests', { params: { ...params, testRunId: id } })
      // the report can have come just before the press
      if (state === 'stopped') onSay(t('studio.releases.run.done.stopped'))
      onChanged()
    })
  const start = ({ runtimeId, area }: StudioTestPlace) =>
    run('start', async () => {
      const body = { version, runtimeId, area }
      await once(body, (idempotencyKey) => client.call('studio.releases.runTests', { params, body }, { idempotencyKey }))
      onSay(t('studio.releases.run.done.started'))
      onChanged()
    })
  return (
    <div className="flex min-w-0 flex-col gap-2" data-test-runs={last?.state ?? 'none'}>
      <SaidHere>{last && !hasFailed && <LastRun last={last} version={version} />}</SaidHere>
      {last && hasFailed && !isPast && <LastRun last={last} version={version} />}
      <Refused error={error} />
      {(tests.noRoom ?? 0) > 0 && (
        <p className="text-label-sm" data-no-room={tests.noRoom}>
          {t('studio.releases.run.noRoom', { count: tests.noRoom!, number: formatNumber(tests.noRoom!), ...roomWords() })}{' '}
          <ShellLink href={studioProjectPath(orgSlug, params.projectId, 'tests')} className={LINK}>{t('studio.releases.run.toSets')}</ShellLink>
        </p>
      )}
      {isRunning(last)
        ? mayRun && <SecondaryButton onClick={() => void stop(last.id)} disabled={busy !== null} className="w-fit" data-stop-tests="">{t(busy ? 'studio.releases.run.busy' : 'studio.releases.run.stop')}</SecondaryButton>
        : mayRun && (places.length > 0
          ? <Start cost={<JudgingCost client={client} params={params} />} places={places} last={last} version={version} isBusy={busy !== null} onStart={(place) => void start(place)} />
          : <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-sunken px-3 py-2 text-label-sm text-secondary" data-no-test-places="">{t('studio.releases.run.noPlaces')} <ShellLink href={studioRuntimesPath(orgSlug)} className={`${LINK} rounded-lg border border-border bg-raised px-3 py-1.5 hover:bg-accent-tint`}>{t('studio.releases.run.toRuntimes')}</ShellLink></p>)}
    </div>
  )
}

function LastRun({ last, version }: { last: StudioTestRun; version: number }) {
  const { t } = useTranslation()
  const at = { runtime: last.runtime.name, area: last.area, version: last.version, name: nameOr(t, last.startedBy) }
  if (isRunning(last)) {
    return (
      <div className="rounded-md bg-fill-selected px-3 py-2">
        <p dir="auto" className="wrap-anywhere">{last.takenAt === null ? t('studio.releases.run.waiting', at) : t('studio.releases.run.running', { ...at, time: formatDateTime(last.takenAt) })}</p>
        <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t(last.byRuntime ? 'studio.releases.run.startedByRuntime' : 'studio.releases.run.startedBy', { ...at, time: formatDateTime(last.startedAt) })} {t('studio.releases.run.leave')}</p>
        {last.version !== version && <p className="text-label-sm" data-tests-of-old-version="">{t('studio.releases.run.oldVersion', { version })}</p>}
      </div>
    )
  }
  const time = formatDateTime(last.endedAt ?? last.startedAt)
  // what a run brought is the report below, unless it was about another version
  if (last.state === 'done') return last.version === version ? null : <p className="text-label-sm" data-tests-of-old-version="">{t('studio.releases.run.doneOld', { ...at, time, newest: version })}</p>
  if (last.state === 'stopped') return <p className="text-label-sm text-secondary">{t('studio.releases.run.stopped', { ...at, time })}</p>
  return (
    <Notice>
      <span className="font-medium">{t('studio.releases.run.failed', { ...at, time })}</span> <span dir="auto">{last.message}</span>
    </Notice>
  )
}

/** `cost`: what the judges cost, said before the start. */
function Start({ cost, places, last, version, isBusy, onStart }: { cost: ReactNode; places: readonly StudioTestPlace[]; last: StudioTestRun | null; version: number; isBusy: boolean; onStart(place: StudioTestPlace): void }) {
  const { t } = useTranslation()
  const id = useId()
  // where they ran last, else the first that is there
  const usual = places.find(({ runtimeId, area }) => runtimeId === last?.runtime.id && area === last.area) ?? places.find(({ isThere }) => isThere) ?? places[0]!
  const [chosen, setChosen] = useState<string | null>(null)
  const place = places.find((one) => keyOf(one) === chosen) ?? usual
  const nameOf = ({ name, area, isThere }: StudioTestPlace) => t(isThere ? 'studio.releases.run.place' : 'studio.releases.run.placeAway', { runtime: name, area })
  return (
    <form
      className="flex min-w-0 max-w-2xl flex-col gap-2" data-run-tests=""
      onSubmit={(event) => {
        event.preventDefault()
        onStart(place)
      }}
    >
      <p id={`${id}-about`} className="text-label-sm text-secondary">{t('studio.releases.run.about', { version })}</p>
      <label htmlFor={id} className={LABEL}>{t('studio.releases.run.where')}</label>
      <select id={id} value={keyOf(place)} onChange={(event) => setChosen(event.target.value)} disabled={isBusy} aria-describedby={`${id}-about`} className={`${FIELD} h-9 w-full`}>
        {places.map((one) => <option key={keyOf(one)} value={keyOf(one)}>{nameOf(one)}</option>)}
      </select>
      {!place.isThere && <p className="text-label-sm" data-test-place-away="">{t('studio.releases.run.away')}</p>}
      {cost}
      <SecondaryButton type="submit" disabled={isBusy || !place.isThere} className="w-fit">{t(isBusy ? 'studio.releases.run.busy' : 'studio.releases.run.start')}</SecondaryButton>
    </form>
  )
}
