/** KNW-2: where something goes: the folders and pages of a place, or the requirements (KNW-3), one of which is chosen, with a search over their names. */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Folder } from 'lucide-react'
import { ListSearch } from '../components/ListSearch'
import { SkeletonRows } from '../components/parts'

export interface PlaceOption {
  /** The top has this one: `TOP`. */
  value: string
  name: string
  /** Where it is, from the top. */
  path: readonly string[]
  /** 1 at the top. */
  level: number
  isPage: boolean
  /** Why it cannot be chosen, in words; null: it can. */
  note: string | null
}
export const TOP = 'top'

/** Those whose name, or what is above them, has the words. */
export const optionsNamed = (options: readonly PlaceOption[], words: string): PlaceOption[] => {
  const asked = words.toLowerCase()
  return options.filter(({ name, path }) => [...path, name].join(' ').toLowerCase().includes(asked))
}

export function PlaceChoice({ typed, onTyped, options, topNote, isSearching = false, hasFailed = false, chosen, onChoose, busy, findLabel, children }: {
  typed: string
  onTyped(typed: string): void
  /** Those that show, without the top. */
  options: readonly PlaceOption[]
  topNote: string | null
  /** More of them are being asked for. */
  isSearching?: boolean
  hasFailed?: boolean
  /** Undefined: nothing is chosen. */
  chosen: string | undefined
  onChoose(value: string | undefined): void
  busy: boolean
  findLabel: string
  /** What stands between the search and the places. */
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const id = useId()
  const words = typed.trim()
  const option = ({ value, name, path, level, isPage, note }: PlaceOption) => {
    const Icon = isPage ? FileText : Folder
    return (
      <label key={value} className={`flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-label-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${note ? 'opacity-60' : 'hover:bg-hover'}`} style={{ paddingInlineStart: `${(words === '' ? level : 1) * 0.75}rem` }}>
        <input type="radio" name={`${id}-to`} checked={chosen === value} disabled={note !== null || busy} onChange={() => onChoose(value)} data-knowledge-move-to={value} />
        {value !== TOP && <Icon aria-hidden="true" className="size-4 shrink-0 text-accent" />}
        <span className="min-w-0 wrap-anywhere">{words === '' ? name : [...path, name].join(' / ')}</span>
        {note && <span className="shrink-0 text-muted-foreground">{note}</span>}
      </label>
    )
  }
  return (
    <>
      <div className="[&_input]:h-9 [&_input]:rounded-md [&_input]:border-border pointer-coarse:[&_input]:h-11">
        <ListSearch
          aria-label={findLabel}
          placeholder={findLabel}
          value={typed}
          maxLength={120}
          onChange={(event) => {
            onTyped(event.target.value)
            // what is chosen is always in sight
            onChoose(undefined)
          }}
        />
      </div>
      {children}
      <fieldset className="flex min-w-0 flex-col gap-0.5" aria-busy={isSearching} data-knowledge-move-places={options.length}>
        <legend className="sr-only">{t('specs.knowledge.folders.chooseWhere')}</legend>
        {words === '' && option({ value: TOP, name: t('specs.knowledge.folders.top'), path: [], level: 1, isPage: false, note: topNote })}
        {options.map(option)}
        {isSearching && <SkeletonRows rows={2} label={t('specs.knowledge.search.searching')} />}
        {words !== '' && !isSearching && !hasFailed && options.length === 0 && <p role="status" className="text-label-sm text-muted-foreground">{t('specs.knowledge.tree.nothingFound')}</p>}
      </fieldset>
    </>
  )
}
