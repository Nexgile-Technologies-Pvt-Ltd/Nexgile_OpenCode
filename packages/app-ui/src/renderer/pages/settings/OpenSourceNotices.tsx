/**
 * Settings → App → About → Open-source notices (DSK-14, #441): opens the folder of licences and notices
 * that ships with the desktop app (LICENSE, NOTICE, TRADEMARK.md, THIRD_PARTY_LICENSES.txt, Electron's
 * and Chromium's licences). When the folder cannot be opened (no file manager), the error text shows
 * under the button.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { SettingsCardContent, SettingsRow } from '@/components/settings'

const ERROR_ID = 'open-source-notices-error'

export function OpenSourceNotices() {
  const { t } = useTranslation()
  const [error, setError] = useState('')
  const [opening, setOpening] = useState(false)

  const show = async () => {
    setOpening(true)
    setError('')
    try {
      setError(await window.electronAPI.openNotices())
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setOpening(false)
    }
  }

  return (
    <>
      <SettingsRow label={t('settings.about.notices')} description={t('settings.about.noticesDesc')}>
        <Button
          variant="secondary"
          size="md"
          data-testid="open-source-notices-show"
          aria-describedby={error ? ERROR_ID : undefined}
          disabled={opening}
          onClick={() => void show()}
        >
          {t('settings.about.noticesShow')}
        </Button>
      </SettingsRow>
      {error && (
        <SettingsCardContent>
          <p id={ERROR_ID} role="alert" data-testid="open-source-notices-error" className="text-label-sm text-destructive whitespace-normal break-words">
            {error}
          </p>
        </SettingsCardContent>
      )}
    </>
  )
}
