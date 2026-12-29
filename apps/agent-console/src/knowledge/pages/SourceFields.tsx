/** What a website of a knowledge base is: where the reading begins, which pages come, how far and how often. For a new one and for one that is there. */
import { useId, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { cronOf, type Day, dayAndTime, dayName, DAYS, LIMITS, REPEATS, repeatText, type WrittenSource, type WrongSource } from '../sources.ts'

export interface SourceFieldsProps {
  written: WrittenSource
  wrong: WrongSource
  onChange(more: Partial<WrittenSource>): void
}

/** The four that stand in one line on the card. */
export function MainFields({ written: { taken, depth, most, repeats }, wrong, onChange }: SourceFieldsProps) {
  const { t } = useTexts()
  const said = (name: keyof WrongSource) => (wrong[name] ? t(wrong[name], { most: name === 'depth' ? LIMITS.deepest : name === 'most' ? LIMITS.pages : LIMITS.patterns }) : null)
  return (
    <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)]">
      <Field field="taken" label={t('bases.sources.take')} error={said('taken')}>
        {(shared) => <input {...shared} value={taken} placeholder={t('bases.sources.take.all')} maxLength={20_000} spellCheck={false} autoCapitalize="none" autoComplete="off" onChange={(event) => onChange({ taken: event.target.value })} />}
      </Field>
      <Field field="depth" label={t('bases.sources.depth')} error={said('depth')}>
        {(shared) => <input {...shared} inputMode="numeric" autoComplete="off" value={depth} maxLength={4} onChange={(event) => onChange({ depth: event.target.value })} />}
      </Field>
      <Field field="most" label={t('bases.sources.most')} error={said('most')}>
        {(shared) => <input {...shared} inputMode="numeric" autoComplete="off" value={most} maxLength={9} onChange={(event) => onChange({ most: event.target.value })} />}
      </Field>
      <RepeatsField repeats={repeats} error={said('repeats')} onChange={(next) => onChange({ repeats: next })} />
    </div>
  )
}

/** On the line of the list that opens a day and a time. No schedule is called like this. */
const [NEVER, OTHER] = ['-', '+']

export function RepeatsField({ repeats, error, onChange }: { repeats: string | null; error: string | null; onChange(repeats: string | null): void }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const isOffered = (REPEATS as readonly (string | null)[]).includes(repeats)
  const [own, setOwn] = useState<{ day: Day; time: string } | null>(null)
  const say = (next: { day: Day; time: string }): void => {
    setOwn(next)
    onChange(cronOf(next.day, next.time) ?? '')
  }
  return (
    <Field field="repeats" label={t('bases.sources.repeats')} error={error}>
      {(shared) => (
        <>
          <select
            {...shared}
            value={own ? OTHER : (repeats ?? NEVER)}
            onChange={({ target: { value } }) => {
              if (value === OTHER) return say((repeats && dayAndTime(repeats)) || { day: '1-5', time: '06:00' })
              setOwn(null)
              onChange(value === NEVER ? null : value)
            }}
          >
            {REPEATS.map((one) => (
              <option key={one} value={one ?? NEVER}>
                {repeatText(texts, one)}
              </option>
            ))}
            {/* what somebody has chosen before, or a program has written */}
            {!isOffered && !own && repeats !== null && <option value={repeats}>{repeatText(texts, repeats)}</option>}
            <option value={OTHER}>{t('bases.sources.repeats.other')}</option>
          </select>
          {own && (
            <span className="mt-2 flex flex-wrap gap-2">
              <select aria-label={t('bases.sources.repeats.day.of')} value={own.day} onChange={({ target: { value } }) => say({ ...own, day: value as Day })} className={`${FIELD} min-w-0 flex-1 basis-36`}>
                {DAYS.map((day) => (
                  <option key={day} value={day}>
                    {day === '*' ? t('bases.sources.day.every') : day === '1-5' ? t('bases.sources.day.work') : day === 'first' ? t('bases.sources.day.first') : dayName(texts, day)}
                  </option>
                ))}
              </select>
              <input type="time" aria-label={t('bases.sources.repeats.time')} aria-describedby={error ? `${id}-time` : undefined} aria-invalid={error !== null} value={own.time} onChange={(event) => say({ ...own, time: event.target.value })} className={`${FIELD} flex-1 basis-28`} />
            </span>
          )}
        </>
      )}
    </Field>
  )
}

export function StartField({ written: { start }, wrong, onChange, isNew = false }: SourceFieldsProps & { isNew?: boolean }) {
  const { t } = useTexts()
  return (
    <Field field="start" label={t(isNew ? 'bases.sources.start' : 'bases.sources.starts')} hint={t(isNew ? 'bases.sources.start.more' : 'bases.sources.starts.more', { most: LIMITS.starts })} error={wrong.start ? t(wrong.start, { most: LIMITS.starts }) : null}>
      {(shared) => (
        <textarea {...shared} rows={isNew ? 1 : Math.min(6, start.split('\n').length + 1)} value={start} maxLength={12_000} spellCheck={false} autoCapitalize="none" placeholder={t('bases.sources.start.such')} onChange={(event) => onChange({ start: event.target.value })} />
      )}
    </Field>
  )
}

export function MoreFields({ area, written: { title, files, connection }, wrong, onChange, isNew = false }: SourceFieldsProps & { area: AreaOfMe; isNew?: boolean }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <>
      <Field field="title" label={t('bases.sources.name')} {...(isNew && { hint: t('bases.sources.name.more') })} error={wrong.title ? t(wrong.title) : null}>
        {(shared) => <input {...shared} value={title} maxLength={LIMITS.title} autoComplete="off" onChange={(event) => onChange({ title: event.target.value })} />}
      </Field>
      <div>
        <label className="flex min-h-9 items-center gap-3 text-label font-medium pointer-coarse:min-h-11">
          <Switch isOn={files} onTurn={(is) => onChange({ files: is })} aria-describedby={id} />
          {t('bases.sources.files')}
        </label>
        <p id={id} className="text-label text-secondary">
          {t('bases.sources.files.more')}
        </p>
      </div>
      {area.roles.includes('administrator') ? <SignInField area={area.id} connection={connection} onChange={onChange} /> : connection !== '' && <p className="text-label">{t('bases.sources.signsIn', { connection: visible(connection) })}</p>}
    </>
  )
}

/** Only an administrator says which connection signs in: whoever searches in the base reads what stands behind it. */
function SignInField({ area, connection, onChange }: { area: string; connection: string; onChange(more: Partial<WrittenSource>): void }) {
  const { t } = useTexts()
  const { data } = useAnswer('connections.list', { params: { area } })
  const all = [...new Set([...(connection === '' ? [] : [connection]), ...(data?.connections ?? []).filter(({ kind }) => kind === 'http').map(({ name }) => name)])]
  return (
    <Field field="connection" label={t('bases.sources.signIn')} hint={t('bases.sources.signIn.more')} error={null}>
      {(shared) => (
        <select {...shared} value={connection} onChange={(event) => onChange({ connection: event.target.value })}>
          <option value="">{t('bases.sources.signIn.none')}</option>
          {all.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}
