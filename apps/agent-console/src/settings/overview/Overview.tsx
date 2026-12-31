/** What stands above the list of the changes of an area (SEE-6, #2199, docs/agents/audit-overview.md): their numbers, what is worth a look, and the seal. */
import { useRef } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { visible } from '../../ui/outside.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { settingName } from '../words.ts'
import { type Asked, FILTERS, type Overview as Numbered, pathToChanges, timeQuery, whichQuery } from './asked.ts'
import { Charts } from './Charts.tsx'
import { FILTER_PILL, Numbers } from './Numbers.tsx'
import { SealCard, useSeal } from './SealCard.tsx'
import { daysIn, numberIn, RESULT_NAMES } from './words.ts'
import { useLooks, WorthALook } from './WorthALook.tsx'

const EVERY_MS = 60_000

/** What was known stays until the answer to a new question is there, so that a press on a part does not take the part away from under the finger. */
function useKept<T>(known: Shown<T>): Shown<T> {
  const last = useRef<Shown<T>>(known)
  if (known.data !== undefined || known.error) last.current = known
  return last.current === known ? known : { ...last.current, refresh: known.refresh }
}

export const useNumbers = (area: string, asked: Asked): Shown<Numbered> => useKept(useAnswer('changes.overview', { params: { area }, query: { ...timeQuery(asked), ...whichQuery(asked) } }, { every: EVERY_MS }))

/** What the page is asked for beside its time, in words. The name of a person comes with the answer. */
export function useFilterWords(asked: Asked, person: Numbered['person'] | undefined): Array<{ name: (typeof FILTERS)[number]; words: string }> {
  const texts = useTexts()
  const { t } = texts
  const words = {
    search: () => t('changes.over.only.search', { search: visible(asked.search) }),
    name: () => settingName(texts, asked.name),
    person: () => (person?.id === asked.person && person.name !== null ? visible(person.name) : t('shell.somebody')),
    result: () => (asked.result === '' ? '' : t(RESULT_NAMES[asked.result])),
  }
  return FILTERS.filter((name) => asked[name] !== '').map((name) => ({ name, words: words[name]() }))
}

const toList = (): void => {
  const heading = document.getElementById('changes-all')
  heading?.focus()
  heading?.scrollIntoView({ block: 'start' })
}
/** After a link has drawn the list anew. */
const toListSoon = (): void => void setTimeout(toList)

export function Overview({ area, me, asked, known }: { area: AreaOfMe; me: string; asked: Asked; known: Shown<Numbered> }) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const looks = useKept(useLooks(area.id, asked))
  const seal = useSeal(area.id)
  const { data } = known
  const filters = useFilterWords(asked, data?.person)
  const go = (next: Partial<Asked>): void => address.go(pathToChanges(area.id, asked, next))
  useHeard(() => (data ? `${daysIn(texts, data.from, data.to)}: ${numberIn(texts, data.sums.all)} ${t('changes.over.all', { count: data.sums.all })}` : null), { when: JSON.stringify([data?.from, data?.to, whichQuery(asked)]) })
  return (
    <div className="mb-8 grid max-w-6xl min-w-0 gap-3" data-overview="">
      {filters.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-label" data-filters="">
          <span>{t('changes.over.only')}</span>
          {filters.map(({ name, words }) => (
            <button key={name} type="button" onClick={() => go({ [name]: '' })} aria-label={t('changes.over.only.remove', { name: words })} className={`${FILTER_PILL} max-w-full gap-1.5`}>
              <span className="truncate">{words}</span>
              <span aria-hidden>×</span>
            </button>
          ))}
          <button type="button" onClick={() => go({ search: '', name: '', person: '', result: '' })} className="min-h-7 underline underline-offset-2 pointer-coarse:min-h-11">{t('changes.over.only.all')}</button>
        </div>
      )}
      <KnownPart known={known} isSecond>
        {data && (
          <>
            <Numbers overview={data} asked={asked} onFilter={go} />
            {data.sums.all > 0 && <Charts overview={data} asked={asked} onFilter={go} />}
          </>
        )}
      </KnownPart>
      <div className="grid min-w-0 items-start gap-3 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <WorthALook area={area} me={me} asked={asked} known={looks} onList={toListSoon} />
        <SealCard area={area.id} timeZone={data?.timeZone ?? 'UTC'} known={seal} onList={toList} />
      </div>
    </div>
  )
}
