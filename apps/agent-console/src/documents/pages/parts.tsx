/** What the pages about documents share. */
import { ApiError } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { ButtonLink } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { dayIn } from '../../ui/time.ts'
import { type ApprovedDocument, casesIn, refusalOf } from '../form.ts'

/** Why it was not done, and what the person can do now. `error` is null when no answer came. */
/** `error` is null when no answer came to a question that changes nothing. */
export function Refused({ error, area, connection }: { error: ApiError | null; area: string; connection: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const words = refusalOf(error?.reason ?? null)
  if (error === null) return <Notice kind="bad">{t('documents.refused.noAnswer')}</Notice>
  if (words === null) return <ErrorNotice error={error} />
  return (
    <Notice kind="bad" title={t(words)}>
      {error.reason === 'needs_access' && (
        // the page of the Runtime on which a person agrees, and the way back to here
        <ButtonLink className="mt-2" href={`${address.base}connect?${new URLSearchParams({ area, connection, to: address.here() })}`}>
          {t('documents.connect')}
        </ButtonLink>
      )}
    </Notice>
  )
}

/** Whether agents decide with it now. */
export function StateLine({ page: { state, from, until } }: { page: Pick<ApprovedDocument, 'state' | 'from' | 'until'> }) {
  const { t, language } = useTexts()
  return <p className={state === 'used' ? 'text-label' : 'text-label font-medium'}>{t(`documents.state.${state}`, { from: dayIn(language, from), until: dayIn(language, until) })}</p>
}

/** For which cases it holds, by whom and when it was approved, and the note. */
export function About({ page: { holdsFor, approvedBy, approvedAt, owner, version, note } }: { page: ApprovedDocument }) {
  const { t, language } = useTexts()
  const cases = casesIn(holdsFor)
  return (
    <>
      <p className="text-label break-words text-secondary">
        {t('documents.owner', { owner })} · {t('documents.version', { version: visible(version) })} · {t('documents.approvedBy', { who: visible(approvedBy.name ?? approvedBy.id), day: dayIn(language, approvedAt.slice(0, 10)) })}
      </p>
      <p className="text-label break-words text-secondary">{cases === '' ? t('documents.everywhere') : t('documents.holdsFor', { cases: visible(cases) })}</p>
      {note !== null && <p className="text-label break-words whitespace-pre-wrap">{visible(note)}</p>}
    </>
  )
}
