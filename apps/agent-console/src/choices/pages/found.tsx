/** A long list of choices: a field finds one by a part of its name, its key or its address, and only so many stand below it. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { type ReactNode, useId, useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Said } from '../../ui/Voice.tsx'
import type { LeadsTo } from '../chosen.ts'

/** More of them do not stand on one screen. */
const FEW = 10
const MOST_SHOWN = 50

interface Findable {
  key: string
  title: string
  leadsTo: LeadsTo | null
}
const fits = ({ key, title, leadsTo }: Findable, search: string): boolean => [key, title, leadsTo?.connection, leadsTo?.host].some((text) => lookedFor(text ?? '').includes(search))

export interface Found<One> {
  isLong: boolean
  shown: readonly One[]
  /** Null: the list is short. */
  field: ReactNode
  /** What stands below a long list: how many more there are, or that nothing fits. Whoever does not see the list hears it. */
  more: ReactNode
}

/** `name`: what people call what is chosen, for the name of the field. */
export function useFound<One extends Findable>(all: readonly One[], name: string, isOff = false): Found<One> {
  const { t } = useTexts()
  const id = useId()
  const [search, setSearch] = useState('')
  const isLong = all.length > FEW
  const found = isLong ? all.filter((one) => fits(one, lookedFor(search.trim()))) : all
  const shown = found.slice(0, MOST_SHOWN)
  return {
    isLong, shown,
    field: isLong ? (
      <div className="mb-2 max-w-md">
        <label htmlFor={id} className="sr-only">{t('choices.search', { name })}</label>
        <input id={id} type="search" value={search} placeholder={t('choices.search.short')} maxLength={200} disabled={isOff} onChange={(event) => setSearch(event.target.value)} className={FIELD} />
      </div>
    ) : null,
    more: isLong ? (
      <Said className="mt-1 text-label text-secondary">
        {found.length === 0 ? t('choices.search.nothing') : found.length > shown.length ? t('choices.search.more', { count: found.length - shown.length }) : null}
      </Said>
    ) : null,
  }
}
