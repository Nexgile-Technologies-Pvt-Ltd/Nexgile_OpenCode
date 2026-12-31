/** The field "Search as" on the pages where somebody tests a search (KBS-5, KNW-8). */
import { useRef, useState } from 'react'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import type { SearchAs } from '../testing.ts'

/** So many people are in the list at once. In a larger area somebody looks for one by a part of the name. */
const PEOPLE_SHOWN = 100

interface Props {
  area: string
  /** Of several bases that are searched as one: one of them, for the names of the people. */
  base: string
  isOneOfMany?: boolean
  may: { search: boolean; set: boolean }
  me: string
}

/** As whom somebody searches: as themselves, as an agent does that works for nobody, or as another person. */
export function SearchAsField({ chosen, onChoose, ...of }: Props & { chosen: SearchAs; onChoose(as: SearchAs): void }) {
  const { t } = useTexts()
  const value = typeof chosen === 'string' ? chosen : `person:${chosen.person}`
  return (
    <label className="min-w-0 basis-48 text-label max-sm:grow">
      <span className="mb-1 block font-medium">{t('bases.test.as')}</span>
      {of.may.set ? (
        <AsOther {...of} value={value} onChoose={onChoose} />
      ) : (
        <select value={value} onChange={(event) => onChoose(event.target.value as 'me' | 'nobody')} className={FIELD}>
          <option value="me">{t('bases.test.as.me')}</option>
          <option value="nobody">{t('bases.test.as.nobody')}</option>
        </select>
      )}
    </label>
  )
}

/** The owner and an administrator see what somebody else finds. The record of the area names them. */
function AsOther({ area, base, isOneOfMany = false, may, me, value, onChoose }: Props & { value: string; onChoose(as: SearchAs): void }) {
  const { t } = useTexts()
  const [search, setSearch] = useState('')
  const known = useAnswer('knowledge_bases.people', { params: { area, base }, query: { limit: PEOPLE_SHOWN, ...(search.trim() !== '' && { search: search.trim() }) } })
  const last = useRef<Array<{ id: string; name: string; maySearch: boolean }>>([])
  if (known.data) last.current = known.data.people
  const isMany = useRef(false)
  isMany.current ||= last.current.length >= PEOPLE_SHOWN
  const [name, setName] = useState('')
  const people = last.current.filter(({ id }) => id !== me)
  const chosenId = value.startsWith('person:') ? value.slice('person:'.length) : null
  return (
    <>
      {isMany.current && <input type="search" value={search} maxLength={200} aria-label={t('bases.test.as.find')} placeholder={t('bases.test.as.find')} onChange={(event) => setSearch(event.target.value)} className={`${FIELD} mb-1`} />}
      <select
        value={value}
        onChange={({ target }) => {
          const next = target.value
          setName(target.selectedOptions[0]?.text ?? '')
          onChoose(next === 'me' || next === 'nobody' ? next : { person: next.slice('person:'.length) })
        }}
        className={FIELD}
      >
        {may.search && <option value="me">{t('bases.test.as.me')}</option>}
        <option value="nobody">{t('bases.test.as.nobody')}</option>
        {/* somebody whom the list does not show just now stays chosen */}
        {chosenId !== null && !people.some(({ id }) => id === chosenId) && <option value={value}>{name || visible(chosenId)}</option>}
        {people.map((one) => (
          <option key={one.id} value={`person:${one.id}`}>
            {one.maySearch || isOneOfMany ? visible(one.name) : t('bases.test.as.mayNot', { name: visible(one.name) })}
          </option>
        ))}
      </select>
    </>
  )
}
