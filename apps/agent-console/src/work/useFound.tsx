/** Agents and forms are few in most areas, and stand there all at once. A longer list has a search in what stands on it: a list of links, or of boxes to tick in a form. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { LookFor } from '@nexgile/ui/look-for'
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
  /** The name of the field. Left out: it says that it finds something in this list, whose name stands above it. */
  label?: TextKey
  /** Reads out how many fit, with `count`. */
  said?: TextKey
}

/** Those that fit, and the field. Null: the list is short. */
export function useFound<One>(all: readonly One[], { textsOf, label = 'shell.list.find', said = 'shell.list.found' }: Options<One>): { found: One[]; field: ReactNode } {
  const { t } = useTexts()
  const id = useId()
  const [search, setSearch] = useState('')
  const isLong = useIsLong(all.length > FEW)
  const words = lookedFor(search.trim())
  const found = all.filter((one) => textsOf(one).some((text) => lookedFor(text ?? '').includes(words)))
  useHeard(() => (words === '' ? null : t(said, { count: found.length })), { when: `${words} ${found.length}`, isAnswer: true })
  const field = isLong ? (
    <div className="max-w-md">
      <label htmlFor={id} className="mb-1 block text-label text-secondary">
        {t(label)}
      </label>
      {/* Enter finds nothing more, and would send the form around it */}
      <LookFor id={id} maxLength={200} value={search} onLook={setSearch} onKeyDown={(event) => void (event.key === 'Enter' && event.preventDefault())} className={FIELD} />
    </div>
  ) : null
  return { found, field }
}
