/**
 * The filter above the runs: one button for each thing that can be asked for, which says what is asked for now. It is a list of the browser
 * under the words that everybody sees, so a keyboard, a phone and a screen reader know it.
 */
import { useListRoom } from '@nexgile/ui/use-list-room'
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { choiceKey } from '../../choices/chosen.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { ANY_MODEL, ENDED, type Filter, FOUND_SEVERITIES, type HAS, isMore, isNot, LAST, MARKS, NEGATABLE, type Negatable, NONE, PROOFS, STATES, valuesOf, withFields, withPart, withTime } from '../filter.ts'
import { centreWords, type Choices, choiceWords, errorWords, fieldsOf, isAsked, numberIn, type Part, partName, partWords, STATE_CHOICES, timeWords, valueWords } from '../find-words.ts'
import { amountIn, lengthIn } from '../lengths.ts'
import { Days, Documents, type Group, Ids, Numbers, NUMBERS, type OfNumbers, Several, With } from './FilterForms.tsx'

/** These stand there always, in this order; the others when they are asked for, or after a person has added them. */
const ALWAYS = ['agent', 'state', 'longerThanMs', 'model', 'tool'] as const satisfies readonly Part[]
const MORE = [
  'tokens', 'firstWordOverMs', 'dearerThanUsd', 'moreThinkingThan', 'conversation', 'case', 'document', 'has', 'channel', 'language', 'mark', 'score', 'severity', 'rule', 'choice', 'workflow', 'package', 'release', 'who', 'startedBy', 'error', 'proof', 'costCentre', 'tag', 'endedWithinHours',
] as const satisfies readonly Part[]
/** Whoever has only a role of a package sees none of it, so nothing is found by it either. */
const HIDDEN: ReadonlySet<Part> = new Set(['mark', 'score', 'severity', 'rule', 'costCentre', 'tag', 'document'])
/** Numbers that people ask for often: everything over one of them, and under it for a score. */
const USUAL = {
  longerThanMs: ['1000', '5000', '10000', '30000', '60000', '300000', '3600000'], dearerThanUsd: ['0.01', '0.05', '0.1', '0.5', '1', '10'], tokens: ['1000', '4000', '10000', '50000', '200000'], moreThinkingThan: ['500', '2000', '10000'],
  firstWordOverMs: ['1000', '2000', '5000', '10000'], score: ['2', '3', '4'],
} as const satisfies Record<OfNumbers, readonly string[]>
/** In a list of choices: the person writes it, or ticks several. What stands there of it now has the same word without the space. */
const OTHER = 'other'
const SEPARATOR = '\n'

const isNumbers = (part: Part | 'time'): part is OfNumbers => Object.hasOwn(NUMBERS, part)
const isNegatable = (part: Part | 'time'): part is Negatable => (NEGATABLE as readonly string[]).includes(part)
/** Of a pair, the field that a number of the list goes into. */
const fieldOf = (part: OfNumbers) => (part === 'tokens' ? 'moreTokensThan' : part === 'score' ? 'scoreTo' : part)

export interface RunFilterProps {
  filter: Filter
  choices: Choices | undefined
  /** What there is to choose from in `has`. */
  has: ReadonlyArray<(typeof HAS)[number]>
  /** False for whoever has only a role that a package names. */
  seesAll: boolean
  timeZone: string
  onFilter(filter: Filter): void
}

export function RunFilter({ filter, choices, has, seesAll, timeZone, onFilter }: RunFilterProps) {
  const texts = useTexts()
  const { t } = texts
  /** What the person has added, and has not chosen anything for yet. */
  const [added, setAdded] = useState<readonly Part[]>([])
  const [writes, setWrites] = useState<Part | 'time' | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const chip = (part: string): HTMLElement | null => box.current?.querySelector(`[data-field="${part}"]`) ?? null
  const last = added.at(-1)
  useEffect(() => {
    if (last !== undefined) chip(last)?.focus()
  }, [added])
  const others = MORE.filter((part) =>
    part === 'package' ? isNot(filter, 'package') || valuesOf(filter, 'package').length > 1 || (filter.workflow === undefined && filter.agent === undefined && filter.tool === undefined)
    // most areas have none
    : part === 'costCentre' ? filter.costCentre !== undefined || (seesAll && (choices?.costCentres?.length ?? 0) > 0)
    : part === 'choice' ? filter.choice !== undefined || (choices?.choices.length ?? 0) > 0
    : seesAll || !HIDDEN.has(part) || isAsked(filter, part))
  const shown: readonly Part[] = [...ALWAYS, ...others.filter((part) => isAsked(filter, part) || added.includes(part))]
  const missing = others.filter((part) => !shown.includes(part))
  const back = (): void => {
    const part = writes!
    setWrites(null)
    chip(part)?.focus()
  }
  const form = { filter, onFilter: (next: Filter): void => {
    onFilter(next)
    back()
  }, onBack: back }
  return (
    <div ref={box} role="group" aria-label={t('runs.find.filter')} className="min-w-0 flex-[999_1_36rem]">
      <div className="flex flex-wrap items-center gap-2">
        <Chip field="time" label={t('runs.find.time')} words={timeWords(texts, filter, timeZone)} isSet={false} value={filter.last ?? (filter.from ?? filter.to ? OTHER : '')} onChoose={(value) => (value.trim() === OTHER ? setWrites('time') : onFilter(withTime(filter, value ? { last: value } : {})))}>
          {LAST.map((one) => (
            <option key={one} value={one}>
              {t(`runs.find.last.${one}` as TextKey)}
            </option>
          ))}
          <option value="">{t('runs.find.always')}</option>
          <option value={OTHER}>{filter.from ?? filter.to ? timeWords(texts, filter, timeZone) : t('runs.find.days')}</option>
          {(filter.from ?? filter.to) && <option value={`${OTHER} `}>{t('runs.find.days.others')}</option>}
        </Chip>
        {shown.map((part) => (
          <PartChip key={part} part={part} filter={filter} choices={choices} has={has} onFilter={onFilter} onWrite={() => setWrites(part)} />
        ))}
        {missing.length > 0 && <Adding parts={missing} onAdd={(part) => setAdded([...added, part])} />}
        {isMore(filter) && (
          <Button className="min-h-8 underline underline-offset-2" onClick={() => {
            setAdded([])
            setWrites(null)
            onFilter(withTime({}, filter))
            chip('time')?.focus()
          }}>
            {t('runs.find.clear')}
          </Button>
        )}
      </div>
      {writes !== null && (
        <Writing key={writes} label={writes === 'time' ? t('runs.find.time') : partName(texts, writes)} onBack={back}>
          {writes === 'time' ? <Days {...form} />
            : isNumbers(writes) ? <Numbers part={writes} {...form} />
            : writes === 'has' ? <With has={has} {...form} />
            : writes === 'document' ? <Documents {...form} />
            : writes === 'conversation' || writes === 'case' ? <Ids part={writes} {...form} />
            : isNegatable(writes) && <Several part={writes} groups={severalOf(texts, writes, choices, has)} choices={choices} {...form} />}
        </Writing>
      )}
    </div>
  )
}

interface ChipProps {
  field: string
  label: string
  /** What is asked for, with what it is. */
  words: string
  isSet: boolean
  value: string
  onChoose(value: string): void
  children: ReactNode
}

function Chip({ field, label, words, isSet, value, onChoose, children }: ChipProps) {
  return (
    <span className={`relative inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border px-3 text-label pointer-coarse:min-h-11 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--focus-ring) ${isSet ? 'border-accent bg-accent-tint font-medium' : 'border-control bg-paper'}`}>
      <span aria-hidden className="min-w-0 truncate">
        {words}
      </span>
      <span aria-hidden className="shrink-0 text-[0.65em] text-secondary">
        ▼
      </span>
      {/* the list of the browser lies over the words, and has their size */}
      <select data-field={field} aria-label={label} value={value} onChange={(event) => onChoose(event.target.value)} className="absolute inset-0 w-full cursor-pointer appearance-none rounded-full opacity-0">
        {children}
      </select>
    </span>
  )
}

interface PartChipProps extends Pick<RunFilterProps, 'filter' | 'choices' | 'has' | 'onFilter'> {
  part: Part
  onWrite(): void
}

function PartChip({ part, filter, choices, has, onFilter, onWrite }: PartChipProps) {
  const texts = useTexts()
  const { t } = texts
  const label = partName(texts, part)
  const isSet = isAsked(filter, part)
  const isOfPackage = part === 'workflow' || part === 'agent' || part === 'tool'
  const groups = optionsOf(texts, part, choices, has)
  /** The one that is chosen in the list. Null: it asks for more than one of its lines can say. */
  const one = ((): string | null => {
    if (!isSet) return ''
    if (isNumbers(part)) return fieldsOf(part).every((field) => (field === fieldOf(part)) === (filter[field] !== undefined)) ? filter[fieldOf(part)]! : null
    const [value = '', ...more] = part === 'state' ? [filter.state] : valuesOf(filter, part)
    if (more.length > 0 || isNot(filter, part) || value.startsWith('-') && part === 'has') return null
    return isOfPackage ? (value.includes('/') ? value.replace('/', SEPARATOR) : `${filter.package ?? ''}${SEPARATOR}${value}`) : value
  })()
  const isKnown = one === '' || groups.some(({ options }) => options.some((option) => option.value === one))
  const words = isSet ? partWords(texts, part, filter, choices) : t('runs.find.all', { what: label })
  const choose = (next: string): void => {
    if (next.trim() === OTHER) return onWrite()
    if (isOfPackage) {
      const [name = '', id = ''] = next.split(SEPARATOR)
      return onFilter(withPart(filter, part, next === '' ? null : { package: name, id }))
    }
    const none = Object.fromEntries(fieldsOf(part).map((field) => [field, undefined]))
    const not = valuesOf(filter, 'not').filter((field) => field !== part).join()
    onFilter(withFields(filter, { ...none, not, [isNumbers(part) ? fieldOf(part) : part]: next }))
  }
  const other = isNumbers(part) ? t(part === 'longerThanMs' || part === 'dearerThanUsd' ? `runs.find.${part}.other` : 'runs.find.numbers.other') : part === 'conversation' || part === 'case' || part === 'document' ? t(`runs.find.${part}.write`) : part === 'has' ? t('runs.find.has.other') : isNegatable(part) ? t('runs.find.several') : null
  return (
    <Chip field={part} label={label} words={words} isSet={isSet} value={isKnown ? one! : OTHER} onChoose={choose}>
      <option value="">{t('runs.find.any')}</option>
      {/* several of them, or what an address can ask for and no run of this time has */}
      {!isKnown && <option value={OTHER}>{words}</option>}
      {groups.map(({ name, options }) => {
        const all = options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.words}
          </option>
        ))
        return name === null ? all : <optgroup key={name} label={name}>{all}</optgroup>
      })}
      {other !== null && <option value={`${OTHER} `}>{other}</option>}
    </Chip>
  )
}

/** What the list of the browser offers. */
function optionsOf(texts: ReturnType<typeof useTexts>, part: Part, choices: Choices | undefined, has: RunFilterProps['has']): Group[] {
  const { t, language } = texts
  const flat = (options: Group['options']): Group[] => [{ name: null, options }]
  const packages = choices?.packages ?? []
  const each = (values: readonly string[]): Group[] => flat(values.map((value) => ({ value, words: valueWords(texts, part as Negatable, value, {}, choices) })))
  const over = (value: string, shown: string) => ({ value, words: t('runs.find.over', { value: shown }) })
  switch (part) {
    case 'workflow': case 'agent': case 'tool': {
      const list = (['workflow', 'agent', 'tool'] as const).find((one) => one === part)!
      const groups = packages.map((pack) => ({ name: visible(pack.title ?? pack.id), options: pack[`${list}s`].map(({ id, title }) => ({ value: `${pack.id}${SEPARATOR}${id}`, words: visible(title ?? id) })) })).filter(({ options }) => options.length > 0)
      return groups.length === 1 ? flat(groups[0]!.options) : groups
    }
    case 'release': return packages.map((pack) => ({ name: visible(pack.title ?? pack.id), options: pack.releases.map(({ id, version }) => ({ value: id, words: version })) }))
    case 'choice': {
      const groups = [...Map.groupBy(choices?.choices ?? [], (one) => one.package)].map(([id, all]) => ({ name: visible(packages.find((pack) => pack.id === id)?.title ?? id), options: all.map((one) => ({ value: choiceKey(one), words: choiceWords(texts, one) })) }))
      return groups.length === 1 ? flat(groups[0]!.options) : groups
    }
    case 'package': return flat(packages.map(({ id, title }) => ({ value: id, words: visible(title ?? id) })))
    case 'state': return flat(STATE_CHOICES.map(([value, name]) => ({ value, words: t(name) })))
    case 'who': return flat((choices?.who ?? []).map(({ id, kind, name }) => ({ value: id, words: `${visible(name ?? t('runs.find.who.gone'))}${kind === 'api' ? ` (${t('runs.find.who.key')})` : ''}` })))
    case 'startedBy': return each(choices?.startedBy ?? [])
    case 'model': return flat([{ value: ANY_MODEL, words: t('runs.find.model.any') }, ...(choices?.models ?? []).map((one) => ({ value: one, words: visible(one) }))])
    case 'longerThanMs': return flat(USUAL[part].map((ms) => ({ value: ms, words: lengthIn(language, Number(ms)) })))
    case 'firstWordOverMs': return flat(USUAL[part].map((ms) => over(ms, lengthIn(language, Number(ms)))))
    case 'dearerThanUsd': return flat(USUAL[part].map((usd) => ({ value: usd, words: amountIn(language, usd) })))
    case 'tokens': case 'moreThinkingThan': return flat(USUAL[part].map((count) => over(count, numberIn(language, Number(count)))))
    case 'score': return flat(USUAL[part].map((score) => ({ value: score, words: t('runs.find.score.to', { to: score }) })))
    case 'error': return flat((choices?.errors ?? []).map((code) => ({ value: code, words: errorWords(texts, code) })))
    case 'proof': return each(PROOFS)
    case 'has': return flat(has.map((one) => ({ value: one, words: t(`runs.find.has.${one}`) })))
    case 'costCentre': return flat((choices?.costCentres ?? []).map((one) => ({ value: one.id, words: centreWords(texts, one) })))
    case 'tag': return each(choices?.tags ?? [])
    case 'mark': return each(MARKS)
    case 'severity': return each(FOUND_SEVERITIES)
    case 'rule': return each(choices?.rules ?? [])
    case 'channel': return each([...(choices?.channels ?? []), NONE])
    case 'language': return each([...(choices?.languages ?? []), NONE])
    // nobody finds one by its number in a long list
    case 'conversation': case 'case': case 'document': return []
    case 'endedWithinHours': return flat(ENDED.map((hours) => ({ value: hours, words: t(hours === '24' ? 'runs.list.ended.day' : 'runs.list.ended.week') })))
  }
}

/** The same for ticks, where each state stands for itself, and a thing of a package says of which one it is. */
function severalOf(texts: ReturnType<typeof useTexts>, part: Negatable, choices: Choices | undefined, has: RunFilterProps['has']): Group[] {
  if (part === 'state') return [{ name: null, options: STATES.map((state) => ({ value: state, words: texts.t(`runs.state.${state}`) })) }]
  return optionsOf(texts, part, choices, has).map(({ name, options }) => ({ name, options: options.filter(({ value }) => part !== 'model' || value !== ANY_MODEL).map(({ value, words }) => ({ value: value.replace(SEPARATOR, '/'), words })) }))
}

/** The button for what does not stand there yet. */
function Adding({ parts, onAdd }: { parts: readonly Part[]; onAdd(part: Part): void }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  useListRoom(list, isOpen)
  useEffect(() => {
    if (!isOpen) return
    const away = (event: Event): void => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [isOpen])
  const close = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !isOpen) return
    event.stopPropagation()
    setOpen(false)
    box.current?.querySelector('button')?.focus()
  }
  return (
    <div ref={box} className="relative" onKeyDown={close}>
      <button type="button" aria-expanded={isOpen} aria-controls={id} onClick={() => setOpen(!isOpen)} className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-control bg-paper px-3 text-label font-medium pointer-coarse:min-h-11 hover:bg-fill-hover">
        <span aria-hidden>+</span>
        {t('runs.find.add')}
      </button>
      {/* without a place of its own in the row of Tab: Firefox would stop at the list, because it scrolls, and only then at its first entry */}
      <ul ref={list} id={id} tabIndex={-1} hidden={!isOpen} className="absolute start-0 top-full z-20 mt-1 max-h-96 w-56 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border bg-floating py-1 shadow-elev-2">
        {parts.map((part) => (
          <li key={part}>
            <button type="button" className="block min-h-9 w-full px-3 py-1.5 text-start text-label pointer-coarse:min-h-11 hover:bg-fill-hover" onClick={() => {
              setOpen(false)
              onAdd(part)
            }}>
              {partName(texts, part)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Writing({ label, onBack, children }: { label: string; onBack(): void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  // a form of ticks has no field that takes the focus by itself
  useEffect(() => {
    if (!box.current?.contains(document.activeElement)) box.current?.querySelector<HTMLElement>('input:checked, input, button')?.focus()
  }, [])
  return (
    <div ref={box} role="group" aria-label={label} className="mt-3" onKeyDown={(event) => {
      if (event.key === 'Escape') onBack()
    }}>
      {children}
    </div>
  )
}
