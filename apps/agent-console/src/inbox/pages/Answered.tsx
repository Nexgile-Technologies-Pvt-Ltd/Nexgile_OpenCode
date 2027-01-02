/** What was answered to a question. */
import { fieldsOf, type FormField } from '@nexgile/agent-spec/answers'
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Question } from '../words.ts'
import { Section } from './parts.tsx'
import { Filled } from './Filled.tsx'
import { OutsideBox } from './Values.tsx'

export interface AnsweredProps {
  view: Question
  fields?: readonly FormField[]
  times: Times
}

export function Answered({ view, fields = fieldsOf(view.form, view.details), times }: AnsweredProps) {
  const { t } = useTexts()
  if (view.system !== null && view.answer === null) return <Notice>{t('inbox.question.declined', { system: visible(view.system) })}</Notice>
  return (
    <Section title={t('inbox.question.answer')}>
      <OutsideBox source={t('inbox.question.from', { who: visible(view.answeredBy ?? '') || t('inbox.somebody') })}>
        <Filled answer={view.answer} fields={fields} times={times} />
      </OutsideBox>
    </Section>
  )
}
