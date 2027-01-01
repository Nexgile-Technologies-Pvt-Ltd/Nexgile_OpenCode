/** Chooses an entry of the map by its name while somebody types (CMP-4). */
import { useCallback, useId } from 'react'
import { entryName, kindWord } from '../../studio/ontology/entry-name'
import type { MapCalls } from '../../studio/ontology/map-calls'
import type { MapItem, MapKey, MapKind } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { LABEL } from '../../studio/ontology/parts'
import { ALL, type CompanyFilters } from '../place'
import { Combo } from '../../shell/Combo'
import { folded } from '../../shell/find-words'

const SHOWN = 20
/** The service finds words anywhere in an entry, the riskiest first. Of so many the ones with the word in their name come first here. */
const LOOKED_AT = 50

/** 0: it is called that, or begins with it. Then the word is somewhere in its name, then in its id, and then somewhere else in the entry. */
function rankOf(item: MapItem, words: string): number {
  const [name, id, wanted] = [folded(entryName(item)), folded(item.id), folded(words)]
  return name.startsWith(wanted) ? 0 : name.includes(wanted) ? 1 : id.includes(wanted) ? 2 : 3
}

export interface EntryComboProps {
  id: string
  /** Of the list, and of the field where no label stands beside it. */
  label: string
  /** The ids of what is said about the field. */
  describedBy?: string | undefined
  kinds: readonly MapKind[]
  value: MapKey | null
  /** What the chosen entry is called, where the page knows it. */
  title: string | null
  calls: Pick<MapCalls<CompanyFilters>, 'list'>
  disabled: boolean
  isWrong?: boolean | undefined
  /** `item`: the chosen entry as the list has it. */
  onChange(key: MapKey | null, title: string, item?: MapItem): void
}

/** The field alone, for a place that has a label already. */
export function EntryCombo({ id, label, describedBy, kinds, value, title, calls, disabled, isWrong, onChange }: EntryComboProps) {
  const t = useMapText()
  const names = kinds.join(' ')
  const find = useCallback(async (search: string) => {
    const lists = await Promise.all(names.split(' ').map((kind) => calls.list({ ...ALL, kind: kind as MapKind, search }, { limit: LOOKED_AT })))
    return lists.flatMap(({ entries }) => entries).filter(({ state }) => state !== 'removed').map((item) => ({ item, rank: rankOf(item, search) })).sort((one, other) => one.rank - other.rank).slice(0, SHOWN).map(({ item }) => item)
  }, [calls, names])
  return (
    <Combo
      id={id} label={label} describedBy={describedBy} placeholder={t('companyMap.write.pick')} none={t('companyMap.write.pickNone')} failed={t('companyMap.write.pickFailed')} value={value === null ? '' : (title ?? value.id)} picked={value?.id ?? ''} disabled={disabled} isWrong={isWrong} find={find} keyOf={(item) => item.id}
      optionOf={(item) => <><span className="font-medium">{entryName(item)}</span> <span className="text-secondary">{kinds.length > 1 ? kindWord(t, item.kind) : item.id}</span></>}
      onChoose={(item) => (item === null ? onChange(null, '') : onChange({ kind: item.kind, id: item.id }, entryName(item), item))}
    />
  )
}

export interface EntryPickerProps extends Omit<EntryComboProps, 'id' | 'describedBy'> {
  name: string
  hint?: string
}

export function EntryPicker({ name, hint, ...combo }: EntryPickerProps) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1" data-entry-picker={name}>
      <label htmlFor={id} className={LABEL}>{combo.label}</label>
      <EntryCombo {...combo} id={id} describedBy={hint && `${id}-hint`} />
      {hint && <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>}
    </div>
  )
}
