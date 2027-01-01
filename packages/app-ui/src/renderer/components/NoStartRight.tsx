import { createContext } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye } from 'lucide-react'
import { useLooksOnly } from '@/host'
import { ComposerNotice } from './app-shell/input/ComposerNotice'

/** In the place of a message box, for a person who reads here, but may not start or steer an agent's work: their own roles do not let them (CTL-3), or they only look at the workspace. */
export function NoStartRight({ className }: { className?: string }) {
  const { t } = useTranslation()
  const looksOnly = useLooksOnly()
  if (looksOnly) return <LooksOnly className={className} />
  return <ComposerNotice icon={<Eye />} actionLabel="" className={className} data-testid="no-start-right">{t('cloud.workspace.noStartRight')}</ComposerNotice>
}

/** True around the chat of a thread for somebody who only looks at the workspace: there is no message box. */
export const LooksOnlyContext = createContext(false)

/** In the place of that message box. */
export function LooksOnly({ className }: { className?: string }) {
  const { t } = useTranslation()
  return <ComposerNotice icon={<Eye />} actionLabel="" className={className} data-testid="looks-only">{t('cloud.workspace.viewOnlyDescription')}</ComposerNotice>
}
