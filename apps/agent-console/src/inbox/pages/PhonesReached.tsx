/** Which telephones this reaches (docs/agents/telephone-numbers.md), below the values: in which country each of them is, and where its number is from. */
import { useTexts } from '../../state/console.tsx'
import { phonesInWords } from '../phones.ts'
import type { Approval } from '../words.ts'

export interface PhonesReachedProps {
  view: Pick<Approval, 'phones' | 'inputFields'>
}

export function PhonesReached({ view }: PhonesReachedProps) {
  const texts = useTexts()
  return (
    <ul aria-label={texts.t('inbox.phone.title')} className="mt-2 space-y-1 text-label text-secondary">
      {phonesInWords(texts, view).map((line) => (
        <li key={line} className="break-words">
          {line}
        </li>
      ))}
    </ul>
  )
}
