/** The days of a request: what each law says, by when the person has to hear that it came, and the last working day for the answer. */
import { useTexts } from '../../state/console.tsx'
import { dayIn } from '../../ui/time.ts'
import { lawName, type ListedRequest } from '../words.ts'

export function DuesList({ dues, heard, send, due }: Pick<ListedRequest, 'dues' | 'heard' | 'send' | 'due'>) {
  const { t, language } = useTexts()
  return (
    <ul role="list" className="mt-1 space-y-0.5 text-secondary">
      {dues.map(({ law, place, due: day }) => (
        <li key={law ?? ''}>{law === null ? t('requests.days.own', { day: dayIn(language, day) }) : t('requests.days.law', { law: lawName(t, law), day: dayIn(language, day), place: place ?? '' })}</li>
      ))}
      {heard !== null && <li>{t('requests.days.heard', { day: dayIn(language, heard) })}</li>}
      {send !== due && <li>{t('requests.days.send', { day: dayIn(language, send) })}</li>}
    </ul>
  )
}
