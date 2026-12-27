/**
 * The way from tests that did not pass to the assistant (#1767), which looks for the cause and proposes a change. What it is asked stands in its
 * box first, so the person can say more, and only they send it. The assistant reads the report itself, without the locked cases.
 */
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import type { StudioTestReport } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { navigateShell } from '../../shell/router'
import { keepUnsentText, unsentText } from '../assistant/unsent'
import { studioProjectPath } from '../paths'

export function ProposeFix({ notPassed, version, orgSlug, projectId, isPersonal }: Pick<StudioTestReport, 'notPassed'> & { version: number; orgSlug: string; projectId: string; isPersonal: boolean }) {
  const { t } = useTranslation()
  if (notPassed.length === 0) return null
  const open = notPassed.filter(({ locked }) => !locked).length
  if (open === 0) return <p className="text-label-sm text-secondary" data-only-locked="">{t(isPersonal ? 'studio.releases.fix.onlyLocked_personalSpace' : 'studio.releases.fix.onlyLocked')}</p>
  const go = () => {
    const words = t('studio.releases.fix.ask', { count: open, number: formatNumber(open), version })
    // what the person has begun to write there stays
    const begun = unsentText(projectId, null).trimEnd()
    if (!begun.includes(words)) keepUnsentText(projectId, null, begun === '' ? words : `${begun}\n${words}`)
    navigateShell(studioProjectPath(orgSlug, projectId, 'assistant'))
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2" data-fix={open}>
      <SecondaryButton onClick={go} className="gap-1.5" data-propose-fix=""><Sparkles aria-hidden="true" className="size-4" />{t('studio.releases.fix.press')}</SecondaryButton>
      <p className="min-w-0 flex-1 basis-64 text-label-sm text-secondary">{t('studio.releases.fix.about')}{open < notPassed.length && ` ${t('studio.releases.fix.lockedToo')}`}</p>
    </div>
  )
}
