/** Small pieces of the page and the panel about databases (WIS-4). */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { DataConnection } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { formatNumber } from '../../format'
import { dataProblem, hiddenNames, seenNames, sizeOf, systemTitle, type Said, type Tone } from './words'

const TONES: Readonly<Record<Tone, string>> = {
  good: 'bg-success-tint text-success',
  bad: 'bg-destructive-tint text-destructive',
  warn: 'bg-info-tint text-info',
  busy: 'bg-accent-tint text-accent',
  quiet: 'bg-fill-selected text-secondary',
}
export function Pill({ said: { key, tone }, name }: { said: Said; name?: string }) {
  const { t } = useTranslation()
  return <span className={`inline-block max-w-full shrink-0 rounded-full px-2.5 py-0.5 text-caption font-medium wrap-anywhere ${TONES[tone]}`} data-said={name ?? key.split('.').at(-1)} data-tone={tone}>{t(key)}</span>
}

/** Why something that somebody pressed did not happen. */
export const Refused = ({ error }: { error: unknown }): ReactNode => (error === null ? null : <div data-refused=""><RequestError problem={dataProblem(error)} /></div>)

/** What could not be read, and a way to try again. */
export function NotRead({ error, reading, onRetry }: { error: unknown; reading: boolean; onRetry(): void }) {
  const { t } = useTranslation()
  const { key, values, silent } = dataProblem(error)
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
  const { account, seen, limits, relay } = connection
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
        <Fact label={t('web.data.facts.seen')} name="seen">{seen.schemas.length + seen.tables.length === 0 ? <span className="text-secondary">{t('web.data.facts.nothingYet')}</span> : <bdi>{seenSaid}</bdi>}</Fact>
        <Fact label={t('web.data.facts.hidden')} name="hidden">{hiddenSaid === '' ? <span className="text-secondary">{t('web.data.facts.nothingHidden')}</span> : <bdi>{hiddenSaid}</bdi>}</Fact>
        <Fact label={t('web.data.facts.person')} name="person">{t('web.data.facts.personValue', { size: sizeOf(limits.personDayBytes), seconds: formatNumber(limits.seconds) })}</Fact>
      </dl>
      <p className="pt-2.5 text-label-sm text-secondary">{t(relay?.signsIn ? 'web.data.facts.secretAtRelay' : 'web.data.facts.secretStays')}</p>
    </div>
  )
}
