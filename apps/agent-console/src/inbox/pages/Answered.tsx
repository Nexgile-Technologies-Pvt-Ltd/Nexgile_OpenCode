/** What was answered to a question, and the way to an account that is missing. */
import { fieldsOf, type FormField } from '@nexgile/agent-spec/answers'
import type { Times } from '../../runs/times.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { ButtonLink } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Question } from '../words.ts'
import { Section } from './parts.tsx'
import { Filled } from './Filled.tsx'
import { OutsideBox } from './Values.tsx'

/** The run waits for the account of this person. The page of the Runtime on which they agree leads back to here. */
export function Connect({ area, connection }: { area: string; connection: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  return (
    <Notice title={t('inbox.question.connect.why', { connection: visible(connection) })}>
      <p>{t('inbox.question.connect.more')}</p>
      <ButtonLink look="main" className="mt-2" href={`${address.base}connect?${new URLSearchParams({ area, connection, to: address.here() })}`}>
        {t('documents.connect')}
      </ButtonLink>
    </Notice>
  )
}

export function Answered({ view, fields = fieldsOf(view.form, view.details), times }: { view: Question; fields?: readonly FormField[]; times: Times }) {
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
