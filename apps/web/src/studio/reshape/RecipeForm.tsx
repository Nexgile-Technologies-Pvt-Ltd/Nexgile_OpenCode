/**
 * The form of one recipe (FLW-3): the lists and fields are chosen from what is known at this place of the run, and what comes out stands below
 * while it is filled in. Nothing is chosen for the person, and nothing is written down before they say so.
 */
import { useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { fieldNameFrom } from '@nexgile/agent-spec/edit'
import { LANGUAGE_NAMES, type ExprType } from '@nexgile/agent-spec/expr'
import { referencesFor, resultsNow } from '@nexgile/agent-spec/forms'
import type { ColumnType, StepPath } from '@nexgile/agent-spec/schema'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatLanguageName, timeZones, zoneName } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { Context } from '../canvas/facts'
import { SaidHere } from '../changes/parts'
import { CONTROL } from '../form/inputs'
import { originOf, typeWord } from '../form/ValueChoice'
import { PANEL_BUTTON, PANEL_LABEL } from '../edit/panel'
import type { Editing } from '../edit/use-editing'
import { expressionWords } from '../words'
import { Outcome } from './Outcome'
import { BOXES, OPTION, Part, Parts, SMALL, type PartProps } from './parts'
import { DAY_PATTERNS, fieldsOf, hasNames, isDay, isNumber, isPartName, KEEPS, madeBy, openIn, resultOf, TIME_PATTERNS, type Choice, type Days, type Keep, type Merge, type Recipe, type Share, type Sums, type Written } from './recipes'
import { RowsFields } from './RowsFields'
import { rowsOfExamples, type Examples } from './use-examples'
import type { ValuesHere } from './use-values'

export interface Draft {
  /** The result that is changed. Null for a new one. */
  was: string | null
  /** What the person calls a new one. */
  name: string
  /** What the file said when the person began, as JSON. */
  from: string | null
  recipe: Recipe
}

export interface RecipeFormProps {
  editing: Editing
  context: Context
  /** The file of the workflow, and where the step stands in it. */
  file: string
  path: StepPath
  /** The id of the step. */
  step: string
  results: Readonly<Record<string, unknown>>
  values: ValuesHere
  /** The files that the person has chosen as examples. */
  examples: Examples
  draft: Draft
  onDraft(draft: Draft): void
  /** False: it could not be written down, and the form stays. */
  onDone(name: string, result: Written): boolean
  onClose(): void
}

/** The name in the file: other steps use the result by it. */
export const nameIn = (draft: Draft, taken: Iterable<string>): string | null => draft.was ?? (draft.name.trim() === '' ? null : /^[A-Za-z_]\w*$/.test(draft.name.trim()) ? draft.name.trim() : fieldNameFrom(draft.name, new Set(taken)))

/** A name that no person would choose: for the look at a result that has none yet. */
const UNNAMED = 'result_without_a_name'

export function RecipeForm({ editing, context, file, path, step, results, values, examples, draft, onDraft, onDone, onClose }: RecipeFormProps) {
  const { t } = useTranslation()
  const { titles } = context
  const { files, isLocked } = editing
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const [isAsked, setIsAsked] = useState(false)
  const { recipe } = draft
  const name = nameIn(draft, Object.keys(results))
  const isTaken = draft.was === null && name !== null && Object.hasOwn(results, name)
  const now = Object.hasOwn(results, draft.was ?? '') ? JSON.stringify(results[draft.was!]) : null
  const isTheirs = draft.was !== null && now !== draft.from
  const open = openIn(recipe)
  const result = resultOf(recipe)
  const place = path.join('.')

  const isOfFile = recipe.kind === 'rows'
  /** The lists that are known here, or the files, by the step that gives them. A result cannot be made of itself. */
  const lists = useMemo(() => {
    const own = `steps.${step}.output.`
    const found = new Map<string, { text: string; words: string }[]>()
    for (const one of referencesFor(files, file, [...path, 'results', draft.was ?? UNNAMED])) {
      const isWanted = isOfFile ? one.type.kind === 'text' && one.type.isFile : one.type.kind === 'list' && one.type.of.kind === 'object'
      if (!isWanted || one.name === `${own}${draft.was ?? UNNAMED}`) continue
      const origin = originOf(t, titles, true, one)
      const from = one.name.startsWith(own) ? t('studio.reshape.thisStep') : origin.from
      found.set(from, [...(found.get(from) ?? []), { text: one.text, words: origin.name }])
    }
    return found
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the path is a new list each time
  }, [files, file, place, step, draft.was, isOfFile, titles, t])
  /** What a cell of a file can be compared with: a value, or what stands in one field of a list. */
  const forCells = useMemo(() => {
    const own = `steps.${step}.output.${draft.was ?? UNNAMED}`
    if (!isOfFile) return []
    return referencesFor(files, file, [...path, 'results', draft.was ?? UNNAMED]).flatMap((one) => {
      if (one.name === own || one.name.startsWith(`${own}.`)) return []
      const origin = originOf(t, titles, true, one)
      const from = one.name.startsWith(`steps.${step}.output.`) ? t('studio.reshape.thisStep') : origin.from
      if (one.type.kind !== 'list') return [{ from, kind: one.type.kind, text: one.text, words: origin.name }]
      if (one.type.of.kind !== 'object') return [{ from, kind: one.type.of.kind, text: one.text, words: t('studio.reshape.rows.oneOf', { list: origin.name }) }]
      return Object.entries(one.type.of.fields).map(([field, { type }]) => ({ from, kind: type.kind, text: `pick(${one.text}, "${field}")`, words: t('studio.reshape.rows.oneOfField', { list: origin.name, field }) }))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the path is a new list each time
  }, [files, file, place, step, draft.was, isOfFile, titles, t])
  /** The numbers and amounts that are known here, one value each, by the step that gives them. */
  const isOfAmount = recipe.kind === 'share'
  const amounts = useMemo(() => {
    const own = `steps.${step}.output.`
    const found = new Map<string, { text: string; words: string }[]>()
    if (!isOfAmount) return found
    for (const one of referencesFor(files, file, [...path, 'results', draft.was ?? UNNAMED])) {
      if (!isNumber({ name: one.name, type: one.type }) || one.name === `${own}${draft.was ?? UNNAMED}`) continue
      const origin = originOf(t, titles, true, one)
      const from = one.name.startsWith(own) ? t('studio.reshape.thisStep') : origin.from
      found.set(from, [...(found.get(from) ?? []), { text: one.text, words: t('studio.form.value.one', { name: origin.name, type: typeWord(t, one.type) }) }])
    }
    return found
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the path is a new list each time
  }, [files, file, place, step, draft.was, isOfAmount, titles, t])
  const valuesFor = (type: ColumnType) => {
    const found = new Map<string, { text: string; words: string }[]>()
    for (const { from, kind, text, words } of forCells) if (kind === type || (kind === 'whole' && type === 'decimal') || (kind === 'decimal' && type === 'whole')) found.set(from, [...(found.get(from) ?? []), { text, words }])
    return found
  }
  /** The fields of a list. It can be any expression, so the check says what it gives. */
  const typeOf = (list: string): ExprType | null => (list === '' ? null : (resultsNow(files, file, path, { draft: { name: UNNAMED, result: list } }).get(UNNAMED)?.type ?? null))
  const [list, other] = [recipe.kind === 'rows' ? '' : recipe.list, recipe.kind === 'merge' ? recipe.other : '']
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the path is a new list each time
  const [fields, others] = useMemo(() => [fieldsOf(typeOf(list)), fieldsOf(typeOf(other))], [files, file, place, list, other])
  const written = result === null ? null : JSON.stringify(result)
  const seen = useMemo(
    () => (written === null ? null : (resultsNow(files, file, path, { values: values.now, examples: rowsOfExamples(examples.files), draft: { name: draft.was ?? UNNAMED, result: JSON.parse(written) as Written } }).get(draft.was ?? UNNAMED) ?? null)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the path is a new list each time
    [files, file, place, values.now, examples.files, written, draft.was],
  )
  const example = isOfFile ? examples.files.get(recipe.file) : undefined
  const isOnItsWay = example !== undefined && seen !== null && seen.outcome === null && seen.errors.length === 0

  const set = (next: Recipe) => onDraft({ ...draft, recipe: next })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setIsAsked(true)
    if (result === null || name === null || isTaken) {
      focusSoon(() => form.current?.querySelector<HTMLElement>('[data-open-choice] :is(input, select), :is(input, select)[data-open-choice]'))
      return
    }
    onDone(name, result)
  }
  const part = (of: string): Omit<PartProps, 'children'> => ({ id: `${id}-${of}`, label: t(`studio.reshape.${recipe.kind}.${of}`), isOpen: open.has(of), isAsked })
  const listChoice: ListChoice = (of, value, onChange, hint) => (
    <Part {...part(of)} hint={hint}>
      <select id={`${id}-${of}`} value={value} disabled={isLocked} onChange={({ target }) => onChange(target.value)} className={`${CONTROL} h-9 truncate`} data-choose-list={of}>
        <option value="">{t('studio.form.choose')}</option>
        {value !== '' && ![...(of === 'amount' ? amounts : lists).values()].flat().some(({ text }) => text === value) && <option value={value}>{expressionWords(t, value, titles)}</option>}
        {[...(of === 'amount' ? amounts : lists)].map(([from, choices]) => <optgroup key={from} label={from}>{choices.map(({ text, words }) => <option key={text} value={text}>{words}</option>)}</optgroup>)}
      </select>
    </Part>
  )
  const shared = { fields, others, part, set, disabled: isLocked, listChoice, id }
  return (
    <form ref={form} noValidate onSubmit={submit} className="flex min-w-0 flex-col gap-3 rounded-md border border-accent bg-background p-3" aria-labelledby={`${id}-heading`} data-recipe={recipe.kind} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}>
      <h5 id={`${id}-heading`} className="text-label font-medium wrap-anywhere">{draft.was === null ? t(`studio.reshape.${recipe.kind}.title`) : t('studio.reshape.changeOf', { name: draft.was })}</h5>
      {lists.size === 0 && (isOfFile ? recipe.file : list) === '' && <p className="text-label-sm text-secondary" data-no-lists="">{t(isOfFile ? 'studio.reshape.rows.noFiles' : 'studio.reshape.noLists')}</p>}
      <SaidHere>{isTheirs && <p dir="auto" className="rounded-md bg-fill-selected p-2 text-label-sm wrap-anywhere" data-changed-meanwhile="">{t(now === null ? 'studio.reshape.takenMeanwhile' : 'studio.reshape.changedMeanwhile')}</p>}</SaidHere>
      {draft.was === null && (
        <Part id={`${id}-name`} label={t('studio.reshape.name')} isOpen={name === null} isAsked={isAsked} problem={isTaken ? t('studio.form.nameTaken', { name }) : null} hint={name !== null && !isTaken && name !== draft.name ? t('studio.reshape.nameIn', { name }) : undefined}>
          <input id={`${id}-name`} value={draft.name} dir="auto" maxLength={100} autoComplete="off" disabled={isLocked} onChange={({ target }) => onDraft({ ...draft, name: target.value })} aria-invalid={isTaken || undefined} aria-describedby={`${id}-name-about`} className={`${CONTROL} h-9`} data-result-name="" />
        </Part>
      )}
      {recipe.kind === 'rows' && <RowsFields {...shared} recipe={recipe} examples={examples} timeZone={values.timeZone} valuesFor={valuesFor} inWords={(expression) => expressionWords(t, expression, titles)} />}
      {recipe.kind === 'merge' && <MergeFields {...shared} recipe={recipe} />}
      {recipe.kind === 'sums' && <SumsFields {...shared} recipe={recipe} />}
      {recipe.kind === 'share' && <ShareFields {...shared} recipe={recipe} hasAmounts={amounts.size > 0} isAsked={isAsked} />}
      {recipe.kind === 'days' && <DaysFields {...shared} recipe={recipe} zone={values.timeZone} />}
      {seen && (
        <div className="flex min-w-0 flex-col gap-1.5" data-recipe-outcome="">
          <p className={PANEL_LABEL}>{t('studio.reshape.outcome.title')}</p>
          {seen.errors.map(({ path: at, message }) => <p key={`${at.join('.')} ${message}`} dir="auto" className="text-label-sm text-destructive wrap-anywhere" data-recipe-error="">{message}</p>)}
          {seen.outcome ? <Outcome name={name ?? t('studio.reshape.outcome.title')} now={seen} first={madeBy(recipe)} /> : seen.errors.length === 0 && <p className="text-label-sm text-secondary" data-outcome="unknown">{isOnItsWay ? t('studio.reshape.rows.reading', { name: example.name }) : t(values.state === 'reading' ? 'studio.reshape.reading' : isOfFile ? 'studio.reshape.rows.unknown' : 'studio.reshape.outcome.unknown')}</p>}
        </div>
      )}
      {/* For a screen reader, which would not read the whole table after each choice */}
      <p role="status" data-press-result="" className="text-label-sm text-destructive empty:sr-only" data-recipe-says="">{isAsked && (result === null || name === null) ? t('studio.reshape.stillOpen') : ''}</p>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={isLocked} data-put-in="">{t(draft.was === null ? 'studio.reshape.putIn' : 'studio.reshape.change')}</PrimaryButton>
        <SecondaryButton onClick={onClose} data-close-recipe="">{t('common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

// --- The parts of the forms -------------------------------------------------------------------------------------------------------------

/** A list, a file or a number of a step before, chosen by its name. */
type ListChoice = (of: 'list' | 'other' | 'file' | 'amount', value: string, onChange: (text: string) => void, hint?: string) => ReactNode

interface FieldsProps<R extends Recipe> {
  id: string
  recipe: R
  fields: readonly Choice[]
  others: readonly Choice[]
  disabled: boolean
  part(of: string): Omit<PartProps, 'children'>
  set(next: Recipe): void
  listChoice: ListChoice
}

/** `none`: what it means that nothing is chosen, when that is an answer too. */
function FieldChoice({ id, label, value, choices, none, disabled, onChange }: { id: string; label?: string; value: string; choices: readonly Choice[]; none?: string; disabled: boolean; onChange(name: string): void }) {
  const { t } = useTranslation()
  return (
    <select id={id} aria-label={label} value={value} disabled={disabled} onChange={({ target }) => onChange(target.value)} className={`${CONTROL} h-9 truncate`} data-choose-field="">
      <option value="">{none ?? t('studio.form.choose')}</option>
      {/* It is in the file, and the list does not have it (any more) */}
      {value !== '' && !choices.some(({ name }) => name === value) && <option value={value}>{t('studio.form.missing', { name: value })}</option>}
      {choices.map(({ name, type }) => <option key={name} value={name}>{t('studio.form.value.one', { name, type: typeWord(t, type) })}</option>)}
    </select>
  )
}

function MergeFields({ id, recipe, fields, others, disabled, part, set, listChoice }: FieldsProps<Merge>) {
  const { t } = useTranslation()
  const rows = useRef<HTMLDivElement>(null)
  const { keys } = recipe
  const change = (at: number, next: Partial<Merge['keys'][number]>) => set({ ...recipe, keys: keys.map((one, index) => (index === at ? { ...one, ...next } : one)) })
  /** A field that has the same name in both lists is the same thing, unless the person says otherwise. */
  const chooseField = (at: number, field: string) => {
    const isSame = keys[at]!.other === '' && others.some(({ name, type }) => name === field && type.kind === fields.find((one) => one.name === field)?.type.kind)
    change(at, { field, ...(isSame && { other: field }) })
  }
  return (
    <>
      {listChoice('list', recipe.list, (list) => set({ ...recipe, list }))}
      {listChoice('other', recipe.other, (other) => set({ ...recipe, other }))}
      <Parts {...part('keys')}>
        <div ref={rows} className="flex min-w-0 flex-col gap-1.5">
          {keys.map(({ field, other }, index) => {
            const kind = fields.find(({ name }) => name === field)?.type.kind
            return (
              <div key={index} className="flex min-w-0 items-center gap-1" data-key-pair={index}>
                <div className="min-w-0 flex-1"><FieldChoice id={`${id}-key-${index}`} label={t('studio.reshape.merge.keyOf', { number: index + 1 })} value={field} choices={fields} disabled={disabled} onChange={(name) => chooseField(index, name)} /></div>
                <span aria-hidden="true">=</span>
                <div className="min-w-0 flex-1"><FieldChoice id={`${id}-other-${index}`} label={t('studio.reshape.merge.keyOfOther', { number: index + 1 })} value={other} choices={kind === undefined ? others : others.filter(({ type }) => type.kind === kind)} disabled={disabled} onChange={(name) => change(index, { other: name })} /></div>
                {keys.length > 1 && (
                  <button
                    type="button" disabled={disabled} aria-label={t('studio.reshape.merge.takeKey', { number: index + 1 })} title={t('studio.reshape.merge.takeKey', { number: index + 1 })} className={SMALL} data-take-key=""
                    onClick={() => { set({ ...recipe, keys: keys.filter((_, at) => at !== index) }); focusSoon(() => rows.current?.querySelector<HTMLElement>(`[data-key-pair="${Math.max(0, index - 1)}"] select`)) }}
                  ><X aria-hidden="true" className="size-3.5" /></button>
                )}
              </div>
            )
          })}
        </div>
        <button
          type="button" disabled={disabled} className={`${PANEL_BUTTON} self-start`} data-add-key=""
          onClick={(event) => { if (event.detail < 2) { set({ ...recipe, keys: [...keys, { field: '', other: '' }] }); focusSoon(() => rows.current?.querySelector<HTMLElement>(`[data-key-pair="${keys.length}"] select`)) } }}
        ><Plus aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.reshape.merge.addKey')}</button>
      </Parts>
      <Parts {...part('keep')}>
        {KEEPS.map((keep: Keep) => (
          <label key={keep} className={OPTION}>
            <input type="radio" name={`${id}-keep`} value={keep} checked={recipe.keep === keep} disabled={disabled} onChange={() => set({ ...recipe, keep })} className={BOXES} />
            <span className="min-w-0 wrap-anywhere">{t(`studio.reshape.merge.keeps.${keep}`)}</span>
          </label>
        ))}
      </Parts>
    </>
  )
}

/** Several fields of one list, in the order in which they were chosen. */
function FieldsChoice({ chosen, choices, disabled, onChange }: { chosen: readonly string[]; choices: readonly Choice[]; disabled: boolean; onChange(names: string[]): void }) {
  const { t } = useTranslation()
  const gone = chosen.filter((name) => !choices.some((one) => one.name === name))
  const box = (name: string, words: string) => (
    <label key={name} className={OPTION}>
      <input type="checkbox" value={name} checked={chosen.includes(name)} disabled={disabled} onChange={({ target }) => onChange(target.checked ? [...chosen, name] : chosen.filter((one) => one !== name))} className={BOXES} />
      <span dir="auto" className="min-w-0 wrap-anywhere">{words}</span>
    </label>
  )
  if (choices.length + gone.length === 0) return <p className="text-label-sm text-secondary">{t('studio.reshape.listFirst')}</p>
  return (
    <div className="flex max-h-56 min-w-0 flex-col gap-1.5 overflow-y-auto">
      {gone.map((name) => box(name, t('studio.form.missing', { name })))}
      {choices.map(({ name, type }) => box(name, t('studio.form.value.one', { name, type: typeWord(t, type) })))}
    </div>
  )
}

function SumsFields({ recipe, fields, disabled, part, set, listChoice }: FieldsProps<Sums>) {
  return (
    <>
      {listChoice('list', recipe.list, (list) => set({ ...recipe, list }))}
      <Parts {...part('by')}><FieldsChoice chosen={recipe.by} choices={fields.filter((one) => !recipe.sums.includes(one.name))} disabled={disabled} onChange={(by) => set({ ...recipe, by })} /></Parts>
      <Parts {...part('sums')}><FieldsChoice chosen={recipe.sums} choices={fields.filter((one) => isNumber(one) && !recipe.by.includes(one.name))} disabled={disabled} onChange={(sums) => set({ ...recipe, sums })} /></Parts>
    </>
  )
}

const DIGITS = ['0', '1', '2', '3', '4', '5', '6'] as const
function ShareFields({ id, recipe, fields, disabled, part, set, listChoice, hasAmounts, isAsked }: FieldsProps<Share> & { hasAmounts: boolean; isAsked: boolean }) {
  const { t } = useTranslation()
  const name = recipe.field.trim()
  const isTaken = fields.some((one) => one.name === name)
  const isWrong = name !== '' && (isTaken || !isPartName(name))
  return (
    <>
      {listChoice('amount', recipe.amount, (amount) => set({ ...recipe, amount }), recipe.amount === '' && !hasAmounts ? t('studio.reshape.share.noAmounts') : undefined)}
      {listChoice('list', recipe.list, (list) => set({ ...recipe, list }))}
      <Part {...part('share')} isOpen={false} hint={recipe.share === '' ? undefined : t('studio.reshape.share.shareAbout')}>
        <FieldChoice id={`${id}-share`} value={recipe.share} choices={fields.filter(isNumber)} none={t('studio.reshape.share.equal')} disabled={disabled} onChange={(share) => set({ ...recipe, share })} />
      </Part>
      <Part {...part('field')} isOpen={name === ''} isAsked={isAsked} problem={isWrong ? t(isTaken ? 'studio.form.nameTaken' : 'studio.form.nameForm.field_name', { name }) : null}>
        <input id={`${id}-field`} dir="auto" value={recipe.field} maxLength={64} autoComplete="off" spellCheck={false} disabled={disabled} aria-invalid={isWrong || undefined} aria-describedby={`${id}-field-about`} onChange={({ target }) => set({ ...recipe, field: target.value })} className={`${CONTROL} h-9`} data-part-name="" />
      </Part>
      <Part {...part('digits')} isOpen={false} hint={t('studio.reshape.share.about')}>
        <select id={`${id}-digits`} value={recipe.digits} disabled={disabled} onChange={({ target }) => set({ ...recipe, digits: target.value })} aria-describedby={`${id}-digits-about`} className={`${CONTROL} h-9 truncate`} data-choose-digits="">
          <option value="">{t('studio.reshape.share.digitsUsual')}</option>
          {DIGITS.map((one) => <option key={one} value={one}>{one === '0' ? t('studio.reshape.share.digitsNone') : one}</option>)}
        </select>
      </Part>
    </>
  )
}

const OWN = 'own'
function DaysFields({ id, recipe, fields, disabled, part, set, listChoice, zone }: FieldsProps<Days> & { zone: string }) {
  const { t } = useTranslation()
  const days = fields.filter(isDay)
  const type = days.find(({ name }) => name === recipe.field)?.type.kind
  const known: readonly string[] = type === 'date' ? DAY_PATTERNS : [...TIME_PATTERNS, ...DAY_PATTERNS]
  const [isOwn, setIsOwn] = useState(recipe.pattern !== '' && !known.includes(recipe.pattern))
  const chosen = isOwn || (recipe.pattern !== '' && !known.includes(recipe.pattern)) ? OWN : recipe.pattern
  return (
    <>
      {listChoice('list', recipe.list, (list) => set({ ...recipe, list }))}
      <Part {...part('field')} hint={recipe.list !== '' && days.length === 0 ? t('studio.reshape.days.noDays') : undefined}>
        {/* A day is the same everywhere, so a time zone would be a mistake */}
        <FieldChoice id={`${id}-field`} value={recipe.field} choices={days} disabled={disabled} onChange={(field) => set({ ...recipe, field, ...(days.find(({ name }) => name === field)?.type.kind === 'date' && { zone: '' }) })} />
      </Part>
      <Part {...part('pattern')}>
        <select id={`${id}-pattern`} value={chosen} disabled={disabled} onChange={({ target }) => { setIsOwn(target.value === OWN); set({ ...recipe, pattern: target.value === OWN ? '' : target.value }) }} className={`${CONTROL} h-9 truncate`} data-choose-pattern="">
          <option value="">{t('studio.form.choose')}</option>
          {known.map((one) => <option key={one} value={one}>{t('studio.reshape.days.like', { pattern: one, example: EXAMPLES[one] })}</option>)}
          <option value={OWN}>{t('studio.reshape.days.own')}</option>
        </select>
        {chosen === OWN && (
          <>
            <label htmlFor={`${id}-own`} className={PANEL_LABEL}>{t('studio.reshape.days.ownLabel')}</label>
            <input id={`${id}-own`} dir="ltr" value={recipe.pattern} maxLength={60} autoComplete="off" spellCheck={false} disabled={disabled} onChange={({ target }) => set({ ...recipe, pattern: target.value })} aria-describedby={`${id}-own-about`} className={`${CONTROL} h-9 font-mono`} data-own-pattern="" />
            <p id={`${id}-own-about`} className="text-label-sm text-secondary">{t('studio.reshape.days.ownAbout')}</p>
          </>
        )}
      </Part>
      {type !== 'date' && (
        <Part {...part('zone')} isOpen={false}>
          <select id={`${id}-zone`} value={recipe.zone} disabled={disabled} onChange={({ target }) => set({ ...recipe, zone: target.value })} className={`${CONTROL} h-9 truncate`} data-choose-zone="">
            <option value="">{t('studio.reshape.days.zoneOfWorkflow', { zone: zoneName(zone) })}</option>
            {(recipe.zone === '' ? timeZones(zone) : timeZones(recipe.zone)).map((one) => <option key={one} value={one}>{zoneName(one)}</option>)}
          </select>
        </Part>
      )}
      {(hasNames(recipe.pattern) || recipe.language !== '') && (
        <Part {...part('language')} isOpen={false}>
          <select id={`${id}-language`} value={recipe.language} disabled={disabled} onChange={({ target }) => set({ ...recipe, language: target.value })} className={`${CONTROL} h-9 truncate`} data-choose-language="">
            {['', ...LANGUAGE_NAMES.filter((one) => one !== 'en' || recipe.language === 'en')].map((one) => <option key={one} value={one}>{formatLanguageName(one || 'en')}</option>)}
          </select>
        </Part>
      )}
    </>
  )
}

/** The last day of 2027, in the evening. They are written the same in every language of the page. */
export const EXAMPLES: Readonly<Record<string, string>> = {
  'dd.MM.yyyy': '31.12.2027', 'yyyy-MM-dd': '2027-12-31', 'MM/dd/yyyy': '12/31/2027', 'dd/MM/yyyy': '31/12/2027', yyyyMMdd: '20271231', 'd MMMM yyyy': '31 December 2027',
  'dd.MM.yyyy HH:mm': '31.12.2027 18:30', 'yyyy-MM-dd HH:mm': '2027-12-31 18:30', 'MM/dd/yyyy HH:mm': '12/31/2027 18:30', 'dd/MM/yyyy HH:mm': '31/12/2027 18:30', 'HH:mm': '18:30',
}
