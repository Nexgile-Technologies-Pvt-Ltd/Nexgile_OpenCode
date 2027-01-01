/** Fields that the Runtime has described, with their words: those that are needed or have a value at once, and the empty ones behind "More". */
import { type ReactNode, useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { Choices, Field, nameOfField } from '../../ui/PageField.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { chosenOf, type Draft, type Entry, type FormField, isShown, type Pair, YES } from '../form.ts'
import { choiceWords, type FormWords, hintIn, labelIn, OF_SERVICE } from '../words.ts'

export interface FieldsProps {
  fields: readonly FormField[]
  /** Of the fields around them: `aws`, or nothing. */
  place: string
  draft: Draft
  change(place: string, next: Partial<Pick<Draft, 'values' | 'pairs' | 'entries'>>): void
  /** What is wrong, by the place of the field. */
  wrong: ReadonlyMap<string, ReactNode>
  /** Behind the needed ones, in the same rows. */
  beside?: ReactNode
  /** What stands behind "More", in other words than for a service. */
  more?: string
  words?: FormWords
}
const placeIn = (place: string, name: string): string => (place === '' ? name : `${place}.${name}`)

/** Two in a row, where there is room. */
export const FormGrid = ({ children }: { children: ReactNode }) => (
  <div className="@container">
    <div className="grid grid-cols-[minmax(0,1fr)] items-end gap-4 @md:grid-cols-[repeat(2,minmax(0,1fr))]">{children}</div>
  </div>
)
/** One that needs the whole row. */
export const WHOLE_ROW = 'min-w-0 @md:col-span-2'

function hasValue({ values, pairs, entries = {} }: Draft, place: string): boolean {
  return (values[place] ?? '') !== '' || [pairs[place], entries[place]].some((all) => all !== undefined && all.length > 0)
}

export function Fields({ fields: all, place, draft, change, wrong, beside, more: aboutMore, words }: FieldsProps) {
  const { t } = useTexts()
  const standsAt = ({ name }: FormField) => words?.stands?.(placeIn(place, name), draft)
  const fields = all.filter((field) => standsAt(field) !== null || hasValue(draft, placeIn(place, field.name)))
  const filled = fields.filter((field) => !field.isRequired && hasValue(draft, placeIn(place, field.name))).map(({ name }) => name)
  // nothing that holds is hidden, and nothing moves while somebody writes behind "More"
  const [upFront, setUpFront] = useState<ReadonlySet<string>>(() => new Set(filled))
  const [isOpen, setOpen] = useState(false)
  if (!isOpen && filled.some((name) => !upFront.has(name))) setUpFront(new Set([...upFront, ...filled]))
  // one alone is what the form is about, such as the functions of a worker
  const isShownAtOnce = (field: FormField): boolean => field.isRequired || fields.length === 1 || upFront.has(field.name) || standsAt(field) === 'first'
  const [needed, more] = [fields.filter(isShownAtOnce), fields.filter((field) => !isShownAtOnce(field))]
  const isWrong = more.some(({ name }) => [...wrong.keys()].some((one) => one === placeIn(place, name) || one.startsWith(`${placeIn(place, name)}.`)))
  const shared = { place, draft, change, wrong, ...(words && { words }) }
  const list = (some: readonly FormField[]) => some.map((field) => <OneField key={placeIn(place, field.name)} field={field} {...shared} />)
  return (
    <div className="space-y-4">
      {(needed.length > 0 || beside) && (
        <FormGrid>
          {list(needed)}
          {beside}
        </FormGrid>
      )}
      {more.length > 0 && (
        <details open={isOpen || isWrong} onToggle={(event) => setOpen(event.currentTarget.open)}>
          <summary className="flex min-h-9 items-center gap-1 text-label font-medium underline underline-offset-2 pointer-coarse:min-h-11">{aboutMore ?? t(words?.more?.(place) ?? (place === '' ? 'connect.more.place' : 'connect.more'))}</summary>
          <div className="pt-3">
            <FormGrid>{list(more)}</FormGrid>
          </div>
        </details>
      )}
    </div>
  )
}

/** An address is longer than half a row, and so is what has to be said about some fields. */
const isWide = ({ type, name }: FormField): boolean => ['group', 'words', 'entries', 'list', 'long_text'].includes(type) || ['url', 'openapi', 'test_path', 'made_up', 'address', 'browser', 'programs'].includes(name)

/** `isShort`: its hint stands elsewhere, because the row has no room for it. `isHalf`: something stands beside it, also beside an address. */
export function OneField({ field, place, draft, change, wrong, words = OF_SERVICE, isShort = false, isHalf = false }: Omit<FieldsProps, 'fields' | 'beside' | 'more'> & { field: FormField; isShort?: boolean; isHalf?: boolean }) {
  const { t } = useTexts()
  const here = placeIn(place, field.name)
  const said = words.field(here)
  // a field that is newer than these words has the name that the settings file has for it
  const [name, hint] = [labelIn(t, said, field.name), hintIn(t, said)]
  const set = (value: string): void => change(here, { values: { ...draft.values, [here]: value } })
  const shared = { field: here, label: name, hint: isShort ? undefined : hint, error: wrong.get(here) ?? null }
  const value = draft.values[here] ?? ''
  const choiceName = (one: string): string => {
    const known = choiceWords(here, one)
    return known ? t(known) : visible(one)
  }
  const own = (() => {
    if (field.type === 'yes') return <Tick {...shared} isOn={isShown(draft, here)} set={(isOn) => set(isOn ? YES : '')} />
    if (field.type === 'group') {
      const isOn = field.isRequired || isShown(draft, here)
      const inside = <Fields fields={(field.fields ?? []) as readonly FormField[]} place={here} draft={draft} change={change} wrong={wrong} words={words} />
      // what is always there needs no box to tick
      if (field.isRequired) return inside
      return (
        <>
          <Tick {...shared} isOn={isOn} set={(is) => set(is ? YES : '')} />
          {isOn && <div className="mt-3 border-s-2 border-subtle ps-4">{inside}</div>}
        </>
      )
    }
    if (field.type === 'entries') return <Entries {...shared} fields={(field.fields ?? []) as readonly FormField[]} entries={draft.entries?.[here] ?? []} set={(entries) => change(here, { entries: { ...draft.entries, [here]: entries } })} words={words} place={here} />
    if (field.type === 'words') return <Pairs {...shared} pairs={draft.pairs[here] ?? []} set={(pairs) => change(here, { pairs: { ...draft.pairs, [here]: pairs } })} />
    return (
      <Field {...shared}>
        {(given) =>
          field.type === 'choice' ? (
            <select {...given} value={chosenOf(field, value === '' ? undefined : value)} onChange={(event) => set(event.target.value)}>
              {!field.isRequired && <option value="">{field.usual === undefined ? t(words.none?.(here) ?? 'connect.notAtAll') : t('connect.asUsual', { what: choiceName(String(field.usual)) })}</option>}
              {(field.choices ?? []).map((one) => (
                <option key={one} value={one}>
                  {choiceName(one)}
                </option>
              ))}
            </select>
          ) : field.type === 'list' ? (
            <LongText given={given} value={value} set={set} hasFile={false} isSecret={false} />
          ) : field.type === 'long_text' ? (
            <LongText given={given} value={value} set={set} longest={field.longest} hasFile={field.name === 'ca'} isSecret={false} />
          ) : (
            <input {...given} value={value} maxLength={field.type === 'number' ? 9 : field.longest} inputMode={field.type === 'number' ? 'numeric' : undefined} placeholder={field.usual === undefined ? undefined : t('connect.asUsual', { what: String(field.usual) })} spellCheck={false} autoComplete="off" autoCapitalize="none" onChange={(event) => set(event.target.value)} />
          )
        }
      </Field>
    )
  })()
  return <div className={isWide(field) && !isHalf ? WHOLE_ROW : 'min-w-0'}>{own}</div>
}

interface Shared {
  field: string
  label: string
  hint: string | undefined
  error: ReactNode
}

function Pairs({ pairs, set, ...shared }: Shared & { pairs: readonly Pair[]; set(pairs: Pair[]): void }) {
  const { t } = useTexts()
  const rows = pairs.length === 0 ? [{ name: '', value: '' }] : pairs
  const put = (at: number, next: Partial<Pair>): void => set(rows.map((row, index) => (index === at ? { ...row, ...next } : row)))
  return (
    <Choices {...shared}>
      <ul className="space-y-2">
        {rows.map((row, index) => {
          const number = String(index + 1)
          return (
            <li key={index} className="flex flex-wrap items-center gap-2">
              <input aria-label={t('connect.pair.name', { number })} aria-invalid={shared.error !== null} placeholder={t('connect.pair.name.short')} value={row.name} maxLength={200} spellCheck={false} autoComplete="off" autoCapitalize="none" onChange={(event) => put(index, { name: event.target.value })} className={`${FIELD} flex-1 basis-32`} />
              <input aria-label={t('connect.pair.value', { number })} placeholder={t('connect.pair.value.short')} value={row.value} maxLength={2000} spellCheck={false} autoComplete="off" autoCapitalize="none" onChange={(event) => put(index, { value: event.target.value })} className={`${FIELD} flex-[2] basis-40`} />
              {pairs.length > 0 && (
                <Button aria-label={t('connect.pair.remove.of', { number })} onClick={() => set(rows.filter((_, at) => at !== index))}>
                  {t('connect.pair.remove')}
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      <Button className="mt-2" disabled={rows.length >= 50} onClick={() => set([...rows, { name: '', value: '' }])}>
        {t('connect.pair.add')}
      </Button>
    </Choices>
  )
}

/** Things that a person names, such as the functions of a program, with the same fields for each. */
function Entries({ fields, entries, set, words, place, ...shared }: Shared & { fields: readonly FormField[]; entries: readonly Entry[]; set(entries: Entry[]): void; words: FormWords; place: string }) {
  const { t } = useTexts()
  const rows = entries.length === 0 ? [{ name: '', values: {} }] : entries
  const put = (at: number, next: Partial<Entry>): void => set(rows.map((row, index) => (index === at ? { ...row, ...next } : row)))
  return (
    <Choices {...shared}>
      <ul className="space-y-3">
        {rows.map((row, index) => {
          const number = String(index + 1)
          return (
            <li key={index} className="space-y-3 rounded-lg border border-subtle p-3">
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-0 flex-1 basis-40 text-label font-medium">
                  <span className="mb-1 block">{t(words.entry?.(place) ?? 'connect.entry.name', { number })}</span>
                  <input aria-invalid={shared.error !== null} value={row.name} maxLength={200} spellCheck={false} autoComplete="off" autoCapitalize="none" onChange={(event) => put(index, { name: event.target.value })} className={FIELD} />
                </label>
                {entries.length > 0 && (
                  <Button aria-label={t('connect.pair.remove.of', { number })} onClick={() => set(rows.filter((_, at) => at !== index))}>
                    {t('connect.pair.remove')}
                  </Button>
                )}
              </div>
              {fields.map((field) => (
                // nothing around it knows which row is wrong, so the sentence about it stands below all of them
                <OneField key={field.name} field={field} place="" draft={{ way: '', values: row.values, pairs: {}, test: false }} change={(_, { values }) => put(index, { values: values ?? row.values })} wrong={NOTHING_WRONG} words={{ ...words, field: (inside) => words.field(`${place}.${inside}`) }} />
              ))}
            </li>
          )
        })}
      </ul>
      <Button className="mt-2" disabled={rows.length >= 200} onClick={() => set([...rows, { name: '', values: {} }])}>
        {t('connect.pair.add')}
      </Button>
    </Choices>
  )
}
const NOTHING_WRONG: ReadonlyMap<string, ReactNode> = new Map()

/** More than one certificate with its key, and less than what the Runtime refuses to read. */
const LARGEST_FILE = 200_000

/** Several lines, typed or out of a file. The file is read here and goes nowhere by itself. `isSecret`: a key, which cannot stand in a field for a password; once it was sent, Ctrl+Z does not show it again. */
export function LongText({ given, value, set, longest = LARGEST_FILE, hasFile, isSecret }: { given: { id: string; className: string }; value: string; set(value: string): void; longest?: number | undefined; hasFile: boolean; isSecret: boolean }) {
  return (
    <>
      <textarea {...given} data-is-secret={isSecret ? '' : undefined} value={value} rows={Math.min(8, Math.max(2, value.split('\n').length))} maxLength={longest} spellCheck={false} autoComplete="off" autoCapitalize="none" dir="ltr" onChange={(event) => set(event.target.value)} className={`${given.className} font-mono text-mono-ui`} />
      {hasFile && <TextOfFile of={given.id} set={set} longest={longest} />}
    </>
  )
}

/** Takes the text of a file, and says when there is none in it. `of`: the id of the field that gets it. */
export function TextOfFile({ of, set, longest = LARGEST_FILE }: { of: string; set(text: string): void; longest?: number }) {
  const { t } = useTexts()
  const [problem, setProblem] = useState(false)
  const read = async (file: File | undefined): Promise<void> => {
    if (!file) return
    const text = file.size > longest ? null : await file.text().catch(() => null)
    // what is no text has these signs, such as a file for a program
    const isText = text !== null && !/[\0\uFFFD]/.test(text)
    setProblem(!isText)
    if (isText) set(text)
  }
  return (
    <>
      <label className="mt-1 block text-label text-secondary">
        <span className="me-2">{t('connect.file')}</span>
        <input type="file" aria-describedby={nameOfField(of)} className="max-w-full pointer-coarse:min-h-11" onChange={(event) => void read(event.target.files?.[0])} />
      </label>
      <div role="alert" className="text-label font-medium text-destructive empty:hidden">
        {problem && t('connect.file.noText')}
      </div>
    </>
  )
}
