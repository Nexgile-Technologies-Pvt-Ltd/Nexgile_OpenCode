import { useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import { Page } from '../ui/Page.tsx'

/** What the other tab says in which somebody signed in again: the first one goes on. */
export function SignedInAgain() {
  const { t } = useTexts()
  return (
    <Page title={t('shell.signedInAgain')}>
      <p className="mb-6">{t('shell.signedInAgain.more')}</p>
      <Link to="" className="underline">
        {t('shell.toStart')}
      </Link>
    </Page>
  )
}
