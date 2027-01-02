/** What a person writes or ticks for one part of the filter, below its buttons: days, numbers, several values, or all but these. */
import { clearOf, isUnclear } from '@nexgile/agent-spec/answers'
import { lookedFor } from '@nexgile/agent-spec/signs'
import { LookFor } from '@nexgile/ui/look-for'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Segments } from '../../ui/Segments.tsx'
import { dayIn } from '../../ui/time.ts'
import { wholeNumberOf } from '../../ui/whole-number.ts'
import { type Field, type Filter, type HAS, isNot, MOST_VALUES, type Negatable, valuesOf, withFields, withTime, withValues } from '../filter.ts'
import { type Choices, partName, valueWords } from '../find-words.ts'

export interface FormProps {
  filter: Filter
  onFilter(filter: Filter): void
  /** Closes it, and leaves the filter as it is. */
  onBack(): void
}

/** Several things to choose from, under the name of what they belong to. */
export interface Group {
  name: string | null
  options: ReadonlyArray<{ value: string; words: string }>
}

const Problem = ({ id, children }: { id: string; children: string | null }) => (
  <p id={id} role="alert" className="basis-full font-medium text-destructive empty:hidden">
    {children}
  </p>
)

export function Days({ filter, onFilter }: FormProps) {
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

// --- Numbers --------------------------------------------------------------------------------------------------------------------------------

/** A number as it goes into the address, from how people write it. Null: it is none that fits. */
type Read = (written: string) => string | null
interface Unit {
  /** Of what stands in the address to what stands in the field. */
  shown(value: string): string
  read: Read
  /** For the sentence that says what a number looks like. */
  example: number
  /** `1.500` can be fifteen hundred of it, and one and a half. */
  asksAgain?: true
}
const POINT = /^\d{1,9}(?:[.,]\d{1,6})?$/
const decimal = (written: string): number | null => (POINT.test(written) ? Number(written.replace(',', '.')) : null)
const WHOLE: Unit = {
  shown: (value) => value, example: 4000,
  // 4,000 and 4.000 and 4 000 are the same number, written in three countries
  read: (written) => { const number = wholeNumberOf(written); return number === null || number >= 1e12 ? null : String(number) },
}
const SECONDS: Unit = {
  shown: (value) => clearOf(String(Number(value) / 1000)), example: 2.5, asksAgain: true,
  read: (written) => {
    const seconds = decimal(written)
    return seconds === null ? null : String(Math.round(seconds * 1000))
  },
}
const DOLLARS: Unit = { shown: clearOf, example: 2.5, asksAgain: true, read: (written) => decimal(written)?.toFixed(6).replace(/\.?0+$/, '') ?? null }
const SCORE: Unit = {
  shown: (value) => value, example: 3.5,
  read: (written) => {
    const score = decimal(written)
    return score === null || score < 1 || score > 5 ? null : String(Math.round(score * 1000) / 1000)
  },
}

/** The parts that are numbers, with the fields of each one. */
export const NUMBERS = {
  longerThanMs: { fields: { longerThanMs: 'runs.find.longerThanMs.seconds' }, unit: SECONDS },
  dearerThanUsd: { fields: { dearerThanUsd: 'runs.find.dearerThanUsd.usd' }, unit: DOLLARS },
  tokens: { fields: { moreTokensThan: 'runs.find.tokens.more', fewerTokensThan: 'runs.find.tokens.fewer' }, unit: WHOLE },
  moreThinkingThan: { fields: { moreThinkingThan: 'runs.find.moreThinkingThan.more' }, unit: WHOLE },
  firstWordOverMs: { fields: { firstWordOverMs: 'runs.find.firstWordOverMs.seconds' }, unit: SECONDS },
  score: { fields: { scoreFrom: 'runs.find.score.least', scoreTo: 'runs.find.score.most' }, unit: SCORE },
} as const satisfies Record<string, { fields: Partial<Record<Field, string>>; unit: Unit }>
export type OfNumbers = keyof typeof NUMBERS

/** One number, or two of which one can be left out. */
export function Numbers({ part, filter, onFilter }: FormProps & { part: OfNumbers }) {
  const { t, language } = useTexts()
  const id = useId()
  const { unit, fields: labels } = NUMBERS[part]
  const fields = Object.entries(labels) as Array<[Field, Parameters<typeof t>[0]]>
  const [problem, setProblem] = useState<{ fields: readonly Field[]; words: string } | null>(null)
  const send = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const written = fields.map(([field]) => ({ field, text: String(form.get(field)).trim() }))
    const isTwoWays = (text: string): boolean => unit.asksAgain === true && isUnclear(text)
    const wrong = written.filter(({ text }) => (text === '' ? written.every((one) => one.text === '') : isTwoWays(text) || unit.read(text) === null)).map(({ field }) => field)
    const example = new Intl.NumberFormat(language).format(unit.example)
    if (wrong.length > 0) {
      const isUnsure = written.some(({ text }) => isTwoWays(text))
      setProblem({ fields: wrong, words: isUnsure ? t('unsure.number') : t(part === 'score' ? 'runs.find.score.noScore' : 'runs.find.noNumber', { example }) })
      return event.currentTarget.querySelector<HTMLInputElement>(`[name="${wrong[0]}"]`)?.focus()
    }
    const values = written.map(({ text }) => (text === '' ? undefined : unit.read(text)!))
    const [least, most] = values
    // no number is more than 5,000 and fewer than 4,000, and no score is from 4 to 3
    if (least !== undefined && most !== undefined && (part === 'score' ? Number(least) > Number(most) : Number(least) + 1 >= Number(most))) return setProblem({ fields: fields.map(([field]) => field), words: t('runs.find.between.none') })
    onFilter(withFields(filter, Object.fromEntries(fields.map(([field], at) => [field, values[at]]))))
  }
  const first = (value: string | undefined): string => (value === undefined ? '' : language === 'de' ? unit.shown(value).replace('.', ',') : unit.shown(value))
  return (
    <form onSubmit={send} noValidate className="flex flex-wrap items-end gap-3 text-label">
      {fields.map(([field, label], at) => (
        <label key={field}>
          <span className="mb-1 block text-secondary">{t(label)}</span>
          <input name={field} inputMode="decimal" autoComplete="off" autoFocus={at === 0} defaultValue={first(filter[field])} aria-invalid={problem?.fields.includes(field) ?? false} aria-describedby={problem?.fields.includes(field) ? id : undefined} className={FIELD} />
        </label>
      ))}
      <Button type="submit">{t('runs.find.show')}</Button>
      <Problem id={id}>{problem?.words ?? null}</Problem>
    </form>
  )
}

// --- Several values -------------------------------------------------------------------------------------------------------------------------

/** Around ticks and long fields: its name, what is in it, and the two ways out of it. */
function Box({ title, problem, problemId, onSubmit, onBack, children }: { title: string; problem?: string | null; problemId?: string; onSubmit(event: FormEvent<HTMLFormElement>): void; onBack(): void; children: ReactNode }) {
  const { t } = useTexts()
  return (
    <form onSubmit={onSubmit} className="max-w-2xl space-y-3 rounded-lg border bg-paper p-4 text-label">
      <h2 className="font-semibold">{title}</h2>
      {children}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" look="main">{t('runs.find.show')}</Button>
        <Button onClick={onBack}>{t('reason.back')}</Button>
      </div>
      {problemId !== undefined && <Problem id={problemId}>{problem ?? null}</Problem>}
    </form>
  )
}

/** From so many on, a person can look for one of them. */
const MANY = 12

const Ways = ({ part, isOther, onOther }: { part: Negatable; isOther: boolean; onOther(isOther: boolean): void }) => {
  const texts = useTexts()
  const { t } = texts
  return <Segments label={partName(texts, part)} field="way" options={[{ id: 'one', name: t('runs.find.several.one') }, { id: 'not', name: t('runs.find.several.not') }]} chosen={isOther ? 'not' : 'one'} onChoose={(way) => onOther(way === 'not')} />
}

/** Ticks for the values of a part: one of these, or all but these. */
export function Several({ part, groups, filter, choices, onFilter, onBack }: FormProps & { part: Negatable; groups: readonly Group[]; choices: Choices | undefined }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const isOfPackage = part === 'workflow' || part === 'agent' || part === 'tool'
  const [chosen, setChosen] = useState<readonly string[]>(() => valuesOf(filter, part).map((value) => (isOfPackage && !value.includes('/') && filter.package !== undefined ? `${filter.package}/${value}` : value)))
  const [isOther, setOther] = useState(isNot(filter, part))
  const [search, setSearch] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const all = groups.flatMap(({ options }) => options)
  // an address can ask for what no run of this time has
  const [unknown] = useState(() => chosen.filter((value) => !all.some((option) => option.value === value)).map((value) => ({ value, words: valueWords(texts, part, value, filter, choices) })))
  const wanted = lookedFor(search.trim())
  const fits = [{ name: null, options: unknown }, ...groups]
    .map(({ name, options }) => ({ name, options: options.filter(({ words }) => lookedFor(`${name ?? ''} ${words}`).includes(wanted)) }))
    .filter(({ options }) => options.length > 0)
  const send = (event: FormEvent): void => {
    event.preventDefault()
    if (chosen.length > MOST_VALUES) return setProblem(t('runs.find.several.tooMany', { most: MOST_VALUES }))
    onFilter(withValues(filter, part, chosen, isOther))
  }
  return (
    <Box title={partName(texts, part)} problem={problem} problemId={id} onSubmit={send} onBack={onBack}>
      <Ways part={part} isOther={isOther} onOther={setOther} />
      {all.length + unknown.length > MANY && <LookFor value={search} autoComplete="off" aria-label={t('runs.find.several.search')} placeholder={t('runs.find.several.search')} onLook={setSearch} onKeyDown={(event) => {
        // it looks for one of them, and does not send the whole form
        if (event.key === 'Enter') event.preventDefault()
      }} className={FIELD} />}
      <div className="max-h-72 space-y-3 overflow-y-auto overscroll-contain">
        {fits.length === 0 && <p className="text-secondary">{t(all.length + unknown.length === 0 ? 'runs.find.several.nothing' : 'runs.find.several.none')}</p>}
        {fits.map(({ name, options }, at) => (
          <fieldset key={name ?? `all ${at}`} className="min-w-0">
            <legend className={name === null ? 'sr-only' : 'mb-1 font-medium wrap-anywhere text-secondary'}>{name ?? partName(texts, part)}</legend>
            <div className="grid gap-x-4 sm:grid-cols-2">
              {options.map(({ value, words }) => (
                <Ticked key={value} isTicked={chosen.includes(value)} onTick={(isTicked) => {
                  setProblem(null)
                  setChosen(isTicked ? [...chosen, value] : chosen.filter((one) => one !== value))
                }}>
                  {words}
                </Ticked>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
    </Box>
  )
}

const Ticked = ({ isTicked, onTick, children }: { isTicked: boolean; onTick(isTicked: boolean): void; children: ReactNode }) => (
  <label className="flex min-h-8 min-w-0 items-start gap-2 py-1 pointer-coarse:min-h-11 pointer-coarse:items-center">
    <input type="checkbox" className="mt-0.5 size-4 shrink-0 pointer-coarse:mt-0" checked={isTicked} onChange={(event) => onTick(event.target.checked)} />
    <span className="min-w-0 break-words">{children}</span>
  </label>
)

type Has = (typeof HAS)[number]

/** What the runs have to have, and what they must not have. */
export function With({ has, filter, onFilter, onBack }: FormProps & { has: readonly Has[] }) {
  const { t } = useTexts()
  const [chosen, setChosen] = useState<readonly string[]>(() => valuesOf(filter, 'has'))
  const send = (event: FormEvent): void => {
    event.preventDefault()
    onFilter(withFields(filter, { has: chosen.join() }))
  }
  return (
    <Box title={t('runs.find.has')} onSubmit={send} onBack={onBack}>
      <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {(['', '-'] as const).map((sign) => (
          <fieldset key={sign} className="min-w-0">
            <legend className="mb-1 font-medium">{t(sign === '' ? 'runs.find.has.all' : 'runs.find.has.noneOf')}</legend>
            {has.map((one) => (
              // a run can not have it and have it not
              <Ticked key={one} isTicked={chosen.includes(`${sign}${one}`)} onTick={(isTicked) => setChosen([...chosen.filter((other) => other.replace(/^-/, '') !== one), ...(isTicked ? [`${sign}${one}`] : [])])}>
                {t(`runs.find.has.${one}`)}
              </Ticked>
            ))}
          </fieldset>
        ))}
      </div>
    </Box>
  )
}

/** The numbers of conversations or of cases, as somebody copies them from elsewhere. */
export function Ids({ part, filter, onFilter, onBack }: FormProps & { part: 'conversation' | 'case' }) {
  const { t } = useTexts()
  const id = useId()
  const [isOther, setOther] = useState(isNot(filter, part))
  const [problem, setProblem] = useState<string | null>(null)
  const send = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const ids = [...new Set(String(new FormData(event.currentTarget).get('ids')).split(/[\s,;]+/).filter(Boolean))]
    if (ids.length > MOST_VALUES) return setProblem(t('runs.find.several.tooMany', { most: MOST_VALUES }))
    onFilter(withValues(filter, part, ids, isOther))
  }
  return (
    <Box title={t(`runs.find.${part}`)} problem={problem} problemId={id} onSubmit={send} onBack={onBack}>
      <Ways part={part} isOther={isOther} onOther={setOther} />
      <label className="block">
        <span className="mb-1 block text-secondary">{t(`runs.find.${part}.ids`)}</span>
        <textarea name="ids" rows={2} autoFocus autoComplete="off" spellCheck={false} defaultValue={valuesOf(filter, part).join('\n')} aria-invalid={problem !== null} aria-describedby={problem ? id : undefined} className={FIELD} />
      </label>
    </Box>
  )
}

/** The numbers of documents, as the record of a run has them, or as the page of a document of a knowledge base writes them into the address. */
export function Documents({ filter, onFilter, onBack }: FormProps) {
  const { t } = useTexts()
  const [id, hint] = [useId(), useId()]
  const [isOther, setOther] = useState(isNot(filter, 'document'))
  const [problem, setProblem] = useState<string | null>(null)
  const send = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const listOf = (name: string, separator: RegExp): string[] => [...new Set(String(form.get(name)).split(separator).map((one) => one.trim()).filter(Boolean))]
    const [documents, versions] = [listOf('ids', /\n/), listOf('versions', /[\s,;]+/)]
    if (documents.length > MOST_VALUES || versions.length > MOST_VALUES) return setProblem(t('runs.find.several.tooMany', { most: MOST_VALUES }))
    onFilter(withFields(withValues(filter, 'document', documents, isOther), documents.length === 0 ? {} : { documentVersion: versions.join(), documentBy: form.has('touched') ? 'touched' : '' }))
  }
  return (
    <Box title={t('runs.find.document')} problem={problem} problemId={id} onSubmit={send} onBack={onBack}>
      <Ways part="document" isOther={isOther} onOther={setOther} />
      <label className="block">
        <span className="mb-1 block text-secondary">{t('runs.find.document.ids')}</span>
        <textarea name="ids" rows={2} autoFocus autoComplete="off" spellCheck={false} defaultValue={valuesOf(filter, 'document').join('\n')} aria-invalid={problem !== null} aria-describedby={problem ? `${id} ${hint}` : hint} className={FIELD} />
        <span id={hint} className="mt-1 block text-secondary">{t('runs.find.document.ids.hint')}</span>
      </label>
      <label className="block">
        <span className="mb-1 block text-secondary">{t('runs.find.document.versions')}</span>
        <input name="versions" autoComplete="off" spellCheck={false} defaultValue={valuesOf(filter, 'documentVersion').join(', ')} className={FIELD} />
      </label>
      <label className="flex min-h-8 min-w-0 items-start gap-2 py-1 pointer-coarse:min-h-11 pointer-coarse:items-center">
        <input type="checkbox" name="touched" className="mt-0.5 size-4 shrink-0 pointer-coarse:mt-0" defaultChecked={filter.documentBy !== undefined} />
        <span className="min-w-0 break-words">{t('runs.find.document.orTouched')}</span>
      </label>
    </Box>
  )
}
