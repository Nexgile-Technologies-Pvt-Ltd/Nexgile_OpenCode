/** The link to the guide about work that starts by itself (#2299, docs/cloud/automations.md), at the part that the page is about. */
import { useTranslation } from 'react-i18next'
import { guidePath } from '../guides/guides'
import { GUIDE_LINK } from './looks'

/** The headings of the guide, as its addresses have them. The page of a goal belongs to the shared interface and gets its link from the host (`../host/shared-app-host.ts`). */
export const STARTS_PARTS = {
  starts: 'start-a-task-when-something-happens',
  alarms: 'an-agent-that-looks-into-alarms',
} as const

export function StartsGuide({ part, className }: { part: keyof typeof STARTS_PARTS; className?: string }) {
  const { t } = useTranslation()
  return (
    <p className={className}>
      <a href={`${guidePath('automations')}#${STARTS_PARTS[part]}`} target="_blank" rel="noreferrer noopener" className={GUIDE_LINK} data-starts-guide={part}>{t(part === 'alarms' ? 'web.startsGuide.alarms' : 'web.startsGuide.starts')}</a>
    </p>
  )
}
