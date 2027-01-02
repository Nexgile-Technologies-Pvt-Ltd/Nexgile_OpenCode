/** The way to an account that is missing. */
import { useConsole, useTexts } from '../../state/console.tsx'
import { ButtonLink } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'

export interface ConnectProps {
  area: string
  connection: string
}

/** The run waits for the account of this person. The page of the Runtime on which they agree leads back to here. */
export function Connect({ area, connection }: ConnectProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  return (
    <Notice title={t('inbox.question.connect.why')}>
      <p>{t('inbox.question.connect.more')}</p>
      <ButtonLink look="main" className="mt-2" href={`${address.base}connect?${new URLSearchParams({ area, connection, to: address.here() })}`}>
        {t('inbox.question.connect.go')}
      </ButtonLink>
    </Notice>
  )
}
