/**
 * RPL-5: the question behind a button of a run that needs a word or a second look: what went wrong, why a step begins
 * although others are not over, the decision, the way back and the end. One dialog, with what each button asks.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CUTOVER_LIMITS, type CutoverActionBody, type CutoverStep } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { DangerButton, PrimaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { describedBy, Field } from '../parity/parts'
import { Buttons } from './dialogs'
import { useSend, useStepNames } from './parts'

export type RunQuestion =
  | { ask: 'exception'; step: string; open: string[] }
  | { ask: 'problem' | 'solved' | 'go' | 'no_go' | 'no_return'; step: string }
  | { ask: 'note'; step: string | null }
  | { ask: 'go_back'; undo: number }
  | { ask: 'finish' }
  | { ask: 'stop' }

/** `text`: a reason is needed, may be given, or is not asked for. */
const QUESTIONS = {
  exception: { title: 'specs.cutover.ask.exceptionTitle', text: 'needed', label: 'specs.cutover.ask.exceptionWhy', button: 'specs.cutover.press.startAnyway', danger: false },
  problem: { title: 'specs.cutover.ask.problemTitle', text: 'needed', label: 'specs.cutover.ask.problemWhat', button: 'specs.cutover.ask.problemSave', danger: false },
  solved: { title: 'specs.cutover.ask.solvedTitle', text: 'may', label: 'specs.cutover.ask.solvedHow', button: 'specs.cutover.press.solved', danger: false },
  go: { title: 'specs.cutover.ask.goTitle', text: 'may', label: 'specs.cutover.ask.goWhy', button: 'specs.cutover.press.go', danger: false },
  no_go: { title: 'specs.cutover.ask.noGoTitle', text: 'may', label: 'specs.cutover.ask.goWhy', button: 'specs.cutover.press.noGo', danger: false },
  no_return: { title: 'specs.cutover.ask.noReturnTitle', text: 'none', label: '', button: 'specs.cutover.press.start', danger: true },
  note: { title: 'specs.cutover.ask.noteTitle', text: 'needed', label: 'specs.cutover.ask.note', button: 'specs.cutover.ask.noteSave', danger: false },
  go_back: { title: 'specs.cutover.ask.goBackTitle', text: 'needed', label: 'specs.cutover.ask.goBackWhy', button: 'specs.cutover.press.goBack', danger: true },
  finish: { title: 'specs.cutover.ask.finishTitle', text: 'none', label: '', button: 'specs.cutover.press.finish', danger: false },
  stop: { title: 'specs.cutover.ask.stopTitle', text: 'needed', label: 'specs.cutover.ask.stopWhy', button: 'specs.cutover.press.stop', danger: true },
} as const satisfies Record<RunQuestion['ask'], { title: string; text: 'needed' | 'may' | 'none'; label: string; button: string; danger: boolean }>

function actionOf(q: RunQuestion, about: string, words: string): CutoverActionBody {
  const text = words ? { text: words } : {}
  switch (q.ask) {
    case 'exception':
      return { action: 'start', stepId: q.step, exception: words }
    case 'problem':
      return { action: 'problem', stepId: q.step, text: words }
    case 'solved':
      return { action: 'solved', stepId: q.step, ...text }
    case 'go':
    case 'no_go':
      return { action: 'decide', stepId: q.step, go: q.ask === 'go', ...text }
    case 'no_return':
      return { action: 'start', stepId: q.step }
    case 'note':
      return { action: 'note', ...(about ? { stepId: about } : {}), text: words }
    case 'go_back':
      return { action: 'go_back', text: words }
    case 'finish':
      return { action: 'finish' }
    case 'stop':
      return { action: 'stop', text: words }
  }
}

export function QuestionDialog({ question: q, steps, real, act, onClose, onStale }: { question: RunQuestion; steps: readonly CutoverStep[]; real: boolean; act(body: CutoverActionBody): Promise<void>; onClose(): void; onStale(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const names = useStepNames(steps)
  const { busy, problem, send } = useSend(onStale)
  const [touched, setTouched] = useState(false)
  const [text, setText] = useState('')
  const [about, setAbout] = useState(q.ask === 'note' ? (q.step ?? '') : '')
  const { title, text: asks, label, button, danger } = QUESTIONS[q.ask]
  const words = text.trim()
  const fault = asks === 'needed' && words === '' ? t('specs.cutover.ask.missing') : words.length > CUTOVER_LIMITS.entryChars ? t('specs.cutover.form.tooLong', { max: formatNumber(CUTOVER_LIMITS.entryChars) }) : null
  const shown = touched ? fault : null
  const step = 'step' in q && q.step ? names.get(q.step) : ''
  const Button = danger ? DangerButton : PrimaryButton
  const explain = {
    exception: () => t('specs.cutover.ask.exceptionText', { count: q.ask === 'exception' ? q.open.length : 0, steps: formatList(q.ask === 'exception' ? q.open.map((s) => names.get(s) ?? '') : []) }),
    no_go: () => t('specs.cutover.ask.noGoText'),
    no_return: () => t('specs.cutover.ask.noReturnText'),
    go_back: () => (q.ask === 'go_back' ? t(q.undo === 0 ? 'specs.cutover.ask.goBackNothing' : 'specs.cutover.ask.goBackText', { count: q.undo, formatted: formatNumber(q.undo) }) : ''),
    finish: () => t(real ? 'specs.cutover.ask.finishReal' : 'specs.cutover.ask.finishRehearsal'),
    stop: () => t(real ? 'specs.cutover.ask.stopReal' : 'specs.cutover.ask.stopRehearsal'),
  } as Partial<Record<RunQuestion['ask'], () => string>>
  return (
    <SettingsDialog
      name="cutover-ask"
      title={t(title, { step })}
      description={explain[q.ask] ? <p className="wrap-anywhere">{explain[q.ask]!()}</p> : undefined}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return document.getElementById(`${id}-text`)?.focus()
        void send(() => act(actionOf(q, about, words)))
      }}
      actions={<Buttons busy={busy} onClose={onClose} save=""><Button type="submit" disabled={busy} aria-disabled={busy} data-cutover-ask-confirm={q.ask}>{busy ? t('specs.parity.form.saving') : t(button)}</Button></Buttons>}
    >
      {asks !== 'none' && (
        <Field id={`${id}-text`} label={t(label)} fault={shown}>
          <textarea id={`${id}-text`} autoFocus rows={3} className={`${SPECS_FIELD} min-h-16 py-2`} value={text} disabled={busy} onChange={(event) => setText(event.target.value)} aria-invalid={shown ? true : undefined} aria-describedby={describedBy(`${id}-text`, false, shown !== null)} data-cutover-ask-text="" />
        </Field>
      )}
      {q.ask === 'note' && (
        <Field id={`${id}-about`} label={t('specs.cutover.ask.noteAbout')}>
          <select id={`${id}-about`} className={`${SPECS_FIELD} max-w-full`} value={about} disabled={busy} onChange={(event) => setAbout(event.target.value)} data-cutover-ask-about="">
            <option value="">{t('specs.cutover.ask.noteWhole')}</option>
            {steps.map((s) => <option key={s.id} value={s.id}>{names.get(s.id)}</option>)}
          </select>
        </Field>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
