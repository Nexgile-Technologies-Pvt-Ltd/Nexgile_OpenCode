/** The shell's loading screen (WEB-01): shown while a page or the shared app loads. */
// The one file, not the package's index: the shell's first load needs nothing else of packages/ui
import { Spinner } from '@nexgile/ui/loading-indicator'
import { useTranslation } from 'react-i18next'

export function LoadingScreen({ label }: { label?: string }) {
  const { t } = useTranslation()
  return (
    <div role="status" aria-live="polite" className="flex h-full flex-col items-center justify-center gap-3 font-sans text-foreground/50">
      <Spinner className="text-lg" />
      <p className="text-label-sm">{label ?? t('web.shell.loading')}</p>
    </div>
  )
}
