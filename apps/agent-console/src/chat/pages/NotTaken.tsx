/** Why something of a conversation was not taken: the reason of the Runtime, or that no answer came. */
import type { ApiError } from '../../api/client.ts'
import { useTexts } from '../../state/console.tsx'
import { Lost } from '../../state/lost.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { refusalWords } from '../refusal.ts'

/** `at`: when the conversation was heard last. The page itself has to see that it was taken, and shows this no more then. */
export function NotTaken({ error, at }: { error: ApiError | Lost | null; at: number | null }) {
  const texts = useTexts()
  const words = error === null || error instanceof Lost ? null : refusalWords(texts, error)
  return (
    <div role="alert" className="empty:hidden">
      {error instanceof Lost ? <NoAnswer text="chat.unsure" at={at} lost={error} /> : words !== null ? <Notice kind="bad">{words}</Notice> : error && <ErrorWords error={error} />}
    </div>
  )
}
