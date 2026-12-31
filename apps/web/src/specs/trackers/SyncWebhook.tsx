/**
 * The webhook by which the tracker says at once that a ticket changed (JSY-2): how it is doing, making it (by Nexgile in
 * Jira Cloud, Azure DevOps and Linear, or by an administrator with the address and the secret that stand here once), and taking
 * it away. Linear thinks of the secret itself: it is entered here instead. Without one nothing is lost. `SyncPage.tsx` sends the requests.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { TRACKER_SYNC_LIMITS, type TrackerSync } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ToldValue, ToldValues } from '../../settings/components/ToldValues'
import { SPECS_FIELD } from '../components/specs-styles'
import { whenWords } from '../knowledge/sources-model'
import { Section } from './parts'
import { asksForSecret, isSigningSecret, WEBHOOK_BY_HAND, webhookKey } from './sync-model'
import { useTrackerWords } from './words'

export interface SyncWebhookProps {
  view: TrackerSync
  /** Told once, right after it was made by hand. */
  secret: string | null
  busy: boolean
  locale: string
  now: number
  onMake(by: 'person' | 'nexgile'): void
  /** The secret that the tracker made for the webhook. */
  onSecret(secret: string): void
  onRemove(): void
}

export function SyncWebhook({ view, secret, busy, locale, now, onMake, onSecret, onRemove }: SyncWebhookProps) {
  const { t } = useTrackerWords(view.tracker.kind)
  const { webhook } = view
  const byHand = WEBHOOK_BY_HAND[view.tracker.kind]
  const usable = view.canManage && view.enabled && view.tracker.state !== 'disconnected'
  const asks = usable && asksForSecret(view)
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
        {webhook && <> {t(webhook.madeBy === 'nexgile' ? 'specs.trackers.sync.webhook.byNexgile' : byHand.makesSecret ? 'specs.trackers.sync.webhook.byPersonAddress' : 'specs.trackers.sync.webhook.byPerson', { when: whenWords(webhook.madeAt, now, locale) })}</>}
      </p>

      {webhook?.url && (secret || asks) && (
        <div ref={told} tabIndex={-1} className="flex min-w-0 flex-col gap-3 rounded-md outline-none" data-sync-webhook-secret="">
          {secret && <Notice tone="info">{t('specs.trackers.sync.webhook.once')}</Notice>}
          <p className="text-label-sm">{t(byHand.steps)}</p>
          <ToldValues>
            <ToldValue name="url" label={t(byHand.url)} value={webhook.url} copy />
            {byHand.facts(t, secret ?? '', view.tracker.key).map((fact) => <ToldValue key={fact.name} {...fact} />)}
          </ToldValues>
          {asks && <SigningSecret kind={view.tracker.kind} busy={busy} onSave={onSecret} />}
        </div>
      )}

      {usable && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {view.canMakeWebhook && button(t(webhook ? 'specs.trackers.sync.webhook.makeAgain' : 'specs.trackers.sync.webhook.make'), () => onMake('nexgile'), 'nexgile')}
          {button(t(webhook?.madeBy === 'person' ? (byHand.makesSecret ? 'specs.trackers.sync.webhook.newAddress' : 'specs.trackers.sync.webhook.newSecret') : 'specs.trackers.sync.webhook.byHand'), () => onMake('person'), 'person')}
          {webhook && button(t('specs.trackers.sync.webhook.remove'), onRemove, 'remove', true)}
        </div>
      )}
    </Section>
  )
}

/** The secret that the tracker shows for the webhook that somebody just made there. It is kept nowhere but in this field. */
function SigningSecret({ kind, busy, onSave }: { kind: TrackerSync['tracker']['kind']; busy: boolean; onSave(secret: string): void }) {
  const { t } = useTrackerWords(kind)
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [wrong, setWrong] = useState(false)
  return (
    <form
      noValidate
      className="flex min-w-0 flex-col items-start gap-2 text-label-sm"
      onSubmit={(event) => {
        event.preventDefault()
        if (busy) return
        if (isSigningSecret(text)) return onSave(text.trim())
        setWrong(true)
        input.current?.focus()
      }}
      data-sync-webhook-sign=""
    >
      <label htmlFor={id} className="font-medium">{t('specs.trackers.sync.webhook.signingSecret')}</label>
      <input
        ref={input}
        id={id}
        type="password"
        value={text}
        maxLength={300}
        className={`${SPECS_FIELD} h-9 @lg:max-w-md`}
        onChange={(event) => {
          setText(event.target.value)
          setWrong(false)
        }}
        // of the webhook, not of the person: no browser and no password manager keeps or fills it
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        data-1p-ignore=""
        data-lpignore="true"
        aria-invalid={wrong || undefined}
        aria-describedby={`${id}-hint${wrong ? ` ${id}-wrong` : ''}`}
      />
      <p id={`${id}-hint`} className="text-foreground/70">{t('specs.trackers.sync.webhook.signingSecretHint')}</p>
      {wrong && <p id={`${id}-wrong`} role="alert" className="text-destructive">{t('specs.trackers.sync.webhook.signingSecretInvalid')}</p>}
      <PrimaryButton type="submit" className="min-h-9" disabled={busy} data-sync-webhook-action="secret">{t('specs.trackers.sync.webhook.saveSecret')}</PrimaryButton>
    </form>
  )
}
