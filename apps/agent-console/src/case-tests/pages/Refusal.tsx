/** Why nothing came of a step, in the words of the page, or that nobody knows it yet. */
import type { ApiError } from '../../api/client.ts'
import { useTexts } from '../../state/console.tsx'
import type { Lost } from '../../state/lost.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Failure } from '../../ui/ReasonDialog.tsx'
import { refusalOf } from '../words.ts'

export function Refusal({ error }: { error: ApiError }) {
  const texts = useTexts()
  const said = refusalOf(texts, error)
  if (said === null && error.fields.length === 0) return <ErrorWords error={error} />
  return (
    <Notice kind="bad" title={said?.text ?? texts.t('caseTests.error.not_usable')}>
      {said?.more && <bdi className="block wrap-anywhere">{visible(said.more)}</bdi>}
      {said === null && (
        // the Runtime says what is wrong with a value, and it speaks English
        <ul lang="en" className="mt-1 list-disc space-y-1 ps-5">
          {error.fields.map(({ message }, index) => (
            <li key={index} className="wrap-anywhere">{visible(message)}</li>
          ))}
        </ul>
      )}
    </Notice>
  )
}

/** After a request of the page itself. `at`: when it heard last what holds. */
export const Failed = ({ failure, at }: { failure: ApiError | Lost; at: number | null }) => ('since' in failure ? <NoAnswer text="caseTests.unsure" at={at} lost={failure} /> : <Refusal error={failure} />)

/** The same in a dialog. */
export function FailedStep({ failure: { error, isHeard } }: { failure: Failure }) {
  const { t } = useTexts()
  return error === null ? <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'caseTests.unsure')}</Notice> : <Refusal error={error} />
}
