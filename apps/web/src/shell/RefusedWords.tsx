/** What somebody reads who is not let in from their address (CTL-4): from where they came and whom to ask, and nothing of the list. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { shortName } from './display'

export function RefusedWords({ organisation, address, ask, heading }: { organisation: string; address: string | null; ask: string; heading(words: string): ReactNode }) {
  const { t } = useTranslation()
  const name = shortName(organisation, 80)
  return (
    <div className="flex min-w-0 max-w-md flex-col gap-2 text-label-sm mx-auto">
      {heading(t('web.addressRefused.title', { organisation: name }))}
      <p className="wrap-anywhere">{t('web.addressRefused.text', { organisation: name })}</p>
      <p className="wrap-anywhere" data-refused-address={address ?? ''}>
        {address === null ? t('web.addressRefused.unknown') : <>{t('web.addressRefused.from')} <bdi className="font-mono font-medium">{address}</bdi></>}
      </p>
      {ask === ''
        ? <p className="wrap-anywhere">{t('web.addressRefused.askNobody', { organisation: name })}</p>
        : <p className="whitespace-pre-line wrap-anywhere" data-refused-ask="">{t('web.addressRefused.ask')} <bdi className="font-medium">{ask}</bdi></p>}
    </div>
  )
}
