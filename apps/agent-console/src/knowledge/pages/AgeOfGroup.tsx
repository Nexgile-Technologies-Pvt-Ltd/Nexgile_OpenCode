/** How much newer documents count more in several knowledge bases that are searched as one (KNW-9): each base by its own settings, or one for all of them that somebody tries and keeps. */
import { useId } from 'react'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { useSaw } from '../../ui/use-saw.ts'
import type { Answer } from '../../api/client.ts'
import { type Age, ageOf, ageText, daysTogether, isSameAge, writtenAge, type WrittenAge, wrongAge } from '../age.ts'
import type { BaseInGroups } from '../together.ts'
import { quotedList } from '../words.ts'
import { AgeFields } from './AgeFields.tsx'
import { Refused } from './Refused.tsx'

interface AgeOfGroupProps {
  area: string
  /** With their titles. */
  bases: readonly BaseInGroups[]
  known: Shown<Answer<'knowledge_groups.days'>>
  /** Null: nobody has moved the slider, and each base counts it as its settings say. */
  written: WrittenAge | null
  onChange(written: WrittenAge | null): void
}

export function AgeOfGroup({ area, bases, known, written, onChange }: AgeOfGroupProps) {
  const { t } = useTexts()
  const id = useId()
  const all = known.data?.bases ?? []
  const counting = all.filter(({ age }) => age !== null)
  const isAlike = all.every(({ age }) => isSameAge(age, all[0]!.age))
  const wrong = written ? wrongAge(written) : undefined
  return (
    <section aria-labelledby={id} className="rounded-lg border bg-paper p-4">
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('bases.age')}
      </h2>
      <AgeFields
        named={id}
        written={written ?? writtenAge(counting[0]?.age ?? null)}
        wrong={wrong}
        days={known.data && daysTogether(all)}
        asIs={written === null && !isAlike ? t('bases.age.each', { count: all.length, number: counting.length }) : undefined}
        onChange={onChange}
      />
      {written && known.data && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {wrong === undefined && <KeepForAll area={area} bases={bases} known={known} age={ageOf(written)} onKept={() => onChange(null)} />}
          <Button onClick={() => onChange(null)}>{t('bases.age.each.back')}</Button>
        </div>
      )}
    </section>
  )
}

function KeepForAll({ area, bases, known, age, onKept }: { area: string; bases: readonly BaseInGroups[]; known: AgeOfGroupProps['known']; age: Age | null; onKept(): void }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const all = known.data!.bases
  const saw = useSaw(all)
  const titleOf = (id: string): string => visible(bases.find((base) => base.id === id)?.title ?? id)
  const toChange = (of: typeof all) => of.filter((base) => base.seen !== null && !isSameAge(base.age, age))
  const count = toChange(all).length
  if (count === 0) return null
  // what the dialog lists and what goes out is how they were when it opened
  const mine = toChange(saw.saw)
  const notMine = saw.saw.filter((base) => base.seen === null && !isSameAge(base.age, age))
  return (
    <ReasonDialog
      label={t('bases.age.keep', { count })}
      look="main"
      title={t('bases.age.keep', { count: mine.length })}
      confirm={t('bases.how.keep.go')}
      reasonLabel={null}
      // one after the other: what is so already stays as it is, so whoever sends it once more changes only the rest
      onOpen={saw.open}
      send={() => saw.send(async (bases) => {
        for (const base of toChange(bases)) await client('knowledge_bases.set_settings', { params: { area, base: base.id }, body: { age, seen: base.seen! } })
      })}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => count === 0}
      said={() => t('bases.age.kept', { count: mine.length })}
      onDone={() => {
        onKept()
        void known.refresh()
      }}
      goesAway
    >
      <ul className="list-disc space-y-1 ps-5 text-label">
        {mine.map((base) => (
          <li key={base.id} className="wrap-anywhere">
            {t('bases.how.fromTo', { setting: titleOf(base.id), before: ageText(texts, base.age), after: ageText(texts, age) })}
          </li>
        ))}
      </ul>
      {notMine.length > 0 && <p className="text-label">{t('bases.age.keep.others', { bases: quotedList(texts, notMine.map((base) => titleOf(base.id))) })}</p>}
      <p className="text-label">{t('bases.age.keep.more')}</p>
    </ReasonDialog>
  )
}
