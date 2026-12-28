/** Agents and forms are few in most areas, and stand there all at once. A longer list has a search in what stands on it. */
import { useId, useState, type ReactNode } from 'react'
import type { TextKey } from '../i18n/index.ts'
import { useTexts } from '../state/console.tsx'
import { FIELD } from '../ui/field.ts'
import { useIsLong } from '../ui/ListForm.tsx'
import { useHeard } from '../ui/Voice.tsx'

/** More than these do not stand on one screen. */
export const FEW = 10

interface Options<One> {
  textsOf(one: One): ReadonlyArray<string | null>
  /** The name of the field. */
  label: TextKey
  /** Reads out how many fit, with `count`. */
  said: TextKey
}

/** Those that fit, and the field. Null: the list is short. */
export function useFound<One>(all: readonly One[], { textsOf, label, said }: Options<One>): { found: One[]; field: ReactNode } {
  const { t, language } = useTexts()
  const id = useId()
  const [search, setSearch] = useState('')
  const isLong = useIsLong(all.length > FEW)
  const words = search.trim().toLocaleLowerCase(language)
  const found = all.filter((one) => textsOf(one).some((text) => text?.toLocaleLowerCase(language).includes(words)))
  useHeard(() => (words === '' ? null : t(said, { count: found.length })), { when: `${words} ${found.length}`, isAnswer: true })
  const field = isLong ? (
    <div className="max-w-md">
      <label htmlFor={id} className="mb-1 block text-label text-secondary">
        {t(label)}
      </label>
      <input id={id} type="search" maxLength={200} value={search} onChange={(event) => setSearch(event.target.value)} className={FIELD} />
    </div>
  ) : null
  return { found, field }
}
