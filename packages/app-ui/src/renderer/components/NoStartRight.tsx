import { useTranslation } from 'react-i18next'
import { Eye } from 'lucide-react'
import { ComposerNotice } from './app-shell/input/ComposerNotice'

/** In the place of a message box, for a person whose own roles let them read here, but not start or steer an agent's work (CTL-3). */
export function NoStartRight({ className }: { className?: string }) {
  const { t } = useTranslation()
  return <ComposerNotice icon={<Eye />} actionLabel="" className={className} data-testid="no-start-right">{t('cloud.workspace.noStartRight')}</ComposerNotice>
}
