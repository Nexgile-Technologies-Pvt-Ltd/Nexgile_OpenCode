/** Newer documents count more (KNW-9): a slider from "not at all" to "very much", in words what it does, and which day says how old a document is. */
import { useId, useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { atPlace, type Days, DAYS, halfText, isOwnAge, isSameName, PLACES, placeOf, withoutDay, type WrittenAge, type WrongAge, wrongAge } from '../age.ts'
import { LONGEST_NAME } from '../fields.ts'

interface AgeFieldsProps {
  written: WrittenAge
  /** What was wrong in it when somebody wanted to keep it. */
  wrong: WrongAge | undefined
  /** How many documents have which day. Null: nobody has counted them, as in an index of the company. Undefined: the page has not heard it yet. */
  days: Days | null | undefined
  /** What it helps and what it costs. Left out where the page says it already. */
  more?: string
  /** The heading above says what it is. Left out: the name stands at the slider. */
  named?: string
  /** Nobody has moved the slider, and it stands for several settings that are not the same: what it says then. */
  asIs?: string | undefined
  onChange(written: WrittenAge): void
}

export function AgeFields({ written, wrong, days, more, named, asIs, onChange }: AgeFieldsProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [isOwn, setOwn] = useState(false)
  const place = placeOf(written)
  const isGood = wrongAge(written) === undefined
  const [after, never] = asIs === undefined && written.counts && wrongAge({ ...written, day: 'changed' }) === undefined ? halfText(texts, { days: Number(written.days), floor: Number(written.floor.replace(',', '.')) }) : ['', '']
  const said = asIs ?? (!written.counts ? t('bases.age.not.more') : `${after} ${never}`)
  const showsOwn = isOwn || isOwnAge(written) || wrong?.at === 'days' || wrong?.at === 'floor'
  return (
    <div data-field="age" className="min-w-0 space-y-3 text-label">
      <div>
        {named === undefined && (
          <label htmlFor={id} className="font-medium">
            {t('bases.age')}
          </label>
        )}
        {more !== undefined && (
          <p id={`${id}-more`} className="mt-1 text-secondary">
            {more}
          </p>
        )}
        <div className="mt-1 flex max-w-md items-center gap-3">
          <span aria-hidden className="shrink-0 text-secondary">
            {t('bases.age.not')}
          </span>
          <input
            id={id}
            type="range"
            min={0}
            max={PLACES.length}
            step={1}
            value={place}
            aria-labelledby={named}
            aria-valuetext={said.trim() === '' ? t('bases.age.own') : said}
            aria-describedby={more === undefined ? undefined : `${id}-more`}
            onChange={(event) => onChange(atPlace(written, Number(event.target.value)))}
            // it stands for several settings: whoever presses it where it is means this place for all
            onClick={asIs === undefined ? undefined : (event) => onChange(atPlace(written, Number(event.currentTarget.value)))}
            className="block h-8 w-full min-w-0 cursor-pointer accent-accent-solid pointer-coarse:h-11"
          />
          <span aria-hidden className="shrink-0 text-secondary">
            {t('bases.age.much')}
          </span>
        </div>
        {/* the slider says the same to whoever hears the page */}
        <p aria-hidden data-age={place} className="mt-1">
          {after === '' ? said : <strong className="font-semibold">{after}</strong>} {never}
        </p>
      </div>
      {written.counts && asIs === undefined && (
        <>
          <WhichDay written={written} error={wrong?.at === 'field' ? t(wrong.text) : null} days={days ?? null} onChange={onChange} />
          {isGood && days !== undefined && <WithoutDay written={written} days={days} />}
          <details open={showsOwn} onToggle={(event) => setOwn(event.currentTarget.open)}>
            <summary className="cursor-pointer font-medium pointer-coarse:py-3">{t('bases.age.own')}</summary>
            <div className="mt-2 grid grid-cols-2 gap-3">
              <Field field="age.days" label={t('bases.age.days')} error={wrong?.at === 'days' ? t(wrong.text) : null}>
                {(shared) => <input {...shared} inputMode="numeric" maxLength={6} value={written.days} onChange={(event) => onChange({ ...written, days: event.target.value })} />}
              </Field>
              <Field field="age.floor" label={t('bases.age.floor')} error={wrong?.at === 'floor' ? t(wrong.text) : null}>
                {(shared) => <input {...shared} inputMode="decimal" maxLength={6} value={written.floor} onChange={(event) => onChange({ ...written, floor: event.target.value })} />}
              </Field>
            </div>
          </details>
        </>
      )}
    </div>
  )
}

const OTHER = 'other'
const FIELD_AT = 'field:'

function WhichDay({ written, error, days, onChange }: { written: WrittenAge; error: string | null; days: Days | null; onChange(written: WrittenAge): void }) {
  const { t } = useTexts()
  const names = days?.fields.map(({ name }) => name) ?? []
  const own = written.day === 'field' ? names.find((name) => isSameName(name, written.field)) : undefined
  /** This one writes the name: the field is in no document yet, or nobody has counted them. */
  const isWritten = written.day === 'field' && own === undefined
  return (
    <div className="space-y-2">
      <Field field="age.day" label={t('bases.age.which')} error={null}>
        {(shared) => (
          <select
            {...shared}
            value={written.day !== 'field' ? written.day : isWritten ? OTHER : `${FIELD_AT}${own}`}
            onChange={({ target: { value } }) => onChange(value === OTHER ? { ...written, day: 'field', field: '' } : value.startsWith(FIELD_AT) ? { ...written, day: 'field', field: value.slice(FIELD_AT.length) } : { ...written, day: value as WrittenAge['day'], field: '' })}
          >
            {DAYS.filter((day) => day !== 'field').map((day) => (
              <option key={day} value={day}>
                {t(`bases.age.day.${day}`)}
              </option>
            ))}
            {names.map((name) => (
              <option key={name} value={`${FIELD_AT}${name}`}>
                {t('bases.age.day.field', { field: visible(name) })}
              </option>
            ))}
            <option value={OTHER}>{t('bases.age.day.other')}</option>
          </select>
        )}
      </Field>
      {isWritten && (
        <Field field="age.field" label={t('bases.about.field')} error={error}>
          {({ className: _, ...shared }) => <input {...shared} dir="auto" maxLength={LONGEST_NAME} value={written.field} onChange={(event) => onChange({ ...written, field: event.target.value })} className={FIELD} />}
        </Field>
      )}
    </div>
  )
}

/** `41 documents have no such day. They count neither as new nor as old.` */
function WithoutDay({ written, days }: { written: WrittenAge; days: Days | null }) {
  const { t } = useTexts()
  const lacks = withoutDay(written, days)
  if (lacks === null) return <p className="text-secondary">{t('bases.age.lacks.unknown')}</p>
  if (days!.documents === 0 || lacks === 0) return null
  if (lacks === days!.documents) return <p className="font-medium">{t('bases.age.lacks.all')}</p>
  return (
    <p data-lacks={lacks} className="text-secondary">
      {t('bases.age.lacks', { count: lacks })}
    </p>
  )
}
