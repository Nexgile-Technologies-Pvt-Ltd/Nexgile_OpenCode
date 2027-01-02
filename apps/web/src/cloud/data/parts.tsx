/** Small pieces of the page and the panel about databases (WIS-4). */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { DataConnection } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { formatNumber, zoneName } from '../../format'
import { dataProblem, hiddenNames, seenNames, sizeOf, systemTitle, wordsOf, type DataProblem, type Said, type Tone } from './words'

const TONES: Readonly<Record<Tone, string>> = {
  good: 'bg-success-tint text-success',
  bad: 'bg-destructive-tint text-destructive',
  warn: 'bg-info-tint text-info',
  busy: 'bg-accent-tint text-accent',
  quiet: 'bg-fill-selected text-secondary',
}
/** Its words are ours, so its longest word stays whole: with `wrap-anywhere` Safari makes the column of a table one letter wide. */
export function Pill({ said: { key, tone }, name }: { said: Said; name?: string }) {
  const { t } = useTranslation()
  return <span className={`inline-block max-w-full shrink-0 rounded-full px-2.5 py-0.5 text-caption font-medium wrap-break-word ${TONES[tone]}`} data-said={name ?? key.split('.').at(-1)} data-tone={tone}>{t(key)}</span>
}

/** What a page says of an error, when it is about something else than a database. */
type Describe = (error: unknown) => DataProblem
/** Why something that somebody pressed did not happen. */
export const Refused = ({ error, describe = dataProblem }: { error: unknown; describe?: Describe }): ReactNode => (error === null ? null : <div data-refused=""><RequestError problem={describe(error)} /></div>)

/** What could not be read, and a way to try again. */
export function NotRead({ error, reading, onRetry, describe = dataProblem }: { error: unknown; reading: boolean; onRetry(): void; describe?: Describe }) {
  const { t } = useTranslation()
  const { key, values, silent } = describe(error)
  if (silent) return null
  return (
    <Notice>
      <span className="flex flex-wrap items-center justify-between gap-2" data-not-read="">
        <span className="min-w-0 wrap-anywhere">{t(key, values)}</span>
        <SecondaryButton onClick={onRetry} disabled={reading} className="min-h-9" data-try-again="">{t('cloud.common.tryAgain')}</SecondaryButton>
      </span>
    </Notice>
  )
}

interface SaveBarProps {
  /** The parts that are not saved yet, for the page. */
  unsaved: string
  /** The same in words. */
  what: string
  /** Somebody else saved another choice since this one was begun. */
  isOld: boolean
  error: unknown
  busy: boolean
  isReady: boolean
  name: string
  onDiscard(): void
  onSave(): void
}
/** At the bottom of a card whose choice is saved at once: what is not saved yet, and the two ways on. */
export function SaveBar({ unsaved, what, isOld, error, busy, isReady, name, onDiscard, onSave }: SaveBarProps) {
  const { t } = useTranslation()
  return (
    <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex min-w-0 flex-col gap-2 rounded-b-lg border-t border-border bg-raised px-4 py-3 sm:-mx-6 sm:-mb-6 sm:px-6" data-unsaved={unsaved}>
      {isOld && <Notice>{t('web.data.seen.overtaken')}</Notice>}
      <Refused error={error} />
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p role="status" className="min-w-0 text-label-sm text-secondary">{t('web.data.seen.unsaved', { what })}</p>
        <span className="flex flex-wrap gap-2">
          <SecondaryButton disabled={busy} onClick={onDiscard} data-discard="">{t('web.data.seen.discard')}</SecondaryButton>
          <PrimaryButton disabled={busy || !isReady} onClick={onSave} {...{ [`data-${name}`]: '' }}>{t(busy ? 'web.data.form.saving' : 'web.data.form.save')}</PrimaryButton>
        </span>
      </div>
    </div>
  )
}

/** One line: what it is about, and what is so. */
export function Fact({ label, name, children }: { label: string; name: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-0.5 border-b border-border py-2.5" data-fact={name}>
      <dt className="w-28 shrink-0 text-label-sm text-secondary">{label}</dt>
      <dd className="min-w-0 flex-1 basis-40 text-label wrap-anywhere">{children}</dd>
    </div>
  )
}

/** What a connection is: its system, what may be seen, what is hidden, and what one person may do there. */
export function Facts({ connection }: { connection: DataConnection }) {
  const { t } = useTranslation()
  const { account, seen, limits, calls, relay, rows, settings } = connection
  const words = wordsOf(connection)
  const [seenSaid, hiddenSaid] = [seenNames(connection, t), hiddenNames(connection, t)]
  return (
    <div className="flex min-w-0 flex-col" data-facts={connection.name}>
      <dl className="flex min-w-0 flex-col">
        <Fact label={t('web.data.facts.system')} name="system">
          {systemTitle(connection)}{account !== null && <>, {t('web.data.facts.user')} <code className="font-mono text-label-sm" dir="auto">{account}</code></>}
        </Fact>
        {relay && (
          <Fact label={t('web.data.facts.reached')} name="reached">
            <bdi>{relay.name === null ? t('web.data.relay.through') : t('web.data.facts.reachedAs', { name: relay.name })}</bdi>{relay.signsIn && <>. {t('web.data.facts.relaySignsIn')}</>}
          </Fact>
        )}
        {settings?.time_zone !== undefined && <Fact label={t('web.data.fields.time_zone')} name="clock">{zoneName(String(settings.time_zone))}</Fact>}
        <Fact label={t(words.seen)} name="seen">{seen.schemas.length + seen.tables.length === 0 ? <span className="text-secondary">{t('web.data.facts.nothingYet')}</span> : <bdi>{seenSaid}</bdi>}</Fact>
        <Fact label={t(words.hidden)} name="hidden">{hiddenSaid === '' ? <span className="text-secondary">{t(words.nothingHidden)}</span> : <bdi>{hiddenSaid}</bdi>}</Fact>
        {calls && <Fact label={t('web.data.facts.calls')} name="calls">{t('web.data.facts.callsValue', { count: calls.question, calls: formatNumber(calls.question), rows: t('web.data.facts.rowsMost', { count: limits.rows, number: formatNumber(limits.rows) }) })}</Fact>}
        {calls && <Fact label={t('web.data.facts.rights')} name="rows">{t(`web.data.facts.rightsOf.${rows.by}`)}</Fact>}
        {!calls && rows.by !== 'everyone' && <Fact label={t('web.data.facts.rows')} name="rows">{t(`web.data.facts.rowsBy.${rows.by}`)}</Fact>}
        {!calls && <Fact label={t('web.data.facts.person')} name="person">{t('web.data.facts.personValue', { size: sizeOf(limits.personDayBytes), seconds: formatNumber(limits.seconds) })}</Fact>}
      </dl>
      <p className="pt-2.5 text-label-sm text-secondary">{t(relay?.signsIn ? 'web.data.facts.secretAtRelay' : 'web.data.facts.secretStays')}</p>
    </div>
  )
}
