/** What a search in several knowledge bases as one has found (KNW-8): the parts of all of them in one order. */
import { useId } from 'react'
import { useTexts } from '../../state/console.tsx'
import { msText, NOT_SORTED, wordIn } from '../testing.ts'
import type { FoundInGroup, SearchedAsOne } from '../together.ts'
import { quotedList } from '../words.ts'
import { Also, PartCard, PartList } from './FoundParts.tsx'
import type { OfGroup } from './TestAsOne.tsx'

interface FoundProps extends OfGroup {
  question: string
  found: SearchedAsOne
  onMarked(next: (now: SearchedAsOne) => SearchedAsOne): void
}
const keyOf = ({ base, document, number }: Pick<FoundInGroup, 'base' | 'document' | 'number'>): string => `${base} ${number} ${document.name}`

export function FoundAsOne({ area, bases, timeZone, question, found, onMarked }: FoundProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const { parts, alike, more } = found
  const known = new Map(bases.map((base) => [base.id, base]))
  const asked = new Map(found.bases.map((base) => [base.id, base]))
  const titleOf = (base: string): string => asked.get(base)?.title ?? known.get(base)?.title ?? base
  const notSorted = wordIn(NOT_SORTED, found.notSorted, 'bases.test.notSorted.away')
  const list = (all: readonly FoundInGroup[], from: number) => (
    <PartList>
      {all.map((part, at) => {
        const version = asked.get(part.base)?.version ?? 0
        return (
          <PartCard
            key={keyOf(part)}
            area={area.id}
            // which version answers now is not known here, so the way to the document names the one that was searched
            base={{ id: part.base, inUse: -1, timeZone, mayMark: version > 0 && known.get(part.base)?.mayChange === true }}
            bases={[titleOf(part.base), ...part.alsoInBases.map(({ base }) => titleOf(base))]}
            question={question}
            version={version}
            part={part}
            place={from + at}
            onMarked={(is) => {
              const marked = (one: FoundInGroup): FoundInGroup => (keyOf(one) === keyOf(part) ? { ...one, is } : one)
              onMarked((now) => ({ ...now, parts: now.parts.map(marked), alike: now.alike.map(marked) }))
            }}
          />
        )
      })}
    </PartList>
  )
  return (
    <section aria-labelledby={id}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={id} className="text-label-lg font-semibold">
          {t('bases.together.found')}
        </h2>
        <p className="text-label text-secondary">{parts.length === 0 ? t('bases.test.nothing') : t('bases.together.found.count', { shown: parts.length, count: found.found, time: msText(texts, found.ms) })}</p>
      </div>
      {found.onlyOwn.length > 0 && <p className="mb-3 text-label text-secondary">{t('bases.onlyOwn', { sources: quotedList(texts, found.onlyOwn) })}</p>}
      {notSorted && <p className="mb-3 text-label font-medium">{t(notSorted)}</p>}
      {parts.length === 0 ? <p className="text-label text-secondary">{t('bases.together.nothing')}</p> : list(parts, 1)}
      {more && <p className="mt-3 text-label text-secondary">{t('bases.test.more', { count: parts.length })}</p>}
      {alike.length > 0 && (
        <Also text={t('bases.test.alike', { count: alike.length })} label={t('bases.test.show', { count: alike.length })}>
          {list(alike, parts.length + 1)}
        </Also>
      )}
    </section>
  )
}
