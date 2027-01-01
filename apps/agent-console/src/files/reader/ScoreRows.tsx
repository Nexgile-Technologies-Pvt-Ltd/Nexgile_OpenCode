/** How much of what stood on made-up pages was read right, one row for each kind of thing. */
import { useTexts } from '../../state/console.tsx'
import { kindsOf, type Score } from './known.ts'
import { percentOf } from './words.ts'

/** `isShort`: beside something else, only what the reader reaches. */
export function ScoreRows({ score, label, isShort = false }: { score: Score; label: string; isShort?: boolean }) {
  const { t, language } = useTexts()
  return (
    <table aria-label={label} className="w-full text-label">
      <tbody>
        {kindsOf(score).map(({ kind, right, all }) => (
          <tr key={kind} className="border-b last:border-b-0">
            <th scope="row" className="py-1.5 pe-3 text-start font-normal">
              {t(`reads.scored.${kind}`)}
              {!isShort && <span className="block text-secondary">{t(`reads.counted.${kind}`, { right: right.toLocaleString(language), all: all.toLocaleString(language) })}</span>}
            </th>
            <td className="py-1.5 text-end align-top font-semibold tabular-nums">{percentOf(language, right, all)}</td>
          </tr>
        ))}
        {(!isShort || score.madeUp > 0) && (
          <tr>
            <th scope="row" className="py-1.5 pe-3 text-start font-normal">
              {t('reads.madeUp')}
            </th>
            <td className={`py-1.5 text-end align-top font-semibold tabular-nums ${score.madeUp > 0 ? 'text-destructive' : ''}`}>{score.madeUp.toLocaleString(language)}</td>
          </tr>
        )}
      </tbody>
    </table>
  )
}
