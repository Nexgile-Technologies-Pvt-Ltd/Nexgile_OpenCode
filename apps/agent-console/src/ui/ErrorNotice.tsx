import type { ApiError } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { useTexts } from '../state/console.tsx'
import { Notice } from './Notice.tsx'

const WORDS: Record<string, TextKey> = {
  not_found: 'shell.error.notFound',
  forbidden: 'shell.error.forbidden',
  conflict: 'shell.error.conflict',
  not_signed_in: 'shell.error.notSignedIn',
  too_large: 'shell.error.tooLarge',
  too_large_on_the_way: 'shell.error.tooLargeOnTheWay',
}

/** Why the Runtime said no, and the number under which its log has more. */
export function ErrorNotice({ error }: { error: Pick<ApiError, 'code' | 'requestId'> }) {
  const { t } = useTexts()
  return (
    <div role="alert">
      <Notice kind="bad" title={t(WORDS[error.code] ?? 'shell.error.other')}>
        {error.requestId && <p className="break-all text-secondary">{t('shell.error.number', { number: error.requestId })}</p>}
      </Notice>
    </div>
  )
}
