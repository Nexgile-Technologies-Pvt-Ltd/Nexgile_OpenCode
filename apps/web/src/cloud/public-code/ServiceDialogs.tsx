/** The outside service that is asked too (SCN-7): something of the organisation's code goes to somebody else, so the dialog says what, and asks for a yes. */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PublicCodeOverview, PublicCodeSettings } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useUnsentFields } from '../../studio/unsent'
import { Labelled, saidOf } from '../Labelled'
import { FIELD } from '../looks'
import { useStep } from '../use-step'
import { Refused } from './parts'
import { publicCodeProblem } from './problems'
import type { PublicCodeClient } from './use-public-code'

interface DialogProps {
  client: Pick<PublicCodeClient, 'call'>
  orgId: string
  settings: PublicCodeSettings
  onClose(): void
  onSaved(overview: PublicCodeOverview): void
  onOld(): void
}

const isServer = (typed: string): boolean => /^https:\/\/[^\s/@]+(?:\/\S*)?$/i.test(typed)

export function ServiceDialog({ client, orgId, settings, onClose, onSaved, onOld }: DialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const { service } = settings
  // after a new sign-in the address is still there; the key is never kept in the browser
  const { fields, type, forget } = useUnsentFields('publicCode.service', { address: service?.address ?? '' })
  const [key, setKey] = useState('')
  const [isAgreed, setAgreed] = useState(false)
  const [isPressed, setPressed] = useState(false)
  const { busy, error, run, clear } = useStep()
  const address = fields.address.trim()
  const keepsKey = service?.hasKey === true && address === service.address
  const refusal = error === null ? null : publicCodeProblem(error)
  const wrong = { address: !isServer(address), agreed: !isAgreed }
  const addressProblem = (isPressed && wrong.address) || refusal?.field === 'address' ? t('web.publicCode.refused.address') : null
  const keyProblem = refusal?.field === 'key' ? t('web.publicCode.refused.key') : null
  const save = () => {
    setPressed(true)
    if (wrong.address || wrong.agreed) return
    run(async () => {
      try {
        const typedKey = key.trim()
        const next = await client.call('publicCode.service', { params: { orgId }, body: { address, ...(typedKey ? { key: typedKey } : !keepsKey && { key: null }), agreed: true, version: settings.version } })
        forget()
        onSaved(next)
      } catch (error) {
        if (publicCodeProblem(error).isOld) onOld()
        throw error
      }
    })
  }
  return (
    <SettingsDialog
      name="public-code-service" wide busy={busy} title={t('web.publicCode.service.title')} description={<p>{t('web.publicCode.service.about')}</p>} onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t('web.publicCode.service.save')}</PrimaryButton></>}
    >
      <Labelled id={`${id}-address`} label={t('web.publicCode.service.address')} hint={t('web.publicCode.service.addressHint')} problem={addressProblem}>
        <input {...saidOf(`${id}-address`, true, addressProblem)} type="url" dir="ltr" autoCapitalize="off" autoComplete="off" spellCheck={false} maxLength={2_048} value={fields.address} readOnly={busy} onChange={({ target }) => { type('address', target.value); clear() }} className={`${FIELD} h-9 w-full`} data-service-address="" />
      </Labelled>
      <Labelled id={`${id}-key`} label={t('web.publicCode.service.key')} hint={t(keepsKey ? 'web.publicCode.service.keyKept' : 'web.publicCode.service.keyHint')} problem={keyProblem}>
        <input {...saidOf(`${id}-key`, true, keyProblem)} type="password" dir="ltr" {...KEY_FIELD} maxLength={4_096} value={key} readOnly={busy} onChange={({ target }) => { setKey(target.value); clear() }} className={`${FIELD} h-9 w-full`} data-service-key="" />
      </Labelled>
      <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-info/40 bg-info-tint px-3 py-2 text-label-sm">
        <p>{t('web.publicCode.service.whatGoes')}</p>
        <label className="flex cursor-pointer items-start gap-2 text-label">
          <input type="checkbox" checked={isAgreed} disabled={busy} aria-invalid={(isPressed && wrong.agreed) || undefined} aria-describedby={isPressed && wrong.agreed ? `${id}-agree` : undefined} onChange={({ target }) => setAgreed(target.checked)} className="mt-1 size-4 shrink-0 accent-[color:var(--accent-solid)]" data-agree="" />
          <span className="min-w-0">{t('web.publicCode.service.agree')}</span>
        </label>
        {isPressed && wrong.agreed && <p id={`${id}-agree`} role="alert" className="text-destructive">{t('web.publicCode.refused.agree')}</p>}
      </div>
      {refusal?.field !== 'address' && refusal?.field !== 'key' && <Refused error={error} />}
    </SettingsDialog>
  )
}

export function RemoveServiceDialog({ client, orgId, host, onClose, onSaved }: Pick<DialogProps, 'client' | 'orgId' | 'onClose' | 'onSaved'> & { host: string }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep()
  const remove = () => run(async () => onSaved(await client.call('publicCode.removeService', { params: { orgId } })))
  return (
    <SettingsDialog
      name="public-code-remove-service" busy={busy} title={t('web.publicCode.service.removeTitle', { host })} description={<p>{t('web.publicCode.service.removeAbout')}</p>} onClose={onClose} onSubmit={remove}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><DangerButton type="submit" disabled={busy} data-remove="">{t('web.publicCode.service.remove')}</DangerButton></>}
    >
      <Refused error={error} />
    </SettingsDialog>
  )
}
