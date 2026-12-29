/** What the workflow gets with each start: as its package says, a value that stays, or one that goes with the time, such as the day before. */
import type { ReactNode } from 'react'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { InputFields } from '../../starts/pages/InputFields.tsx'
import { fieldOf, needs } from '../../starts/input.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { canWrite, type Choices, type FieldDraft, fieldDraft, type OneSchedule, type Source, takesTime, timesFor, type TimeValue } from '../form.ts'

interface InputPartProps {
  input: ObjectData
  ofPackage: OneSchedule['ofPackage']
  fields: Readonly<Record<string, FieldDraft>>
  timeValues: Choices['timeValues']
  /** By the place of the field, without `input.` before it. */
  wrong: ReadonlyMap<string, ReactNode>
  /** The same as a text, for the fields that take no other. */
  wrongText: ReadonlyMap<string, string>
  set(name: string, draft: FieldDraft): void
  /** What stood there as wrong belongs to rows that have other numbers now. */
  forget(place: string): void
}

export function InputPart({ input, ofPackage, fields, ...shared }: InputPartProps) {
  const { t } = useTexts()
  const all = Object.entries(input.properties)
  return (
    <fieldset className="space-y-4 border-t border-subtle pt-4">
      <legend className="float-start mb-2 w-full text-label font-semibold">{t('schedules.form.input')}</legend>
      {all.length === 0 && <p className="clear-both text-label text-secondary">{t('starts.form.nothing')}</p>}
      {all.map(([name]) => (
        <OneField key={name} name={name} input={input} ofPackage={ofPackage} draft={fields[name] ?? fieldDraft(name, input, ofPackage)} {...shared} />
      ))}
    </fieldset>
  )
}

function OneField({ name, input, ofPackage, draft, timeValues, wrong, wrongText, set, forget }: Omit<InputPartProps, 'fields'> & { name: string; draft: FieldDraft }) {
  const { t } = useTexts()
  const schema = input.properties[name]!
  const isNeeded = needs(input, name) && schema.nullable !== true
  const { title, description } = fieldOf(name, schema, isNeeded)
  const isOfPackage = ofPackage !== null && Object.hasOwn(ofPackage.input, name)
  const times = takesTime(schema) ? timesFor(schema, timeValues) : []
  const sources: Source[] = [...(isOfPackage ? (['package'] as const) : isNeeded && canWrite(schema) ? [] : (['empty'] as const)), ...(canWrite(schema) ? (['value'] as const) : []), ...(times.length > 0 ? (['time'] as const) : [])]
  const time = times.some(({ id }) => id === draft.time) ? draft.time : (times.find(({ id }) => id === 'day_before') ?? times[0])?.id
  const example = times.find(({ id }) => id === time)?.now
  const shown = sources.includes(draft.from) ? draft.from : sources[0]!
  const written = (
    <InputFields
      schema={{ ...input, properties: { [name]: schema }, required: [name] }}
      draft={{ [name]: draft.value }}
      onWrite={(all) => set(name, { ...draft, from: 'value', value: (all as Record<string, FieldDraft['value']>)[name] })}
      problems={wrongText}
      isOff={false}
      forget={forget}
      desk={null}
    />
  )
  // one way is no choice, and the field alone says what it is for
  if (sources.length === 1 && shown === 'value') return <div className="clear-both">{written}</div>
  return (
    <div className="clear-both space-y-2">
      <Field field={`input.${name}`} label={isNeeded ? visible(title) : `${visible(title)} ${t('inbox.field.optional')}`} hint={description ? visible(description) : undefined} error={shown === 'value' ? null : (wrong.get(name) ?? null)}>
        {(field) => (
          <select {...field} value={shown} onChange={(event) => set(name, { ...draft, from: event.target.value as Source, time: time ?? draft.time })}>
            {sources.map((source) => (
              <option key={source} value={source}>
                {source === 'package' ? packageWords(t, ofPackage!.input[name]) : t(`schedules.form.source.${source}`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      {shown === 'value' && <div className="sm:ps-6">{written}</div>}
      {shown === 'time' && (
        <div className="text-label sm:ps-6">
          <label htmlFor={`time-${name}`} className="mb-1 block text-secondary">
            {t('schedules.form.time')}
          </label>
          <select id={`time-${name}`} aria-describedby={example ? `now-${name}` : undefined} value={time} onChange={(event) => set(name, { ...draft, from: 'time', time: event.target.value as TimeValue })} className="min-h-9 w-full max-w-md rounded-lg border border-control bg-paper px-3 py-1.5 text-label-sm pointer-coarse:min-h-11">
            {times.map(({ id }) => (
              <option key={id} value={id}>
                {t(`schedules.time.${id}`)}
              </option>
            ))}
          </select>
          {example && (
            <p id={`now-${name}`} className="mt-1 text-secondary">
              {t('schedules.form.time.now', { value: example })}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/** Its file writes a value, or an expression that only its author reads. */
function packageWords(t: ReturnType<typeof useTexts>['t'], written: unknown): string {
  const isPlain = (typeof written === 'string' && !/^\s*=|\$\{|\{\{/.test(written) && written.length <= 60) || typeof written === 'number' || typeof written === 'boolean'
  return isPlain ? t('schedules.form.source.package.value', { value: visible(String(written)) }) : t('schedules.form.source.package')
}
