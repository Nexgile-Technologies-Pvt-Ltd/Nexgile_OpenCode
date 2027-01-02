/** What would have been right in a case: the form for whoever says it, and the same to read for whoever has to agree. */
import { startOf } from '@nexgile/agent-spec/cut'
import type { ReactNode } from 'react'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { mayType, nameOf, placeOf, type RightForm, SAID, type Said, type Wrong } from '../right.ts'
import { type OpenCase, plainOf, type ShownField } from '../words.ts'
import type { Level } from './Look.tsx'

const LONGEST_TEXT = 800

export interface RightFieldsProps {
  open: OpenCase
  form: RightForm
  wrong: Wrong | null
  onChange(form: RightForm): void
}

export function RightFields({ open: { shown: { end, could, answers }, judges }, form, wrong, onChange }: RightFieldsProps) {
  const { t } = useTexts()
  const set = (part: Partial<RightForm>): void => onChange({ ...form, ...part })
  const says = (place: string): string | null => {
    const why = wrong?.get(place)
    return why ? t(why) : null
  }
  const others = could.actions.filter(({ id }) => !end.actions.some(({ action }) => action === id))
  return (
    <>
      <Field field="text" label={t(form.asItWas ? 'caseTests.right.why' : 'caseTests.right')} hint={form.asItWas ? undefined : t('caseTests.right.hint')} error={says('text')}>
        {(shared) => <textarea {...shared} rows={2} maxLength={LONGEST_TEXT} value={form.text} onChange={(event) => set({ text: event.target.value })} />}
      </Field>
      <Tick isOn={form.asItWas} onChange={(asItWas) => set({ asItWas })}>
        {t('caseTests.right.asItWas')}
      </Tick>
      {!form.asItWas && (
        <>
          {could.results.length > 1 && (
            <Field field="result" label={t('caseTests.right.result')} error={says('result')}>
              {(shared) => (
                <select {...shared} value={form.result} onChange={(event) => set({ result: event.target.value })}>
                  <option value="">{t('caseTests.right.result.choose')}</option>
                  {could.results.map((result) => (
                    <option key={result} value={result}>
                      {result === end.result ? t('caseTests.right.result.was', { result: visible(result) }) : visible(result)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          {end.actions.map(({ title, times, fields }, at) => {
            const typed = fields.filter(mayType)
            return (
              <Field key={at} field={`action ${at}`} label={times > 1 ? t('caseTests.right.action.times', { action: visible(title), count: times }) : visible(title)} hint={shortOf(fields)} error={null}>
                {(shared) => (
                  <>
                    <select {...shared} value={form.actions[at]} onChange={(event) => set({ actions: form.actions.with(at, event.target.value as Said) })}>
                      {SAID.filter((one) => one !== 'other' || typed.length > 0).map((one) => (
                        <option key={one} value={one}>
                          {t(`caseTests.right.action.${one}`)}
                        </option>
                      ))}
                    </select>
                    {form.actions[at] === 'other' && (
                      <div className="mt-2 space-y-2 border-s-2 border-subtle ps-3">
                        {typed.map((field, index) => (
                          <Value key={index} field={field} place={placeOf(at, nameOf(field))} value={form.values[at]![nameOf(field)]!} error={says(placeOf(at, nameOf(field)))} onWrite={(value) => set({ values: form.values.with(at, { ...form.values[at], [nameOf(field)]: value }) })} />
                        ))}
                      </div>
                    )}
                  </>
                )}
              </Field>
            )
          })}
          {others.length > 0 && (
            <Choices field="more" label={t('caseTests.right.more')} error={null}>
              {others.map(({ id, title }) => (
                <Tick key={id} isOn={form.more.includes(id)} onChange={(isOn) => set({ more: isOn ? [...form.more, id] : form.more.filter((one) => one !== id) })}>
                  {visible(title)}
                </Tick>
              ))}
            </Choices>
          )}
          {answers.length > 0 && (
            <Choices field="unasked" label={t('caseTests.right.unasked')} error={null}>
              {answers.map(({ title }, at) => (
                <Tick key={at} isOn={form.unasked.includes(at)} onChange={(isOn) => set({ unasked: isOn ? [...form.unasked, at].sort((a, b) => a - b) : form.unasked.filter((one) => one !== at) })}>
                  {visible(title)}
                </Tick>
              ))}
            </Choices>
          )}
          {judges.length > 0 && (
            <Field field="judge" label={t('caseTests.right.judge')} hint={t('caseTests.right.judge.hint')} error={null}>
              {(shared) => (
                <select {...shared} value={form.judge} onChange={(event) => set({ judge: event.target.value })}>
                  {judges.map(({ judge, title }) => (
                    <option key={judge} value={judge}>
                      {visible(title)}
                    </option>
                  ))}
                  <option value="">{t('caseTests.right.judge.none')}</option>
                </select>
              )}
            </Field>
          )}
        </>
      )}
    </>
  )
}

function Tick({ isOn, onChange, children }: { isOn: boolean; onChange(isOn: boolean): void; children: ReactNode }) {
  return (
    <label className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
      <input type="checkbox" className="size-4 shrink-0" checked={isOn} onChange={(event) => onChange(event.target.checked)} />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </label>
  )
}

interface ValueProps {
  field: ShownField
  place: string
  value: string
  error: string | null
  onWrite(value: string): void
}

function Value({ field, place, value, error, onWrite }: ValueProps) {
  const { t } = useTexts()
  return (
    <Field field={place} label={visible(nameOf(field))} error={error}>
      {(shared) =>
        typeof field.plain === 'boolean' ? (
          <select {...shared} value={value} onChange={(event) => onWrite(event.target.value)}>
            <option value="true">{t('runs.yes')}</option>
            <option value="false">{t('runs.no')}</option>
          </select>
        ) : (
          <input {...shared} className={FIELD} autoComplete="off" value={value} onChange={(event) => onWrite(event.target.value)} />
        )
      }
    </Field>
  )
}

/** With which input it was done, in one line: the same action can stand there twice. */
const shortOf = (fields: readonly ShownField[]): string => fields.map(({ name, value }) => `${visible(plainOf(name))}: ${visible(plainOf(value).replace(/\s+/g, ' '))}`).map((one) => (one.length > 80 ? `${startOf(one, 80).trimEnd()}…` : one)).slice(0, 4).join(' · ')

/** The same to read. */
export function RightSaid({ open: { shown: { end, could, answers }, judges, right }, level: Title }: { open: OpenCase; level: Level }) {
  const { t } = useTexts()
  if (right === null) return null
  const titleOf = (id: string): string => visible(could.actions.find((one) => one.id === id)?.title ?? end.actions.find((one) => one.action === id)?.title ?? id)
  const wasDone = (id: string): boolean => end.actions.some(({ action }) => action === id)
  return (
    <div className="space-y-1 text-label">
      <Title className="font-semibold">{t('caseTests.right')}</Title>
      {right.asItWas && <p>{t('caseTests.said.asItWas')}</p>}
      {right.text !== '' && <p className="whitespace-pre-wrap wrap-anywhere"><bdi>{visible(right.text)}</bdi></p>}
      {!right.asItWas && (
        <ul className="list-disc space-y-0.5 ps-5">
          {right.result !== null && <li>{t('caseTests.said.result', { result: visible(right.result) })}</li>}
          {right.actions.map(({ action, times, at, with: given }, index) => {
            const values = Object.entries(given).map(([name, value]) => `${visible(name)}: ${visible(String(value))}`)
            const how = at !== null ? (values.length === 0 ? 'same' : 'other') : times === 0 ? 'not' : wasDone(action) ? 'only' : 'more'
            return (
              <li key={index} className="wrap-anywhere">
                {t(`caseTests.said.${how}`, { action: titleOf(action), count: times, values: values.join(', ') })}
              </li>
            )
          })}
          {right.unasked.map((at) => (
            <li key={`unasked ${at}`}>{t('caseTests.said.unasked', { step: visible(answers[at]?.title ?? '') })}</li>
          ))}
          {right.judge !== null && <li>{t('caseTests.said.judge', { judge: visible(judges.find(({ judge }) => judge === right.judge)?.title ?? right.judge) })}</li>}
        </ul>
      )}
    </div>
  )
}
