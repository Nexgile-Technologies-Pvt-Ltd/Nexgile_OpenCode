/** Who gets them, when a change counts, and what one has to know before running somebody else's program: what the docs say in full. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Clock3, ShieldCheck, TriangleAlert, UserRound } from 'lucide-react'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsGuide } from '../../settings/components/SettingsGuide'

const TOPICS = [
  { icon: UserRound, title: 'web.ownSecrets.how.whoTitle', text: 'web.ownSecrets.how.who' },
  { icon: Clock3, title: 'web.settings.secrets.changesTitle', text: 'web.ownSecrets.how.when' },
  { icon: TriangleAlert, title: 'web.ownSecrets.how.careTitle', text: 'web.ownSecrets.how.care' },
] as const

export function HowOwnSecretsWork() {
  const { t } = useTranslation()
  const id = useId()
  return (
    <SettingsCard id={`${id}-title`} icon={ShieldCheck} title={t('web.ownSecrets.how.title')} subtitle={<SettingsGuide guide="company-control" section="secrets-of-your-own" />}>
      <div className="grid divide-y divide-border @3xl:grid-cols-3 @3xl:divide-x @3xl:divide-y-0">
        {TOPICS.map(({ icon: Icon, title, text }) => (
          <div key={title} className="min-w-0 py-4 first:pt-0 last:pb-0 @3xl:px-5 @3xl:py-0 @3xl:first:ps-0 @3xl:last:pe-0">
            <h3 className="flex items-center gap-2 text-label font-semibold"><Icon aria-hidden="true" className="size-4 shrink-0 text-accent" />{t(title)}</h3>
            <p className="mt-2 text-label-sm leading-relaxed text-secondary">{t(text)}</p>
          </div>
        ))}
      </div>
    </SettingsCard>
  )
}
