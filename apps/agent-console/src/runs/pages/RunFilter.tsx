/**
 * The filter above the runs: one button for each thing that can be asked for, which says what is asked for now. It is a list of the browser
 * under the words that everybody sees, so a keyboard, a phone and a screen reader know it.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { dayIn } from '../../ui/time.ts'
import { ANY_MODEL, ENDED, type Field, type Filter, type HAS, isMore, LAST, PROOFS, withFields, withPart, withTime } from '../filter.ts'
import { centreWords, type Choices, errorWords, fieldWords, STATE_CHOICES, timeWords } from '../find-words.ts'
import { amountIn, lengthIn } from '../lengths.ts'

type Part = Exclude<Field, 'last' | 'from' | 'to' | 'search'>
/** These stand there always, in this order; the others when they are asked for, or after a person has added them. */
const ALWAYS = ['agent', 'state', 'longerThanMs', 'model', 'tool'] as const satisfies readonly Part[]
const MORE = ['workflow', 'package', 'release', 'who', 'startedBy', 'dearerThanUsd', 'error', 'proof', 'has', 'costCentre', 'tag', 'endedWithinHours'] as const satisfies readonly Part[]
const LENGTHS = [1_000, 5_000, 10_000, 30_000, 60_000, 300_000, 3_600_000]
const AMOUNTS = ['0.01', '0.05', '0.1', '0.5', '1', '10']
/** In a list of choices: the person writes it. */
const OTHER = 'other'
const SEPARATOR = '\n'

export interface RunFilterProps {
  filter: Filter
  choices: Choices | undefined
  /** What there is to choose from in `has`. */
  has: ReadonlyArray<(typeof HAS)[number]>
  timeZone: string
  onFilter(filter: Filter): void
}

type Written = 'time' | 'longerThanMs' | 'dearerThanUsd'

export function RunFilter({ filter, choices, has, timeZone, onFilter }: RunFilterProps) {
  const texts = useTexts()
  const { t } = texts
  /** What the person has added, and has not chosen anything for yet. */
  const [added, setAdded] = useState<readonly Part[]>([])
  const [writes, setWrites] = useState<Written | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const chip = (field: string): HTMLElement | null => box.current?.querySelector(`[data-field="${field}"]`) ?? null
  const last = added.at(-1)
  useEffect(() => {
    if (last !== undefined) chip(last)?.focus()
  }, [added])
  const others = MORE.filter((field) =>
    field === 'package' ? filter.workflow === undefined && filter.agent === undefined && filter.tool === undefined
    // most areas have none
    : field !== 'costCentre' || filter.costCentre !== undefined || (choices?.costCentres?.length ?? 0) > 0)
  const shown: readonly Part[] = [...ALWAYS, ...others.filter((field) => filter[field] !== undefined || added.includes(field))]
  const missing = others.filter((field) => !shown.includes(field))
  const written = (next: Filter): void => {
    const field = writes!
    setWrites(null)
    onFilter(next)
    chip(field)?.focus()
  }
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
        {shown.map((field) => (
          <PartChip key={field} field={field} filter={filter} choices={choices} has={has} onFilter={onFilter} onWrite={() => setWrites(field as Written)} />
        ))}
        {missing.length > 0 && <Adding fields={missing} onAdd={(field) => setAdded([...added, field])} />}
        {isMore(filter) && (
          <Button className="min-h-8 underline underline-offset-2" onClick={() => {
            setAdded([])
            onFilter(withTime({}, filter))
            chip('time')?.focus()
          }}>
            {t('runs.find.clear')}
          </Button>
        )}
      </div>
      {writes !== null && (
        <Writing key={writes} onBack={() => {
          setWrites(null)
          chip(writes)?.focus()
        }}>
          {writes === 'time' ? <Days filter={filter} onFilter={written} /> : writes === 'longerThanMs' ? <Longer filter={filter} onFilter={written} /> : <Dearer filter={filter} onFilter={written} />}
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
  field: Part
  onWrite(): void
}

function PartChip({ field, filter, choices, has, onFilter, onWrite }: PartChipProps) {
  const texts = useTexts()
  const { t } = texts
  const label = t(`runs.find.${field}` as TextKey)
  const isOfPackage = field === 'workflow' || field === 'agent' || field === 'tool'
  const own = filter[field]
  const words = own === undefined ? t('runs.find.all', { what: label }) : field === 'longerThanMs' || field === 'dearerThanUsd' ? fieldWords(texts, field, own, filter, choices) : t('runs.find.one', { what: label, one: fieldWords(texts, field, own, filter, choices) })
  const value = own === undefined ? '' : isOfPackage ? `${filter.package ?? ''}${SEPARATOR}${own}` : own
  const choose = (next: string): void => {
    if (next.trim() === OTHER) return onWrite()
    if (!isOfPackage) return onFilter(withFields(filter, { [field]: next }))
    const [name = '', id = ''] = next.split(SEPARATOR)
    onFilter(withPart(filter, field, next === '' ? null : { package: name, id }))
  }
  const groups = optionsOf(texts, field, choices, has)
  const isKnown = own === undefined || groups.some(({ options }) => options.some((option) => option.value === value))
  const isWritten = field === 'longerThanMs' || field === 'dearerThanUsd'
  return (
    <Chip field={field} label={label} words={words} isSet={own !== undefined} value={value} onChoose={choose}>
      <option value="">{t('runs.find.any')}</option>
      {/* an address can ask for what no run of this time has */}
      {!isKnown && <option value={value}>{fieldWords(texts, field, own, filter, choices)}</option>}
      {groups.map(({ name, options }) => {
        const all = options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.words}
          </option>
        ))
        return name === null ? all : <optgroup key={name} label={name}>{all}</optgroup>
      })}
      {isWritten && <option value={`${OTHER} `}>{t(`runs.find.${field}.other`)}</option>}
    </Chip>
  )
}

interface Group {
  name: string | null
  options: Array<{ value: string; words: string }>
}

function optionsOf(texts: ReturnType<typeof useTexts>, field: Part, choices: Choices | undefined, has: RunFilterProps['has']): Group[] {
  const { t, language } = texts
  const flat = (options: Group['options']): Group[] => [{ name: null, options }]
  const packages = choices?.packages ?? []
  switch (field) {
    case 'workflow': case 'agent': case 'tool': {
      const list = (['workflow', 'agent', 'tool'] as const).find((one) => one === field)!
      const groups = packages.map((pack) => ({ name: visible(pack.title ?? pack.id), options: pack[`${list}s`].map(({ id, title }) => ({ value: `${pack.id}${SEPARATOR}${id}`, words: visible(title ?? id) })) })).filter(({ options }) => options.length > 0)
      return groups.length === 1 ? flat(groups[0]!.options) : groups
    }
    case 'release': return packages.map((pack) => ({ name: visible(pack.title ?? pack.id), options: pack.releases.map(({ id, version }) => ({ value: id, words: version })) }))
    case 'package': return flat(packages.map(({ id, title }) => ({ value: id, words: visible(title ?? id) })))
    case 'state': return flat(STATE_CHOICES.map(([value, name]) => ({ value, words: t(name) })))
    case 'who': return flat((choices?.who ?? []).map(({ id, kind, name }) => ({ value: id, words: `${visible(name ?? t('runs.find.who.gone'))}${kind === 'api' ? ` (${t('runs.find.who.key')})` : ''}` })))
    case 'startedBy': return flat((choices?.startedBy ?? []).map((one) => ({ value: one, words: t(`runs.find.by.${one}` as TextKey) })))
    case 'model': return flat([{ value: ANY_MODEL, words: t('runs.find.model.any') }, ...(choices?.models ?? []).map((one) => ({ value: one, words: visible(one) }))])
    case 'longerThanMs': return flat(LENGTHS.map((ms) => ({ value: String(ms), words: lengthIn(language, ms) })))
    case 'dearerThanUsd': return flat(AMOUNTS.map((usd) => ({ value: usd, words: amountIn(language, usd) })))
    case 'error': return flat((choices?.errors ?? []).map((code) => ({ value: code, words: errorWords(texts, code) })))
    case 'proof': return flat(PROOFS.map((proof) => ({ value: proof, words: t(`runs.find.proof.${proof}`) })))
    case 'has': return flat(has.map((one) => ({ value: one, words: t(`runs.find.has.${one}`) })))
    case 'costCentre': return flat((choices?.costCentres ?? []).map((one) => ({ value: one.id, words: centreWords(texts, one) })))
    case 'tag': return flat((choices?.tags ?? []).map((tag) => ({ value: tag, words: visible(tag) })))
    case 'endedWithinHours': return flat(ENDED.map((hours) => ({ value: hours, words: t(hours === '24' ? 'runs.list.ended.day' : 'runs.list.ended.week') })))
  }
}

/** The button for what does not stand there yet. */
function Adding({ fields, onAdd }: { fields: readonly Part[]; onAdd(field: Part): void }) {
  const { t } = useTexts()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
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
      <ul id={id} hidden={!isOpen} className="absolute start-0 top-full z-20 mt-1 max-h-96 w-56 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border bg-floating py-1 shadow-elev-2">
        {fields.map((field) => (
          <li key={field}>
            <button type="button" className="block min-h-9 w-full px-3 py-1.5 text-start text-label pointer-coarse:min-h-11 hover:bg-fill-hover" onClick={() => {
              setOpen(false)
              onAdd(field)
            }}>
              {t(`runs.find.${field}` as TextKey)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Writing({ onBack, children }: { onBack(): void; children: ReactNode }) {
  return (
    <div className="mt-3" onKeyDown={(event) => {
      if (event.key === 'Escape') onBack()
    }}>
      {children}
    </div>
  )
}

interface WrittenProps {
  filter: Filter
  onFilter(filter: Filter): void
}

function Days({ filter, onFilter }: WrittenProps) {
  const { t, language } = useTexts()
  const [problem, setProblem] = useState<string | null>(null)
  const id = useId()
  const first = (at: string | undefined): string => (at?.length === 10 ? at : '')
  const send = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const [from, to] = [String(form.get('from')), String(form.get('to'))]
    if (from === '' && to === '') return setProblem(t('runs.find.days.none'))
    if (from !== '' && to !== '' && from > to) return setProblem(t('runs.find.days.order', { from: dayIn(language, from), to: dayIn(language, to) }))
    onFilter(withTime(filter, { ...(from && { from }), ...(to && { to }) }))
  }
  return (
    <form onSubmit={send} className="flex flex-wrap items-end gap-3 text-label" aria-describedby={problem ? id : undefined}>
      {(['from', 'to'] as const).map((name) => (
        <label key={name}>
          <span className="mb-1 block text-secondary">{t(name === 'from' ? 'agents.cost.from' : 'agents.cost.to')}</span>
          <input type="date" name={name} autoFocus={name === 'from'} defaultValue={first(filter[name])} className={FIELD} />
        </label>
      ))}
      <Button type="submit">{t('runs.find.show')}</Button>
      <Problem id={id}>{problem}</Problem>
    </form>
  )
}

const Problem = ({ id, children }: { id: string; children: string | null }) => (
  <p id={id} role="alert" className="basis-full font-medium text-destructive empty:hidden">
    {children}
  </p>
)

/** A number as people write it, with a comma or with a point. Null: it is none. */
const numberIn = (text: string): number | null => {
  const written = text.trim().replace(',', '.')
  return /^\d{1,9}(?:\.\d{1,6})?$/.test(written) ? Number(written) : null
}

function Longer({ filter, onFilter }: WrittenProps) {
  const { t } = useTexts()
  return <OneNumber label={t('runs.find.longerThanMs.seconds')} first={filter.longerThanMs === undefined ? '' : String(Number(filter.longerThanMs) / 1000)} onNumber={(seconds) => onFilter(withFields(filter, { longerThanMs: String(Math.round(seconds * 1000)) }))} />
}

function Dearer({ filter, onFilter }: WrittenProps) {
  const { t } = useTexts()
  return <OneNumber label={t('runs.find.dearerThanUsd.usd')} first={filter.dearerThanUsd ?? ''} onNumber={(usd) => onFilter(withFields(filter, { dearerThanUsd: usd.toFixed(6).replace(/\.?0+$/, '') }))} />
}

function OneNumber({ label, first, onNumber }: { label: string; first: string; onNumber(value: number): void }) {
  const { t, language } = useTexts()
  const id = useId()
  const [problem, setProblem] = useState<string | null>(null)
  const send = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const value = numberIn(String(new FormData(event.currentTarget).get('value')))
    if (value === null) return setProblem(t('runs.find.noNumber', { example: new Intl.NumberFormat(language).format(2.5) }))
    onNumber(value)
  }
  return (
    <form onSubmit={send} className="flex flex-wrap items-end gap-3 text-label">
      <label>
        <span className="mb-1 block text-secondary">{label}</span>
        <input name="value" inputMode="decimal" autoComplete="off" autoFocus defaultValue={language === 'de' ? first.replace('.', ',') : first} aria-invalid={problem !== null} aria-describedby={problem ? id : undefined} className={FIELD} />
      </label>
      <Button type="submit">{t('runs.find.show')}</Button>
      <Problem id={id}>{problem}</Problem>
    </form>
  )
}

