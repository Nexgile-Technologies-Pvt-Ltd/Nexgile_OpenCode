/** An approval, or a question: an email says only the number. */
import { useState } from 'react'
import { ApprovalPage } from './ApprovalPage.tsx'
import type { InboxPlace } from './parts.tsx'
import { QuestionPage } from './QuestionPage.tsx'

export function One({ place, id }: { place: InboxPlace; id: string }) {
  const [isQuestion, setQuestion] = useState(false)
  return isQuestion ? <QuestionPage place={place} id={id} /> : <ApprovalPage place={place} id={id} onNone={() => setQuestion(true)} />
}
