/** Settings, Account, Nexgile Cloud: that the chats of this computer can ask the company map (USE-2), the way to it for each organisation, or the sign-in that is still needed. */
import { useTranslation } from 'react-i18next'
import type { OwnMapWhere } from '@nexgile/shared/cloud/company-map'
import { SignIn } from '@/components/chat-to-cloud/parts'
import { SettingsRow } from '@/components/settings'
import { Button } from '@/components/ui/button'

export function CompanyMapRow({ where, open }: { where: OwnMapWhere | null; open(address: string, slug: string): void }) {
  const { t } = useTranslation()
  if (!where || where.state === 'none' || where.address === null) return null
  const { state, address, places } = where
  return (
    <SettingsRow label={t('companyMap.own.title')} description={t(state === 'there' ? 'companyMap.own.about' : 'companyMap.own.signInAbout')}>
      <div className="flex flex-col items-end gap-1.5" data-testid="company-map-row" data-state={state}>
        {state === 'there'
          ? places.map(({ id, slug, name }) => <Button key={id} type="button" variant="secondary" size="sm" onClick={() => open(address, slug)} data-testid="company-map-open">{places.length === 1 ? t('companyMap.own.open') : t('companyMap.own.openOf', { organisation: name })}</Button>)
          : <SignIn again onSignedIn={() => undefined} />}
      </div>
    </SettingsRow>
  )
}
