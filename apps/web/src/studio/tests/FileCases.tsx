/** The cases that a file gives (EVL-4), before they are kept: how many, a sample without personal data, and the lines that give none. */
import { useId, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioPastLooked, StudioPastSample } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { decidedBy } from '../row-words'
import { dayWords } from '../words'
import { FIELD, LABEL, Marked, Section, SUMMARY, Values } from './parts'
import type { ReadingForm } from './reading-form'
import { decisionWords } from './values'

interface FileCasesProps {
  looked: StudioPastLooked
  read: NonNullable<StudioPastLooked['read']>
  form: ReadingForm
  onForm(form: ReadingForm): void
  /** The form says still what it said when these cases were read. */
  isFresh: boolean
  heading: RefObject<HTMLHeadingElement>
  disabled: boolean
  leaveOut: readonly number[]
  onLeaveOut(lines: readonly number[]): void
  foot: ReactNode
}

/** Names that somebody typed, one on a line. One letter would be replaced everywhere, and is no name. */
export const namesIn = (text: string): string[] => [...new Set(text.split('\n').map((line) => line.trim()).filter((line) => line.length >= 2 && line.length <= 200))]

export function FileCases({ looked, read, form, onForm, isFresh, heading, disabled, leaveOut, onLeaveOut, foot }: FileCasesProps) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState('')
  // a name that was replaced is in no case any more, and the person can still take it back
  const found = [...new Set([...form.names.filter((name) => !namesIn(typed).includes(name)), ...read.names])]
  const chosen = (name: string) => form.names.includes(name)
  const setNames = (names: readonly string[]) => onForm({ ...form, names: [...new Set(names)].slice(0, 500) })
  const { cases, questions, differ, unusable, firstUnusable, notes, sample, withNames } = read
  return (
    <Section title={t('studio.tests.found.title')} name="cases" heading={heading}>
      <ul className="flex list-disc flex-col gap-1 ps-5" data-found-cases={cases}>
        <li>{t('studio.tests.found.cases', { count: cases, number: formatNumber(cases) })}</li>
        {questions > 0 && <li>{t('studio.tests.found.questions', { count: questions, number: formatNumber(questions) })}</li>}
        {differ > 0 && <li>{t('studio.tests.found.differ', { count: differ, number: formatNumber(differ) })}</li>}
        {unusable > 0 && <li>{t('studio.tests.found.unusable', { count: unusable, number: formatNumber(unusable) })}</li>}
      </ul>
      {notes.length > 0 && <ul className="flex flex-col gap-1">{notes.map((note, index) => <li key={index} dir="auto" className="wrap-anywhere">{written(note)}</li>)}</ul>}
      {firstUnusable.length > 0 && (
        <details open={firstUnusable.length <= 5 || undefined} data-unusable={unusable}>
          <summary className={SUMMARY}>{t('studio.tests.found.why')}</summary>
          <ul className="mt-1 flex flex-col gap-1">
            {firstUnusable.map(({ place, message }, index) => <li key={index} dir="auto" className="wrap-anywhere">{t('studio.tests.found.reason', { place: t(`studio.tests.found.place.${looked.file.kind}`, { place }), message: written(message) })}</li>)}
          </ul>
          {unusable > firstUnusable.length && <p>{t('studio.tests.found.moreUnusable', { count: unusable - firstUnusable.length, number: formatNumber(unusable - firstUnusable.length) })}</p>}
        </details>
      )}
      {cases > 0 && (
        <fieldset className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-names="">
          <legend className="px-1 font-medium">{t('studio.tests.found.names')}</legend>
          <p>{withNames > 0 ? t('studio.tests.found.withNames', { count: withNames, number: formatNumber(withNames) }) : t('studio.tests.found.noNames')}</p>
          {found.length > 0 && (
            <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
              {found.map((name) => (
                <label key={name} className="flex min-w-0 items-start gap-2">
                  <input type="checkbox" checked={chosen(name)} disabled={disabled} onChange={(event) => setNames(event.target.checked ? [...form.names, name] : form.names.filter((other) => other !== name))} className="mt-1 shrink-0 accent-[var(--color-accent-solid)]" data-name={name} />
                  <span dir="auto" className="min-w-0 wrap-anywhere">{written(name)}</span>
                </label>
              ))}
            </div>
          )}
          <label htmlFor={`${id}-names`} className={LABEL}>{t('studio.tests.found.moreNames')}</label>
          <textarea
            id={`${id}-names`} dir="auto" rows={2} value={typed} disabled={disabled} autoComplete="off" spellCheck={false} className={`${FIELD} py-1.5`} data-more-names=""
            onChange={(event) => {
              const before = namesIn(typed)
              setTyped(event.target.value)
              setNames([...form.names.filter((name) => !before.includes(name)), ...namesIn(event.target.value)])
            }}
          />
          <p className="text-label-sm text-secondary">{t('studio.tests.found.namesAbout')}</p>
        </fieldset>
      )}
      {sample.length > 0 && (
        <>
          <h4 className="font-semibold">{t('studio.tests.found.sample', { count: sample.length })}</h4>
          <ul role="list" className="flex min-w-0 flex-col gap-3">
            {sample.map((one) => <Sample key={`${one.place}`} one={one} looked={looked} isLeft={leaveOut.includes(one.place)} disabled={disabled} onLeave={(isLeft) => onLeaveOut(isLeft ? [...leaveOut, one.place] : leaveOut.filter((place) => place !== one.place))} />)}
          </ul>
        </>
      )}
      {!isFresh && <Notice tone="info">{t('studio.tests.file.changed')}</Notice>}
      {isFresh && withNames > 0 && <Notice tone="info">{t('studio.tests.found.namesStay', { count: withNames, number: formatNumber(withNames) })}</Notice>}
      {foot}
    </Section>
  )
}

function Sample({ one, looked, isLeft, disabled, onLeave }: { one: StudioPastSample; looked: StudioPastLooked; isLeft: boolean; disabled: boolean; onLeave(isLeft: boolean): void }) {
  const { t } = useTranslation()
  const { place, input, start, decision, day, replaced, perhapsNames, isBlind, now } = one
  const names = perhapsNames.map((name) => written(name))
  const count = Object.values(replaced).reduce((sum, number) => sum + number, 0)
  const words = t(`studio.tests.found.place.${looked.file.kind}`, { place })
  return (
    <li className={`flex min-w-0 flex-col gap-2 rounded-md border border-border p-3 ${isLeft ? 'opacity-60' : ''}`} data-sample={place}>
      <p className="font-medium">{day ? t('studio.tests.found.placeDay', { place: words, day: dayWords(day) }) : words}</p>
      <Values values={input} fields={looked.fields.input} marks={names} />
      {start && <Values values={start} fields={[]} marks={names} />}
      <p dir="auto" className="wrap-anywhere"><Marked text={t('studio.tests.case.said', { decision: decisionWords(t, decision, looked.fields.decision) })} words={names} /></p>
      {now?.decision && <p dir="auto" className="wrap-anywhere" data-sample-now="">{t('studio.tests.case.now', { decision: decisionWords(t, now.decision, looked.fields.decision) })}{decidedBy(t, now)}</p>}
      {now && !now.decision && <p dir="auto" className="wrap-anywhere">{t('studio.tests.case.silent')} {now.message}</p>}
      {count > 0 && <p className="text-label-sm text-secondary" data-replaced={count}>{t('studio.tests.found.replaced', { count })}</p>}
      {names.length > 0 && <p dir="auto" className="text-label-sm wrap-anywhere">{t('studio.tests.found.perhaps', { names: names.join(', ') })}</p>}
      {isBlind && <p className="text-label-sm">{t('studio.tests.found.blind')}</p>}
      <label className="flex w-fit items-start gap-2">
        <input type="checkbox" checked={isLeft} disabled={disabled} onChange={(event) => onLeave(event.target.checked)} aria-label={t('studio.tests.found.leaveOutOf', { place: words })} className="mt-1 shrink-0 accent-[var(--color-accent-solid)]" data-leave-out={place} />
        <span>{t('studio.tests.found.leaveOut')}</span>
      </label>
    </li>
  )
}
