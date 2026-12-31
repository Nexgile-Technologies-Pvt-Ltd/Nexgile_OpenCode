/** How the web app becomes an app on this device: the browser's own question where it has one, else the steps by hand (EVR-1). */
import { useId, type ReactNode } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { PrimaryButton } from '../../pages/page-parts'
import type { DeviceIs } from '../../push/device'
import type { InstallState } from '../../push/install'
import { PushCard } from './parts'

const Step = ({ k }: { k: string }): ReactNode => <Trans i18nKey={`web.notifications.push.install.${k}`} components={{ b: <strong className="font-semibold text-foreground" /> }} />

export function InstallCard({ state, device, onInstall }: { state: InstallState; device: DeviceIs; onInstall(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const isHere = state === 'app' || state === 'installed'
  // on a phone only what counts there; on a computer both, for the phone that lies beside it
  const steps = device.kind === 'computer' ? ['android', 'iphone'] : isHere ? [] : [device.system === 'ios' ? 'iphone' : 'android']
  return (
    <PushCard id={`${id}-title`} title={t('web.notifications.push.install.title')} tone="sunken" data-push-install={state}>
      {steps.length > 0 && <p className="text-label-sm text-secondary">{steps.map((k, i) => <span key={k}>{i > 0 && ' '}<Step k={k} /></span>)}</p>}
      {isHere && <p className="text-label-sm" data-push-installed="">{t(`web.notifications.push.install.done.${device.kind}`)}</p>}
      {state === 'can' && <PrimaryButton className="min-h-9 self-start max-sm:w-full" onClick={onInstall} data-push-install-button="">{t(`web.notifications.push.install.button.${device.kind}`)}</PrimaryButton>}
      {state === 'by_hand' && device.kind === 'computer' && <p className="text-label-sm text-secondary"><Step k={device.browser === 'firefox' ? 'firefox' : device.browser === 'safari' ? 'mac' : 'computer'} /></p>}
    </PushCard>
  )
}
