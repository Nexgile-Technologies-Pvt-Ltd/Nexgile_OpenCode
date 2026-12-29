/**
 * What the made-up person of a try is called (FIN-7). It stands there only for an agent for whom it matters: one that hears who writes to it, or that does
 * something in which the person is named.
 */
import { useTranslation } from 'react-i18next'
import { STUDIO_TRY_LIMITS } from '@nexgile/platform-client'
import { TextField } from '../../../pages/page-parts'
import { isNoAddress, type PlayedAs } from './talk'

export const ADDRESS_FIELD = 'try-chat-played-email'

export function PlayedFields({ played, disabled, onChange }: { played: PlayedAs; disabled: boolean; onChange(next: PlayedAs): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-2" data-played="">
      <TextField id="try-chat-played-name" label={t('studio.try.chat.who.name')} value={played.name ?? ''} maxLength={STUDIO_TRY_LIMITS.personName} disabled={disabled} dir="auto" autoComplete="off"
        onChange={(event) => onChange({ ...played, name: event.target.value })} />
      <TextField id={ADDRESS_FIELD} label={t('studio.try.chat.who.email')} hint={t('studio.try.chat.who.emailHint')} value={played.email ?? ''} maxLength={STUDIO_TRY_LIMITS.personEmail} disabled={disabled} dir="ltr" autoComplete="off" inputMode="email"
        error={isNoAddress(played) ? t('studio.try.chat.who.noAddress') : undefined} onChange={(event) => onChange({ ...played, email: event.target.value })} />
    </div>
  )
}
