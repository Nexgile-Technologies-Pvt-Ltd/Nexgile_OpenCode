import { useTexts } from '../../state/console.tsx'
import { type WaitsFor, waitSentences } from '../waits.ts'

export function Waits({ waitsFor, moment }: { waitsFor: readonly WaitsFor[]; moment(at: string): string }) {
  const texts = useTexts()
  if (waitsFor.length === 0) return null
  return (
    <ul className="text-label">
      {waitSentences(texts, waitsFor, moment).map(({ id, text }) => (
        <li key={id} className="break-words">
          {text}
        </li>
      ))}
    </ul>
  )
}
