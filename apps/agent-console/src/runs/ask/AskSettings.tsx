/** Which model answers questions about runs, and what the answers of a day may cost: the setting `runQuestions` of the area, changed where people see what it is for. */
import { useRef, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import { amountProblem } from '../../budgets/form.ts'
import { readAmount, writtenAmount } from '../../budgets/words.ts'
import type { TextKey } from '../../i18n/index.ts'
import { Refused } from '../../settings/pages/Refused.tsx'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { amountIn } from '../lengths.ts'

export function AskSettings({ area, known }: { area: string; known: Shown<Answer<'run_questions.list'>> }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const { model, money, change, roles } = known.data!
  const [draft, setDraft] = useState({ model, money: writtenAmount(language, money) })
  const [problem, setProblem] = useState<TextKey | null>(null)
  /** The change that the person had before them when the dialog opened: a newer one does not take its place while they write. */
  const [seen, setSeen] = useState(change)
  const [isBehind, setBehind] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const sent = useRef<{ after: number; model: string; money: string } | null>(null)
  const state = useRef<Answer<'settings.set'>['state']>('changed')
  const read = readAmount('money', draft.money)
  return (
    <ReasonDialog
      label={t('runs.ask.change')}
      title={t('runs.ask.change.title')}
      confirm={t('runs.ask.change.now')}
      confirmLook="main"
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        // what somebody wrote before stays, as long as it is about the same values
        if (seen !== change) setDraft({ model, money: writtenAmount(language, money) })
        setSeen(change)
        setBehind(false)
        setProblem(null)
      }}
      isReady={() => {
        setProblem(read.ok ? null : amountProblem('money', read.problem))
        if (!read.ok) field.current?.focus()
        return read.ok
      }}
      send={async (reason) => {
        const value = { model: draft.model, money: read.ok ? read.amount : '' }
        const replaces = isBehind ? change : seen
        sent.current = { after: replaces ?? 0, ...value }
        try {
          state.current = (await client('settings.set', { params: { area, name: 'runQuestions' }, body: { value, replaces, reason } })).state
        } catch (error) {
          setBehind(error instanceof ApiError && error.reason === 'behind')
          throw error
        }
      }}
      failed={(failure) => (
        <div className="space-y-3">
          <Refused failure={failure} />
          {isBehind && change !== seen && <Notice>{t('runs.ask.change.newer', { role: visible(model), money: amountIn(language, money) })}</Notice>}
        </div>
      )}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => change !== null && sent.current !== null && change > sent.current.after && model === sent.current.model && Number(money) === Number(sent.current.money)}
      said={() => t(state.current === 'waits' ? 'changes.said.waits' : 'changes.said.changed')}
      onDone={() => void known.refresh()}
    >
      <Field field="model" label={t('runs.ask.change.model')} hint={t('runs.ask.change.model.hint')} error={null}>
        {(shared) => (
          <select {...shared} value={draft.model} onChange={(event) => setDraft({ ...draft, model: event.target.value })}>
            {[...new Set([model, ...roles])].map((role) => (
              <option key={role} value={role}>
                {visible(role)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field field="money" label={t('runs.ask.change.money')} hint={t('runs.ask.change.money.hint')} error={problem && t(problem)}>
        {(shared) => <input {...shared} ref={field} inputMode="decimal" autoComplete="off" maxLength={20} value={draft.money} onChange={(event) => setDraft({ ...draft, money: event.target.value })} />}
      </Field>
    </ReasonDialog>
  )
}
