/** What draws the words of an agent and reads them out comes beside the page of a talk, while the messages are on their way: a start has no room for it. */
import { useEffect, useState } from 'react'
import { visible } from '../../ui/outside.ts'
import type { AnswerTextProps } from './AnswerText.tsx'

type Reader = typeof import('./AnswerText.tsx')
let loaded: Reader | null = null
/** One that did not come is asked for again with the next answer. */
export const answerReader = async (): Promise<Reader> => (loaded ??= await import('./AnswerText.tsx'))
void answerReader().catch(() => undefined)

export function LaterAnswerText(props: AnswerTextProps) {
  const [reader, setReader] = useState(loaded)
  const [isMissing, setMissing] = useState(false)
  useEffect(() => {
    if (!reader) answerReader().then(setReader, () => setMissing(true))
  }, [props.text])
  if (reader) return <reader.AnswerText {...props} />
  // its room is there already. When it never comes, every word stands there as it was written
  return <p dir="auto" className={`whitespace-pre-wrap wrap-anywhere ${isMissing ? '' : 'invisible'}`}>{visible(props.text)}</p>
}
