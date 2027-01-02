/** The form of a rule (CMP-4): what it depends on, what it decides, and the cases, one below the other: when this is so, then that is decided. */
import { useEffect, useId, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { numberKeys } from '@nexgile/ui/number-keys'
import { useMoreLines } from '@nexgile/ui/page-search'
import { useMapText } from '../../studio/ontology/map-text'
import { amountWords } from '../../studio/ontology/questions/asked-words'
import { itemsOf, Labelled, TEXT_BUTTON, INPUT, withField, type Fields } from '../../studio/ontology/questions/form-parts'
import { LABEL } from '../../studio/ontology/parts'
import { formatNumber } from '../../format'
import { dataFieldsOf, fieldWords, type DataField } from './data-fields'
import { DataFields } from './DataFields'
import { casesOf, cellOf, comparisonsFor, conditionOf, hasLine, newCase, saidOf, valueOf, valueText, withCases, type Comparison, type How, type RuleCase, type RuleCases } from './rule-cases'

/** So many cases are shown at once. */
const SHOWN = 20
const ICON = 'grid size-8 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 disabled:hover:bg-transparent'

export interface RuleFieldsProps {
  content: Fields
  isNew: boolean
  disabled: boolean
  onChange(content: Record<string, unknown>): void
}

export function RuleFields({ content, isNew, disabled, onChange }: RuleFieldsProps) {
  const t = useMapText()
  const list = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useMoreLines(SHOWN)
  const cases = casesOf(content)!
  const [needs, gives] = [dataFieldsOf(content.input)!, dataFieldsOf(content.output)!]
  const goes = useRef<string | null>(null)
  useEffect(() => {
    if (goes.current === null) return
    list.current?.querySelector<HTMLElement>(goes.current)?.focus()
    goes.current = null
  })
  const set = (next: Partial<RuleCases>) => onChange(withCases(content, { ...cases, ...next }))
  const setCase = (at: number, next: Partial<RuleCase>) => set({ rows: cases.rows.map((one, index) => (index === at ? { ...one, ...next } : one)) })
  const move = (at: number, by: 1 | -1) => {
    const rows = [...cases.rows]
    const [one] = rows.splice(at, 1)
    rows.splice(at + by, 0, one!)
    goes.current = `[data-rule-case="${one!.id}"] [data-case-${by === 1 ? 'down' : 'up'}]:not(:disabled), [data-rule-case="${one!.id}"] [data-case-${by === 1 ? 'up' : 'down'}]`
    set({ rows })
  }
  const canDecide = gives.some(({ title }) => title.trim() !== '')
  return (
    <div className="flex min-w-0 flex-col gap-4" data-rule-fields={cases.rows.length}>
      <DataFields content={content} side="input" isNew={isNew} label={t('companyMap.write.rule.needs')} hint={t('companyMap.write.rule.needsHint')} add={t('companyMap.write.rule.addNeed')} disabled={disabled} onChange={onChange} />
      <DataFields content={content} side="output" isNew={isNew} label={t('companyMap.write.rule.gives')} hint={t('companyMap.write.rule.givesHint')} add={t('companyMap.write.rule.addGive')} disabled={disabled} onChange={onChange} />
      <div ref={list} role="group" aria-label={t('companyMap.write.rule.cases')} className="flex min-w-0 flex-col gap-3" data-change-group="table">
        <p className={LABEL}>{t('companyMap.write.rule.cases')}</p>
        <p className="text-label-sm text-secondary">{t(canDecide || cases.rows.length > 0 ? 'companyMap.write.rule.casesHint' : 'companyMap.write.rule.casesLater')}</p>
        {cases.rows.length > 0 && (
          <ol role="list" className="flex min-w-0 flex-col gap-3">
            {cases.rows.slice(0, shown).map((one, at) => (
              <li key={one.id} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-background p-3" data-rule-case={one.id}>
                <div className="flex min-w-0 items-center gap-1">
                  <p className="me-auto text-label font-medium">{t('companyMap.write.rule.case', { number: formatNumber(at + 1) })}</p>
                  {cases.rows.length > 1 && (
                    <>
                      <button type="button" aria-label={t('companyMap.write.rule.up', { number: formatNumber(at + 1) })} disabled={disabled || at === 0} onClick={() => move(at, -1)} className={ICON} data-case-up=""><ArrowUp aria-hidden="true" className="size-4" /></button>
                      <button type="button" aria-label={t('companyMap.write.rule.down', { number: formatNumber(at + 1) })} disabled={disabled || at === cases.rows.length - 1} onClick={() => move(at, 1)} className={ICON} data-case-down=""><ArrowDown aria-hidden="true" className="size-4" /></button>
                    </>
                  )}
                  <button type="button" aria-label={t('companyMap.write.rule.removeCase', { number: formatNumber(at + 1) })} disabled={disabled} onClick={() => { goes.current = '[data-add-case]'; set({ rows: cases.rows.filter((_, index) => index !== at) }) }} className={ICON} data-case-out=""><X aria-hidden="true" className="size-4" /></button>
                </div>
                {needs.length > 0 && <p className="text-label-sm text-secondary">{t('companyMap.write.rule.when')}</p>}
                {needs.map((field, place) => <Condition key={`${place} ${field.type}`} field={field} words={fieldWords(t, field, place + 1)} cell={one.when[field.name]} disabled={disabled} onChange={(cell) => setCase(at, { when: withField(one.when, field.name, cell) })} />)}
                <p className="text-label-sm text-secondary">{t('companyMap.write.rule.then')}</p>
                {gives.map((field, place) => <Result key={`${place} ${field.type}`} field={field} words={fieldWords(t, field, place + 1)} value={one.then[field.name]} disabled={disabled} onChange={(value) => setCase(at, { then: withField(one.then, field.name, value) })} />)}
              </li>
            ))}
          </ol>
        )}
        {cases.rows.length > shown && <button type="button" onClick={() => setShown(shown + SHOWN)} className={TEXT_BUTTON} data-more-cases="">{t('studio.map.more', { number: formatNumber(cases.rows.length - shown) })}</button>}
        {gives.length > 0 && (
          <button
            type="button" disabled={disabled} className={`${TEXT_BUTTON} inline-flex items-center gap-1`} data-add-case=""
            onClick={() => { const one = newCase(cases); setShown(Math.max(shown, cases.rows.length + 1)); goes.current = `[data-rule-case="${one.id}"] select, [data-rule-case="${one.id}"] input`; set({ rows: [...cases.rows, one] }) }}
          ><Plus aria-hidden="true" className="size-3.5" />{t(cases.rows.length === 0 ? 'companyMap.write.rule.firstCase' : 'companyMap.write.rule.addCase')}</button>
        )}
        {cases.rows.length > 0 && (cases.otherwise === null ? (
          <button type="button" disabled={disabled} onClick={() => { goes.current = '[data-rule-otherwise] select, [data-rule-otherwise] input'; set({ otherwise: {} }) }} className={TEXT_BUTTON} data-add-otherwise="">{t('companyMap.write.rule.addOtherwise')}</button>
        ) : (
          <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-background p-3" data-rule-otherwise="">
            <div className="flex min-w-0 items-center gap-1">
              <p className="me-auto text-label font-medium">{t('companyMap.write.rule.otherwise')}</p>
              <button type="button" aria-label={t('companyMap.write.rule.removeOtherwise')} disabled={disabled} onClick={() => { goes.current = '[data-add-otherwise]'; set({ otherwise: null }) }} className={ICON} data-otherwise-out=""><X aria-hidden="true" className="size-4" /></button>
            </div>
            {gives.map((field, place) => <Result key={`${place} ${field.type}`} field={field} words={fieldWords(t, field, place + 1)} value={cases.otherwise![field.name]} disabled={disabled} onChange={(value) => set({ otherwise: withField(cases.otherwise!, field.name, value) })} />)}
          </div>
        ))}
        {cases.rows.length > 1 && (
          <Labelled label={t('companyMap.write.rule.fits')}>
            {(ids) => (
              <select {...ids} value={cases.fits} disabled={disabled} onChange={({ target }) => set({ fits: target.value as RuleCases['fits'] })} className={INPUT} data-rule-fits="">
                <option value="one">{t('companyMap.write.rule.fitsOne')}</option>
                <option value="first">{t('companyMap.write.rule.fitsFirst')}</option>
              </select>
            )}
          </Labelled>
        )}
      </div>
    </div>
  )
}

/** What it is called, how it is compared, and the value. On a phone the name stands above. */
const LINE = 'grid min-w-0 grid-cols-2 items-start gap-x-2 gap-y-1 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_minmax(0,3fr)]'
const NAME = 'col-span-2 min-w-0 self-center text-label wrap-anywhere sm:col-span-1'

/** What somebody types stays as they type it, also while nobody can read it yet. What comes from elsewhere, for example from the form as a text, takes its place. */
function useTyped<T>(value: unknown, read: () => T): [T, (next: T, made: unknown) => void] {
  const [typed, setTyped] = useState<T>(read)
  const now = JSON.stringify(value)
  const own = useRef(now)
  const latest = useRef(read)
  latest.current = read
  useEffect(() => {
    if (now === own.current) return
    own.current = now
    setTyped(latest.current())
  }, [now])
  return [typed, (next, made) => { own.current = JSON.stringify(made); setTyped(next) }]
}
const choicesOf = (schema: DataSchema): readonly string[] => (schema.type === 'boolean' ? ['yes', 'no'] : itemsOf((schema as unknown as Fields).enum).map(String))

function Condition({ field: { name, schema }, words, cell, disabled, onChange }: { field: DataField; words: string; cell: unknown; disabled: boolean; onChange(cell: unknown): void }) {
  const t = useMapText()
  // a condition without a value yet is no condition in the entry, and the person has chosen it all the same
  const [{ how, text }, setTyped] = useTyped(cell, () => conditionOf(name, cell, schema))
  const say = (next: How, value: string) => {
    const made = next !== 'any' && value.trim() === '' ? undefined : cellOf(name, next, value, schema)
    setTyped({ how: next, text: value }, made)
    onChange(made)
  }
  const choices = choicesOf(schema)
  return (
    <div className={LINE} data-case-when={name}>
      <span dir="auto" className={NAME}>{words}</span>
      <select aria-label={t('companyMap.write.rule.howOf', { name: words })} value={how} disabled={disabled} onChange={({ target }) => { const next = target.value as How; say(next, next === 'any' ? '' : next === 'is' && choices.length > 0 && !choices.includes(text) ? choices[0]! : text) }} className={`${INPUT} ${how === 'any' ? 'max-sm:col-span-2' : ''}`} data-when-how="">
        <option value="any">{t('companyMap.write.rule.any')}</option>
        {comparisonsFor(schema).map((one: Comparison) => <option key={one} value={one}>{t(`studio.map.questions.condition.op.${one}`)}</option>)}
        {schema.type !== 'boolean' && <option value="text">{t('companyMap.write.rule.asText')}</option>}
      </select>
      {how !== 'any' && <Value label={t('companyMap.write.rule.valueOf', { name: words })} schema={schema} choices={how === 'text' ? [] : choices} isText={how === 'text'} said={saidOf(name, how, text, schema)} text={text} disabled={disabled} onText={(value) => say(how, value)} />}
    </div>
  )
}

function Result({ field: { name, schema }, words, value, disabled, onChange }: { field: DataField; words: string; value: unknown; disabled: boolean; onChange(value: unknown): void }) {
  const t = useMapText()
  const [text, setTyped] = useTyped(value, () => valueText(value, schema))
  const say = (next: string) => { const made = valueOf(next, schema); setTyped(next, made); onChange(made) }
  return (
    <div className={LINE} data-case-then={name}>
      <span dir="auto" className={NAME}>{words}</span>
      <Value label={t('companyMap.write.rule.valueOf', { name: words })} schema={schema} choices={choicesOf(schema)} mayBeEmpty isText={false} isWide said={saidOf(name, 'is', text, schema)} text={text} disabled={disabled} onText={say} />
    </div>
  )
}

interface ValueProps {
  label: string
  schema: DataSchema
  choices: readonly string[]
  mayBeEmpty?: boolean
  isText: boolean
  /** There is no comparison beside it. */
  isWide?: boolean
  /** That nobody can read it, or as which number it was read. */
  said: ReturnType<typeof saidOf>
  text: string
  disabled: boolean
  onText(text: string): void
}

function Value({ label, schema, choices, mayBeEmpty = false, isText, isWide = false, said, text, disabled, onText }: ValueProps) {
  const t = useMapText()
  const id = useId()
  const place = `min-w-0 ${isWide ? 'col-span-2' : ''}`
  if (choices.length > 0) {
    return (
      <select aria-label={label} value={text} disabled={disabled} onChange={({ target }) => onText(target.value)} className={`${INPUT} ${place}`} data-case-value="">
        {(mayBeEmpty || !choices.includes(text)) && <option value={choices.includes(text) ? '' : text}>{(!choices.includes(text) && text) || t('studio.map.questions.form.choose')}</option>}
        {choices.map((one) => <option key={one} value={one}>{schema.type === 'boolean' ? t(one === 'yes' ? 'studio.changes.value.yes' : 'studio.changes.value.no') : one}</option>)}
      </select>
    )
  }
  const format = (schema as unknown as Fields).format
  const wrong = said !== null && 'wrong' in said ? said.wrong : null
  return (
    <div className={`flex flex-col gap-1 ${place}`}>
      <input
        aria-label={label} aria-describedby={`${id}-said`} aria-invalid={wrong !== null || undefined} type={!isText && format === 'date' ? 'date' : 'text'} {...(!isText && (schema.type === 'integer' || format === 'decimal') && numberKeys({ least: (schema as unknown as Fields).minimum as string | number | undefined }))}
        dir="auto" maxLength={2_000} value={text} disabled={disabled} onChange={({ target }) => onText(target.value)} className={INPUT} data-case-value=""
      />
      <p id={`${id}-said`} role="status" className={`text-label-sm wrap-anywhere empty:sr-only ${wrong === null ? 'text-secondary' : 'text-destructive'}`} data-amount-read={wrong === null ? '' : 'wrong'}>
        {wrong === 'number' ? t('studio.map.questions.form.isWrong') : wrong === 'value' ? t('companyMap.write.rule.wrong') : said !== null && 'as' in said ? t('studio.map.questions.form.isRead', { amount: amountWords(said.as) }) : isText ? t(hasLine(schema) ? 'companyMap.write.rule.textHintLine' : 'companyMap.write.rule.textHint') : null}
      </p>
    </div>
  )
}
