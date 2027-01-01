/**
 * The client secret of an OpenID Connect provider (docs/cloud/single-sign-on.md, "A new client secret"). Most identity providers let one
 * work for two years at the most. So its last day stands here, and the next one is entered while the provider is on: it is used from the
 * next sign-in on, and until one has worked with it people go on signing in with the one before. Nobody is signed out.
 */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { SsoProvider } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { formatDateTime } from '../format'
import { formatDay } from '../usage-format'
import { secretBody, secretFault, secretState, today, type SecretFault } from './sso-model'
import { useWrite } from './sso-parts'

const STATE_KEYS = {
  ends: 'web.sso.providers.secret.ends',
  soon: 'web.sso.providers.secret.soon',
  ended: 'web.sso.providers.secret.ended',
} as const

/** What the page says of the client secret: its last day, and the next one while it waits for its first sign-in. */
export function ClientSecretLines({ provider, onChange }: { provider: SsoProvider; onChange(): void }) {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const write = useWrite()
  const [now] = useState(serverNow)
  const oidc = provider.oidc
  if (!oidc || provider.state === 'disabled') return null
  const { clientSecretEndsOn: endsOn, nextClientSecret: next } = oidc
  const state = secretState(endsOn, now)
  const says = state && endsOn ? t(STATE_KEYS[state], { date: formatDay(endsOn, i18n.language) }) : null
  const takeAway = () => write.run(() => platform.call('sso.providers.update', { params: { orgId: org.orgId, providerId: provider.id }, body: { oidcClientSecret: null } }), onChange)
  return (
    <>
      {says && (state === 'ends' || next
        ? <p className="text-label-sm text-secondary" data-sso-secret-ends={state}>{says}</p>
        : <div data-sso-secret-ends={state}><Notice tone={state === 'ended' ? 'error' : 'info'}>{says}</Notice></div>)}
      {next && (
        <div className="flex flex-col items-start gap-2" data-sso-secret-next={next.refusedAt ? 'refused' : 'waits'}>
          <Notice tone={next.refusedAt ? 'error' : 'info'}>
            {next.refusedAt
              ? t('web.sso.providers.secret.refused', { time: formatDateTime(new Date(next.refusedAt), i18n.language) })
              : t('web.sso.providers.secret.waits', { time: formatDateTime(new Date(next.since), i18n.language) })}
          </Notice>
          <ProblemNotice problem={write.problem} />
          {!org.handedStep && <SecondaryButton disabled={write.busy} onClick={() => void takeAway()} data-sso-secret-take-away="">{t('web.sso.providers.secret.takeAway')}</SecondaryButton>}
        </div>
      )}
    </>
  )
}

/** The next client secret, its last day, or only the day. */
export function NewSecretForm({ provider, onDone, onCancel }: { provider: SsoProvider; onDone(): void; onCancel(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [now] = useState(serverNow)
  const known = provider.oidc?.nextClientSecret ? provider.oidc.nextClientSecret.endsOn : (provider.oidc?.clientSecretEndsOn ?? null)
  const [secret, setSecret] = useState('')
  const [endsOn, setEndsOn] = useState('')
  const [tried, setTried] = useState(false)
  const write = useWrite()
  const [isHalf, setHalf] = useState(false)
  const fault = isHalf ? 'half' : secretFault({ secret, endsOn }, now)
  const isOn = provider.state === 'active'

  function submit(event: FormEvent) {
    event.preventDefault()
    setTried(true)
    if (fault) return void document.getElementById(`${id}-${fault === 'nothing' ? 'secret' : 'day'}`)?.focus()
    void write.run(() => platform.call('sso.providers.update', { params: { orgId: org.orgId, providerId: provider.id }, body: secretBody({ secret, endsOn }) }), onDone)
  }

  return (
    <form noValidate onSubmit={submit} className="flex min-w-0 flex-col gap-3 border-t border-border pt-3" data-sso-secret-form="">
      <p className="text-label-sm text-secondary">{t(isOn ? 'web.sso.providers.secret.hintOn' : 'web.sso.providers.secret.hintOff')}</p>
      <TextField
        id={`${id}-secret`}
        type="password"
        label={t('web.sso.providers.secret.label')}
        hint={t('web.sso.providers.secret.onlyDay')}
        value={secret}
        maxLength={512}
        {...KEY_FIELD}
        error={tried && fault === 'nothing' ? t('web.sso.providers.secret.nothing') : null}
        onChange={e => setSecret(e.target.value)}
      />
      <SecretDayField id={`${id}-day`} value={endsOn} known={known} fault={fault === 'over' || tried ? fault : null} now={now} onChange={(value, half) => { setEndsOn(value); setHalf(half) }} />
      <ProblemNotice problem={write.problem} />
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={write.busy} data-sso-secret-save="">{write.busy ? t('web.sso.saving') : t('web.sso.providers.secret.save')}</PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={write.busy}>{t('cloud.common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

/** The last day of a client secret, as the identity provider shows it. */
export function SecretDayField({ id, value, known = null, fault, now, onChange }: { id: string; value: string; known?: string | null; fault: SecretFault | 'half' | null; now: number; onChange(value: string, isHalf: boolean): void }) {
  const { t, i18n } = useTranslation()
  return (
    <TextField
      id={id}
      type="date"
      label={t('web.sso.providers.secret.day')}
      hint={known ? t('web.sso.providers.secret.dayKnown', { date: formatDay(known, i18n.language) }) : t('web.sso.providers.secret.dayHint')}
      min={today(now)}
      value={value}
      error={fault === 'over' ? t('web.sso.providers.secret.over') : fault === 'half' ? t('web.settings.secrets.expiresInvalid') : null}
      onChange={e => onChange(e.target.value, e.target.validity.badInput)}
      data-sso-secret-day=""
    />
  )
}
