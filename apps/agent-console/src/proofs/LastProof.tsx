/** On the page of a database or an index: what the last check of everything has found, and the way to it. */
import { useAnswer, useTexts } from '../state/console.tsx'
import { isAtWork, STATES, TONES } from '../systems/check/words.ts'
import { Link } from '../ui/Link.tsx'
import { KnownPart } from '../ui/Page.tsx'
import { Pill } from '../ui/Pill.tsx'
import { longDateIn } from '../ui/time.ts'
import { type ProofKind, proofPath } from './address.ts'
import { countsOf } from './words.ts'

export interface LastProofProps {
  area: string
  kind: ProofKind
  name: string
}

export function LastProof({ area, kind, name }: LastProofProps) {
  const { t, language } = useTexts()
  const known = useAnswer('proofs.look', { params: { area, kind, name } })
  const { last = null, timeZone } = known.data ?? {}
  const counts = countsOf(last?.now?.results ?? [])
  return (
    <section aria-labelledby="last-proof" className="space-y-2 rounded-lg border bg-paper p-4 text-label">
      <h2 id="last-proof" className="text-title">
        {t('proofs.last.title')}
      </h2>
      <KnownPart known={known} isSecond>
        <p className="text-secondary">{last === null ? t('proofs.last.never') : isAtWork(last) ? t('proofs.last.atWork') : t('proofs.last.on', { day: longDateIn(language, Date.parse(last.endedAt ?? last.at), timeZone) })}</p>
        {last !== null && last.now !== null && (
          <ul aria-label={t('connections.check.howMany')} className="flex flex-wrap gap-2">
            {STATES.filter((one) => counts[one] > 0).map((one) => (
              <li key={one}>
                <Pill tone={TONES[one]}>{t(`proofs.state.${one}.count`, { count: counts[one] })}</Pill>
              </li>
            ))}
          </ul>
        )}
      </KnownPart>
      <p>
        <Link to={proofPath(area, kind, name)} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
          {t(last === null ? 'proofs.last.do' : 'proofs.last.look')}
        </Link>
      </p>
    </section>
  )
}
