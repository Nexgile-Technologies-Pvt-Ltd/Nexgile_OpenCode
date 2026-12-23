/**
 * The webhook by which the tracker says at once that a ticket changed (JSY-2): how it is doing, making it (by Nexgile in
 * Jira Cloud and Azure DevOps, or by an administrator with the address and the secret that stand here once), and taking it
 * away. Without one nothing is lost. `SyncPage.tsx` sends the requests.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy } from 'lucide-react'
import { TRACKER_SYNC_LIMITS, type TrackerSync } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { whenWords } from '../knowledge/sources-model'
import { Section } from './parts'
import { AZURE_EVENT_KEYS, azureHeader, WEBHOOK_EVENT_KEYS, webhookKey } from './sync-model'
import { useTrackerWords } from './words'

export interface SyncWebhookProps {
  view: TrackerSync
  /** Told once, right after it was made by hand. */
  secret: string | null
  busy: boolean
  locale: string
  now: number
  onMake(by: 'person' | 'nexgile'): void
  onRemove(): void
}

export function SyncWebhook({ view, secret, busy, locale, now, onMake, onRemove }: SyncWebhookProps) {
  const { t } = useTrackerWords(view.tracker.kind)
  const { webhook } = view
  const azure = view.tracker.kind === 'azure_devops'
  const usable = view.canManage && view.enabled && view.tracker.state !== 'disconnected'
  const told = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (secret) told.current?.focus()
  }, [secret])
  const button = (label: string, press: () => void, name: string, danger = false) => (
    <SecondaryButton className={`min-h-9 ${danger ? '!text-destructive hover:!bg-destructive-tint' : ''}`} disabled={busy} onClick={press} data-sync-webhook-action={name}>{label}</SecondaryButton>
  )

  return (
    <Section name="webhook" title={t('specs.trackers.sync.webhook.title')} help={t('specs.trackers.sync.webhook.help', { count: TRACKER_SYNC_LIMITS.everyMinutes })}>
      <p className={`text-label-sm wrap-anywhere ${webhook?.problem ? 'text-destructive' : ''}`} data-sync-webhook={webhook ? (webhook.problem ?? (webhook.heardAt ? 'heard' : 'silent')) : 'none'}>
        {webhook ? t(webhookKey(webhook), { when: webhook.heardAt ? whenWords(webhook.heardAt, now, locale) : '' }) : t('specs.trackers.sync.webhook.none')}
        {webhook && <> {t(webhook.madeBy === 'nexgile' ? 'specs.trackers.sync.webhook.byNexgile' : 'specs.trackers.sync.webhook.byPerson', { when: whenWords(webhook.madeAt, now, locale) })}</>}
      </p>

      {webhook?.url && secret && (
        <div ref={told} tabIndex={-1} className="flex min-w-0 flex-col gap-3 rounded-md outline-none" data-sync-webhook-secret="">
          <Notice tone="info">{t('specs.trackers.sync.webhook.once')}</Notice>
          <p className="text-label-sm">{t(azure ? 'specs.trackers.sync.webhook.stepsAzure' : 'specs.trackers.sync.webhook.steps')}</p>
          <dl className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background text-label-sm">
            <Told name="url" label={t('specs.trackers.sync.webhook.url')} value={webhook.url} copy />
            {azure ? (
              <>
                <Told name="secret" label={t('specs.trackers.sync.webhook.header')} value={azureHeader(secret)} copy />
                <Told name="events" label={t('specs.trackers.sync.webhook.eventsAzure')} value={AZURE_EVENT_KEYS.map((key) => t(key)).join(', ')} />
                <Told name="details" label={t('specs.trackers.sync.webhook.details')} value={t('specs.trackers.sync.webhook.detailsAzure')} />
              </>
            ) : (
              <>
                <Told name="secret" label={t('specs.trackers.sync.webhook.secret')} value={secret} copy />
                <Told name="jql" label={t('specs.trackers.sync.webhook.jql')} value={`project = "${view.tracker.key}"`} copy />
                <Told name="events" label={t('specs.trackers.sync.webhook.events')} value={WEBHOOK_EVENT_KEYS.map((key) => t(key)).join(', ')} />
              </>
            )}
          </dl>
        </div>
      )}

      {usable && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {view.canMakeWebhook && button(t(webhook ? 'specs.trackers.sync.webhook.makeAgain' : 'specs.trackers.sync.webhook.make'), () => onMake('nexgile'), 'nexgile')}
          {button(t(webhook?.madeBy === 'person' ? 'specs.trackers.sync.webhook.newSecret' : 'specs.trackers.sync.webhook.byHand'), () => onMake('person'), 'person')}
          {webhook && button(t('specs.trackers.sync.webhook.remove'), onRemove, 'remove', true)}
        </div>
      )}
    </Section>
  )
}

function Told({ name, label, value, copy = false }: { name: string; label: string; value: string; copy?: boolean }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" data-sync-told={name}>
      <dt className="basis-full text-caption text-foreground/70">{label}</dt>
      <dd className="min-w-0 flex-1 basis-56 select-all font-mono wrap-anywhere">{value}</dd>
      {copy && (
        <dd className="flex flex-wrap items-center gap-2">
          <SecondaryButton
            className="gap-1.5 !px-3 !text-label-sm"
            aria-label={t('specs.trackers.sync.webhook.copyOf', { name: label })}
            onClick={() => {
              const written = navigator.clipboard?.writeText(value) ?? Promise.reject(new Error('no clipboard'))
              written.then(() => setCopied(true), () => setCopied(false))
            }}
          >
            <Copy aria-hidden="true" className="size-4 shrink-0" />
            {t('specs.trackers.sync.webhook.copy')}
          </SecondaryButton>
          <span role="status">{copied === null ? '' : t(copied ? 'specs.trackers.sync.webhook.copied' : 'specs.trackers.sync.webhook.notCopied')}</span>
        </dd>
      )}
    </div>
  )
}
