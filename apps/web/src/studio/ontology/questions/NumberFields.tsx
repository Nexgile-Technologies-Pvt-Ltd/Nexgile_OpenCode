/** The form of a number with one meaning (DAT-4): out of which rows it is worked out and how, what people call it, and an answer that is known to be right. */
import { useCallback, useRef, useState, type ReactNode } from 'react'
import type { StudioAsked } from '@nexgile/platform-client'
import { serverNow } from '../../../server-clock'
import { useMapText } from '../map-text'
import { FIELD } from '../parts'
import { formulaText, SIMPLE_FORMULAS, simpleFormula, type SimpleFormula } from './conditions'
import { AmountField, comparable, ConditionField, fieldsOf, INPUT, itemsOf, Labelled, textOf, TEXT_BUTTON, withField, WordsField, type Fields } from './form-parts'
import type { AskedFieldsProps } from './TableFields'

export interface NumberFieldsProps extends AskedFieldsProps {
  asked: Pick<StudioAsked, 'tables'> | null
  /** The columns of the table as the map says them. Null: they are on their way, or there is no such table. */
  fields: unknown
  /** Another way to choose the rows than out of this list: a map of a whole company has too many tables for one. */
  table?: ReactNode
}

export function NumberFields({ content, disabled, onChange, asked, fields, table }: NumberFieldsProps) {
  const t = useMapText()
  const { object, formula, where, unit, day, also, known } = content
  const tables = asked?.tables ?? []
  const columns = Object.entries(fieldsOf(fields)).map(([name, value]) => ({ name, ...columnOf(value) }))
  const titleOf = ({ name, title }: { name: string; title: string }) => title || name
  const simple = simpleFormula(textOf(formula))
  // while the columns are on their way, nobody can say that one is not there
  const isKnownColumn = simple !== null && (fields === null || simple.column === null || simple.column === '' || columns.some(({ name }) => name === simple.column))
  const [asText, setAsText] = useState(() => textOf(formula) !== '' && simple === null)
  const set = (name: string, value: unknown) => onChange(withField(content, name, value))
  const isOwn = asText || (textOf(formula) !== '' && !isKnownColumn)
  const how: SimpleFormula = simple?.how ?? 'sum'
  const fitting = (one: SimpleFormula) => columns.filter(({ isAmount, may }) => (one === 'sum' || one === 'average' ? isAmount && may.includes('add_up') : one === 'count_different' ? may.length > 0 : may.length > 0))
  const choose = (next: SimpleFormula) => { const some = fitting(next); set('formula', formulaText(next, some.some(({ name }) => name === simple?.column) ? simple!.column : some[0]?.name ?? null)) }
  const answer = fieldsOf(known)
  const hasAnswer = known !== undefined
  const setAnswer = (name: string, value: unknown) => set('known', withField(answer, name, value))
  const conditionColumns = comparable(fields)
  // the button that somebody has just pressed is gone, so they go on in the first field that came for it
  const isAdded = useRef(false)
  const arrive = useCallback((input: HTMLInputElement | null) => { if (input && isAdded.current) { isAdded.current = false; input.focus() } }, [])
  return (
    <div className="flex min-w-0 flex-col gap-4" data-number-fields="">
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {table ?? (
          <Labelled label={t('studio.map.questions.number.table')} group="object">
            {(ids) => (
              <select {...ids} value={textOf(object)} disabled={disabled} onChange={({ target }) => set('object', target.value)} className={INPUT} data-number-table="">
                {!tables.some(({ id }) => id === object) && <option value={textOf(object)}>{textOf(object) || t('studio.map.questions.form.choose')}</option>}
                {tables.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
              </select>
            )}
          </Labelled>
        )}
        <Labelled group="unit" label={t('studio.form.label.unit')} hint={t('studio.map.questions.form.unitHint')}>{(ids) => <input {...ids} type="text" dir="auto" maxLength={40} value={textOf(unit)} disabled={disabled} onChange={({ target }) => set('unit', target.value || undefined)} className={INPUT} data-number-unit="" />}</Labelled>
      </div>
      <div className="flex min-w-0 flex-col gap-2" data-change-group="formula">
        {isOwn ? (
          <Labelled label={t('studio.form.label.formula')} hint={t(content.thing === undefined ? 'studio.map.questions.form.formulaHint' : 'studio.map.questions.form.formulaOfThing')}>{(ids) => <input {...ids} type="text" dir="ltr" spellCheck={false} value={textOf(formula)} disabled={disabled} onChange={({ target }) => { setAsText(true); set('formula', target.value) }} className={`${INPUT} font-mono text-label-sm`} data-number-formula-text="" />}</Labelled>
        ) : (
          <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2">
            <legend className="sr-only">{t('studio.form.label.formula')}</legend>
            <Labelled label={t('studio.form.label.formula')}>
              {(ids) => <select {...ids} value={simple?.how ?? ''} disabled={disabled || (textOf(object) !== '' && fields === null)} onChange={({ target }) => choose(target.value as SimpleFormula)} className={INPUT} data-number-how="">
                {simple === null && <option value="">{t('studio.map.questions.form.choose')}</option>}
                {SIMPLE_FORMULAS.map((one) => <option key={one} value={one}>{t(`studio.map.questions.form.how.${one}`)}</option>)}
              </select>}
            </Labelled>
            {simple !== null && simple.how !== 'count' && (
              <Labelled label={t('studio.map.questions.form.ofColumn')} {...(fitting(how).length === 0 && { hint: t('studio.map.questions.form.noColumn') })}>
                {(ids) => <select {...ids} value={simple.column ?? ''} disabled={disabled} onChange={({ target }) => set('formula', formulaText(how, target.value))} className={INPUT} data-number-column="">
                  {!fitting(how).some(({ name }) => name === simple.column) && <option value={simple.column ?? ''}>{simple.column || t('studio.map.questions.form.choose')}</option>}
                  {fitting(how).map((one) => <option key={one.name} value={one.name}>{titleOf(one)}</option>)}
                </select>}
              </Labelled>
            )}
          </fieldset>
        )}
        {(isOwn ? isKnownColumn : true) && <button type="button" disabled={disabled} onClick={() => setAsText(!isOwn)} className={TEXT_BUTTON} data-formula-as={isOwn ? 'choice' : 'text'}>{t(isOwn ? 'studio.map.questions.form.formulaChoose' : 'studio.map.questions.form.formulaOwn')}</button>}
      </div>
      <div className="min-w-0" data-change-group="where"><ConditionField name="where" label={t('studio.map.questions.form.always')} value={textOf(where)} columns={conditionColumns} disabled={disabled} onChange={(next) => set('where', next || undefined)} /></div>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <Labelled group="day" label={t('studio.form.label.day')} hint={t('studio.map.questions.form.dayHint')}>
          {(ids) => (
            <select {...ids} value={textOf(day)} disabled={disabled} onChange={({ target }) => set('day', target.value || undefined)} className={INPUT} data-number-day="">
              <option value="">{t('studio.map.questions.form.noDay')}</option>
              {textOf(day) !== '' && !columns.some(({ name, isDay }) => isDay && name === day) && <option value={textOf(day)}>{textOf(day)}</option>}
              {columns.filter(({ isDay }) => isDay).map((one) => <option key={one.name} value={one.name}>{titleOf(one)}</option>)}
            </select>
          )}
        </Labelled>
        <WordsField name="number-also" group="also" label={t('studio.form.label.numbers_also')} hint={t('studio.map.questions.form.comma')} value={itemsOf(also)} disabled={disabled} onChange={(words) => set('also', words.length > 0 ? words : undefined)} />
      </div>
      <fieldset className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" data-number-known={hasAnswer ? 'yes' : 'no'} data-change-group="known">
        <legend className="px-1 text-label font-medium">{t('studio.map.field.known')}</legend>
        <p className="text-label-sm text-secondary">{t('studio.map.questions.form.knownHint')}</p>
        {hasAnswer ? (
          <>
            <div className="grid min-w-0 gap-3 sm:grid-cols-3">
              <Labelled label={t('studio.map.questions.form.knownFrom')}>{(ids) => <input {...ids} ref={arrive} type="date" value={textOf(answer.from)} disabled={disabled} onChange={({ target }) => setAnswer('from', target.value || undefined)} className={INPUT} data-known-from="" />}</Labelled>
              <Labelled label={t('studio.map.questions.form.knownTo')}>{(ids) => <input {...ids} type="date" value={textOf(answer.to)} disabled={disabled} onChange={({ target }) => setAnswer('to', target.value || undefined)} className={INPUT} data-known-to="" />}</Labelled>
              <AmountField label={t('studio.form.label.known_is')} hint={t('studio.map.questions.form.isHint')} value={typeof answer.is === 'number' ? String(answer.is) : textOf(answer.is)} disabled={disabled} onChange={(amount) => setAnswer('is', amount)} />
            </div>
            {textOf(answer.where) !== '' && <ConditionField name="known" label={t('studio.map.questions.form.onlyWhere')} value={textOf(answer.where)} columns={conditionColumns} disabled={disabled} onChange={(next) => setAnswer('where', next || undefined)} />}
            <button type="button" disabled={disabled} onClick={() => set('known', undefined)} className={TEXT_BUTTON}>{t('studio.map.questions.form.removeKnown')}</button>
          </>
        ) : <button type="button" disabled={disabled} onClick={() => { isAdded.current = true; set('known', { ...lastYear(textOf(day) !== ''), is: '' }) }} className={TEXT_BUTTON} data-known-add="" data-answer-here="">{t('studio.map.questions.form.addKnown')}</button>}
      </fieldset>
    </div>
  )
}

/** Of a time that is over: the last whole year, where the number knows on which day a row counts. */
function lastYear(hasDay: boolean): { from?: string; to?: string } {
  const year = new Date(serverNow()).getFullYear() - 1
  return hasDay ? { from: `${year}-01-01`, to: `${year}-12-31` } : {}
}

function columnOf(value: unknown): { title: string; isAmount: boolean; isDay: boolean; may: readonly unknown[] } {
  const { title, type, format, agents_may: may } = fieldsOf(value)
  return { title: textOf(title), isAmount: type === 'integer' || (type === 'string' && format === 'decimal'), isDay: type === 'string' && (format === 'date' || format === 'date-time'), may: itemsOf(may) }
}
