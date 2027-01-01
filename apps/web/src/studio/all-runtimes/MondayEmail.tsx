/** Whether this person gets the sums of the page by email on each Monday. It is their own setting for this organisation, the same one as in Account, Notifications. */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Mail, MailCheck } from 'lucide-react'
import { switchValue } from '../../account/preferences'
import { notificationTypeInfo } from '../../notifications/catalogue'
import { HEADER_ACTION } from '../../pages/page-headings'
import { SecondaryButton } from '../../pages/page-parts'
import { useRead } from '../changes/use-read'
import { SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { useStep } from '../release/parts'

const TYPE = 'studio.all_runtimes.weekly'

export function useMondayEmail(client: StudioClient, orgId: string) {
  const read = useRead(useCallback((signal: AbortSignal) => client.call('me.notificationPreferences.get', {}, { signal }), [client]))
  const [chosen, setChosen] = useState<boolean | null>(null)
  const step = useStep()
  const info = notificationTypeInfo(TYPE)
  const isOn = chosen ?? (read.value && info ? switchValue(read.value.items, orgId, info, 'email').enabled : null)
  const turn = () => void step.run('email', async () => {
    await client.call('me.notificationPreferences.put', { body: { items: [{ orgId, type: TYPE, channel: 'email', enabled: !isOn }] } })
    setChosen(!isOn)
  })
  return { isOn, wasTurned: chosen !== null, isBusy: step.busy !== null, error: step.error, turn }
}

export function MondayEmail({ email: { isOn, isBusy, turn } }: { email: ReturnType<typeof useMondayEmail> }) {
  const { t } = useTranslation()
  // What this person chose is not known: no button that might say the wrong thing
  if (isOn === null) return null
  const Icon = isOn ? MailCheck : Mail
  return (
    <SecondaryButton onClick={turn} disabled={isBusy} aria-busy={isBusy} aria-pressed={isOn} className={HEADER_ACTION} data-monday-email={isOn ? 'on' : 'off'}>
      <Icon aria-hidden="true" className={`size-4 shrink-0 ${isOn ? 'text-accent' : ''}`} />{t('studio.allRuntimes.email.turn')}
    </SecondaryButton>
  )
}

export function MondaySaid({ email: { isOn, wasTurned } }: { email: ReturnType<typeof useMondayEmail> }) {
  const { t } = useTranslation()
  return <SaidHere isResult>{wasTurned && <p className="text-label-sm text-secondary" data-monday-said="">{t(isOn ? 'studio.allRuntimes.email.isOn' : 'studio.allRuntimes.email.isOff')}</p>}</SaidHere>
}
