import { useTranslation } from 'react-i18next'
import { Download, ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { filesAreHere } from '@/lib/file-place'

interface OpenOutsideButtonProps {
  filePath: string
  onOpenExternal: (path: string) => void
  /** What opens the file on the desktop: its own app, or the default browser for a page. */
  opens?: 'system' | 'browser'
  testId?: string
}

/**
 * The way out for a file the app does not show itself, or shows only as a preview. On the desktop the system opens it; in
 * a browser the file is on the cloud runner and the same call downloads it, so the button says so.
 */
export function OpenOutsideButton({ filePath, onOpenExternal, opens = 'system', testId }: OpenOutsideButtonProps) {
  const { t } = useTranslation()
  if (!filesAreHere()) {
    return (
      <Button type="button" variant="secondary" size="md" onClick={() => onOpenExternal(filePath)} data-testid={testId}>
        <Download className="size-3.5" aria-hidden="true" />
        {t('web.files.download')}
      </Button>
    )
  }
  return (
    <Button type="button" variant="secondary" size="md" onClick={() => onOpenExternal(filePath)} data-testid={testId}>
      <ExternalLink className="size-3.5" aria-hidden="true" />
      {opens === 'browser' ? t('deliverables.openInBrowser') : t('deliverables.openInSystemApp')}
    </Button>
  )
}
