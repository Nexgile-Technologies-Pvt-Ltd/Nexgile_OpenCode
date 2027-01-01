import { useTexts } from '../state/console.tsx'
import { Page } from '../ui/Page.tsx'
import { AsWhom } from '../ui/AsWhom.tsx'

/** For an address that leads nowhere, or to what this person may not see: both look the same. */
export function NoSuchPage() {
  const { t } = useTexts()
  return (
    <Page title={t('shell.noSuchPage')}>
      <p>{t('shell.noSuchPage.more')}</p>
      <AsWhom />
    </Page>
  )
}
