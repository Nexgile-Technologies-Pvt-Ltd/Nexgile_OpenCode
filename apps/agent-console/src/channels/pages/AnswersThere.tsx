/** What people may answer in the chat program itself: which approvals, and whether questions too. Without anything here they answer in the Console. */
import { type ReactNode, useId } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Choices, Field } from '../../ui/PageField.tsx'
import { ALSO_FOR_GOOD, APPROVALS, type ApprovalsThere, type Draft, QUESTIONS } from '../form.ts'
import { Yes } from './Parts.tsx'

interface AnswersThereProps {
  /** As people call the chat program. */
  channel: string
  draft: Draft
  isLocked: boolean
  wrong: ReadonlyMap<string, ReactNode>
  /** The field that a person has touched, and what the draft has now. */
  set(at: string, next: Partial<Draft>): void
}

export function AnswersThere({ channel, draft, isLocked, wrong, set }: AnswersThereProps) {
  const { t } = useTexts()
  const id = useId()
  const { may, most, currency } = draft.approvals
  const change = (at: string, next: Partial<ApprovalsThere>): void => set(at, { approvals: { ...draft.approvals, ...next } })
  const turn = (name: string) => (isOn: boolean) => set(name, { yes: { ...draft.yes, [name]: isOn } })
  return (
    <section aria-labelledby={id} className="space-y-3">
      <div>
        <h3 id={id} className="text-label font-medium">
          {t('channels.answers', { channel })}
        </h3>
        <p className="text-label text-secondary">{t('channels.answers.hint', { channel })}</p>
      </div>
      <Choices field="approvals" label={t('channels.answers.approvals')} error={wrong.get('approvals') ?? null}>
        {APPROVALS.map((one) => (
          <label key={one} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
            <input type="radio" name={`${id}-may`} className="mt-1 size-4 shrink-0" checked={may === one} disabled={isLocked} onChange={() => change('approvals', { may: one })} />
            <span className="min-w-0">{t(`channels.answers.approvals.${one}`)}</span>
          </label>
        ))}
      </Choices>
      {may === 'upTo' && (
        <div className="grid items-end gap-3 ps-6 sm:grid-cols-2">
          <Field field="most" label={t('channels.answers.most')} hint={t('channels.answers.most.hint')} error={wrong.get('most') ?? null}>
            {(shared) => <input {...shared} value={most} readOnly={isLocked} required inputMode="decimal" autoComplete="off" maxLength={24} onChange={(event) => change('most', { most: event.target.value })} />}
          </Field>
          <Field field="currency" label={t('channels.answers.currency')} hint={t('channels.answers.currency.hint')} error={wrong.get('currency') ?? null}>
            {(shared) => <input {...shared} value={currency} readOnly={isLocked} required spellCheck={false} autoComplete="off" autoCapitalize="characters" maxLength={3} onChange={(event) => change('currency', { currency: event.target.value })} />}
          </Field>
        </div>
      )}
      {may !== 'none' && <Yes name={ALSO_FOR_GOOD} label={t('channels.answers.forGood')} hint={t('channels.answers.forGood.hint')} isOn={draft.yes[ALSO_FOR_GOOD]!} isLocked={isLocked} error={wrong.get(ALSO_FOR_GOOD) ?? null} set={turn(ALSO_FOR_GOOD)} />}
      <Yes name={QUESTIONS} label={t('channels.answers.questions')} hint={t('channels.answers.questions.hint')} isOn={draft.yes[QUESTIONS]!} isLocked={isLocked} error={wrong.get(QUESTIONS) ?? null} set={turn(QUESTIONS)} />
    </section>
  )
}
