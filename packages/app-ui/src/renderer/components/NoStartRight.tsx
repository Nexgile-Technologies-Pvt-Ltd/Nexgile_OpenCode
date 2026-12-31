import { createContext } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye } from 'lucide-react'
import { ComposerNotice } from './app-shell/input/ComposerNotice'

/** In the place of a message box, for a person whose own roles let them read here, but not start or steer an agent's work (CTL-3). */
export function NoStartRight({ className }: { className?: string }) {
  const { t } = useTranslation()
  return <ComposerNotice icon={<Eye />} actionLabel="" className={className} data-testid="no-start-right">{t('cloud.workspace.noStartRight')}</ComposerNotice>
}

/** MCH-2: true around the chat of a thread whose machine a viewer of the workspace may not use: there is no message box. */
export const LooksOnlyContext = createContext(false)

/** In the place of that message box. */
export function LooksOnly({ className }: { className?: string }) {
  const { t } = useTranslation()
  return <ComposerNotice icon={<Eye />} actionLabel="" className={className} data-testid="looks-only">{t('cloud.workspace.viewOnlyDescription')}</ComposerNotice>
}
