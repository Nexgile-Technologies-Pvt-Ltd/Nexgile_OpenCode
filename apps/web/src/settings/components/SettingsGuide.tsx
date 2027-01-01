/** The link from a settings page to the part of a guide that is about it. Guides are `docs/…` files that the web app shows (../../guides/guides.ts). */
import { useTranslation } from 'react-i18next'
import { guidePath, type GuideId } from '../../guides/guides'

export function SettingsGuide({ guide, section }: { guide: GuideId; section?: string }) {
  const { t } = useTranslation()
  return (
    <a
      href={`${guidePath(guide)}${section ? `#${section}` : ''}`}
      target="_blank"
      rel="noreferrer noopener"
      className="font-medium text-accent underline underline-offset-4"
      data-settings-guide={guide}
    >
      {t('web.settings.connections.guideOpen')}
    </a>
  )
}
