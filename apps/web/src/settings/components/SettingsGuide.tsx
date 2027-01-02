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
      // It stands at the end of a sentence: its room for a thumb lies above and below the line, so nothing moves for it. With letters of
      // twice the size on a phone the line itself has that room, and a link in the line above keeps its own
      className="font-medium text-accent underline underline-offset-4 max-sm:py-3.5 pointer-coarse:py-3.5 max-[16rem]:py-0!"
      data-settings-guide={guide}
    >
      {t('web.settings.connections.guideOpen')}
    </a>
  )
}
